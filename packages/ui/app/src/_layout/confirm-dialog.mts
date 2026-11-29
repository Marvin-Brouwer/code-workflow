import { component } from '@rooted/components'
import { createComponent } from '@rooted/components/elements'

/** What the dialog asks. */
export interface Question {
	/** The question, with what saying yes does. */
	readonly message: string
	/** The label of the button that says yes, such as the action's own name. */
	readonly confirmLabel: string
}

/** What the dialog asks, and where its answer goes. */
interface ConfirmDialogOptions extends Question {
	/** Hears the answer: `true` for yes, `false` for Cancel, Escape, or the dialog leaving the page. */
	readonly answer: (isConfirmed: boolean) => void
}

/** A modal question with Cancel and a yes button, open as soon as it's on the page. */
const ConfirmDialog = component<ConfirmDialogOptions>({
	name: 'confirm-dialog',
	onMount({ append, element, options, signal }) {
		let isConfirmed = false
		const dialog = element('dialog', {
			on: {
				// Also on Escape, which closes it without a button.
				close() {
					options.answer(isConfirmed)
				},
			},
			children: [
				element('p', {
					textContent: options.message,
				}),
				element('form', {
					method: 'dialog',
					children: [
						element('button', {
							textContent: 'Cancel',
						}),
						element('button', {
							textContent: options.confirmLabel,
							on: {
								click() {
									isConfirmed = true
								},
							},
						}),
					],
				}),
			],
		})
		append(dialog)
		// Taking an open dialog off the page doesn't close it: that's a no too.
		signal.addEventListener(
			'abort',
			() => {
				options.answer(false)
			},
			{ once: true },
		)
		dialog.showModal()
	},
})

/**
 * Asks `question` in a modal dialog put in `place`, and answers whether the person said yes once
 * it closes, taking it off the page again. `place` must be one the page doesn't redraw, as the
 * dialog leaving it answers no. Aborting `abortSignal` answers no and takes the dialog away.
 *
 * ```ts
 * const isConfirmed = await confirmed(dialogs, {
 * 	message: 'This run started on another build. Continue on it?',
 * 	confirmLabel: 'Continue',
 * }, abortSignal)
 * if (isConfirmed) await continueRun()
 * ```
 */
export async function confirmed(place: HTMLElement, question: Question, abortSignal: AbortSignal): Promise<boolean> {
	if (abortSignal.aborted) return false
	// The first answer counts: a dialog that closes and then leaves the page answers twice.
	const { promise, resolve } = Promise.withResolvers<boolean>()
	const dialog = createComponent(ConfirmDialog, {
		...question,
		answer: resolve,
	})
	const aborted = () => {
		resolve(false)
	}
	abortSignal.addEventListener('abort', aborted, { once: true })
	place.append(dialog)
	try {
		return await promise
	} finally {
		abortSignal.removeEventListener('abort', aborted)
		dialog.remove()
	}
}
