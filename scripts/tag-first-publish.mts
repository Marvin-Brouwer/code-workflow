/**
 * Marks packages the first publish workflow put on npm as released, the way semantic-release
 * marks its own releases: a git tag `<name>@<version>` and a git note on it with the channel.
 * Without them, multi-semantic-release takes a package that has no releasable commit of its own as
 * never released, and refuses to release the packages that depend on it.
 *
 * `node scripts/tag-first-publish.mts`: tags every package whose version has no tag yet and is on
 * npm, either published by this run (`pnpm-publish-summary.json`, from `pnpm publish
 * --report-summary`) or by an earlier one. The workflow pushes the tags and notes.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { z } from 'zod'
import { readPublishedPackages } from './package-manifests.mts'

const runForOutput = promisify(execFile)

/** The semantic-release channel of `main` (`.releaserc.json`), which the release reads back from the note. */
const channel = 'alpha'

/** Where `pnpm publish --report-summary` lists what it published. */
const publishSummaryFile = fileURLToPath(new URL('../pnpm-publish-summary.json', import.meta.url))

/** npm's error code for a package or version that isn't on the registry. */
const notFoundCode = 'E404'

/** What this script reads of pnpm-publish-summary.json. */
const PublishSummary = z.object({ publishedPackages: z.array(z.object({ name: z.string(), version: z.string() })) })

/** The git notes ref semantic-release keeps a release's channels in. */
function notesReferenceOf(tag: string): string {
	return `semantic-release-${tag}`
}

/** The `name@version` of every package this run published. */
async function publishedThisRun(): Promise<ReadonlySet<string>> {
	if (!existsSync(publishSummaryFile)) return new Set()
	const { publishedPackages } = PublishSummary.parse(JSON.parse(await readFile(publishSummaryFile, 'utf8')))
	return new Set(publishedPackages.map(({ name, version }) => `${name}@${version}`))
}

/** Whether `name@version` is on npm. Only "not found" means no; any other failure stops the script. */
async function isOnNpm(name: string, version: string): Promise<boolean> {
	try {
		const { stdout } = await runForOutput('npm', ['view', `${name}@${version}`, 'version'])
		return stdout.trim() === version
	} catch (error) {
		if (error instanceof Error && 'stderr' in error && String(error.stderr).includes(notFoundCode)) return false
		throw error
	}
}

/** Whether the tag exists in this checkout. */
async function hasTag(tag: string): Promise<boolean> {
	const { stdout } = await runForOutput('git', ['tag', '--list', tag])
	return stdout.trim() === tag
}

const published = await publishedThisRun()
for (const { manifest } of await readPublishedPackages()) {
	const tag = `${manifest.name}@${manifest.version}`
	if (await hasTag(tag)) continue
	// What pnpm just published counts as on npm, even while the registry still answers 404 for it.
	if (!published.has(tag) && !(await isOnNpm(manifest.name, manifest.version))) continue
	await runForOutput('git', ['tag', tag])
	await runForOutput('git', ['notes', '--ref', notesReferenceOf(tag), 'add', '--message', JSON.stringify({ channels: [channel] }), tag])
	console.log(`Tagged ${tag}`)
}
