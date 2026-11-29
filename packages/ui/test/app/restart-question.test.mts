import { describe, expect, test } from 'vitest'
import type { Answer } from '../../app/src/_shared/api.mts'
import type { DeployedApp } from '../../app/src/_shared/runs.mts'
import { restartQuestion } from '../../app/src/runs/restart-question.mts'

/** The deployed app at `version`, as read. */
function deployed(version: string): Answer<Pick<DeployedApp, 'version'>> {
	return { ok: true, value: { version } }
}

describe('restartQuestion', () => {
	test('asks nothing for a run on the deployed build', () => {
		// Act
		const question = restartQuestion('v1', deployed('v1'))

		// Assert
		expect(question).toBeUndefined()
	})

	test('asks nothing when no app is deployed', () => {
		// Act
		const question = restartQuestion('v1', { ok: true, value: undefined })

		// Assert
		expect(question).toBeUndefined()
	})

	test('names both builds for a run on another build', () => {
		// Act
		const question = restartQuestion('v0', deployed('v1'))

		// Assert
		expect(question).toContain('build v0')
		expect(question).toContain('build v1 is deployed')
	})

	test("asks, with why, when the deployed build can't be read", () => {
		// Arrange
		const whyUnread = 'The engine answered 502.'
		const unread: Answer<Pick<DeployedApp, 'version'>> = { ok: false, error: whyUnread }

		// Act
		const question = restartQuestion('v0', unread)

		// Assert
		expect(question).toContain(whyUnread)
		expect(question).toContain('v0')
	})
})
