import type { Answer } from '../_shared/api.mts'
import type { DeployedApp } from '../_shared/runs.mts'

/**
 * What to ask before continuing a run that started on build `runVersion`, given the deployed `app`
 * as read, or `undefined` when it can go ahead: a run continues on the build it started on, so
 * continuing one from another build than the deployed app runs that other code. A deployed app
 * that can't be read is asked about too.
 */
export function restartQuestion(runVersion: string, app: Answer<Pick<DeployedApp, 'version'> | undefined>): string | undefined {
	if (!app.ok)
		return `The deployed build can't be read (${app.error}). Continue runs the run's own build, ${runVersion}, whichever is deployed.`
	if (app.value === undefined || app.value.version === runVersion) return undefined
	return `This run started on build ${runVersion}, and build ${app.value.version} is deployed now. Continue runs the run's own build, not the deployed one.`
}
