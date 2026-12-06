# Publishing

How to release the `@xrayradar/*` packages to npm. Read it through once before a release: npm cannot take a version back, so a mistake is fixed by publishing the next version, not by redoing this one.

## How it works

- All packages share one version, set in the root `package.json` and copied to each package by `scripts/sync-version.mjs` (it runs automatically on `npm version`). The same script updates the SDK version strings sent with events.
- Publishing a **GitHub Release** with tag `vX.Y.Z` runs [`.github/workflows/publish.yml`](.github/workflows/publish.yml). It builds, tests, then runs `scripts/publish.mjs`, which publishes every package whose version is not on npm yet.
- The workflow logs in to npm with **Trusted Publishing** (OIDC), not a token. Each package lists this repository and workflow on npmjs.com, and npm attaches a provenance statement to each version.
- `scripts/publish.mjs` skips versions that are already on npm, and keeps going if one package fails. After a partial failure, fix the cause and re-run the workflow.
- It also refuses to publish if the release tag is not `v` + the root `package.json` version.

Published packages: `@xrayradar/core`, `@xrayradar/node`, `@xrayradar/browser`, `@xrayradar/react`, `@xrayradar/nextjs`, `@xrayradar/react-native`.

## Release steps

1. **Branch from `main`** and bump the version (patch, minor or major). This changes the packages' `package.json` files and SDK version strings without making a commit or tag:
   ```bash
   git checkout main && git pull
   git checkout -b release/X.Y.Z
   npm version patch --no-git-tag-version
   npm install   # updates package-lock.json
   ```
2. **Add the changelog entry** to `CHANGELOG.md` under `## [X.Y.Z] - YYYY-MM-DD`. Never add an `## [Unreleased]` section.
3. **Check locally:**
   ```bash
   npm run lint && npm run build && npm test
   node scripts/publish.mjs --dry-run
   ```
   The dry run should list every package as `publish  @xrayradar/...@X.Y.Z`.
4. **Open a pull request, wait for CI, and merge it.**
5. **Optional: dry run in CI.** In GitHub, open Actions → Publish → Run workflow on `main`, with "Dry run" ticked. This checks the build on CI without publishing anything.
6. **Create the release** on `main` with tag `vX.Y.Z`. Use the version's CHANGELOG section as the release notes:
   ```bash
   gh release create vX.Y.Z --target main --title "vX.Y.Z" --notes-file notes.md
   ```
7. **Watch the Publish run** (`gh run watch`). Each package prints `publish` or `skip`; with Trusted Publishing, npm also prints "Signed provenance statement".
8. **Check npm.** Ask the registry directly, since `npm view` can show a cached older version for a few minutes:
   ```bash
   npm view @xrayradar/core version --prefer-online
   npm view @xrayradar/react-native version dependencies --prefer-online
   ```
   A new version can be listed a few minutes before it can be installed. If `npm install` returns 404 right after a publish, wait and retry.

## If the publish fails partway

Some packages may be on npm and others not. Do not bump the version.

1. Read the failed step's log to find the cause (see Troubleshooting).
2. Fix it: on npmjs.com for a Trusted Publisher problem, or in a pull request for a code problem.
3. Re-run the failed workflow run (Re-run jobs). Versions already on npm are skipped.

If a fix needs a code change, the release tag would point at the old commit. Release the next patch version instead.

## Adding a new package

A Trusted Publisher can only be added to a package that already exists on npm, and the workflow has no token. So publish a new package's first version by hand:

1. Release as usual. The workflow publishes the existing packages and fails on the new one (`401` or `404`). That is expected.
2. From an up-to-date `main` at the release commit, publish the new package yourself; npm asks for your 2FA:
   ```bash
   npm login
   npm run build
   npm publish -w @xrayradar/<name> --access public
   ```
   npm first creates a `0.0.0-stage` placeholder version. The real version replaces it as `latest` within a few minutes, and can take a few more minutes before it installs.
3. On npmjs.com, open the package → Settings → Trusted Publisher → GitHub Actions:

   | Field | Value |
   |---|---|
   | Organization or user | `KingPegasus` |
   | Repository | `XrayRadar-JS-SDK` |
   | Workflow filename | `publish.yml` |
   | Environment name | (empty) |
   | Allow npm publish | ticked: the workflow runs `npm publish` |
   | Allow npm dist-tag | not ticked: the workflow never changes dist-tags |

4. **The new Trusted Publisher must be validated:** npm shows a deadline (about two days) by which the workflow must publish that package once. Release a patch version before the deadline. Otherwise the setting has to be added again before the next release.
5. Optional: under Publishing access, choose "Require two-factor authentication and disallow tokens".

## Tokens

Don't use npm tokens for publishing. npm is restricting tokens that bypass 2FA: they lose account and package management (from around August 2026) and direct publishing (expected around January 2027). The workflow does not read any token, and the repository should have no `NPM_TOKEN` secret.

## Troubleshooting

| Error in the Publish log | Cause and fix |
|---|---|
| `E401 Unauthorized … token is invalid` | npm could not use Trusted Publishing for this package, so it fell back to a token, and there is no valid one. Check the package's Trusted Publisher on npmjs.com (repository, `publish.yml`, "Allow npm publish"). For a new package, see "Adding a new package". Then re-run. |
| `E403 … cannot publish over the previously published versions` | That version is already on npm. `scripts/publish.mjs` skips these, so this means it was published while the run was going. Re-run. |
| `Release tag vA.B.C does not match package.json version X.Y.Z` | The release was created from the wrong commit or with the wrong tag. Delete the release and tag, then create them again on the commit with the bumped version. |
| `npm install` returns 404 right after a publish | The registry has not finished processing the version. Wait a few minutes. |

## What went wrong in 1.0.0

1.0.0 was the first release with `@xrayradar/react-native`. The five existing packages published through Trusted Publishing. The new package had no Trusted Publisher yet, so npm fell back to `NPM_TOKEN`, which was not valid. The run failed after the other five were published, and re-running would have stopped at the first already-published package. react-native 1.0.0 was then published by hand, its Trusted Publisher was added, and 1.0.1 validated it. That release also changed the workflow to skip published versions and stopped it reading a token.
