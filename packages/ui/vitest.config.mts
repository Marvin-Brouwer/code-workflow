import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { duration } from '../duration/src/_module/duration.mts'
import { stepTimeout } from './test/support/step-timeout.mts'

const packagesDirectory = fileURLToPath(new URL('..', import.meta.url))

/** How long a test, or a hook, may take. */
const testTimeout = duration.of('30s')

export default defineConfig({
	resolve: {
		// Workspace packages resolve to their sources, so nothing has to be built first. Not through
		// the `source` condition: Pi's packages, under the gateway, declare it too without shipping
		// their sources.
		alias: [
			{ find: /^@mesh-flow\/([\w-]+)$/, replacement: `${packagesDirectory}$1/src/_module/$1.mts` },
			{ find: /^@mesh-flow\/([\w-]+)\/([\w-]+)$/, replacement: `${packagesDirectory}$1/src/_module/$2.mts` },
		],
	},
	test: {
		include: ['test/**/*.{test,spec}.mts'],
		testTimeout: testTimeout.to('ms'),
		hookTimeout: testTimeout.to('ms'),
		// As long as a browser test's steps may take, so a poll on a busy runner doesn't give up first.
		expect: { poll: { timeout: stepTimeout.to('ms') } },
	},
})
