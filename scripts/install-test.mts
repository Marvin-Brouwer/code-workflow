/**
 * Installs the packages the way an app outside this repository gets them, and builds an app with
 * them: a check of what the workspace hides, such as a file `files` doesn't publish, the engine's
 * published bin, a dependency that only resolves because the workspace hoists it, or published
 * types that need a devDependency.
 *
 * It packs every package in `packages/` with pnpm, as the release does, and copies
 * `examples/big-repo` to a folder outside the workspace with every package installed from its
 * tarball. There it checks the packed manifests' ranges, typechecks the app, runs
 * `mesh-flow build`, imports every entry point of every package and looks for the UI's built app.
 * Build the packages first: `pnpm --filter './packages/*' build`.
 *
 * `node scripts/install-test.mts`. `--keep` leaves the folder for a look afterwards.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import semver from 'semver'
import ts from 'typescript'
import { z } from 'zod'

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url))
const packagesDirectory = path.join(repositoryRoot, 'packages')
const exampleDirectory = path.join(repositoryRoot, 'examples', 'big-repo')
const keepWorkingDirectory = process.argv.includes('--keep')

const siblingScope = '@mesh-flow/'
const uiPackage = '@mesh-flow/ui'
/** Where the UI package keeps its built app, as its server looks for it. */
const uiAppIndex = path.join('dist', 'app', 'index.html')

/** Dependencies with install scripts the app has to allow, as the engine's README says. */
const allowedBuilds = ['koffi']

/** Export conditions that only tools in this repository read; their targets aren't published. */
const workspaceOnlyConditions = ['source']

/** How many times cleanup tries a folder Windows still holds, such as one a process just left. */
const removeRetries = 5

/**
 * The app's `lib`. With library checks on, `@google/genai`'s types (through pi-ai) need DOM's
 * `RequestInfo` and `HeadersInit`. The cost: a published `.d.mts` of ours that came to need DOM types
 * would pass here too.
 */
const libraries = ['ES2024', 'DOM']

/** A JSON object read as data, such as a tsconfig or its compilerOptions. */
const JsonObject = z.record(z.string(), z.unknown())

/** The name and version of a package. */
const PackageIdentity = z.object({ name: z.string(), version: z.string() })

const Ranges = z.record(z.string(), z.string())

/** The dependency fields of the example's package.json; every other field is carried over unchanged. */
const AppManifest = z.looseObject({
	dependencies: Ranges.optional(),
	devDependencies: Ranges.optional(),
})

/** What this test reads of an installed package's package.json. */
const InstalledManifest = z.object({
	name: z.string(),
	version: z.string(),
	exports: JsonObject.optional(),
	dependencies: Ranges.optional(),
	peerDependencies: Ranges.optional(),
	optionalDependencies: Ranges.optional(),
})
type InstalledManifest = z.infer<typeof InstalledManifest>

/** A package packed into a tarball. */
type PackedPackage = { readonly name: string; readonly version: string; readonly tarball: string }

/** `value` as a JSON file, the way the repository writes them. YAML reads it too. */
async function writeJson(file: string, value: unknown): Promise<void> {
	await writeFile(file, `${JSON.stringify(value, null, '\t')}\n`)
}

/** `commandArguments` as one command line for cmd, each argument quoted, since paths may hold spaces. */
function windowsCommandLine(command: string, commandArguments: readonly string[]): string {
	return [command, ...commandArguments.map((argument) => `"${argument}"`)].join(' ')
}

/** Runs `command` in `workingDirectory` to its end, with its output on this terminal. Rejects when it fails. */
function run(command: string, commandArguments: readonly string[], workingDirectory: string): Promise<void> {
	// pnpm is a `.cmd` on Windows, which only a shell starts.
	const child =
		command === 'pnpm' && process.platform === 'win32'
			? spawn(windowsCommandLine(command, commandArguments), { cwd: workingDirectory, stdio: 'inherit', shell: true })
			: spawn(command, commandArguments, { cwd: workingDirectory, stdio: 'inherit' })
	return new Promise((resolve, reject) => {
		child.on('error', reject)
		child.on('exit', (code) => {
			if (code === 0) resolve()
			else reject(new Error(`${command} ${commandArguments.join(' ')} exited with code ${String(code)}.`))
		})
	})
}

