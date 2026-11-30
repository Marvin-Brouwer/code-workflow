import { describe, expect, test } from 'vitest'
import { formatRun } from '../src/cli/format-run.mts'
import type { RunRecord } from '../src/runs/run-record.mts'

const at = '2026-11-29T12:00:00.000Z'
const model = 'claude-sonnet-5-5'

/** What one model request used. */
const used = {
	[model]: {
		requests: 1,
		inputTokens: 12,
		outputTokens: 3,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		costUsd: 0.0001,
	},
}

/** A run in `status`, with what its model calls used added by `usage`. */
function record(status: RunRecord['status'], usage: Pick<RunRecord, 'usage' | 'liveUsage'>): RunRecord {
	return {
		id: 'run-000000000001',
		workflow: 'develop',
		trigger: { kind: 'user', id: 'develop' },
		app: {
			version: '0123456789ab',
			entry: 'main.mjs',
			sandbox: { image: 'node:26-slim', cpus: 1, memoryMb: 512 },
			tools: [],
			registries: [],
			providers: [],
		},
		status,
		cursor: 0,
		pending: [],
		...usage,
		createdAt: at,
		updatedAt: at,
	}
}

describe('formatRun', () => {
	test("shows a finished run's usage", () => {
		// Act
		const shown = formatRun(record('succeeded', { usage: used }))

		// Assert
		expect(shown).toMatch(new RegExp(`usage: +${model}: 1 requests`, 'u'))
		expect(shown).not.toContain('so far')
	})

	test('shows what a run that goes on used so far', () => {
		// Act
		const shown = formatRun(record('running', { liveUsage: used }))

		// Assert
		expect(shown).toMatch(new RegExp(`usage: +${model}: 1 requests`, 'u'))
		expect(shown).toContain('USD so far')
	})
})
