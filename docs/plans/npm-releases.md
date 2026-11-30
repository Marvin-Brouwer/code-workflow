# Plan: npm releases

Status: agreed 2026-11-30. The repository moved to `mesh-flow-org/mesh-flow`.

The setup follows [rooted](https://github.com/rooted-org/rooted), a web components monorepo by the
same maintainer that already publishes to npm this way. Where this plan differs from it, it says so.

## Goal

An app outside this repository installs `@mesh-flow/*` from npm and runs the same way the
examples do here: `mesh-flow build`, `deploy`, `dev`, `serve`, `ui`. The first user is a private
big-repo app with data that can't live in this public repository.

Done when: a fresh repository that depends only on published packages builds, deploys and
completes a run, and a fix to a leaf package, such as a connector, ships as a release of that
package alone.

## Decisions

- **Public npm, scope `@mesh-flow`.** Every `packages/*` publishes. Examples, POCs and the root
  stay private. `publishConfig` already says public, provenance, `registry.npmjs.org`.
- **Independent versions.** Each package has its own version and its own release. Internal
  dependencies are `workspace:^`, so they publish as caret ranges and npm dedupes them. A fix to
  `@mesh-flow/gitlab` is a gitlab release, not a full suite update.
- **multi-semantic-release, as in rooted.** It runs on pushes to `main` and reads conventional
  commits: `feat` is a minor, `fix`, `perf` and `revert` a patch, `!` or `BREAKING CHANGE` a major,
  and `docs`, `chore`, `test` and `ci` release nothing. Each package releases from the commits that
  touch its files. A release of a dependency also releases the packages that depend on it,
  devDependencies included, with caret ranges (`--deps.prefix=^`; the default is an exact version).
- **Trusted publishing (OIDC).** No npm token stays in the repository. A trusted publisher can only
  be set on a package that exists, so each package is published once with a short-lived granular
  token, through a first publish workflow.
- **Alpha prereleases until the first stable release.** semantic-release has no 0.x mode: a
  breaking change goes to the next major. So `main` publishes `1.0.0-alpha.N`, with a `latest`
  placeholder branch for semantic-release's branch check. No migrations or compatibility code until
  the first stable release.
- **Alphas go on the `latest` dist-tag.** pnpm and npm pick the `latest` version whenever it fits a
  range, so a `latest` left at the first publish would hold every `^1.0.0-alpha.0` there. Rooted
  publishes its prereleases on their own dist-tag; here they are the only line, so they are
  `latest`, and an app installs without a tag.
- **On alpha, an app updates all `@mesh-flow/*` together.** A caret range on an alpha
  (`^1.0.0-alpha.3`) accepts every later alpha, and alphas may break each other. So an older
  package can end up next to a newer sibling it doesn't work with.

## What changes

### 1. The move

Done: the repository is `mesh-flow-org/mesh-flow`. One commit updates `repository.url`,
`homepage` and `bugs` in every package, and every link to the old repository. Trusted publishers
use owner `mesh-flow-org`, repository `mesh-flow`.

### 2. Package manifests

- Internal dependencies `workspace:*` become `workspace:^`.
- Version `1.0.0-alpha.0` on every package. semantic-release takes over after the first publish.
- `engines.node` `>=26`, `homepage`, `bugs` and `sideEffects` were already there.
- The `source` condition stays in the published manifest, as in rooted. It points at `src`, which
  isn't published, but only resolvers that opt in read it.

The engine's bin is the one field that needs care. In the workspace it is a `.mts` stub, so pnpm
can link it before the engine is built. The published bin has to be `dist/cli.mjs`, because Node
doesn't strip types under `node_modules`. `publishConfig.bin` says so, but only pnpm reads it.

- `npm publish` ignores `publishConfig.bin`, so the published bin would be the stub.
- Pointing the bin at `dist/cli.mjs` breaks a fresh clone: pnpm doesn't link a bin whose file
  doesn't exist yet.
- So the release runs `pnpm publish` through `@semantic-release/exec`, and `@semantic-release/npm`
  only sets the version (`npmPublish: false`).
- pnpm packs with `publishConfig` applied, then hands the tarball to `npm publish`. OIDC and
  provenance still come from npm 11.

`workspace:` ranges need nothing extra: multi-semantic-release rewrites them itself, as caret
ranges with `--deps.prefix=^`.

### 3. A package check in lint

`scripts/check-packages.mts`, like rooted's `check-packages.mjs`, runs as part of `pnpm lint`. Its
header lists what it checks: the publish settings, the repository, `files` covering what the
manifest points at, and siblings as `workspace:^`.

### 4. Workflows

As in rooted, on Node 26 (npm 11, so OIDC works without switching Node versions):

- `pr-title.yml`: the PR title is a conventional commit (commitlint). The repository squash-merges,
  so the PR title is the commit semantic-release reads. GitHub's squash default is set to "pull
  request title".
- `release.yml`: on push to `main`, build, then `multi-semantic-release --ignore-private-packages`
  with `id-token: write`. Tags per package (`@mesh-flow/core@1.0.0-alpha.3`) and GitHub releases
  with generated notes. Run by hand with `preview`, it publishes the branch on a `preview`
  dist-tag instead. Rooted does that from `pack.yml`, but a package's trusted publisher names one
  workflow file, so here it has to be this one.
- `first-publish.yml`: workflow dispatch with a pnpm filter. It publishes what isn't on npm yet,
  with provenance. The token is a short-lived repository secret, not an input as in rooted, because
  inputs show in a public repository's run details. It runs only on `main`, where it also tags what
  it published (`<name>@<version>` plus semantic-release's git note): tags on a branch's commits
  would be lost in the squash merge, and multi-semantic-release refuses to release a package whose
  dependency it sees as never released.
- No `pack.yml`: the install test packs on every PR already.

### 5. An install test outside the workspace

`pnpm test:install`, in the engine workflow on Linux and Windows. It packs every package with
pnpm, as the release does, and installs all of them in a copy of `examples/big-repo` outside the
workspace. There it:

- checks that no packed manifest has a `workspace:` range left, and that every sibling range
  takes the sibling's version;
- typechecks the app against the published `.d.mts` files;
- runs `mesh-flow build`;
- imports every entry point of every package, `host` and `hooks` included;
- checks that the UI's built app is in its package.

That catches what the workspace hides: files `files` doesn't publish, the bin, dependencies that
only resolve because the workspace hoists them, and types that need a devDependency.

### 6. Docs

- `RELEASING.md` at the root: the branches and dist-tags, adding a package (first publish, then
  the trusted publisher on npmjs.com: owner, repository, `release.yml`), and the steps to the first
  stable release.
- Engine README, "Install it in your app": install the engine and the packages the app uses on
  `latest`, `koffi` in `allowBuilds` (pnpm 10 blocks install scripts), and `@mesh-flow/*` in
  `minimumReleaseAgeExclude` when the app sets `minimumReleaseAge`, or fresh releases are held back
  for a day.
- CLAUDE.md: PR titles are conventional commits.

## Delivery

As a stack:

1. Manifests, the package check, the install test, and the engine README section (steps 1 to 3,
   5, and the README part of 6). No publishing yet.
2. Workflows, `RELEASING.md` and CLAUDE.md (steps 4 and the rest of 6).
3. Marvin follows RELEASING.md's "First publish of all packages". The next `feat` or `fix` on
   `main` after that is the first OIDC release.

Then the private big-repo app moves to its own repository and installs from npm.