/** The file name `pnpm pack` gives a package: `@scope/name` 1.0.0 becomes `scope-name-1.0.0.tgz`. */
function tarballFileName(name: string, version: string): string {
	return `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`
}

/** Packs every package in `packages/` into `destination`. */
async function packPackages(destination: string): Promise<readonly PackedPackage[]> {
	await run('pnpm', ['--filter', './packages/*', 'exec', 'pnpm', 'pack', '--pack-destination', destination], repositoryRoot)
	const folders = (await readdir(packagesDirectory, { withFileTypes: true })).filter((entry) => entry.isDirectory())
	return Promise.all(
		folders.map(async ({ name: folder }) => {
			const { name, version } = PackageIdentity.parse(
				JSON.parse(await readFile(path.join(packagesDirectory, folder, 'package.json'), 'utf8')),
			)
			return { name, version, tarball: path.join(destination, tarballFileName(name, version)) }
		}),
	)
}

/** Copies the example to `appDirectory`, with every package as a dependency from its tarball. */
async function copyExample(appDirectory: string, packages: readonly PackedPackage[]): Promise<void> {
	await cp(exampleDirectory, appDirectory, { recursive: true, filter: (source) => path.basename(source) !== 'node_modules' })
	const tarballOf = new Map(packages.map(({ name, tarball }) => [name, `file:${tarball}`]))
	const manifestFile = path.join(appDirectory, 'package.json')
	const manifest = AppManifest.parse(JSON.parse(await readFile(manifestFile, 'utf8')))
	const devDependencies = Object.fromEntries(
		Object.entries(manifest.devDependencies ?? {}).map(([name, range]) => [name, tarballOf.get(name) ?? range]),
	)
	// Every package, not only the example's, so every entry point gets imported below.
	const dependencies = Object.fromEntries(
		packages.filter(({ name }) => !(name in devDependencies)).map(({ name }) => [name, tarballOf.get(name)]),
	)
	await writeJson(manifestFile, { ...manifest, dependencies: { ...manifest.dependencies, ...dependencies }, devDependencies })
	// The packages depend on each other by version, which isn't on npm: overrides send those to the tarballs too.
	await writeJson(path.join(appDirectory, 'pnpm-workspace.yaml'), {
		overrides: Object.fromEntries(tarballOf),
		allowBuilds: Object.fromEntries(allowedBuilds.map((name) => [name, true])),
	})
}

/** A tsconfig file as data, comments allowed, without following its `extends`. */
function readTsconfig(file: string): Record<string, unknown> {
	const configFile = ts.readConfigFile(file, (fileName) => ts.sys.readFile(fileName))
	if (configFile.error !== undefined) throw new Error(ts.flattenDiagnosticMessageText(configFile.error.messageText, '\n'))
	return JsonObject.parse(configFile.config)
}

/**
 * Gives the app a tsconfig of its own: the example's, on top of the repository's base it extends,
 * without the `source` condition (an app outside resolves to what is published) and with library
 * checks on, so the published `.d.mts` files get typechecked.
 */
async function writeStandaloneTsconfig(appDirectory: string): Promise<void> {
	const base = readTsconfig(path.join(repositoryRoot, 'tsconfig.base.json'))
	const { extends: _repositoryBase, compilerOptions, ...example } = readTsconfig(path.join(exampleDirectory, 'tsconfig.json'))
	const { customConditions: _workspaceOnly, ...exampleOptions } = JsonObject.parse(compilerOptions ?? {})
	await writeJson(path.join(appDirectory, 'tsconfig.json'), {
		...example,
		compilerOptions: { ...JsonObject.parse(base['compilerOptions'] ?? {}), ...exampleOptions, lib: libraries, skipLibCheck: false },
	})
}

/** The installed manifests of every package, read from the app's `node_modules`. */
async function readInstalledManifests(appDirectory: string, packages: readonly PackedPackage[]): Promise<readonly InstalledManifest[]> {
	return Promise.all(
		packages.map(async ({ name }) =>
			InstalledManifest.parse(JSON.parse(await readFile(path.join(appDirectory, 'node_modules', name, 'package.json'), 'utf8'))),
		),
	)
}

