# Releasing

Every package in `packages/` is published to npm under `@mesh-flow`, each with its own version.
Examples, POCs and the root stay private. The plan behind this is
[docs/plans/npm-releases.md](docs/plans/npm-releases.md).

| Branch | Workflow | Publishes to |
|---|---|---|
| `main` | release | `alpha` dist-tag, as `1.0.0-alpha.N` |
| any, run by hand with `preview` | release | `preview` dist-tag, as `0.0.0-preview.<run>.<attempt>` |
| `main`, run by hand | first publish | `alpha` dist-tag, packages that aren't on npm yet |

An app installs on the tag: `pnpm add @mesh-flow/core@alpha`. npm sets `latest` too on a package's
first publish, so `latest` stays at `1.0.0-alpha.0` until the first stable release moves it.

Don't run a preview of a branch that adds a package until that package's first publish is done: a
preview publishes every package, and one without a trusted publisher fails.

## How a release happens

The repository squash-merges, so a pull request's title is the commit on `main`, and it has to be
a conventional commit. Every commit on the branch has to be one too: the husky `commit-msg` hook
checks them locally, and the `pr validate` workflow checks the title and the commits, with
`commitlint.config.mts`. Its bump level, in the job summary, shows what the commits would release;
keep the title at least at that level.

While on alpha, every release is the next `1.0.0-alpha.N`, whatever the type, and breaking changes
need no migration or compatibility code. The types decide whether there is a release at all, and
after 1.0.0 how big it is:

| Title | Release after 1.0.0 |
|---|---|
| `feat: …` | minor |
| `fix: …`, `perf: …`, `revert: …` | patch |
| `feat!: …`, or `BREAKING CHANGE:` in the body | major |
| `docs:`, `chore:`, `test:`, `ci:` | none |

Other types (`build`, `refactor`, `style`) fail the title check.

On every push to `main`, multi-semantic-release looks at each package's commits since its last
release, by the files they touch. A package with a releasable commit gets a version, a git tag
(`@mesh-flow/core@1.0.0-alpha.3`), a GitHub release with notes, and an npm publish.

A release also releases every package that depends on the released one, devDependencies
included, so their ranges take the new version. A fix to a leaf package, such as a connector,
ships alone. A fix to `@mesh-flow/duration`, which nearly everything depends on, re-releases
nearly everything. Sibling ranges publish as caret ranges (`--deps.prefix=^`), so an app keeps one
copy of each package.

### Publish with pnpm, never npm

The release publishes with `pnpm publish`, run by `@semantic-release/exec`.
`@semantic-release/npm` only sets the version. pnpm applies `publishConfig`, which points the
engine's `bin` at `dist/cli.mjs` instead of the workspace's `.mts` stub. Then it hands the tarball
to `npm publish`, so OIDC and provenance work as usual.

A package published with `npm publish` by hand ships a `mesh-flow` command that doesn't run.
`pnpm test:install` checks the packages the way pnpm packs them: it installs them in an app
outside the workspace and builds it.

### The `latest` branch

semantic-release wants at least one branch that isn't a prerelease. The `latest` branch is that
branch: it exists only to pass that check, and nothing is pushed to it. Create it once, from
`main`:

```sh
git push origin main:refs/heads/latest
```

### The semantic-release patch

`patches/semantic-release@25.patch` is the same patch rooted uses. Squash-merging on a prerelease
branch orphans the commits that git notes point at. semantic-release can then work out a version
it already released, and fail when it creates the tag. The patch skips a tag that already exists.

It is keyed to `semantic-release@^25.0.9`, so a new major fails the install on purpose: check
whether it's still needed before moving the range. multi-semantic-release reads semantic-release's
internals, which semantic-release 26 no longer has, so `pnpm-workspace.yaml` overrides its
semantic-release to ours.

## First publish of all packages

Once, before the first release. Merge nothing that releases (`feat`, `fix`, `perf`, `revert`) until
the last step is done: a release reaches packages without a trusted publisher and fails for them
(see [A failed release](#a-failed-release)).

1. Create the [`latest` branch](#the-latest-branch).
2. In the repository's settings, set the default squash merge message to "pull request title" or
   "pull request title and commit details". The release reads the type from the title only, but a
   `BREAKING CHANGE:` footer in a branch commit's message makes the squash a breaking change too.
3. Do steps 3 to 7 of [Adding a package](#adding-a-package) with `./packages/*` as the filter.

## Adding a package

Trusted publishing is set per package on npmjs.com, and only on a package that exists. So a new
package is published once with a token, then switched to OIDC. You need to be an owner of the
`mesh-flow` npm organization and an admin of this repository.

1. Scaffold it like the others: `src/_module/<name>.mts`, `exports` with `source`/`types`/`import`,
   `files: ["dist", "README.md"]`, `publishConfig` with the registry, public access and provenance,
   version `1.0.0-alpha.0`, siblings as `workspace:^`. `pnpm lint` checks the manifest.
2. Merge it on its own, with a `chore:` title. It has no trusted publisher yet, so a release of it
   would fail, and a `chore:` merge releases nothing. Do steps 3 to 7 right after: until they are
   done, merge nothing that releases. A release of a package it depends on, such as
   `@mesh-flow/core`, releases it too, and that fails. Make other packages depend on it in a later
   pull request.
3. On npmjs.com: Access Tokens > Generate New Token > Granular Access Token. Read and write, for
   the `@mesh-flow` scope (the package doesn't exist yet, so it can't be picked), expiry 7 days.
4. Actions > first publish > Run workflow, on `main`, with the package's name as the filter (or
   `./packages/*` for all; pnpm skips what is already on npm) and the token as `npm_token`. The
   workflow masks the token before any step can print it. Besides publishing, it tags the
   published versions as released, so the next release builds on them.
5. Check it landed: `npm view @mesh-flow/<name> dist-tags` shows `alpha: 1.0.0-alpha.0`.
6. On `https://www.npmjs.com/package/@mesh-flow/<name>/access`, add a trusted publisher: GitHub
   Actions, owner `mesh-flow-org`, repository `mesh-flow`, workflow `release.yml`, no environment.
7. Delete the token on npmjs.com: Access Tokens > the token > Delete.

From then on the release workflow publishes the package over OIDC.

## A failed release

semantic-release pushes a package's tag before it publishes it, and packages publish one by one.
When a publish fails (no trusted publisher, npm down), that package has a tag for a version npm
doesn't have. The packages that depend on it did publish, with a range on that version. The next
release takes the tagged package as released and doesn't try it again.

1. Fix the cause, such as a missing trusted publisher.
2. For each tag whose version isn't on npm (`npm view <name>@<version> version` says E404), delete
   the tag and its note on origin:

   ```sh
   git push origin --delete '@mesh-flow/<name>@<version>' 'refs/notes/semantic-release-@mesh-flow/<name>@<version>'
   ```

3. Run the release workflow again (Actions > release > Run workflow, on `main`). It releases those
   packages again, and the packages that depend on them, so their ranges point at published
   versions.

## First stable release

1. In `.releaserc.json`, make `main` a release branch and drop `latest`:
   `"branches": ["main"]`. Delete the `latest` branch.
2. Remove the patch (`pnpm patch-remove "semantic-release@^25.0.9"`) and its entry in
   `pnpm-workspace.yaml`.
3. Deprecate the alphas: `npm deprecate "@mesh-flow/<name>@<1.0.0" "Use a stable release"`.
4. From then on, a breaking change is a major: deprecate first, and remove in the next major.
