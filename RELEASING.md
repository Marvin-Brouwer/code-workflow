# Releasing

Every package in `packages/` is published to npm under `@mesh-flow`, each with its own version.
Examples, POCs and the root stay private. The plan behind this is
[docs/plans/npm-releases.md](docs/plans/npm-releases.md).

| Branch | Workflow | Publishes to |
|---|---|---|
| `main` | release | `alpha` dist-tag, as `1.0.0-alpha.N` |
| any, run by hand with `preview` | release | `preview` dist-tag, as `<version>.preview.<run>` |
| any, run by hand | first publish | `alpha` dist-tag, packages that aren't on npm yet |

`latest` isn't moved while on alpha, so installs say `@alpha`.

## How a release happens

The repository squash-merges, so a pull request's title is the commit on `main`, and it has to be
a conventional commit (the `pr title` workflow checks it):

| Title | Release |
|---|---|
| `feat: …` | minor |
| `fix: …`, `perf: …` | patch |
| `feat!: …`, or `BREAKING CHANGE:` in the body | major |
| `docs:`, `chore:`, `test:`, `ci:`, `revert:` | none |

While on alpha every release is the next `1.0.0-alpha.N` whatever the type, and breaking changes
need no migration or compatibility code.

On every push to `main`, multi-semantic-release looks at each package's commits since its last
release, by the files they touch. A package with a releasable commit gets a version, a git tag
(`@mesh-flow/core@1.0.0-alpha.3`), a GitHub release with notes, and an npm publish. A package
whose dependency released gets a release too, so its range takes the new version.

### Publish with pnpm, never npm

The release publishes with `pnpm publish` (`@semantic-release/exec`), not with
`@semantic-release/npm`, which only sets the version here. pnpm applies `publishConfig`, which
turns the engine's `bin` from the workspace's `.mts` stub into `dist/cli.mjs`, then hands the
tarball to `npm publish`, so OIDC and provenance work as usual. A package published with
`npm publish` by hand ships a `mesh-flow` command that doesn't run.

`pnpm test:install` checks the packages the way pnpm packs them: it installs them in an app
outside the workspace and builds it.

### The `latest` branch

semantic-release wants at least one branch that isn't a prerelease. `latest` is that branch: it
exists only to pass that check, and nothing is pushed to it. It is created once, from `main`:

```sh
git push origin main:refs/heads/latest
```

### The semantic-release patch

`patches/semantic-release@25.patch` (the same one rooted uses) skips creating a tag that already
exists. Squash-merging on a prerelease branch orphans the commits git notes point at, after which
semantic-release can work out a version it already released and fail on its tag. It is keyed to
`semantic-release@^25.0.8`, so a new major fails the install on purpose: check whether it's still
needed before moving the range. multi-semantic-release reads semantic-release's internals, which
26 no longer has, so `pnpm-workspace.yaml` overrides its semantic-release to ours.

## Adding a package

Trusted publishing is set per package on npmjs.com, and only on a package that exists. So a new
package is published once with a token, then switched to OIDC.

1. Scaffold it like the others: `src/_module/<name>.mts`, `exports` with `source`/`types`/`import`,
   `files: ["dist", "README.md"]`, `publishConfig` with the registry, public access and provenance,
   version `1.0.0-alpha.0`, siblings as `workspace:^`. `pnpm lint` checks the manifest.
2. On npmjs.com, Access Tokens, generate a granular access token with read and write on the
   `@mesh-flow` scope, and a short expiry.
3. Add it to the repository as the secret `NPM_FIRST_PUBLISH_TOKEN` (Settings, Secrets and
   variables, Actions). A secret rather than a workflow input: inputs show in the run's details,
   and this repository is public.
4. Actions, first publish, Run workflow, from the branch that has the package, with its name as the
   filter (or `./packages/*` for all; pnpm skips what is already on npm).
5. On `https://www.npmjs.com/package/@mesh-flow/<name>/access`, add a trusted publisher: GitHub
   Actions, owner `mesh-flow-org`, repository `mesh-flow`, workflow `release.yml`, no environment.
6. Delete the secret and the token.

From then on the release workflow publishes the package over OIDC.

## First stable release

1. In `.releaserc.json`, make `main` a release branch and drop `latest`:
   `"branches": ["main"]`. Delete the `latest` branch.
2. Remove the patch (`pnpm patch-remove "semantic-release@^25.0.8"`) and its entry in
   `pnpm-workspace.yaml`.
3. Deprecate the alphas: `npm deprecate "@mesh-flow/<name>@<1.0.0" "Use a stable release"`.
4. From then on, breaking changes are majors and need what backwards compatibility asks for.
