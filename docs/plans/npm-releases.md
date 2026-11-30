# Plan: npm releases

Status: agreed 2026-11-30. The repository moved to `mesh-flow-org/mesh-flow`.

## Goal

An app outside this repository installs `@mesh-flow/*` from npm and runs the same way the
examples do here: `mesh-flow build`, `deploy`, `dev`, `serve`, `ui`. The first user is a private
big-repo app with data that can't live in this public repository.

Done when: a fresh repository that depends only on published packages builds, deploys and
completes a run, and a fix to one package ships as a release of that package alone.

## Decisions

- **Public npm, scope `@mesh-flow`.** Every `packages/*` publishes. Examples, POCs and the root
  stay private. `publishConfig` already says public, provenance, `registry.npmjs.org`.
- **Independent versions.** Each package has its own version and its own release. Internal
  dependencies are `workspace:^`, so they publish as caret ranges and npm dedupes them. A fix to
  `@mesh-flow/gitlab` is a gitlab release, not a full suite update.
- **Release tooling like rooted:** `multi-semantic-release` on pushes to `main`, driven by
  conventional commits (`feat` minor, `fix`/`perf` patch, `!`/`BREAKING CHANGE` major; `docs`,
  `chore`, `test`, `ci` release nothing). Each package releases from the commits that touch its
  files, and a release of a dependency bumps the packages that depend on it.
- **Trusted publishing (OIDC).** No npm token stored in the repository. Because a trusted publisher
  can only be set on a package that already exists, the first publish of each package goes through a
  First Publish workflow with a one-time granular token, as in rooted.
- **Prerelease until the API settles.** `main` publishes `1.0.0-alpha.N` on the `alpha` dist-tag,
  with the `latest` placeholder branch rooted uses for semantic-release's branch check. Breaking
  changes don't need migrations while on alpha.

- **Alpha, not 0.x.** semantic-release has no 0.x mode: a breaking change goes to the next major.
  So `main` stays on `alpha` prereleases (with rooted's semantic-release patch for squash merges)
  until the first stable release.
- **No backwards compatibility while on alpha.** No migrations or compatibility code until the
  first stable release.

## What changes

### 1. The move

Done: the repository is `mesh-flow-org/mesh-flow`. One commit updates `repository.url`,
`homepage` and `bugs` in every package and the root README links. Trusted publishers use owner
`mesh-flow-org`, repository `mesh-flow`.

### 2. Package manifests

- Internal dependencies `workspace:*` become `workspace:^`.
- Version `1.0.0-alpha.0` on every package (semantic-release takes over after the first publish).
- `engines.node` `>=26`, `homepage`, `bugs`, `sideEffects` where true.
- The `source` condition stays in the repository (tsc and vitest resolve siblings to source with
  it) and is dropped from the published manifest, since `src` isn't in `files`. A consumer whose
  bundler sets `source` would otherwise resolve to missing files.
- The engine's bin: the workspace bin is the `.mts` stub; the published one must be
  `dist/cli.mjs` (Node won't strip types under `node_modules`). Today that relies on pnpm's
  `publishConfig.bin`.

`@semantic-release/npm` runs `npm publish`, which ignores `publishConfig.bin`, so the engine's
published bin would point at the `.mts` stub. (`workspace:` ranges are fine: multi-semantic-release
rewrites them, as in rooted.) Pointing the bin straight at `dist/cli.mjs` doesn't work: pnpm skips
linking a bin whose file doesn't exist yet at install, so a fresh clone has no `mesh-flow`. So the
release publishes with `pnpm publish` (`@semantic-release/npm` with `npmPublish: false` for the
version, `@semantic-release/exec` for the publish). pnpm packs with `publishConfig` applied, then
hands the tarball to `npm publish`, so OIDC and provenance come from npm 11 as before.

The `source` condition stays published, as in rooted: only resolvers that opt in read it.

### 3. A package check in lint

Like rooted's `check-packages.mjs`: every non-private package has the registry, `files` covers
every `exports` target except `source`, internal deps use `workspace:^`, and the
`repository.directory` matches the folder.

### 4. Workflows

Mirroring rooted, on Node 26 (npm 11, so OIDC works without switching Node versions):

- `pr-title.yml`: the PR title is a conventional commit (commitlint). The repository is squash
  only, so the PR title is the commit semantic-release reads. GitHub's squash default is set to
  "pull request title".
- `release.yml`: on push to `main`, build, then `multi-semantic-release --ignore-private-packages`
  with `id-token: write`. Tags per package (`@mesh-flow/core@1.0.0-alpha.3`) and GitHub releases
  with generated notes. Run by hand with `preview`, it publishes the branch on a `preview`
  dist-tag instead (rooted does that from `pack.yml`; here it has to be the same workflow file,
  because a package's trusted publisher names one workflow).
- `first-publish.yml`: workflow dispatch with a pnpm filter, publishes what isn't on npm yet on
  `alpha` with provenance. The token is a short-lived repository secret, not an input as in
  rooted: inputs show in a public repository's run details.
- No `pack.yml`: the install test packs on every PR already.

### 5. An install test outside the workspace

The check that matters for the goal: a CI job packs every package, copies `examples/big-repo` to a
temporary folder outside the workspace, installs from the tarballs, and runs `mesh-flow build`
there. This catches what the workspace hides: missing `files`, the bin, `source`, dependencies
only hoisted in the workspace, and the UI's built app not being in the tarball.

### 6. Docs

- `RELEASING.md` at the root: the branches and dist-tags, adding a package (first publish, then
  the trusted publisher on npmjs.com: owner, repository, `release.yml`), and the steps to the first
  stable release.
- Engine README, "Use in your own repository": install `@mesh-flow/engine` and the packages the app
  uses, `koffi` in `allowBuilds` (pnpm 10 blocks install scripts), and `@mesh-flow/*` in
  `minimumReleaseAgeExclude` when the app sets `minimumReleaseAge`, or fresh releases are held back
  for a day.
- CLAUDE.md: PR titles are conventional commits.

## Delivery

As a stack:

1. Manifests, the package check, the install test (steps 1 to 3 and 5). No publishing yet.
2. Workflows and `RELEASING.md` (steps 4 and 6).
3. Marvin runs First Publish for each package and adds the trusted publishers. The next `feat` or
   `fix` on `main` is the first OIDC release.

Then the private big-repo app moves to its own repository and installs from `alpha`.
