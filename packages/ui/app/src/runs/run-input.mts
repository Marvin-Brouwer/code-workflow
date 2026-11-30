import { choice, component } from '@rooted/components'
import { read } from '../_shared/api.mts'
import { RunInputAnswer } from '../_shared/runs.mts'
import styles from './run.css'

/** Which run's input to show. */
interface RunInputOptions {
	/** The id of the run whose input is shown. */
	readonly run: string
}

/** What a run was started with, as the trigger gave it: a form's values or a webhook's payload. */
export const RunInput = component<RunInputOptions>({
	name: 'run-input',
	styles,
	async onMount({ append, element, options, signal }) {
		const answer = await read(`/engine/runs/${encodeURIComponent(options.run)}/input`, RunInputAnswer, signal)
		if (signal.aborted) return
		if (!answer.ok) {
			append(
				element('p', {
					role: 'alert',
					textContent: answer.error,
				}),
			)
			return
		}
		const { input } = answer.value
		append(
			element('h2', {
				textContent: 'Input',
			}),
			element('pre', {
				classes: styles.input,
				textContent: choice(input === undefined, 'No input.', JSON.stringify(input, undefined, '\t')),
			}),
		)
	},
})
