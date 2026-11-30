/**
 * Gives every package a preview version, for the release workflow's `preview` run:
 * `1.0.0-alpha.0` becomes `1.0.0-alpha.0.preview.<id>`, and a release such as `1.2.0` becomes
 * `1.2.0-preview.<id>`. Sibling dependencies are set to the siblings' exact preview versions, so
 * installing one preview package brings the previews of the packages it depends on, not the
 * newest alphas, which a range would pick.
 *
 * `node scripts/preview-version.mts <id>`, where the id is unique per publish, such as
 * `<run number>.<run attempt>`. It only changes files in the checkout; the workflow publishes them.
 */
import { readPublishedPackages, writeManifest, type PackageManifest } from './package-manifests.mts'

const [previewId] = process.argv.slice(2)
if (previewId === undefined || !/^\d+(\.\d+)*$/.test(previewId)) {
	throw new Error('Give the preview id, numbers separated by dots: node scripts/preview-version.mts 42.1')
}

/** The preview of `version`: one more prerelease part when it is a prerelease, a new prerelease when it isn't. */
function previewOf(version: string): string {
	return version.includes('-') ? `${version}.preview.${previewId}` : `${version}-preview.${previewId}`
}

/** `ranges` with every sibling set to its exact preview version. */
function withPreviewSiblings(
	ranges: Readonly<Record<string, string>> | undefined,
	previewVersionOf: ReadonlyMap<string, string>,
): Record<string, string> | undefined {
	if (ranges === undefined) return undefined
	return Object.fromEntries(Object.entries(ranges).map(([name, range]) => [name, previewVersionOf.get(name) ?? range]))
}

const packages = await readPublishedPackages()
const previewVersionOf = new Map(packages.map(({ manifest }) => [manifest.name, previewOf(manifest.version)]))
await Promise.all(
	packages.map(async ({ file, manifest }) => {
		const preview: PackageManifest = {
			...manifest,
			version: previewOf(manifest.version),
			dependencies: withPreviewSiblings(manifest.dependencies, previewVersionOf),
			peerDependencies: withPreviewSiblings(manifest.peerDependencies, previewVersionOf),
			optionalDependencies: withPreviewSiblings(manifest.optionalDependencies, previewVersionOf),
		}
		await writeManifest(file, preview)
		console.log(`${manifest.name}@${preview.version}`)
	}),
)
