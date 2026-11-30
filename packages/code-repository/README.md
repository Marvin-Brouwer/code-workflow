# `@mesh-flow/code-repository`

What the mesh-flow connectors of code hosts share, so `@mesh-flow/github` and `@mesh-flow/gitlab` work the same way: checkouts and pushes over git bundles, describing a branch, watching a review and sorting its comments, and on the host the clones, the replies to review items and signed posts.

Workflows don't use this package: they use a connector. It is for writing one.

## The sandbox half

A connector defines its git tools with `gitTools`, and checks a repository out with `checkoutRepository`, which clones on the host through the clone tool and reuses a checkout that is there already:

```ts
import { checkoutFolder, checkoutRepository, gitTools, type Checkout } from '@mesh-flow/code-repository'
import { hostToolStub, type ToolContext } from '@mesh-flow/core'
import { z } from 'zod'

declare const context: ToolContext

const ProjectPath = z.string().regex(/^[\w.-]+(\/[\w.-]+)+$/)
const terms = { name: 'GitLab', request: 'merge request', toolPrefix: 'gitlab' }
const { cloneRepository } = gitTools({ terms, repositoryTerm: 'project', repository: ProjectPath })

const repository: Checkout = await checkoutRepository(
	{
		repository: 'group/project',
		branch: 'fix-login',
		folder: checkoutFolder('group/project'),
		remote: 'gitlab:group/project',
		clone: hostToolStub(cloneRepository),
	},
	context,
)
```

`describeChange`, `triageItems` and `watchReview` hold the loops and the watch of a connector's `describe`, `triage` and `review`. The connector says how its code host is read and written; a `ReviewWatch` also carries a `description`, such as `review of owner/name#12`, which titles the run view's waiting bar while the watch looks and waits. `patientLook` retries a look through an outage of the code host, and `polledLook(description, { every, toleratedOutage })` puts the looks and the waits between them in `poll`s for the watch's bar, with `retry` for writes that stay outside it:

```ts
import {
	branchHeadTool,
	changeTextSchema,
	describeChange,
	type ChangeRequest,
	type ChangeRequestLayout,
	type Checkout,
	type DescribeChangeOptions,
	type DescribeCodeHost,
} from '@mesh-flow/code-repository'
import type { Agent } from '@mesh-flow/core'

interface MergeRequestReference {
	readonly repository: string
	readonly number: number
}

declare const layout: ChangeRequestLayout
declare function findOpenMergeRequest(repository: Checkout): Promise<ChangeRequest | undefined>
declare function mergeRequest(ref: MergeRequestReference): Promise<ChangeRequest>

const terms = { name: 'GitLab', request: 'merge request', toolPrefix: 'gitlab' }
const MergeRequestText = changeTextSchema({ maxTitleCharacters: 255, maxDescriptionCharacters: 1_048_576, terms })

const gitlabDescribe: DescribeCodeHost<Checkout, ChangeRequest, MergeRequestReference> = {
	terms,
	layout,
	text: MergeRequestText,
	sameRepository: (one, other) => one === other,
	findOpen: (repository) => findOpenMergeRequest(repository),
	read: (ref) => mergeRequest(ref),
	head: (repository, pushed) => branchHeadTool(terms, repository)({ pushed }),
}

export function describe(agent: Agent, repository: Checkout, options: DescribeChangeOptions<MergeRequestReference, never> = {}) {
	return describeChange(agent, repository, gitlabDescribe, options)
}
```

`untilCompleted(description, look, { every, appearWithin, toleratedOutage })` is the wait of a check such as `github.checksPass`: it looks at a commit's checks until they completed, and resolves to the ones that failed. `description`, such as `pipeline of <sha>`, is the title of the run view's waiting bar. `replyTool` makes a connector's `reply` tool, and `branchHeadTool` the tool that reads which commit a checkout's branch is at. `ReplyStage`, `defaultReplyStage`, `GoneReply`, `isGoneReply` and `UpdateSkip` are the schemas the connectors' reply and update tools share.

```ts
import { untilCompleted, type CommitChecks } from '@mesh-flow/code-repository'
import { check, duration } from '@mesh-flow/core'

declare function pipelineOf(sha: string): Promise<CommitChecks<{ readonly name: string }>>

const lookEvery = duration.of('10s')

const pipelinePasses = (sha: string) =>
	check('pipeline', async () => {
		const description = `pipeline of ${sha}`
		const failures = await untilCompleted(description, () => pipelineOf(sha), { every: lookEvery })
		return failures.map((failure) => ({ source: `pipeline: ${failure.name}`, message: 'failed' }))
	})
```

## The host half

`@mesh-flow/code-repository/host` has the bare clones that fetch and push with the credential and the host halves of the git tools, the footer every post is signed with, and the replies to review items. A connector sends its API requests through `retryingFetch` from `@mesh-flow/gateway`.

```ts
import type { GitTools } from '@mesh-flow/code-repository'
import { gitHostTools, gitRemote, signed } from '@mesh-flow/code-repository/host'
import type { HostToolContext } from '@mesh-flow/gateway'
import { basicAuthHeaderEnvironment } from '@mesh-flow/git'

declare const context: HostToolContext
/** The connector's git tools, as `gitTools` defined them. */
declare const gitlabGitTools: GitTools
declare function token(context: HostToolContext): Promise<string>

const remote = gitRemote({
	directory: '/var/lib/mesh-flow/gitlab',
	remoteUrl: (project) => `https://gitlab.example.com/${project}.git`,
	cloneSegments: (project) => project.split('/'),
	credentialEnvironment: async (context) => basicAuthHeaderEnvironment('oauth2', await token(context)),
})
const tools = gitHostTools(remote, gitlabGitTools)
const body = signed('Looks good.', context.runId, ['reply:note/12'])
```

`replyToItem` and `showItemsBeingRead` answer review items and show them as being read, through the connector's `ReviewComments`: where its code host keeps replies, and how it reacts and posts. A reply can start with a `header`, such as a quote of the item where the code host has no threads; `withHeader` puts it above the reply, and replies are compared without it (`withoutHeader`), so an item edited since doesn't make the same answer a new reply.

## Development

```sh
pnpm --filter @mesh-flow/code-repository typecheck
pnpm --filter @mesh-flow/code-repository test
pnpm --filter @mesh-flow/code-repository build
```

Tests run against local bare repositories and fake host tools, so they need no token and no network. They need `git` on the machine.
