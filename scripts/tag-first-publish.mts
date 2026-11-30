/**
 * Marks packages the first publish workflow put on npm as released, the way semantic-release
 * marks its own releases: a git tag `<name>@<version>` and a git note on it with the channel.
 * Without them, multi-semantic-release takes a package that has no releasable commit of its own as
 * never released, and refuses to release the packages that depend on it.
 *
 * `node scripts/tag-first-publish.mts`: tags every package whose version is on npm and has no tag
 * yet. The workflow pushes the tags and notes.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readPublishedPackages } from './package-manifests.mts'

const run = promisify(execFile)

/** The dist-tag and semantic-release channel the first publish uses. */
const channel = 'alpha'

/** Whether `name@version` is on npm. */
async function isOnNpm(name: string, version: string): Promise<boolean> {
	try {
		// npm is a `.cmd` on Windows, which only a shell starts; this runs in the Linux workflow.
		const { stdout } = await run('npm', ['view', `${name}@${version}`, 'version'])
		return stdout.trim() === version
	} catch {
		return false
	}
}

/** Whether the tag exists in this checkout. */
async function hasTag(tag: string): Promise<boolean> {
	const { stdout } = await run('git', ['tag', '--list', tag])
	return stdout.trim() === tag
}

for (const { manifest } of await readPublishedPackages()) {
	const tag = `${manifest.name}@${manifest.version}`
	if ((await hasTag(tag)) || !(await isOnNpm(manifest.name, manifest.version))) continue
	await run('git', ['tag', tag])
	// The note semantic-release reads a release's channels from.
	await run('git', ['notes', '--ref', `semantic-release-${tag}`, 'add', '--message', JSON.stringify({ channels: [channel] }), tag])
	console.log(`Tagged ${tag}`)
}
