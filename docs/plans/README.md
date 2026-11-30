# Plans

Two POCs settle open questions 1 and 2 of [`../design.md`](../design.md#open-questions) before
any MVP code gets written. Each one gets a yes/no outcome against criteria fixed in advance,
recorded in its README.

| Plan | Question | Runs where |
|---|---|---|
| [poc-loop-typing.md](poc-loop-typing.md) | Can `loop` infer its result type from the interpolated exits? | anywhere (`tsc` only) |
| [poc-e2b-pause.md](poc-e2b-pause.md) | Does self-hosted E2B pause keep memory and processes? Same criteria for [microsandbox](../../pocs/microsandbox-pause/README.md) and [gVisor](../../pocs/gvisor-pause/README.md). | `/dev/kvm` (E2B, microsandbox); any Linux (gVisor) |

The build plan for the MVP (roadmap step 2), after the POCs:

- [mvp-build.md](mvp-build.md): the first `@mesh-flow` packages in build order, and the rules every
  package follows (abort signals, shutdown, conventions).

Decided designs:

- [gateway-tool-calls.md](gateway-tool-calls.md): credentialed tools run on the host, called from
  the sandbox over one channel with an endpoint and token per loop.
- [aws-codeartifact.md](aws-codeartifact.md): AWS sign-in on the host with the user in the loop,
  `checkSession`, and CodeArtifact restores in the sandbox through a read-only package proxy.
- [ui.md](ui.md): the UI, settings wizard and credential store, with a simple run view.

Proposed:

- [npm-releases.md](npm-releases.md): publishing `@mesh-flow/*` to npm with independent versions,
  semantic-release and trusted publishing.

## POC pattern

The POCs follow the earlier prototype's pattern: a pnpm workspace, one `@pocs/<name>` project
per POC under `pocs/`, a root script `poc:<name>`, and a README per POC with the question, how to
run it, Findings and an outcome line (✅ adopted / ❌ not adopted).

```text
code-workflow/
  CLAUDE.md, docs/design.md, docs/decisions.md   from the starter
  examples/big-repo/, packages/*                 the reference workflow and its packages; workspace members since MVP step 7
  pocs/
    loop-typing/                                 @pocs/loop-typing
    e2b-pause/                                   @pocs/e2b-pause
  package.json                                   private; poc:* scripts, lint, typecheck
  pnpm-workspace.yaml                            pocs/*, packages/*, examples/*
  tsconfig.base.json                             strict, NodeNext, noUncheckedIndexedAccess, exactOptionalPropertyTypes
  .oxlintrc.json                                 oxlint, type-aware (oxlint-tsgolint)
```

- oxlint runs at the root over every POC. `pnpm lint` and `pnpm typecheck` both have to pass
  before a PR goes up.
- Node 26, pnpm 10.

## Delivery

1. **PR 1: scaffold plus loop typing.** The workspace, ESLint, the docs and sketches from the
   starter, and `pocs/loop-typing` with its findings filled in.
2. **PR 2: E2B pause.** `pocs/e2b-pause` with the host script and stub, step 0 researched,
   Findings left open until it has run on a machine with `/dev/kvm`.
