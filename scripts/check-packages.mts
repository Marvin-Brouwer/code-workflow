/**
 * Checks the manifests of the packages in `packages/`, for what npm publishes and the workspace hides:
 * - the registry, public access and provenance in `publishConfig`;
 * - the repository, with the package's own folder as its `directory`;
 * - every file an `exports` or `bin` entry points at is covered by `files`, so it gets published.
 *   `source` is the exception: it points at the unbuilt `.mts` for tools in this repository, and
 *   only resolvers that opt in read it;
 * - sibling packages are depended on as `workspace:^`, so they publish as caret ranges and an app
 *   ends up with one copy of each.
 * Runs as part of `pnpm lint`: `node scripts/check-packages.mts`.
 */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

const root = fileURLToPath(new URL('..', import.meta.url))
const packagesDirectory = path.join(root, 'packages')

const registry = 'https://registry.npmjs.org/'
const repositoryUrl = 'git+https://github.com/mesh-flow-org/mesh-flow.git'
const siblingScope = '@mesh-flow/'
const siblingRange = 'workspace:^'

/** Export conditions that only tools in this repository read, so their targets aren't published. */
const workspaceOnlyConditions = new Set(['source'])

/** Dependency fields an app installs along with the package. */
const installedDependencyFields = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const

type ExportTree = string | null | { readonly [key: string]: ExportTree }

const ExportTree: z.ZodType<ExportTree> = z.lazy(() => z.union([z.string(), z.null(), z.record(z.string(), ExportTree)]))
const Bin = z.union([z.string(), z.record(z.string(), z.string())])
const Dependencies = z.record(z.string(), z.string()).optional()

/** The fields of a package.json this check reads. */
const Manifest = z.object({
	name: z.string().optional(),
	private: z.boolean().optional(),
	version: z.string().optional(),
	repository: z.object({ url: z.string().optional(), directory: z.string().optional() }).optional(),
	files: z.array(z.string()).optional(),
	bin: Bin.optional(),
	exports: ExportTree.optional(),
	publishConfig: z
		.object({
			registry: z.string().optional(),
			access: z.string().optional(),
			provenance: z.boolean().optional(),
			bin: Bin.optional(),
		})
		.optional(),
	dependencies: Dependencies,
	peerDependencies: Dependencies,
	optionalDependencies: Dependencies,
})
type Manifest = z.infer<typeof Manifest>

/** Every file the exports tree points at, with the condition that leads to it. */
function* exportTargets(exports: ExportTree | undefined, condition?: string): Generator<{ condition?: string; target: string }> {
	if (typeof exports === 'string') {
		yield { ...(condition === undefined ? {} : { condition }), target: exports }
		return
	}
	if (exports === null || exports === undefined) return
	for (const [key, value] of Object.entries(exports)) {
		yield* exportTargets(value, key.startsWith('.') ? condition : key)
	}
}

/** The files a `bin` field points at. */
function binTargets(bin: Manifest['bin']): readonly string[] {
	if (bin === undefined) return []
	return typeof bin === 'string' ? [bin] : Object.values(bin)
}

/** Files npm publishes whatever `files` says. */
const alwaysPublished = new Set(['package.json'])

/** Whether `files` publishes `target`. The entries here are plain paths, so that's all this reads. */
function isPublished(target: string, files: readonly string[]): boolean {
	const relativeTarget = path.posix.normalize(target)
	if (alwaysPublished.has(relativeTarget)) return true
	return files.some((entry) => {
		const folder = path.posix.normalize(entry).replace(/\/$/, '')
		return relativeTarget === folder || relativeTarget.startsWith(`${folder}/`)
	})
}

/** What is wrong with the manifest of the package in `folder`. */
function problemsOf(manifest: Manifest, folder: string): readonly string[] {
	const problems: string[] = []
	const { publishConfig, repository } = manifest
	if (publishConfig?.registry !== registry) problems.push(`publishConfig.registry must be ${registry}`)
	if (publishConfig?.access !== 'public') problems.push('publishConfig.access must be public')
	if (publishConfig?.provenance !== true) problems.push('publishConfig.provenance must be true')
	if (repository?.url !== repositoryUrl) problems.push(`repository.url must be ${repositoryUrl}`)
	if (repository?.directory !== `packages/${folder}`) problems.push(`repository.directory must be packages/${folder}`)
	if (manifest.version === undefined) problems.push('version is missing')

	const files = manifest.files ?? []
	if (manifest.files === undefined) problems.push('files is missing, so npm would publish the whole folder')
	if (!files.includes('README.md')) problems.push('files must include README.md')
	for (const { condition, target } of exportTargets(manifest.exports)) {
		if (condition !== undefined && workspaceOnlyConditions.has(condition)) continue
		if (!isPublished(target, files)) problems.push(`exports points at ${target}, which files doesn't publish`)
	}
	for (const target of binTargets(publishConfig?.bin ?? manifest.bin)) {
		if (!isPublished(target, files)) problems.push(`bin points at ${target}, which files doesn't publish`)
	}

	for (const field of installedDependencyFields) {
		for (const [name, range] of Object.entries(manifest[field] ?? {})) {
			if (name.startsWith(siblingScope) && range !== siblingRange) problems.push(`${field}.${name} must be ${siblingRange}`)
		}
	}
	return problems
}

const folders = (await readdir(packagesDirectory, { withFileTypes: true }))
	.filter((entry) => entry.isDirectory())
	.map((entry) => entry.name)

let failed = false
for (const folder of folders.toSorted()) {
	const manifest = Manifest.parse(JSON.parse(await readFile(path.join(packagesDirectory, folder, 'package.json'), 'utf8')))
	if (manifest.private === true) continue
	for (const problem of problemsOf(manifest, folder)) {
		failed = true
		console.error(`${manifest.name ?? folder}: ${problem}`)
	}
}
if (failed) process.exitCode = 1
