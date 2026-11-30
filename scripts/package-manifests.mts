/**
 * The packages in `packages/` and the rules about them that the repository scripts share: what a
 * sibling is, which export conditions stay in the workspace, and how manifests are read and written.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

/** The repository folder that holds the packages, as written in a package's `repository.directory`. */
export const packagesFolder = 'packages'
/** The absolute path of that folder. */
export const packagesDirectory = fileURLToPath(new URL(`../${packagesFolder}`, import.meta.url))

/** The scope of the packages in `packages/`: a dependency in it is a sibling. */
export const siblingScope = '@mesh-flow/'

/**
 * Export conditions that only tools in this repository read. `source` points at the unbuilt `.mts`,
 * which isn't published, and only resolvers that opt in read it.
 */
export const workspaceOnlyConditions: ReadonlySet<string> = new Set(['source'])

/** A JSON object read as data. */
export const JsonObject = z.record(z.string(), z.unknown())

/** Dependency names to version ranges. */
export const Ranges = z.record(z.string(), z.string())

/** The fields of a package.json the release scripts read; the rest is carried over unchanged. */
export const PackageManifest = z.looseObject({
	name: z.string(),
	version: z.string(),
	private: z.boolean().optional(),
	dependencies: Ranges.optional(),
	peerDependencies: Ranges.optional(),
	optionalDependencies: Ranges.optional(),
})
export type PackageManifest = z.infer<typeof PackageManifest>

/** A package's manifest and the file it came from. */
export type PackageFile = { readonly file: string; readonly manifest: PackageManifest }

/** The folder name of every package in `packages/`, sorted. */
export async function packageFolders(): Promise<readonly string[]> {
	const entries = await readdir(packagesDirectory, { withFileTypes: true })
	return entries
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.toSorted()
}

/** The path of the package.json of the package in `folder`. */
function packageJsonFile(folder: string): string {
	return path.join(packagesDirectory, folder, 'package.json')
}

/** The package.json of the package in `folder`, as data. */
export async function readPackageJson(folder: string): Promise<unknown> {
	return JSON.parse(await readFile(packageJsonFile(folder), 'utf8'))
}

/** Every package in `packages/` that gets published. */
export async function readPublishedPackages(): Promise<readonly PackageFile[]> {
	const packages = await Promise.all(
		(await packageFolders()).map(async (folder) => {
			const packageJson = JsonObject.parse(await readPackageJson(folder))
			// Spread over the file's own object, so writing it back keeps the order of its fields.
			const manifest = { ...packageJson, ...PackageManifest.parse(packageJson) }
			return { file: packageJsonFile(folder), manifest }
		}),
	)
	return packages.filter(({ manifest }) => manifest.private !== true)
}

/** `value` as a JSON file, formatted the way the repository writes them. YAML reads it too. */
export async function writeJson(file: string, value: unknown): Promise<void> {
	await writeFile(file, `${JSON.stringify(value, null, '\t')}\n`)
}
