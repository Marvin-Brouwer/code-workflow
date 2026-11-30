/**
 * Installs the packages the way an app outside this repository gets them, and builds an app with
 * them: a check of what the workspace hides, such as a file `files` doesn't publish, the engine's
 * published bin, or a dependency that only resolves because the workspace hoists it.
 *
 * It packs every package in `packages/` with pnpm, as the release does, copies `examples/big-repo`
 * to a folder outside the workspace, points every `@mesh-flow/*` at its tarball, installs, and runs
 * `mesh-flow build` there. It also loads `@mesh-flow/ui/server`, which the engine resolves from the
 * app's own folder. Build the packages first: `pnpm --filter './packages/*' build`.
 *
 * `node scripts/install-test.mts`. `--keep` leaves the folder for a look afterwards.
 */
import { spawn } from 'node:child_process'
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

const root = fileURLToPath(new URL('..', import.meta.url))
const exampleDirectory = path.join(root, 'examples', 'big-repo')
const keep = process.argv.includes('--keep')

/** Dependencies with install scripts that an app has to allow, as the engine's README says. */
const allowedBuilds = ['koffi', 'esbuild', 'protobufjs', '@google/genai']

const AppManifest = z.looseObject({
	dependencies: z.record(z.string(), z.string()).optional(),
	devDependencies: z.record(z.string(), z.string()).optional(),
})

/** Runs `command` in `workingDirectory` to its end, with its output on this terminal. Rejects when it fails. */
function run(command: string, commandArguments: readonly string[], workingDirectory: string): Promise<void> {
	return new Promise((resolve, reject) => {
		// pnpm is a `.cmd` on Windows, which only a shell starts. Its arguments here need no quoting.
		const shell = command === 'pnpm' && process.platform === 'win32'
		const child = spawn(command, commandArguments, { cwd: workingDirectory, stdio: 'inherit', shell })
		child.on('error', reject)
		child.on('exit', (code) => {
			if (code === 0) resolve()
			else reject(new Error(`${command} ${commandArguments.join(' ')} failed with ${String(code)}.`))
		})
	})
}

/** Every package in `packages/` as a tarball in `destination`, by package name. */
async function packPackages(destination: string): Promise<ReadonlyMap<string, string>> {
	await run('pnpm', ['--filter', './packages/*', 'exec', 'pnpm', 'pack', '--pack-destination', destination], root)
	const tarballs = new Map<string, string>()
	for (const folder of await readdir(path.join(root, 'packages'))) {
		const { name, version } = z
			.object({ name: z.string(), version: z.string() })
			.parse(JSON.parse(await readFile(path.join(root, 'packages', folder, 'package.json'), 'utf8')))
		const fileName = `${name.replace('@', '').replace('/', '-')}-${version}.tgz`
		tarballs.set(name, `file:${path.join(destination, fileName)}`)
	}
	return tarballs
}

/** Points every `@mesh-flow/*` in `ranges` at its tarball. */
function toTarballs(ranges: Readonly<Record<string, string>> | undefined, tarballs: ReadonlyMap<string, string>): Record<string, string> {
	return Object.fromEntries(Object.entries(ranges ?? {}).map(([name, range]) => [name, tarballs.get(name) ?? range]))
}

const workingDirectory = await mkdtemp(path.join(tmpdir(), 'mesh-flow-install-test-'))
try {
	const tarballs = await packPackages(path.join(workingDirectory, 'tarballs'))
	const appDirectory = path.join(workingDirectory, 'app')
	await cp(exampleDirectory, appDirectory, { recursive: true, filter: (source) => path.basename(source) !== 'node_modules' })

	const manifestFile = path.join(appDirectory, 'package.json')
	const manifest = AppManifest.parse(JSON.parse(await readFile(manifestFile, 'utf8')))
	const installed = {
		...manifest,
		dependencies: { ...toTarballs(manifest.dependencies, tarballs), '@mesh-flow/ui': tarballs.get('@mesh-flow/ui') },
		devDependencies: toTarballs(manifest.devDependencies, tarballs),
	}
	await writeFile(manifestFile, `${JSON.stringify(installed, null, '\t')}\n`)
	// The packages depend on each other by version, which isn't on npm yet: overrides send those to the tarballs too.
	const workspaceFile = [
		'overrides:',
		...[...tarballs].map(([name, tarball]) => `  '${name}': '${tarball}'`),
		'allowBuilds:',
		...allowedBuilds.map((name) => `  '${name}': true`),
		'',
	].join('\n')
	await writeFile(path.join(appDirectory, 'pnpm-workspace.yaml'), workspaceFile)
	// The example's tsconfig extends the repository's; outside it, the app stands on its own.
	await writeFile(
		path.join(appDirectory, 'tsconfig.json'),
		`${JSON.stringify({ compilerOptions: { module: 'NodeNext', target: 'ES2024', strict: true, noEmit: true }, include: ['*.mts', 'artifactories', 'utils', 'workflows'] }, null, '\t')}\n`,
	)

	await run('pnpm', ['install'], appDirectory)
	await run('pnpm', ['exec', 'mesh-flow', 'build'], appDirectory)
	await run(process.execPath, ['--input-type=module', '--eval', "await import('@mesh-flow/ui/server')"], appDirectory)
	console.log('The packages install and build an app outside the workspace.')
} finally {
	if (keep) console.log(`Left in ${workingDirectory}`)
	else await rm(workingDirectory, { recursive: true, force: true })
}
