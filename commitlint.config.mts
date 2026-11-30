/**
 * The conventional commit check, for commit messages (the husky `commit-msg` hook and the
 * `pr validate` workflow) and pull request titles. The repository squash-merges, so a title is the
 * commit on `main` that the release reads. See RELEASING.md.
 */
import { RuleConfigSeverity, type UserConfig } from '@commitlint/types'

/**
 * Only types with a release meaning in RELEASING.md, in its order. `build`, `refactor` and `style`
 * are left out: a change either changes behaviour (`feat`, `fix`) or doesn't (`chore`).
 */
const types = ['feat', 'fix', 'perf', 'revert', 'docs', 'chore', 'test', 'ci']

const config: UserConfig = {
	extends: ['@commitlint/config-conventional'],
	rules: {
		'type-enum': [RuleConfigSeverity.Error, 'always', types],
		// Pull request titles say what changed in full, which often takes more than 100 characters.
		'header-max-length': [RuleConfigSeverity.Disabled],
	},
}

export default config
