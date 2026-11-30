# Plan: npm releases

Status: proposed 2026-11-30. Blocked on moving the repository to a GitHub organization.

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

## Open

1. **Organization name** for the repository. The owner is in every `repository.url`, in the
   provenance statement and in each trusted publisher, so it is settled before any publish.
2. **Alpha, or plain majors.** semantic-release has no 0.x mode: a breaking change goes to the
   next major. Either stay on `alpha` prereleases (above, needs rooted's semantic-release patch for
   squash merges), or release `1.0.0` right away and let breaking changes bump the major. My pick:
   alpha, because the API still changes weekly.
3. **Backwards compatibility.** The rule "no compatibility code, nothing is published" can stay
   while on alpha. It changes when the first stable release goes out.

## What changes

### 1. The move

Marvin moves `Marvin-Brouwer/code-workflow` to the organization. Then one commit updates
`repository.url`, `homepage` and `bugs` in every package and the root README links.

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

How the last two get into the tarball depends on who runs the publish. `@semantic-release/npm`
runs `npm publish`, which ignores `publishConfig.bin` and `publishConfig.exports` and doesn't
rewrite `workspace:` ranges. So the release publishes with `pnpm publish` instead
(`@semantic-release/npm` with `npmPublish: false` for the version bump, plus a publish step that
runs pnpm), which handles all three. To verify in the first PR: pnpm publishes over OIDC with
provenance. Fallback: a small prepack script that rewrites the manifest.

### 3. A package check in lint

Like rooted's `check-packages.mjs`: every non-private package has the registry, `files` covers
every `exports` target except `source`, internal deps use `workspace:^`, and the
`repository.directory` matches the folder.

### 4. Workflows

Mirroring rooted, on Node 26 (npm 11, so OIDC works without switching Node versions):

- `pr-validate.yml`: the PR title is a conventional commit (commitlint). The repository is squash
  only, so the PR title is the commit semantic-release reads. GitHub's squash default is set to
  "pull request title".
- `release.yml`: on push to `main`, build, then `multi-semantic-release --ignore-private-packages`
  with `id-token: write`. Tags per package (`@mesh-flow/core@1.0.0-alpha.3`) and GitHub releases
  with generated notes.
- `first-publish.yml`: workflow dispatch with a package path and a granular token, publishes on
  `alpha` with provenance.
- `pack.yml`: on PRs, packs every package as an artifact; on dispatch, can publish a `preview`
  dist-tag.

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

After the move, as a stack:

1. Manifests, the package check, the install test (steps 1 to 3 and 5). No publishing yet.
2. Workflows and `RELEASING.md` (steps 4 and 6).
3. Marvin runs First Publish for each package and adds the trusted publishers. The next `feat` or
   `fix` on `main` is the first OIDC release.

Then the private big-repo app moves to its own repository and installs from `alpha`.