/** What is wrong with a sibling range of `dependent`: a `workspace:` left in, or a range that misses the packed `version`. */
function siblingRangeProblems(dependent: string, sibling: string, range: string, version: string | undefined): readonly string[] {
	if (version !== undefined && semver.satisfies(version, range, { includePrerelease: true })) return []
	return [`${dependent} depends on ${sibling}@${range}, which doesn't take ${version ?? 'a packed version'}`]
}

/** Sibling ranges the packed manifests got wrong. */
function rangeProblems(manifests: readonly InstalledManifest[]): readonly string[] {
	const versionOf = new Map(manifests.map(({ name, version }) => [name, version]))
	return manifests.flatMap((manifest) =>
		[manifest.dependencies, manifest.peerDependencies, manifest.optionalDependencies]
			.flatMap((ranges) => Object.entries(ranges ?? {}))
			.filter(([sibling]) => sibling.startsWith(siblingScope))
			.flatMap(([sibling, range]) => siblingRangeProblems(manifest.name, sibling, range, versionOf.get(sibling))),
	)
}

/** Whether an exports subpath leads anywhere but a workspace-only condition, so it gets published. */
function isPublishedSubpath(target: unknown): boolean {
	if (typeof target === 'string') return true
	if (target === null || typeof target !== 'object') return false
	return Object.entries(target).some(([condition, value]) => !workspaceOnlyConditions.includes(condition) && isPublishedSubpath(value))
}

/** Whether a plain `import` loads the subpath: not a JSON file such as `./package.json`, which needs an import attribute. */
function isModuleSubpath(subpath: string): boolean {
	return !subpath.endsWith('.json')
}

/** The specifier of a subpath: `@mesh-flow/github` and `./host` become `@mesh-flow/github/host`. */
function specifierOf(name: string, subpath: string): string {
	return `${name}${subpath.slice(1)}`
}

/** The import specifier of every module entry point of every package. */
function entryPoints(manifests: readonly InstalledManifest[]): readonly string[] {
	return manifests.flatMap(({ name, exports }) =>
		Object.entries(exports ?? {})
			.filter(([subpath, target]) => isModuleSubpath(subpath) && isPublishedSubpath(target))
			.map(([subpath]) => specifierOf(name, subpath)),
	)
}

/** What is missing of the UI's built app, which `mesh-flow ui` serves, in the installed UI package. */
function uiAppProblems(appDirectory: string): readonly string[] {
	const index = path.join(appDirectory, 'node_modules', uiPackage, uiAppIndex)
	return existsSync(index) ? [] : [`${uiPackage} was published without its built app: there is no ${index}`]
}

/** Removes the working folder; a failure to remove it is logged, so it can't hide the test's own result. */
async function removeWorkingDirectory(workingDirectory: string): Promise<void> {
	try {
		await rm(workingDirectory, { recursive: true, force: true, maxRetries: removeRetries })
	} catch (error) {
		console.error(`Couldn't remove ${workingDirectory}:`, error)
	}
}

const workingDirectory = await mkdtemp(path.join(tmpdir(), 'mesh-flow-install-test-'))
try {
	const appDirectory = path.join(workingDirectory, 'app')
	const packages = await packPackages(path.join(workingDirectory, 'tarballs'))
	await copyExample(appDirectory, packages)
	await writeStandaloneTsconfig(appDirectory)
	await run('pnpm', ['install'], appDirectory)

	const manifests = await readInstalledManifests(appDirectory, packages)
	const problems = [...rangeProblems(manifests), ...uiAppProblems(appDirectory)]
	if (problems.length > 0) throw new Error(`The packed packages are wrong:\n${problems.join('\n')}`)
	await run('pnpm', ['exec', 'tsc', '-p', 'tsconfig.json'], appDirectory)
	await run('pnpm', ['exec', 'mesh-flow', 'build'], appDirectory)
	const importEach = 'for (const specifier of JSON.parse(process.argv[1])) await import(specifier)'
	await run(process.execPath, ['--input-type=module', '--eval', importEach, JSON.stringify(entryPoints(manifests))], appDirectory)
	console.log('The packages install, typecheck, build an app and load outside the workspace.')
} finally {
	if (keepWorkingDirectory) console.log(`Left in ${workingDirectory}`)
	else await removeWorkingDirectory(workingDirectory)
}
