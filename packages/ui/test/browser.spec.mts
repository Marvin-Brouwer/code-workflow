import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { duration } from '@mesh-flow/duration'
import { chromium, type Browser, type Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest'
import { serveUiFrom } from '../src/_module/server.mts'
import { temporaryDirectory } from './support/served-ui.mts'
import {
	inputTokensPerRequest,
	standInEngine,
	standInModel,
	standInRunId,
	standInSchedule,
	type StandInEngine,
	type StandInOptions,
} from './support/stand-in-engine.mts'
import { stepTimeout } from './support/step-timeout.mts'

/** The page as `pnpm build` makes it: this test runs against the real one. */
const builtPage = fileURLToPath(new URL('../dist/app', import.meta.url))

/**
 * How long starting the browser may take: less than the 30 s `hookTimeout` in vitest.config.mts,
 * so a slow start fails as a launch error, not a hook timeout, and leaves no browser behind that
 * nobody closes.
 */
const launchTimeout = duration.of('25s')

/** Launches a browser: the one at `CHROMIUM_PATH`, or else the installed Chrome, as CI runners have. */
function openBrowser(): Promise<Browser> {
	const executablePath = process.env.CHROMIUM_PATH
	return chromium.launch({
		timeout: launchTimeout.to('ms'),
		...(executablePath === undefined ? { channel: 'chrome' } : { executablePath }),
	})
}

/**
 * The one browser these tests share; each test opens a context of its own in it. It starts before
 * them, not in the first one: on a busy CI runner starting it took a good part of that test's time.
 */
let browser: Browser | undefined

/** The built page, served against a stand-in engine, in a new browser page. */
async function openUi(options: StandInOptions = {}): Promise<{ page: Page; url: string; engine: StandInEngine }> {
	if (!existsSync(builtPage)) throw new Error('Build the page first: pnpm --filter @mesh-flow/ui build')
	const home = await temporaryDirectory()
	const engine = await standInEngine(home, options)
	const stopping = new AbortController()
	const served = await serveUiFrom(builtPage, { home, keychain: false, port: 0, abortSignal: stopping.signal })
	onTestFinished(async () => {
		stopping.abort()
		await served.closed
	})
	if (browser === undefined) throw new Error('openUi runs inside a test of "the page", after its beforeAll started the browser.')
	const context = await browser.newContext()
	onTestFinished(() => context.close())
	const page = await context.newPage()
	// Fail on the step that hangs, not on the test's own timeout.
	page.setDefaultTimeout(stepTimeout.to('ms'))
	return { page, url: served.url, engine }
}

/** As `follow-bottom.mts` has it: how close to the bottom counts as at the bottom. */
const bottomSlackPx = 48

/** Whether the page is scrolled to its bottom, as the run view follows it: run in the page. */
const atBottom = `window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - ${String(bottomSlackPx)}`

/**
 * Whether the page is scrolled down to its bottom, as opposed to fitting the window while it's
 * still being drawn, where a scroll to the top scrolls nothing: run in the page.
 */
const scrolledToBottom = `window.scrollY > 0 && ${atBottom}`

/** Scrolls the page to its top: run in the page. */
const scrollToTop = 'window.scrollTo(0, 0)'

/** Scrolls the page to its bottom, as someone would by hand: run in the page. */
const scrollToBottom = 'window.scrollTo(0, document.documentElement.scrollHeight)'

describe.skipIf(process.platform === 'win32')('the page', () => {
	beforeAll(async () => {
		browser = await openBrowser()
	})
	afterAll(() => browser?.close())

	test('starts a run through the wizard, and answers its question as it comes in', async () => {
		// Arrange
		const { page, url } = await openUi()
		// Short, so the run's steps don't fit.
		await page.setViewportSize({ width: 1000, height: 300 })

		// Act
		await page.goto(url)
		await page.getByText('The app still needs 2 settings before a run can start.').waitFor()
		await page.getByRole('link', { name: 'New run' }).click()
		await page.getByRole('link', { name: 'fix-issue: starts fix-issue' }).click()
		await page.getByLabel('API key of anthropic').fill('sk-test')
		await page.getByRole('button', { name: 'Set key' }).click()
		await page.getByLabel('API key of anthropic').waitFor({ state: 'detached' })
		await page.getByLabel('Value').fill('ghp_test')
		await page.getByRole('button', { name: 'Set' }).click()
		await page.getByLabel('number').fill('63')
		const pinnedRepository = await page.locator('form p', { hasText: 'repository:' }).textContent()
		const repositoryFields = await page.getByLabel('repository').count()
		await page.getByRole('button', { name: 'Start' }).click()
		await page.getByText('Which die is wrong?').first().waitFor()
		const startedBar = await page.getByText('Collected issue octo/dice#63').isVisible()
		const shownMarkup = await page.locator('main').textContent()
		const madeElements = await page.locator('main script, main img').count()
		const ranScript = await page.evaluate(() => 'injected' in globalThis)
		// The input is read on its own, after the run shows.
		const shownInput = await page.locator('h2:text-is("Input") + pre').textContent()
		const liveUsage = await page.getByRole('row', { name: standInModel }).textContent()
		const liveHeading = await page.getByRole('heading', { name: 'Usage so far' }).count()
		// The steps don't fit, so the page has followed them down, to the question below them.
		await expect.poll(() => page.evaluate(atBottom)).toBe(true)
		const questionBox = await page.getByLabel('answer').boundingBox()
		const viewport = page.viewportSize()
		const questionInView =
			questionBox !== null && viewport !== null && questionBox.y >= 0 && questionBox.y + questionBox.height <= viewport.height
		await page.getByLabel('answer').fill('the red one')
		await page.getByRole('button', { name: 'Answer' }).click()

		// Assert
		expect(pinnedRepository).toBe('repository: octo/dice')
		expect(repositoryFields).toBe(0)
		expect(startedBar).toBe(true)
		expect(shownMarkup).toContain('<script>window.injected = true</script>')
		expect(shownMarkup).toContain('<img src=x onerror="window.injected = true">')
		expect(madeElements).toBe(0)
		expect(ranScript).toBe(false)
		expect(questionInView).toBe(true)
		await expect.poll(() => page.locator('dd').first().textContent()).toBe('succeeded')
		await expect.poll(() => page.getByRole('status').filter({ hasText: 'Live' }).count()).toBe(1)
		await expect.poll(() => page.getByRole('heading', { name: 'Usage', exact: true }).count()).toBe(1)
		expect(JSON.parse(shownInput ?? 'null')).toEqual({ issue: { repository: 'octo/dice', number: 63 } })
		expect(liveHeading).toBe(1)
		expect(liveUsage).toContain(String(inputTokensPerRequest))
		expect(await page.getByRole('row', { name: standInModel }).textContent()).toContain(String(2 * inputTokensPerRequest))
	})

	test('sets up what is missing, then hides the bar and shows the triggers', async () => {
		// Arrange
		const { page, url } = await openUi()

		// Act
		await page.goto(url)
		await page.getByRole('link', { name: 'Set them up' }).click()
		await page.getByLabel('API key of anthropic').fill('sk-test')
		await page.getByRole('button', { name: 'Set key' }).click()
		await page.getByLabel('API key of anthropic').waitFor({ state: 'detached' })
		await page.getByLabel('Value').fill('ghp_test')
		await page.getByRole('button', { name: 'Set' }).click()
		await page.getByText('Nothing is missing: every run can start.').waitFor()
		await page.getByRole('link', { name: 'Runs' }).click()
		await page.getByRole('link', { name: 'New run' }).waitFor()
		const barCount = await page.getByText('The app still needs').count()
		await page.getByRole('link', { name: 'Triggers' }).click()
		await page.getByText(standInSchedule).waitFor()
		const startLinks = await page.getByRole('link', { name: 'Start' }).count()
		const webhookDetail = await page.getByRole('row', { name: /issue-opened/ }).textContent()

		// Assert
		expect(barCount).toBe(0)
		expect(startLinks).toBe(2)
		expect(webhookDetail).toContain('No secret: set webhook/issue-opened under credentials')
	})

	test("lists the config's providers without a way to change them, and links each key to its credential", async () => {
		// Arrange
		const { page, url } = await openUi()

		// Act
		await page.goto(url)
		await page.goto(new URL('/settings/providers/', url).href)
		const proxyRow = await page.getByRole('row', { name: /proxy/ }).textContent()
		const formFields = await page.locator('main input').count()
		const disclosures = await page.locator('main summary').count()
		await page
			.getByRole('row', { name: /anthropic/ })
			.getByRole('link', { name: 'Set key' })
			.click()
		const keyField = page.getByLabel('Value of provider/anthropic')
		await keyField.waitFor()
		const focused = await page.locator('input:focus').getAttribute('aria-label')
		await keyField.fill('sk-test')
		await page.getByRole('button', { name: 'Set provider/anthropic' }).click()
		await page.getByRole('button', { name: 'Remove provider/anthropic' }).waitFor()
		const keyState = await page
			.getByRole('row', { name: /provider\/anthropic/ })
			.getByRole('cell')
			.nth(1)
			.textContent()
		await page.getByRole('link', { name: 'Providers' }).click()
		const replaceKey = page.getByRole('row', { name: /anthropic/ }).getByRole('link', { name: 'Replace key' })
		await replaceKey.waitFor()

		// Assert
		expect(proxyRow).toContain('https://llm-proxy.example.com/api/v1')
		expect(proxyRow).toContain('not set')
		expect(proxyRow).toContain('Listed once it has a key.')
		expect(formFields).toBe(0)
		expect(disclosures).toBe(0)
		expect(focused).toBe('Value of provider/anthropic')
		expect(keyState).toBe('set')
	})

	test('replaces and removes a credential from its row, without opening anything first', async () => {
		// Arrange
		const { page, url } = await openUi()

		// Act
		await page.goto(url)
		await page.goto(new URL('/settings/credentials/', url).href)
		await page.getByLabel('Name').fill('github/token')
		await page.getByLabel('Value', { exact: true }).fill('ghp_first')
		await page.getByRole('button', { name: 'Set', exact: true }).click()
		const newValue = page.getByLabel('Value of github/token')
		await newValue.fill('ghp_second')
		await page.getByRole('button', { name: 'Replace github/token' }).click()
		// The replaced value is taken once the field is emptied.
		await expect.poll(() => newValue.inputValue()).toBe('')
		const generateButtons = await page.getByRole('button', { name: 'Generate' }).count()
		const disclosures = await page.locator('table summary').count()
		await page.getByRole('button', { name: 'Remove github/token' }).click()
		await newValue.waitFor({ state: 'detached' })
		const shown = await page.locator('main table').textContent()

		// Assert
		expect(generateButtons).toBe(1)
		expect(disclosures).toBe(0)
		expect(shown).not.toContain('github/token')
		expect(shown).not.toContain('ghp_')
	})

	test('continues a restartable run and archives a stopped one from the runs list', async () => {
		// Arrange
		const { page, url } = await openUi({ runs: [{ status: 'restartable' }, { status: 'stopped' }] })
		const restartable = standInRunId(1)
		const stopped = standInRunId(2)
		const restartableRow = page.getByRole('row', { name: restartable })
		const stoppedRow = page.getByRole('row', { name: stopped })
		const continueButton = page.getByRole('button', { name: `Continue ${restartable}` })
		const archiveButton = page.getByRole('button', { name: `Archive ${stopped}` })
		const unarchiveButton = page.getByRole('button', { name: `Unarchive ${stopped}` })

		// Act
		await page.goto(url)
		await page.goto(new URL('/runs/', url).href)
		// The rows draw their buttons once the runs are read: read them after that.
		await continueButton.waitFor()
		await archiveButton.waitFor()
		const restartableButtons = await restartableRow.getByRole('button').allTextContents()
		const stoppedButtons = await stoppedRow.getByRole('button').allTextContents()
		await continueButton.click()
		await expect.poll(() => restartableRow.textContent()).toContain('starting')
		await archiveButton.click()
		await stoppedRow.waitFor({ state: 'detached' })
		await page.getByLabel('Show archived runs').check()
		await unarchiveButton.waitFor()
		const archivedRows = await page.locator('main tbody tr').allTextContents()
		await unarchiveButton.click()
		await page.getByText('No archived runs.').waitFor()

		// Assert
		expect(restartableButtons).toEqual(['Continue'])
		expect(stoppedButtons).toEqual(['Continue', 'Archive'])
		expect(archivedRows).toHaveLength(1)
		expect(archivedRows[0]).toContain(stopped)
	})

	test('asks before continuing a run on another build, and continues it only on yes', async () => {
		// Arrange
		const { page, url } = await openUi({ runs: [{ status: 'stopped', version: 'v0' }] })
		const run = standInRunId(1)
		const row = page.getByRole('row', { name: run })
		const continueButton = page.getByRole('button', { name: `Continue ${run}` })
		const dialog = page.getByRole('dialog')

		// Act
		await page.goto(url)
		await page.goto(new URL('/runs/', url).href)
		await continueButton.click()
		const question = await dialog.textContent()
		await dialog.getByRole('button', { name: 'Cancel' }).click()
		await dialog.waitFor({ state: 'detached' })
		await continueButton.click()
		await dialog.waitFor()
		await page.keyboard.press('Escape')
		await dialog.waitFor({ state: 'detached' })
		const afterNo = await row.textContent()
		await continueButton.click()
		await dialog.getByRole('button', { name: 'Continue' }).click()

		// Assert
		expect(question).toContain('build v0')
		expect(question).toContain('build v1 is deployed')
		expect(afterNo).toContain('stopped')
		await expect.poll(() => row.textContent()).toContain('starting')
	})

	test('keeps asking while the runs list redraws under the question', async () => {
		// Arrange
		const { page, url, engine } = await openUi({ runs: [{ status: 'stopped', version: 'v0' }, { status: 'stopped' }] })
		const asked = standInRunId(1)
		const other = standInRunId(2)
		const dialog = page.getByRole('dialog')

		// Act
		await page.goto(url)
		await page.goto(new URL('/runs/', url).href)
		await page.getByRole('button', { name: `Continue ${asked}` }).click()
		await dialog.waitFor()
		engine.setStatus(other, 'failed')
		await expect.poll(() => page.getByRole('row', { name: other }).textContent()).toContain('failed')
		const isStillAsking = await dialog.isVisible()
		await dialog.getByRole('button', { name: 'Continue' }).click()

		// Assert
		expect(isStillAsking).toBe(true)
		await expect.poll(() => page.getByRole('row', { name: asked }).textContent()).toContain('starting')
	})

	test("takes the question away when the run's page is left, and asks again on it", async () => {
		// Arrange
		const { page, url } = await openUi({ runs: [{ status: 'stopped', version: 'v0' }] })
		const run = standInRunId(1)
		const continueButton = page.getByRole('button', { name: 'Continue' })
		const dialog = page.getByRole('dialog')

		// Act
		await page.goto(url)
		await page.goto(new URL(`/runs/${run}/`, url).href)
		await continueButton.click()
		await dialog.waitFor()
		await page.goBack()
		await dialog.waitFor({ state: 'detached' })
		await page.goForward()
		await continueButton.click()
		await dialog.getByRole('button', { name: 'Continue' }).click()

		// Assert
		await expect.poll(() => page.getByRole('alert').first().textContent()).toBe('')
		await expect.poll(() => page.getByText('starting').count()).toBeGreaterThan(0)
	})

	test('shows a tail button once someone scrolls up, which follows the newest steps again', async () => {
		// Arrange
		const { page, url } = await openUi({ runs: [{ status: 'stopped' }] })
		const run = standInRunId(1)
		// Short, so the run page doesn't fit.
		await page.setViewportSize({ width: 1000, height: 200 })
		const tail = page.getByRole('button', { name: 'Tail' })

		// Act
		await page.goto(url)
		await page.goto(new URL(`/runs/${run}/`, url).href)
		await expect.poll(() => page.evaluate(scrolledToBottom)).toBe(true)
		const shownWhileFollowing = await tail.isVisible()
		await page.evaluate(scrollToTop)
		await tail.waitFor()
		await page.evaluate(scrollToBottom)
		await tail.waitFor({ state: 'hidden' })
		await page.evaluate(scrollToTop)
		await tail.waitFor()
		await tail.click()

		// Assert
		expect(shownWhileFollowing).toBe(false)
		await expect.poll(() => page.evaluate(atBottom)).toBe(true)
		await expect.poll(() => tail.isVisible()).toBe(false)
	})

	test("keeps what's typed in one row while another credential is set, and removes a provider's key back to not set", async () => {
		// Arrange
		const { page, url } = await openUi()

		// Act
		await page.goto(url)
		await page.goto(new URL('/settings/credentials/', url).href)
		const keyField = page.getByLabel('Value of provider/anthropic')
		await keyField.fill('sk-typing')
		await page.getByLabel('Name').fill('github/token')
		await page.getByLabel('Value', { exact: true }).fill('ghp_first')
		await page.getByRole('button', { name: 'Set', exact: true }).click()
		await page.getByRole('button', { name: 'Remove github/token' }).waitFor()
		const typed = await keyField.inputValue()
		await page.getByRole('button', { name: 'Set provider/anthropic' }).click()
		await page.getByRole('button', { name: 'Remove provider/anthropic' }).click()
		await page.getByRole('button', { name: 'Remove provider/anthropic' }).waitFor({ state: 'detached' })
		const keyState = await page
			.getByRole('row', { name: /provider\/anthropic/ })
			.getByRole('cell')
			.nth(1)
			.textContent()

		// Assert
		expect(typed).toBe('sk-typing')
		expect(keyState).toBe('not set')
	})
})
