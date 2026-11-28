# Development and verification

See the [examples guide](https://github.com/xova-dev/matrix/blob/main/examples/README.md) for workspace setup and verification boundaries. `examples/basic` is the framework-free introduction; the [dual-Web/shared-Electron example](https://github.com/xova-dev/matrix/blob/main/examples/electron-web/README.md) exercises preparation, development dependencies, packaging and real application startup. After `pnpm install --frozen-lockfile` and `pnpm build`, run `pnpm example:basic` for the interactive introduction or `pnpm example:electron-web` to prepare the Electron workspace. `pnpm check:examples` checks both Matrix configurations. `pnpm test:electron-web` separately verifies the current tarball in a temporary, lockfile-pinned consumer outside the workspace.

CI runs read-only code and docs jobs in parallel on the same source SHA. Publish verifies the complete final tagged candidate through Xova Actions workflows. See the [test guide](https://github.com/xova-dev/matrix/blob/main/test/README.md#ci-environments) for the matrix, release checks and local integration fixtures.

Development dependencies use the pnpm catalog in `pnpm-workspace.yaml`. Published-package consumer versions and typecheck settings live in `scripts/compatibility-matrix.json`.

```bash
pnpm install
pnpm check
pnpm lint:fix
```

`pnpm lint:fix` formats JavaScript, TypeScript, and Markdown through ESLint. `pnpm check` runs lint, typecheck, tests, and the production build without starting example services.

`pnpm test:pack` verifies an installed tarball in isolated consumers. Full keeps all sampled hosts, electron-vite preparation and both Nuxt endpoints; Package verifies the exact publication tarball using one pinned consumer per host, one electron-vite combination and one Nuxt mixed SSR/Node endpoint, without repeating version/config matrices. It does not replace complete same-SHA compatibility checks; the old daily profile is retired. Platform reuses the host-free CLI and one real pinned Vite consumer, without isolated Nuxt or Electron consumers. Manually dispatch CI with `full` enabled to run the full suite on its three managed Linux/Windows combinations; this does not add macOS or real Electron app jobs. Supported ranges are declared in `package.json`; the [test guide](https://github.com/xova-dev/matrix/blob/main/test/README.md) defines coverage and profiles.

## Release preparation and delivery

Use native release-it on a clean, up-to-date `main` tracking `origin/main`. Commit any migration guidance first and preview the explicit version and generated release notes (`0.5.0` is an example):

```bash
mise exec -- pnpm exec release-it 0.5.0 --ci --dry-run
```

Run `mise exec -- pnpm exec release-it 0.5.0 --ci` **only when authorized to publish**. It updates the version and root `CHANGELOG.md`, commits, tags and pushes. Git push access is required; no local GitHub API token is needed. Pushing the `v*` tag triggers `Publish`: CI verifies the candidate, publishes npm, then creates the GitHub Release from that tag's changelog. Creating a Release manually does not trigger publication.

If the tag is already on the remote, inspect its run; do not bump again or move the tag. For transient check failures, use **Re-run failed jobs**. If npm succeeded but the announcement failed, rerun only the announcement. If npm's outcome is unclear (including receipt failure), verify the registry and provenance before retrying anything. Once publication and the original tag SHA are confirmed, a missing Release can be created manually from its tagged notes with the same prerelease status; never republish npm to repair it.

CI and publication share product-owned `checks.yml`. Commands and documentation settings are declared once in `.github/xova.json`. Its quality job calls shared `check.yml`; the required Linux/Windows compatibility jobs remain product-owned and start after successful quality checks. Ordinary CI may use the shared docs-only decision. Publish first queries complete successful CI at its exact native SHA, including those product jobs. Without qualifying evidence, including documentation-only runs or query failure/timeout, it runs complete `checks.yml`; fatal lookup inputs block publication. Only qualified CI or successful source-check fallback returning the exact SHA can reach shared `release.yml`. The query alone grants actions:read and tolerates recoverable failures; complete product checks and publication do not. Generic setup, configuration validation, source/recovery guards and upstream behavior tests live in Xova Actions. Shared workflows read .github/xova.json by default; commands/setup have no workflow-input override. Documentation checks, release builds and recovery all use the same check(kind=docs) path. Custom jobs can compose operation actions directly.

Standard CI and Publish fallback run full on Ubuntu / Node 24, with platform smoke on Ubuntu / Node 22.18.0 and Windows / Node 24. Every combination runs the complete Vitest suite. Linux covers host integration and the Node floor; Windows covers OS contracts without repeating Nuxt SSR products or Electron packaging. There is no default macOS job or Windows Node 22 duplicate. This does not change declared support or establish platform equivalence: macOS needs separate acceptance when relevant. Manual `full: true` expands the same three combinations, not the set of platforms.

Shared setup declares only pnpm in setup.cache, keyed by pnpm-lock.yaml; documentation inherits that selection. npm download caches remain in compatibility jobs that run npm consumers, so pnpm-only quality checks do not seed an empty npm cache. Compatibility steps set TMPDIR/TEMP/TMP to runner.temp so temporary consumers use the checkout volume and the cached pnpm store on Windows. Cache hits do not skip installation, product checks or source validation.

Real Electron app acceptance is an explicit example check, not a default CI or publication gate: run the existing `pnpm test:electron-web` when its development, packaging or startup needs verification. It installs complete locked dependencies in an isolated tarball consumer and checks preparation, both products in development and all three packaged applications. Linux GUI acceptance needs a display such as Xvfb. Linux full still verifies electron-vite configuration, types and virtual-module scopes without launching Electron; example config/type checks and ordinary-file artifact tests remain in Matrix checks. Vitest keeps default worker concurrency and file isolation; reduce concurrency only after repeatable measurements on the target runner, preserving every case.

Publication selects pnpm packing. After complete product checks on the same SHA, the publisher runs `pnpm build` rather than repeating lint/types/examples, then runs `pnpm test:pack --profile package` against the supplied absolute `TARBALL`. It consumes that file without repacking; source and tarball bytes are rechecked before publication. With `TARBALL`, tests do not build or repack. Without it, local `test:pack` explicitly builds once and packs once with lifecycle scripts disabled; it never assumes an existing dist is fresh. Release tooling uses Node 24; Node 22.18.0 product compatibility remains separate.

After a successful announcement, a separate Pages job receives the stable docs SHA. Only deployment and recovery receive Pages write permission. Both use the `github-pages` environment and concurrency group and enforce `latest-stable`. The manual `docs-recover.yml` entry rebuilds from the confirmed stable Release tag/SHA without invoking npm publication.

The npm Trusted Publisher continues to identify `xova-dev/matrix`, entrypoint `publish.yml` and environment `npm-publish`. Environment and Pages policies remain administrator settings. Consumer tests cover product matrices and wiring; the shared repository owns generic publication and recovery regressions.

The release-it preset, shared workflows and actions pin the same full toolkit SHA whose remote CI has passed. Normal `mise exec -- pnpm check` needs no local toolkit binding; optionally use `XOVA_ACTIONS_ROOT=../actions mise exec -- pnpm check` to validate the actual workflow/action contracts, configuration parser and Publish example. The binding rejects a different HEAD or modified tracked files/index before reading contracts. Toolkit CI does not establish nested required-check names, Matrix-hosted execution, OIDC or real deployment acceptance.

## Documentation site

VitePress runs in the private `docs` workspace, with its own host dependencies. It does not change the Matrix package exports or add documentation to the npm package. The root `build` and `prepack` remain library-only.

From the repository root, after installing workspace dependencies:

```bash
pnpm docs:typecheck
pnpm docs:build
pnpm docs:preview
```

Run `pnpm docs:dev` for live editing; stop the server with `Ctrl+C` before running other commands. After rebuilding, restart a running preview to refresh its cached file metadata. The site uses `/matrix/` as its base path for GitHub project Pages, including local preview. Follow the URL printed by VitePress.

Site content lives under `docs/site/en/` and `docs/site/zh-CN/`, with matching page paths. The single `.vitepress/config.ts` uses `srcDir: 'site'` and rewrites English routes to the site root; there is no extra `site/index.md` or language-selection page. Default URLs are `/matrix/` and `/matrix/zh-CN/`. Guides explain workflows; references own fields and contracts. `getting-started.md` includes the `installation` and `quick-start` regions from the root READMEs; preserve those markers. Package metadata and this workspace README stay outside the site source. Links to examples and test instructions outside the site source point to GitHub.

The default VitePress theme keeps the URL fragment when switching languages. Corresponding pages are selected, but localized heading IDs differ, so switching from a section anchor does not guarantee positioning at the same section. This site retains that default behavior without a custom compatibility layer.

The site maintains one published version, without a version selector, historical snapshots, or a Next site. Its default-theme navigation reads the version from the root `package.json` and links to that GitHub Release. Both changelog pages include the root `CHANGELOG.md`; maintain release notes there rather than copying them into site pages.

Built consumer pages and the Examples navigation link to the package version tag, so their README and example instructions cannot drift with unreleased `main` changes. Source Markdown can keep `main` links for repository browsing; the renderer pins them at build time. Contributor links on this page remain on `main`. Check and release runs have separate concurrency groups, so manually checking the same tag cannot cancel its release deployment.

The CI docs job checks types, builds and saves an artifact on every PR, main push and manual CI run without deploying. It has no dependency on the code job; docs-only optimization affects only the code path. Publish builds the release-tag site before npm publication and deploys that run's artifact only after the latest stable GitHub Release exists. Prereleases and failed releases do not update Pages.

If npm succeeds but documentation deployment fails, confirm the published version and exact source SHA using native npm logs, registry state and provenance; reporting/upload failure may make even the npm job fail after publication. The shared publication JSON/summary can assist but is not independent registry proof. Run **Recover documentation** (`docs-recover.yml`) with the confirmed `release-tag` and `published-sha`, without republishing npm. Both paths read the same `.github/xova.json`, share a lock and check the latest stable Release after entering `github-pages`; wrong sources fail and stale versions skip. Artifact repository, SHA and content digest include hidden site files.

Select the same release tag as the recovery run ref; `github-pages` currently permits `v*` tags. Recovery rejects a native ref/SHA mismatch before building. The selected tag must contain `docs-recover.yml` and `.github/xova.json`. Shared configuration paths must be nonempty; missing files fail before installation or product commands.

To enable the first deployment, an administrator must select **GitHub Actions** under the repository's **Settings → Pages → Build and deployment** and allow the `github-pages` environment to deploy from release tags such as `v*`, rather than only `main`. The workflow does not automatically enable Pages or change environment protection rules.

No live documentation URL is assumed in the package metadata or root README. Switch the primary entrypoint only after the first remote deployment succeeds. Change the VitePress `base` when deploying under a different repository name or a custom domain.
