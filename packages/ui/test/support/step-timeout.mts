import { duration } from '../../../duration/src/_module/duration.mts'

/** How long one step of a test may take: a browser action, or an `expect.poll`. */
export const stepTimeout = duration.of('10s')
