// A relative path, not @mesh-flow/duration: vitest.config.mts loads this before its aliases apply.
import { duration } from '../../../duration/src/_module/duration.mts'

/** How long one step of a test may take: a browser action, or an `expect.poll`. */
export const stepTimeout = duration.of('10s')
