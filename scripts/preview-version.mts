/**
 * Gives every package the preview version `0.0.0-preview.<id>`, for the release workflow's
 * `preview` run. It sorts below every release and alpha, so no range an app has picks it up: only
 * installing `@preview` does. Sibling dependencies are set to the same exact preview version, so
 * installing one preview package brings the previews of the packages it depends on.
 *
 * `node scripts/preview-version.mts <id>`, where the id is unique per publish, such as
 * `<run number>.<run attempt>`. It only changes files in the checkout; the workflow publishes them.
 */
import { readPublishedPackages, writeManifest, type PackageManifest } from './package-manifests.mts'

/** Numeric identifiers separated by dots, valid in a semver prerelease: `42.1`. */
const previewIdPattern = /^\d+(\.\d+)*$/

/** The version every package gets for preview `previewId`. */
function previewVersion(previewId: string): string {
	return `0.0.0-preview.${previewId}`
}

/** `ranges` with every sibling set to `version`. */
function withSiblingsAt(
	ranges: PackageManifest['dependencies'],
	siblings: ReadonlySet<string>,
	version: string,
): PackageManifest['dependencies'] {
	if (ranges === undefined) return undefined
	return Object.fromEntries(Object.entries(ranges).map(([name, range]) => [name, siblings.has(name) ? version : range]))
}

const [previewId] = process.argv.slice(2)
if (previewId === undefined || !previewIdPattern.test(previewId)) {
	throw new Error('Give the preview id, numbers separated by dots: node scripts/preview-version.mts 42.1')
}
const version = previewVersion(previewId)
const packages = await readPublishedPackages()
const siblings = new Set(packages.map(({ manifest }) => manifest.name))
await Promise.all(
	packages.map(async ({ file, manifest }) => {
		await writeManifest(file, {
			...manifest,
			version,
			dependencies: withSiblingsAt(manifest.dependencies, siblings, version),
			peerDependencies: withSiblingsAt(manifest.peerDependencies, siblings, version),
			optionalDependencies: withSiblingsAt(manifest.optionalDependencies, siblings, version),
		})
		console.log(`${manifest.name}@${version}`)
	}),
)
