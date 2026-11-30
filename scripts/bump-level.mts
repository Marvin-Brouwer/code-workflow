/**
 * Prints the release level of the commits in a range, as rooted's `bump-level` does: `major`,
 * `minor`, `patch` or `none`, by the release rules in `.releaserc.json` (see RELEASING.md). The
 * `pr validate` workflow shows it in the job summary, next to the pull request title.
 * `node scripts/bump-level.mts <from> <to>`; always exits 0.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const runForOutput = promisify(execFile)

const levels = ['none', 'patch', 'minor', 'major'] as const
type Level = (typeof levels)[number]

/** Separates the commit messages in `git log` output; a message can't contain a NUL byte. */
const messageSeparator = '\0'

const breakingHeader = /^[a-z]+(\([^)]*\))?!:/
const breakingFooter = /^BREAKING[ -]CHANGE:/m
const minorHeader = /^feat(\([^)]*\))?:/
const patchHeader = /^(fix|perf|revert)(\([^)]*\))?:/

/** The release level of one commit message. */
function levelOf(message: string): Level {
	if (breakingHeader.test(message) || breakingFooter.test(message)) return 'major'
	if (minorHeader.test(message)) return 'minor'
	if (patchHeader.test(message)) return 'patch'
	return 'none'
}

/** The full messages of the commits in `from..to`. */
async function commitMessages(from: string, to: string): Promise<readonly string[]> {
	const { stdout } = await runForOutput('git', ['log', '--format=%B%x00', `${from}..${to}`])
	return stdout
		.split(messageSeparator)
		.map((message) => message.trim())
		.filter((message) => message.length > 0)
}

const [from, to] = process.argv.slice(2)
if (from === undefined || to === undefined) throw new Error('Usage: node scripts/bump-level.mts <from> <to>')
const highest = (await commitMessages(from, to))
	.map(levelOf)
	.reduce<Level>((level, next) => (levels.indexOf(next) > levels.indexOf(level) ? next : level), 'none')
process.stdout.write(`${highest}\n`)
