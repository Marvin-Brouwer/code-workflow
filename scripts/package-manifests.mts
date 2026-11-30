/**
 * The manifests of the packages in `packages/`, for the release scripts: read as plain JSON
 * objects, so writing one back keeps every field.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

const packagesDirectory = fileURLToPath(new URL('../packages', import.meta.url))

/** A JSON object read as data. */
const JsonObject = z.record(z.string(), z.unknown())

/** Dependency names to version ranges. */
const Ranges = z.record(z.string(), z.string())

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

/** Every package in `packages/` that gets published. */
export async function readPublishedPackages(): Promise<readonly PackageFile[]> {
	const folders = (await readdir(packagesDirectory, { withFileTypes: true })).filter((entry) => entry.isDirectory())
	const packages = await Promise.all(
		folders.map(async ({ name: folder }) => {
			const file = path.join(packagesDirectory, folder, 'package.json')
			const packageJson = JsonObject.parse(JSON.parse(await readFile(file, 'utf8')))
			// Spread over the file's own object, so writing it back keeps the order of its fields.
			return { file, manifest: { ...packageJson, ...PackageManifest.parse(packageJson) } }
		}),
	)
	return packages.filter(({ manifest }) => manifest.private !== true)
}

/** Writes `manifest` to `file` the way the repository formats package.json. */
export async function writeManifest(file: string, manifest: PackageManifest): Promise<void> {
	await writeFile(file, `${JSON.stringify(manifest, null, '\t')}\n`)
}
