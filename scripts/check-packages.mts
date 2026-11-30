/**
 * Checks the manifests of the packages in `packages/`, for what npm publishes and the workspace hides:
 * - the registry, public access and provenance in `publishConfig`, and nothing else there that
 *   this check doesn't read;
 * - the repository, with the package's own folder as its `directory`, and a version;
 * - `files` lists plain paths and README.md, and covers every file `exports`, `bin`, `main`,
 *   `types` and `module` point at. `source` is the exception: it points at the unbuilt `.mts` for
 *   tools in this repository, and only resolvers that opt in read it;
 * - sibling packages are depended on as `workspace:^`, so they publish as caret ranges and an app
 *   ends up with one copy of each.
 * Runs as part of `pnpm lint`: `node scripts/check-packages.mts`.
 */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url))
const packagesFolder = 'packages'
const packagesDirectory = path.join(repositoryRoot, packagesFolder)

const registry = 'https://registry.npmjs.org/'
const publicAccess = 'public'
const repositoryUrl = 'git+https://github.com/mesh-flow-org/mesh-flow.git'
const readme = 'README.md'
const siblingScope = '@mesh-flow/'
const siblingRange = 'workspace:^'

/** Export conditions that only tools in this repository read, so their targets aren't published. */
const workspaceOnlyConditions = new Set(['source'])

/** Files npm publishes whatever `files` says. */
const alwaysPublished = new Set(['package.json'])

/** Characters that make a `files` entry a pattern (a glob or a negation) rather than a plain path. */
const patternCharacters = /[!*?[\]{}]/

type ExportTree = string | null | { readonly [key: string]: ExportTree }

const ExportTree: z.ZodType<ExportTree> = z.lazy(() => z.union([z.string(), z.null(), z.record(z.string(), ExportTree)]))
const Bin = z.union([z.string(), z.record(z.string(), z.string())])
const Dependencies = z.record(z.string(), z.string()).optional()

/** A package that is never published, so this check skips it before reading anything else. */
const PrivateMarker = z.object({ private: z.literal(true) })

/** The fields of a package.json this check reads. */
const Manifest = z.object({
	name: z.string(),
	version: z.string().optional(),
	repository: z.object({ url: z.string().optional(), directory: z.string().optional() }).optional(),
	files: z.array(z.string()).optional(),
	bin: Bin.optional(),
	main: z.string().optional(),
	types: z.string().optional(),
	module: z.string().optional(),
	exports: ExportTree.optional(),
	// Strict: a field pnpm would swap in on publish, such as `exports`, has to be checked too.
	publishConfig: z
		.strictObject({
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

/** Dependency fields an app installs along with the package. */
const installedDependencyFields = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const

/** Subpath keys (`.`, `./server`) start with a dot; any other key in an exports tree is a condition. */
function isSubpath(key: string): boolean {
	return key.startsWith('.')
}

/** Every file the exports tree points at, with the conditions that lead to it. */
function* exportTargets(
	exports: ExportTree | undefined,
	conditions: readonly string[] = [],
): Generator<{ conditions: readonly string[]; target: string }> {
	if (typeof exports === 'string') {
		yield { conditions, target: exports }
		return
	}
	if (exports === null || exports === undefined) return
	for (const [key, value] of Object.entries(exports)) {
		yield* exportTargets(value, isSubpath(key) ? conditions : [...conditions, key])
	}
}

/** The files a `bin` field points at. */
function binTargets(bin: Manifest['bin']): readonly string[] {
	if (bin === undefined) return []
	return typeof bin === 'string' ? [bin] : Object.values(bin)
}

/**
 * Whether `files` publishes `target`. `files` holds plain paths here, not patterns
 * ({@link fileProblems} makes sure), so this compares paths.
 */
function isPublished(target: string, files: readonly string[]): boolean {
	const relativeTarget = path.posix.normalize(target)
	if (alwaysPublished.has(relativeTarget)) return true
	return files.some((entry) => {
		const folder = path.posix.normalize(entry).replace(/\/$/, '')
		return relativeTarget === folder || relativeTarget.startsWith(`${folder}/`)
	})
}

/** What is wrong with the publish settings, the repository and the version. */
function publishProblems(manifest: Manifest, folder: string): readonly string[] {
	const { publishConfig, repository } = manifest
	const directory = `${packagesFolder}/${folder}`
	const rules: readonly (readonly [isMet: boolean, problem: string])[] = [
		[publishConfig?.registry === registry, `publishConfig.registry must be ${registry}`],
		[publishConfig?.access === publicAccess, `publishConfig.access must be ${publicAccess}`],
		[publishConfig?.provenance === true, 'publishConfig.provenance must be true'],
		[repository?.url === repositoryUrl, `repository.url must be ${repositoryUrl}`],
		[repository?.directory === directory, `repository.directory must be ${directory}`],
		[manifest.version !== undefined, 'version is missing'],
	]
	return rules.filter(([isMet]) => !isMet).map(([, problem]) => problem)
}

/** What `files` doesn't publish of what the manifest points at, or can't be read here. */
function fileProblems(manifest: Manifest): readonly string[] {
	if (manifest.files === undefined) return ['files is missing, so npm would publish the whole folder']
	const { files } = manifest
	const publishedTargets = [
		...[...exportTargets(manifest.exports)]
			.filter(({ conditions }) => !conditions.some((condition) => workspaceOnlyConditions.has(condition)))
			.map(({ target }) => target),
		...binTargets(manifest.publishConfig?.bin ?? manifest.bin),
		...[manifest.main, manifest.types, manifest.module].filter((target) => target !== undefined),
	]
	return [
		...files.filter((entry) => patternCharacters.test(entry)).map((entry) => `files entry ${entry} must be a plain path`),
		...(files.includes(readme) ? [] : [`files must include ${readme}`]),
		...publishedTargets.filter((target) => !isPublished(target, files)).map((target) => `${target} isn't published by files`),
	]
}

/** Sibling packages depended on with another range than `workspace:^`. */
function siblingRangeProblems(manifest: Manifest): readonly string[] {
	return installedDependencyFields.flatMap((field) =>
		Object.entries(manifest[field] ?? {})
			.filter(([name, range]) => name.startsWith(siblingScope) && range !== siblingRange)
			.map(([name]) => `${field}.${name} must be ${siblingRange}`),
	)
}

/** What is wrong with the manifest of the package in `folder`, each line prefixed with its name. */
async function manifestProblems(folder: string): Promise<readonly string[]> {
	const text = await readFile(path.join(packagesDirectory, folder, 'package.json'), 'utf8')
	const packageJson: unknown = JSON.parse(text)
	if (PrivateMarker.safeParse(packageJson).success) return []
	const parsed = Manifest.safeParse(packageJson)
	if (!parsed.success) return [`${folder}: ${z.prettifyError(parsed.error)}`]
	const manifest = parsed.data
	const problems = [...publishProblems(manifest, folder), ...fileProblems(manifest), ...siblingRangeProblems(manifest)]
	return problems.map((problem) => `${manifest.name}: ${problem}`)
}

const folders = (await readdir(packagesDirectory, { withFileTypes: true }))
	.filter((entry) => entry.isDirectory())
	.map((entry) => entry.name)
	.toSorted()
const problems = (await Promise.all(folders.map(manifestProblems))).flat()
for (const problem of problems) console.error(problem)
process.exitCode = problems.length > 0 ? 1 : 0
