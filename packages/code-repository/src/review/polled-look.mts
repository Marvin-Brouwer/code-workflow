import { poll, wait } from '@mesh-flow/core'
import { patientLook, type PatientLookOptions } from './patient-look.mts'

/** The looks and waits of a watch on a code host, which the run view shows as one waiting bar. */
export interface PolledLook {
	/** Looks in a `poll` for the watch's description, tried again through an outage as `patientLook` does. */
	readonly look: <Result>(attempt: () => Promise<Result>) => Promise<Result>
	/** Waits `every` before the next look, in a `poll` for the watch's description. */
	readonly pause: () => Promise<void>
	/** Tries a write again through an outage as `look` does, outside any poll, so it shows as it happens. */
	readonly retry: <Result>(attempt: () => Promise<Result>) => Promise<Result>
}

/**
 * The looks and waits of a watch titled `description`: reads and the waits between them are
 * `poll`s for it, and every call is tried again through an outage of the code host, as
 * `patientLook` does with `options`.
 *
 * ```ts
 * const { look, pause } = polledLook('review of owner/name#12', { every, toleratedOutage })
 * for (;;) {
 * 	const current = await look(() => watch.read())
 * 	if (current.state === 'closed') return current
 * 	await pause()
 * }
 * ```
 */
export function polledLook(description: string, options: PatientLookOptions): PolledLook {
	const retry = patientLook(options)
	return {
		look: (attempt) => poll(description, () => retry(attempt)),
		pause: () => poll(description, () => wait(options.every)),
		retry,
	}
}
