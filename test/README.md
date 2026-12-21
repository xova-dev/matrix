# Tests

Tests are grouped by responsibility: `cli/` for command-line behavior,
`config/` for configuration and environment contracts, `execution/` for plans,
processes and artifacts, `product/` for identity/version behavior,
`runtime/` for snapshot semantics and cross-host conformance, `unplugin/` for
host integration boundaries, and `typegen/` for declaration generation and
host preparation. Shared build harnesses stay in `helpers/`; executable fixture
programs stay in `fixtures/`.

CLI selection tests cover default target labels, root/project/product overrides, custom actions, and label conflicts across the advertised scope (including with an explicit variant filter). Labels do not add commands to the menu.

Multi-product CLI cases cover repeated whole keys, full scope with inferred targets, narrowing to one common variant and replay, per-product plan visibility, working directory checks before cleanup even without artifacts, and stopping on the second failure with the first artifact intact. Plan tests read task contexts by their original IDs for colon and percent-like product keys. Packaging tests check links replaced by cleanup, link targets containing `..`, and links left dangling by a move. They inspect both deliveries when cleaning nested output or rebuilding the real directory is safe. Host preparation tests distinguish a selected task from another product's collected context when their colon-delimited labels coincide. Execution cases cover physical path overlap, continuous dependencies, shared preparation attribution, cancellation, retention failures and pruned deliveries.

`config/config.test.ts` checks that `matrix.config/index.ts` preserves workspace-relative project paths and that editing one product module leaves the other product's task unchanged. Unknown projects identify the original short or object reference in the product. The packed Vite consumers typecheck split products against the installed declarations, including literal types after assembly, string references to numeric keys, module augmentation and existing dynamic configurations. A product with checked keys can be used as a plain `ProductConfig`, but not vice versa. Each misspelled reference or excess field must fail on its own property line.

## Compatibility matrix

Supported host ranges are declared in [package.json](../package.json).
[compatibility-matrix.json](../scripts/compatibility-matrix.json) is the single
source of exact package-test versions, Electron combinations, and typecheck
settings. The package smoke runner selects profiles from this file; the
on-demand Electron example retains its own lockfile-pinned dependencies.

### CI environments

The [CI workflow](../.github/workflows/ci.yml) calls the shared CI entry. After the selected checks succeed, it builds the documentation Worker for the same SHA. Code changes run the following compatibility checks:

| OS      | Node    | Checks                                                            |
| ------- | ------- | ----------------------------------------------------------------- |
| Ubuntu  | 24.x    | Complete Vitest suite and full packed host compatibility          |
| Ubuntu  | 22.22.0 | Complete Vitest suite and platform packed smoke at the Node floor |
| Windows | 24.x    | Complete Vitest suite and platform packed CLI/Vite smoke          |

Documentation-only changes run lint, product wiring checks and relevant
site checks. Commit titles never skip CI or documentation builds. Manual CI always
runs code checks; `full` expands all host pins and Nuxt scenarios on these three managed combinations. It does not add macOS or real Electron app jobs.

CI and tag verification use `checks.full` and `checks.matrix` from `.github/xova.json`. Publish first queries successful complete CI at the exact native SHA, including all three required Linux/Windows compatibility jobs. Without qualifying evidence it runs the complete product workflow before calling shared release orchestration. Missing or documentation-only CI, query failure and timeout require source-check fallback; fatal lookup inputs block publication. Complete fallback must succeed and return the native SHA. Necessary code, release notes and migration files are allowed; no version-only commit or parent-CI exception remains.

Standard CI and Publish fallback use Ubuntu / Node 24's full profile plus platform smoke on the other two combinations. Both standard and manually expanded successful CI remain eligible for exact-SHA reuse. Linux owns host-version integration; Windows owns platform contracts rather than repeating Nuxt SSR products or Electron packaging. macOS has no default hosted evidence: removing its jobs does not establish platform equivalence or change runtime support. Run checks on macOS when that platform needs acceptance. Real Electron application acceptance is on demand, not a CI/publication prerequisite.

The shared flow checks the native candidate, builds documentation, runs `pnpm build` after complete product checks on that SHA, packs with pnpm lifecycle scripts disabled and tests that same TARBALL using the package profile before publication. It does not repeat lint/types/examples in the publishing job. The Worker deployment checks latest-stable eligibility inside the environment/concurrency gate.

If only deployment fails after publication, rerun the failed jobs in the original tag run while its verified Worker artifact is available.

Preview a release with `release-it <version> --ci --dry-run`. An authorized release on `main` pushes the `v*` tag. Publication requires a successful docs build and exact-SHA product checks. Once npm and the GitHub Release succeed, the Cloudflare Worker serves the same checked artifact for the latest stable release.

`test/scripts/release-workflows.test.js` checks Matrix’s CI and tag triggers, permissions, compatibility profiles and Worker configuration. Optional local toolkit binding validates caller inputs, secrets and the CI/tag plans against the pinned source. The toolkit owns generic workflow behavior. Docus serves the bilingual site and redirects the previous documentation paths.

The release-it preset and all shared workflow/action calls pin the same full toolkit SHA whose remote CI has passed. Normal `mise exec -- pnpm check` needs no local toolkit binding. Optionally use `XOVA_ACTIONS_ROOT=../actions mise exec -- pnpm check` with that revision; binding verification rejects a different HEAD or modified tracked files/index before reading contracts. Local fixtures and toolkit CI do not prove nested required-check names, Matrix-hosted execution, OIDC or deployment acceptance.

Every package profile includes the host-free CLI consumer. Full includes all four electron-vite type-preparation combinations; package
includes the single Electron combination marked `"package": true`, regardless of its position in the manifest. Neither profile launches Electron.
The packaged POSIX process-group shutdown fixture runs on Linux and local macOS;
on Windows the packed CLI receives a real Ctrl+C broadcast in a private console,
during supervisor startup and with two running services. PID markers are scoped
to each round without changing the workspace or lock identity. Each round must exit
with code 130 and a cancellation report. In the running rounds, one service
continues logging on Ctrl+C; its stdout marker must appear before the report
and never after it. Both service PIDs must disappear and the same workspace
must start again without manual lock removal.
The separate Node 24 quality job runs lint, typecheck, build and example checks.
Compatibility jobs include the lockfile and compatibility manifest in their
cache keys. Shared setup selects only pnpm from setup.cache and documentation inherits it; cache paths and lock patterns are owned by the shared toolkit. Full host verification runs on Ubuntu / Node 24 for every code change.
Compatibility jobs also cache npm's download store for the CLI consumer.
The shared setup keys these caches by OS, architecture and dependency manifests. Installation, checksum validation, builds, and tests still run on cache
hits. Consumer directories, node_modules, and build outputs are not cached.

Compatibility steps set TMPDIR/TEMP/TMP to runner.temp so Windows temporary consumers stay on the checkout volume and reuse its pnpm store. CLI and Vite consumers use paths containing spaces. The matrix command passes the runner temporary directory to the package check. Local checks do not establish Windows cache transport or download counts; those require a hosted Windows run. Shared quality checks do not select npm caching because they run pnpm commands; the compatibility matrix enables both npm and pnpm download caches.

Quality and compatibility jobs install the workspace, including example type/config checks but not real app startup. The existing on-demand `pnpm test:electron-web` command still packs the current source and installs the example's complete locked dependencies in a separate consumer before preparation, both development runs and packaged application launches, including the retained Alpha after Beta fails. No default job or release fallback runs that command.

Vitest retains its default worker concurrency and per-file isolation. Compare the same heavy files with `pnpm exec vitest run <files> --isolate`, then repeat with `--maxWorkers 2` or `--maxWorkers 1` in alternating order. Keep the pool, test cases and dependencies unchanged and run comparisons sequentially. Lower concurrency must show a repeatable benefit on the target runner before adoption; local macOS timings do not establish hosted performance.

Lifecycle tests declare runner budgets from `helpers/timeouts.ts`:

| Scope                                              | Budget                        | Purpose                                                  |
| -------------------------------------------------- | ----------------------------- | -------------------------------------------------------- |
| Pure logic and OS-boundary simulations             | Vitest default                | Fast state transitions and error contracts               |
| Real process integration                           | `processTestTimeout` (60 s)   | Container startup, execution and disposal                |
| Host/product workflows and repeated native batches | `workflowTestTimeout` (120 s) | Multiple owned processes and context visits              |
| Cleanup hooks                                      | `cleanupTimeout` (60 s)       | Join work before restoring state or deleting directories |
| Fixture startup observation                        | `fixtureReadyTimeout` (30 s)  | Await a ready marker without assuming warm startup       |

Windows PowerShell/.NET cold startup belongs to the integration budget.
Product readiness deadlines, shutdown grace periods, deliberately induced test
timeouts and fault-injection watchdogs remain explicit in their tests. They are
behavioral inputs, not aliases of runner budgets. Mixed logic suites opt only
their real execution cases into the process budget. Global Vitest timeout,
worker concurrency and retries are unchanged.

### Package profiles

All profiles select versions from the same exact-version manifest:

| Profile  | Vite                   | Rollup            | Webpack           | esbuild           | Electron combinations | Total consumers |
| -------- | ---------------------- | ----------------- | ----------------- | ----------------- | --------------------- | --------------- |
| package  | Latest pinned (1)      | Latest pinned (1) | Latest pinned (1) | Latest pinned (1) | 1                     | 5               |
| platform | Latest pinned Vite (1) | —                 | —                 | —                 | —                     | 1               |
| full     | 8                      | 8                 | 2                 | 6                 | 4                     | 28              |

Counts exclude the shared CLI-only consumer and Nuxt consumers: full has two endpoints, package has the latest pinned endpoint (native and mixed checks share each installation). Platform installs no Nuxt or Electron consumer. Native Vite checks reuse each Vite consumer's installation. First/last refer to the pinned
manifest, not a dynamically fetched registry version. Support ranges do not
change with the selected profile. Vite 8 consumers explicitly install the WASM
runtime peers pinned in the manifest, with strict peer checks still enabled.
The host workspace pins `schema-utils` to `4.5.0` through
`hostWorkspaceOverrides`. This keeps historical Webpack fixtures
reproducible after `schema-utils@4.8.1` added a `webpack ^5.112.0` peer. Strict peer
checks remain enabled; published dependencies and host support ranges do not change.

The manifest is a representative sample, not an exhaustive list of supported
releases. Vite and Rollup retain the lowest and highest previously verified pin
of each supported major; Webpack retains its support floor and highest verified
pin. esbuild retains its support floor and highest verified pin plus two API
boundary pairs used by Matrix's loader-ownership guards:

- `0.14.0` / `0.14.54` straddle the introduction of `onLoad`'s `suffix` field in
  [esbuild 0.14.3](https://github.com/evanw/esbuild/blob/main/CHANGELOG-2021.md#0143).
- `0.19.0` / `0.19.12` straddle the introduction of `onLoad`'s `with` import
  attributes in
  [esbuild 0.19.7](https://github.com/evanw/esbuild/blob/main/CHANGELOG-2023.md#0197).

These are existing verified pins on either side, not the exact API-introduction
versions or an evenly spaced sample. The guards tolerate absent fields on old
hosts. Matrix and its installed Unplugin adapter use the ordinary build/plugin
API; esbuild's context API is not an additional sampling boundary for this runner.
Every selected Vite/Rollup/Webpack/esbuild pin keeps the same typecheck and behavioral checks. Host sampling
does not change a support range. `full` runs every retained pin and electron-vite combination; `package` selects one manifest-pinned representative per host and one Nuxt endpoint. It retains real types/builds and mixed SSR/Node consumption, but leaves config permutations and the extended Nuxt negative suite to full. The retired `daily` profile fails with a migration hint rather than silently changing coverage.
`platform` is an installed-package contract smoke, not another host-version matrix:
it reuses the latest pinned Vite fixture for preparation, strict types, dev transforms,
builds, native integration and config selection, alongside the host-free CLI's
exports/config/preparation/doctor checks.
The CLI consumer also retains its existing packed Webpack-loader smoke against
the repository's Webpack; it does not install Webpack into the host-free consumer.

- Ubuntu / Node 24: `pnpm test:pack`; Ubuntu / Node 22 and Windows / Node 24: `pnpm test:pack --profile platform`.
- Exact-tarball publication verification after complete same-SHA source checks: `pnpm test:pack --profile package`. It is not a replacement for full compatibility checks.
- Full local verification: `pnpm test:pack` (defaults to `full`).
- Expanded CI verification: manually dispatch CI with `full` enabled on the same three managed combinations; macOS and Electron app acceptance remain on demand.

Full runs both Nuxt endpoints; package runs the latest pinned endpoint with the shared production chain. Platform does not install Nuxt:

| Nuxt coverage          | Full and package                                                                                                                                                                | Additional checks in `full`                                                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Main chain             | Native/typegen-disabled commands; mixed prepare/declarations; strict Matrix contract typecheck; dev; two product SSR builds; client assets; immutable Node deployment overrides | Nuxt application and independent SPA application typechecks                                                                                                                              |
| Config/Layer selection | Local/package/remote Layers in the mixed production chain                                                                                                                       | All explicit paths, default-discovery suffix permutations and native extensionless control                                                                                               |
| Failures               | Assertions still reject unexpected build/type/runtime failures                                                                                                                  | Layer-load and remote-fetch failure preservation, collisions, duplicate plugin, typegen/runtime options, client/server divergence, unsupported Nitro/environment API and missing context |

All CI compatibility jobs still run the entire Vitest suite, including invalid/junction cwd, Nuxt collection lifecycle, HTTP/process-tree cleanup and cancellation/service-abort regressions. The packaged POSIX CLI shutdown fixture remains active where supported; real Nuxt server cleanup runs with full/package, not platform. Full-only option/permutation checks remain part of Ubuntu / Node 24's standard job; reduced profiles are not a reduced support claim.

The required Ubuntu / Node 24 job runs full in CI or Publish fallback; qualified exact-SHA reuse avoids repeating it. Consumers run with concurrency 2;
`--concurrency 1` runs serially and values up to 4 are supported. Each consumer's
prepare, typecheck, and build phases remain sequential. Failures are collected
before removing temporary workspaces. Logs record install, prepare, typecheck,
and build durations, followed by elapsed wall time and the five slowest
consumers. Phase totals are cumulative and can exceed wall time under concurrency.
Candidate build, pack and isolated CLI installation have explicit stage messages and wall spans. Supplied tarballs skip build/pack, so a preceding `pnpm check` build can be reused by explicitly packing with `--config.ignore-scripts=true` and passing `TARBALL`; never infer freshness from an existing `dist` directory.
Nuxt additionally records inclusive wall spans for the whole Nuxt suite and
each endpoint (including installation and remote Layer server cleanup), plus
Matrix dev and each Node deployment's startup, HTTP verification, shutdown and
complete lifecycle. Forced cleanup gets its own span when needed. These nested
wall spans are reported separately and never added to command phase totals,
slowest-consumer rankings or command outcome counts; do not sum them.
Vite and Nuxt share fixture file/output helpers and failure diagnostics in
`scripts/pack-fixtures.mjs`. Expected rejections must retain a nonzero process
exit code and match the asserted diagnostic before timings label them
`expected rejection`; timeout, cancellation, signal, buffer, and other execution
errors remain failures even if a handler exits with code zero or an expected diagnostic.
Outcome totals distinguish expected rejections from actual failures.
`test/scripts/pack-timings.test.js` uses real Node subprocesses to cover both native-loader
outcomes, unexpected success, wrong diagnostics, and non-process failures, plus
timeouts and graceful cancellation with zero and nonzero handler exits.
It also checks nested wall-span accounting and cleanup-error propagation.
SIGTERM timeout-handler cases run on POSIX; IPC graceful-cancellation cases also run on Windows.

`scripts/pack-smoke.mjs` owns candidate selection, the single pack, isolated CLI
installation, host orchestration, and final cleanup. `scripts/pack-cli.mjs` owns
host-free CLI checks and the unchanged POSIX process-group shutdown fixture.
`scripts/pack-nuxt.mjs` installs each endpoint once and groups native commands,
mixed integration, and their shared HTTP server/immutable Node-output checks
as internal functions. `pack-nuxt-layers.mjs` supplies the controlled remote Layer
to the mixed production chain and owns lightweight config-selection checks.
CLI shutdown and IPC preparation retain their separate lifecycle contracts.

### Published-package hosts

`pnpm test:pack` consumes an absolute `TARBALL` when supplied without building or packing. Otherwise it explicitly runs `pnpm build` once and packs once with lifecycle scripts disabled, then installs the tarball into temporary
consumers. The publication workflow supplies the already packed candidate and runs the package profile; it never repacks during that check. Host versions coexist in pnpm workspaces with automatic peer
installation and workspace-root peer resolution disabled.

| Host    | Version lines                                                  | Pinned versions | Runner                   |
| ------- | -------------------------------------------------------------- | --------------: | ------------------------ |
| Vite    | 5.1.0 / 5.4.21; 6.0.0 / 6.4.6; 7.0.0 / 7.3.8; 8.0.0 / 8.4.4    |               8 | `scripts/pack-vite.mjs`  |
| Rollup  | 2.68.0 / 2.80.0; 3.0.0 / 3.30.0; 4.0.0 / 4.68.8; 5.0.0 / 5.1.0 |               8 | `scripts/pack-hosts.mjs` |
| Webpack | 5.100.1 / 5.114.1                                              |               2 | `scripts/pack-hosts.mjs` |
| esbuild | 0.12.0; 0.14.0 / 0.14.54; 0.19.0 / 0.19.12; 0.28.2             |               6 | `scripts/pack-hosts.mjs` |

Every version selected by a profile runs its row's checks below. A dash means that the check
is outside this package matrix; it is not a compatibility claim.

| Check                                                     | Vite | Rollup / Webpack / esbuild | electron-vite             |
| --------------------------------------------------------- | ---- | -------------------------- | ------------------------- |
| Plugin types with `skipLibCheck: false`                   | Yes  | Yes                        | Yes                       |
| Consumer host resolution                                  | Yes  | Yes                        | Through electron-vite     |
| `matrix prepare`                                          | Yes  | —                          | main / preload / renderer |
| Development transform                                     | Yes  | —                          | —                         |
| Production build and executed output                      | Yes  | Yes                        | —                         |
| Inlining enabled and disabled                             | Yes  | Yes                        | —                         |
| Frozen runtime, public fields, development-branch removal | Yes  | Yes                        | —                         |
| Direct-write build diagnostic                             | —    | Yes                        | —                         |
| Generated declarations                                    | Yes  | Yes                        | Scope isolation           |
| Application startup                                       | —    | —                          | —                         |

Rollup consumers also execute default and scoped virtual modules together and check that their public fields and generated declarations stay separate.

The shared typecheck baseline is TypeScript 5.9.3, `@types/node` 22.18.0,
ES2022, ESNext modules, Bundler resolution, `strict: true`, and
`skipLibCheck: false`. The latest standalone Vite consumer uses TypeScript 7.1.2
and `@types/node` 26.6.12 with the same strict options. This tests declarations,
not the Node 26 runtime. A separate CLI-only consumer installs none of the five
hosts and verifies exports, configuration isolation, preparation, doctor, and
process shutdown.

### Native host integration

`scripts/pack-nuxt.mjs` runs one mixed SSR/Layer production chain per Nuxt endpoint (4.0.3 and 4.7.1). It covers repeated Layer/application Module registration, custom `srcDir`, scope/output, cross-product optional declarations, late Nuxt hooks and two product builds. Alpha uses generated types; Beta explicitly combines `project.typegen: false` with Module `types: false`, retaining the shared prepared contract. Both builds include local, installed-package and controlled HTTP remote Layers, and verify emitted Layer values and product/private isolation. Actual client/server Vite pipelines must expose identical snapshots/prefixes; value/prefix divergence still needs real build rejection. Preparation remains config-only, without compiling the app or starting a Vite server.

The main fixture explicitly declares its application `rootDir`. A standalone native reproduction with a `.ts` root config, custom `srcDir` and object-exported HTTP Layer observed Nuxt 4.0.3 change the default `rootDir` to its remote cache on repeated same-process `loadNuxt` calls, even with `ready: false` and no Matrix Module. Nuxt 4.6.3 retained the application root in that reproduction. This suite verifies the explicit-root combination; it does not certify the affected default-root combination or fix upstream config caching.

The same installation retains an independent `ssr: false` custom-prefix application's declaration preparation in full/package, and its Nuxt typecheck in `full`, not a second static production build. Native no-Module/typegen-disabled integration runs Matrix preparation and a native `nuxt prepare` target: filesystem markers prove Matrix does not evaluate its host, while Nuxt owns its generated types and receives the product environment. Native SPA generation and a separate native SSR build are not repeated; the mixed chain owns runtimeConfig coexistence, public/private output and immutable Node deployment coverage.

Config selection covers `.ts` application / `.mjs` Layer and the reverse, nested `.cts` Layers, a file-installed package Layer (`.mts`), and Nuxt's real remote loader. Explicit same-directory, outside-root and directory-symlink selection preserve exact root selection. Each case uses one Matrix target: automatic preparation supplies the contract and Matrix environment before loading/readying real Nuxt through native discovery. The resulting custom-prefix/schema/Layer declarations form the baseline for subsequent Layer-load and remote-fetch failures, which must preserve it. There is no additional standalone prepare or production build for each suffix/path. The isolated fixture declares `giget`; no global tool or public service is used. These HTTP checks do not certify external authentication or network behavior.

An explicit extensionless `nuxt.config` omits `configHost` and is compared with native Nuxt loading. Native loader rejection remains an error rather than a generic fallback; accepted files use one automatically prepared Matrix target and real Nuxt load/readiness, without another production build.

`scripts/pack-vite.mjs` also checks real Vite/electron-vite config selection: six native JS/TS extensions, explicit custom names, and extensionless-file acceptance/rejection against each tested native resolver at representative supported versions. Only unrecognized names declare `configHost`; standard names, including explicit extensionless paths, infer the host. Extensionless files do not join automatic discovery or change priority/ambiguity handling. Supported config selection checks perform both preparation and actual host builds, separate from real Electron-window acceptance.

The Nuxt-only default `['VITE_', 'NUXT_PUBLIC_']` is checked with typed schema values, raw string env reads, and shared Vite business variables in real consumers. An explicit single-prefix application excludes both defaults, and Matrix does not synthesize native runtimeConfig fields. `runtime/snapshot.test.ts` checks equal/unequal and camelCase aliases against complete diagnostics. `typegen/typegen.test.ts` composes the real merge/render/generator with filesystem declarations for those aliases plus cross-product and schema-only collisions, including reverse cross-product ordering, value-free diagnostics and preservation of an existing declaration. No Nuxt/Vite framework is mocked for these shared rules.

Full-profile collision-collection rejections retain both products on the main
application, but temporarily exclude the unrelated custom-prefix SPA. Each
case restores the complete project/product configuration before subsequent
checks. Both applications and products remain in normal shared preparation;
the collision diagnostics, private-value exclusion and valid-declaration
preservation assertions are unchanged.

In `full`, both Nuxt endpoints retain a real unequal-alias preparation rejection to verify strict collection wiring. The 4.0.3 consumer additionally checks cross-product collection/merging; the higher endpoint checks schema-only collection. These paths use the same Matrix merge/generator tested above, so repeating every input permutation on both host versions is unnecessary. Each retained package rejection still checks both diagnostic keys, excludes collision values and preserves valid declarations. Full runtime-only builds independently reject aliases. Bare Vite defaults and legacy untyped collisions remain covered for other adapters.

The mixed production chain includes the default Nitro Node server: `server/api` and Nitro plugins directly import the scoped virtual module and reuse the app snapshot. A real development run verifies the snapshot is initialized before Nitro handles requests. Each emitted product artifact starts directly with Node, twice with different deployment env, without Matrix context. SSR HTML, client assets, API responses and a Nitro-plugin response header verify selected-product values, public/private separation, immutable build snapshots and independent native runtimeConfig overrides. Other Nitro presets reject direct Matrix imports; a Cloudflare negative fixture checks the diagnostic, not Cloudflare deployment support. SPA generation without direct Nitro imports remains supported.

Nuxt application typecheck retains Nuxt's generated compiler settings; a separate Matrix contract consumer uses `strict: true` and `skipLibCheck: false`, checking optional fields, scalar types, private-field exclusion and immutability. Forcing `skipLibCheck: false` fails on Nuxt 4.0.3's own ambient declarations; this does not relax the separate Matrix contract check. Existing duplicate installation, missing context, runtime-only and unsupported-builder/environment-API boundaries remain covered. `test/typegen/nuxt-preparation.test.ts` exercises complete hook dispatch, single cleanup after readiness/config failure, original-plus-close diagnostics, and bounded IPC cancellation including hung cleanup, without relying on OS signal handlers.

An adapter test cancels synchronously inside `loadNuxt()` and verifies that Matrix closes the returned instance once, skips `ready()` and acknowledges cancellation. Worker tests cancel during `ready()` and cover successful, rejected and timed-out close hooks, including worker termination and the coordinator's diagnostics.

Every Vite pin also runs an isolated native consumer with `project.typegen: false`,
no Matrix plugin, virtual module, or declarations. It compiles using Vite's
`vite/client` types, builds two products, executes the emitted modules, and
checks public/private isolation. Real host-config filesystem side effects prove
that explicit prepare and automatic collection do not load the host before the
native build command. Existing enhanced fixtures run unchanged before this path.

Full retains both Nuxt endpoints: 4.0.3 (the tested lower
bound) and 4.7.1 (a representative later minor), with exact pins and vue-tsc in
`compatibility-matrix.json`. The historical 4.0.3 fixture pins its compatible
`@nuxt/cli` to 3.27.0 instead of installing the later CLI's incompatible schema
peer; later Nuxt consumers explicitly supply their required Rolldown peer rather
than relying on an undeclared transitive installation. Strict peer checks remain enabled. Nuxt fixtures also install the manifest's
WASM runtime peers. These are test-only settings, not published dependency overrides.
These exact test pins are within the optional Nuxt peer range and do not certify every intervening minor or Nitro preset. The mixed chain keeps native runtimeConfig fields alongside Matrix's immutable snapshot. Each product's identical Node artifact starts twice without Matrix context, consumes distinct deployment `NUXT_PUBLIC_NATIVE_API` and private-token overrides, and retains its file fingerprint. SSR HTML, every referenced client asset, API responses and the Nitro-plugin header must deliver the product snapshot without private/internal fields. Runtime-only, missing-context, duplicate-plugin, collision, unsupported preset and environment-API guards retain their meaningful real-process regressions; Vite/Nitro-only failures still execute builds where preparation cannot detect them.

The artifact fingerprint covers regular file contents and symlink targets without following links. The fixture regression checks that changing an artifact file or repointing a directory link changes the fingerprint, while changing a file outside the artifact does not.

The automated package suite inspects HTTP/SSR responses and client assets. It is not browser hydration/interaction/navigation acceptance; run those separately against the emitted Node server. The reduced suite does not repeatedly certify static SPA generation. Nuxt application typechecks retain Nuxt's generated compiler settings, not the Matrix contract consumer's independent `skipLibCheck: false` baseline.

Nuxt HTTP-service acceptance logs separate bounded startup, verification and shutdown stages. Each HTTP request, including response-body consumption, has its own deadline. POSIX uses its owned process group and SIGTERM. On Windows the driver requests SIGINT over private IPC and waits for Matrix dev to exit with code 130 before building in the same workspace. This exercises Matrix cancellation, not console delivery; the separate packed CLI fixture tests real Ctrl+C. Windows `taskkill /T /F` is reserved for standalone Node servers and forced cleanup after a failed shutdown. A failed request, unsuccessful cancellation or shutdown timeout remains a failure even if forced cleanup succeeds; original and cleanup errors are retained with a bounded raw service-output tail. `scripts/pack-nuxt-server.test.js` uses real subprocesses to cover dev followed by build, normal HTTP/exit, hung readiness, headers/body waits, inherited descendant pipes, unsuccessful POSIX exits, diagnostics and OS-denied cleanup.

Process fixtures await their original runner/worker/subprocess completion before temporary-directory cleanup; PID disappearance alone does not prove inherited streams and OS handles have closed. Nuxt server tests have one fallback owner that settles actual subprocesses in `afterEach`, before the shared temporary-directory helper removes files with bounded filesystem retries; persistent cleanup failures still fail the test. Windows tree-command error propagation is tested at its OS-command boundary without changing the running process's platform; native service tests retain each platform's actual teardown. The POSIX packaged CLI fixture retains verification and cleanup errors together, and still waits for close if process-group signaling fails.

`typegen/ownership.test.ts` additionally covers `typegen: false` with equal,
ancestor, and nested roots: no host evaluation or generic fallback, no re-entry
through overlapping-project expansion, no native-product keys in enhanced
contracts, and unchanged project preparation commands. `execution/doctor.test.ts`
covers skipping native host discovery while retaining ordinary filesystem checks.
An unselected native project's dangling root also stays outside mixed type-output
ownership resolution, so it cannot block another project's prepare/build. `execution/exec.test.ts` checks missing/dangling-junction/file working directories before real shell commands, including preparation failures and no command side effects. A preceding command may still create a later task/preparation directory: validation follows actual startup, not a plan-wide preflight.
An explicitly gated filesystem check also verifies SIGINT/SIGTERM cancellation and service-failure abort before command startup, with real child commands, side-effect checks, cancellation reports and restored signal listeners.

### Electron combinations

A fixture regression checks that combinations sharing Vite get separate consumer directories and package names without expanding the install matrix.

Full runs these combinations with `@swc/core` 1.16.13 installed; it does not download or launch the Electron binary:

| electron-vite | Vite  | Electron | Checks                                                   |
| ------------- | ----- | -------- | -------------------------------------------------------- |
| 2.3.0         | 5.1.0 | 44.11.6  | Three-context preparation, plugin types, scope isolation |
| 3.1.0         | 6.0.0 | 44.11.6  | Three-context preparation, plugin types, scope isolation |
| 5.0.0         | 7.0.0 | 44.11.6  | Three-context preparation, plugin types, scope isolation |
| 6.0.0         | 8.4.4 | 45.8.2   | Three-context preparation, plugin types, scope isolation |

`pnpm test:electron-web` separately tests real development, builds, and
application startup using the locked
[Electron/Web example](../examples/electron-web/README.md). Its versions are
owned by the example's package manifest and workspace lockfile; this acceptance
run is on demand, not repeated for every package-matrix combination or required by default CI/publication.

`scripts/electron-report.test.js` covers missing, malformed, and incorrect
acceptance reports after a successful command exit, including captured stdout
and stderr, product/environment/phase context, exit status, and the quiet success
path. It uses real Node subprocesses and report files; these diagnostics tests
do not replace real Electron application acceptance when that example needs verification.

### Updating the matrix

Change exact test pins and shared settings in
`scripts/compatibility-matrix.json`. Update `package.json` only when changing
the supported ranges. Keep this matrix and both integration guides aligned,
then run `pnpm check` and `pnpm test:pack`. Change OS/Node jobs once in
`.github/xova.json` under `checks.matrix.include`.

## Automatic declaration safeguards

`execution/doctor.test.ts` covers filesystem-only host config validation, invalid
explicit paths, ambiguous discovery, selection priority, and host-free projects.
It checks that non-`dist` target `typegen` warnings point to each declaration
once, including variant overrides but not inherited copies.
`typegen/prepare-types.test.ts` groups discovery by host: all six JS/TS extensions,
explicit-only extensionless selection, unrecognized names, host conflicts,
ambiguity, root-only discovery and Nuxt/electron-vite/Vite priority.
The CLI regression rejects missing host configs without printing success; the
host-free packaged consumer also verifies that doctor never loads host configs
or requires optional host dependencies.

`unplugin/index.test.ts` explicitly clears `VITEST` to verify the default
missing-context safeguard through Vite configuration, real Vite builds, and
Rollup's build-start hook. It checks existing declaration bytes and modification
times, absent output directories, one warning per plugin instance, empty schema
metadata and field removal, explicit `types` overrides, and `types: false`.
The separate default Vitest suppression remains covered with injected context.
Explicit override cases cover both option forms with and without Vitest, plus
one runtime-only case per host instead of a redundant full cross-product.
The fixture clears inherited public test fields to keep empty-schema checks
independent of the caller's environment.
Prepared-contract Vite builds cover late uni CLI and arbitrary host additions,
unchanged declarations, host-native env access, and identical Matrix runtime
fields with and without inlining. A separate configuration-resolution test covers
added aliases of prepared fields, invalid or missing schema values, schema drift
and reserved declarations without repeating these rejections per inline mode.
The Vite adapter accepts the prior CLI's root-only contract. Coordination tests
check that a sibling's typed fields require a guard-aware plugin and cannot be
downgraded by dropping the late-value guard.
Product schema type cases cover inline and split `satisfies ProductConfig`
configurations, enum defaults, value overrides and root-key redeclarations.
Packed consumers compose the public object schema with `pick`, `omit` and
`partial`; full-config validation checks conflicts on loading and normalization.
Real Vite cases switch products and run direct `dist` in both orders, comparing
shared declarations and checking each product’s runtime values independently.
They also cover numeric normalization in unselected host configs, a schema-free
consumer building without a sibling's required value, and `dist` preparation
with shared, unrelated and empty product schemas.
`typegen/prepare-types.test.ts` covers multi-product merge and scope preparation.
`typegen/shared-contract.test.ts` covers contention, a real Vite dev server
(POSIX only), and `dist` collection with variant overrides, project opt-outs
and schema-based defaults. Explicit collection accepts a host config generated
by preparation and stops before the command if the config is still absent.
Packaging-only targets can skip host loading even
when a product sharing the project extends the schema. With a root-only schema,
real electron-vite builds compare full Main, Preload and Renderer declarations
in two independent workspaces. One keeps `prepare` → finite `dev` → `build` →
`dist` → `prepare` and the switch to the second product together. The other
runs cold `dist`, `prepare` and both multi-product orders without resetting
state. The tests check restored inputs, execute Main and Preload
bundles and inspect Renderer assets for product and scope isolation. They do not
launch Electron or replace app acceptance.
Cross-product legacy aliases retain each active product's value while sharing
unchanged declarations. Runtime snapshot tests also cover schema defaults,
current-value precedence and optional omission under the prepared exposure limit.
`typegen/coordination.test.ts` covers lock waiting, cancellation, and owner recovery,
including competing recoverers and a paused owner-state read: the same recovery
claim protects inspection and removal so another recoverer cannot retire the
marker while it is being read. Late recoverers preserve a successor's lock;
`execution/prepare.test.ts` covers cancellation of in-flight preparation on service
failure. Package consumers verify installed adapters and Electron preparation.

## Runtime conformance tests

Add syntax cases to `helpers/runtime-fixtures.ts`, not a separate host-specific
regression test. The same corpus runs through the raw shared transform and the
Vite, Rollup, esbuild and Webpack adapters. Generated wrapper combinations have
bounded depth; historical failing programs remain explicit fixtures.
Receiver-position cases also place wrappers around the root and intermediate
objects, checking shadowed writes and computed-key effects. Write operations
rotate across these cases rather than multiplying every syntax combination.

- Read cases declare a value, optional error name and ordered side effects.
  Both a reference build and an optimized build must match that expectation.
- Direct-write cases must fail with Matrix's read-only diagnostic. A parser or
  type error is not an acceptable substitute. Indirect mutation is a read-case
  runtime observation against the frozen snapshot.
- DCE cases additionally require removal of the exclusive development chunk.

The reference module is independent of Matrix's serializer and transform.
Reference builds disable tree shaking where configured by the harness, to avoid
using the host optimizer as the semantic oracle. Outputs execute as real modules
in isolated Node processes, including asynchronous chunks; observations preserve
`undefined`, negative zero and exceptions.

Rollup and Webpack use real esbuild-based TS/JSX transpilation. These builds do
not typecheck fixtures. The shared-transform path runs before type erasure, so
upstream transpilation cannot conceal a missing TS syntax guard.

`runtime/runtime-build.test.ts` reuses a small behavioral fixture across
development ESM, production/development CJS, disabled inlining and minification.
It checks branching, dynamic reads, indirect mutation and ordered effects.
Rollup has no minifier in this harness; esbuild CJS bundles dynamic imports
without splitting. Scoped builds separately require DCE, isolation and the
read-only diagnostic for aliased imports, not merely correct runtime values.
The full syntax corpus stays production ESM; these modes are representative
compatibility checks, not a Cartesian product with the corpus.

Keep loader ownership, resource types, source maps, Vue SFC and Electron tests
separate: these are host integration contracts, not interchangeable syntax cases.
This corpus is bounded coverage, not an exhaustive proof for all syntax or host
versions.

Run the matrix with:

```sh
mise exec -- pnpm test test/runtime/runtime-conformance.test.ts test/runtime/runtime-build.test.ts
```

### Context preparation lifecycle

`execution/lifecycle.test.ts` exercises ordered preparation arrays with full
product/variant/version/host-mode context, generated host configuration discovery,
shared A → B → A inputs, explicit prepare, real Vite host loading/building,
invocation context snapshots when preparation rewrites package versions (including
unselected shared products and projects without preparation commands), fresh
versions on the next invocation,
failure preservation, cross-process ownership through target completion, and
rejection of overlapping continuous contexts. Regressions cover completed-service
directory release, draining surviving POSIX descendants before dependent preparation,
unrelated invalid roots in native custom/build targets with default host discovery,
unchanged `dist` exit status and single preparation/target execution when an
unrelated product adds a schema alongside a dangling, inaccessible or looping
root or a host config generated only at build time, strict rejection of blocked
owners nested under physical aliases (permission tests require non-root POSIX),
explicit prepare/build/dev with `typegen: false` and an unrelated dangling root
(ordered arrays, selected-product A → B → A contexts, no type publication,
and preparation failure stopping subsequent steps and contexts),
sibling output cleanup and artifact delivery into a live service directory,
rejection before target startup with `clean: false` or no artifacts, and ordinary
host-config descendants drained on success, failure and cancellation before the
next context can write. A killed POSIX CLI with a surviving
target: the next product must refuse lock recovery and preserve the first product's
inputs. The contention test observes a
failed lock acquisition before releasing the first target. Existing cancellation,
process-tree cleanup, native-project exclusion and overlapping type ownership
regressions remain required. `execution/prepare.test.ts` now expects per-context
preparation instead of the former once-per-project behavior. `execution/exec.test.ts`
also verifies that an already completed service cannot end a later live service.
`execution/posix-process-tree.test.ts` checks zombie-only groups, exit races during
signalling, and preservation of permission failures for live consumers. These OS
boundary tests complement real descendant cleanup, including cancellation during
that cleanup, and Electron/Web acceptance.

`execution/session.test.ts` checks the platform-neutral ownership contract: root
exit does not release a directory, concurrent shutdown joins the existing disposal,
failed disposal retains claims, and each host closes its framework before backend
disposal. Independent commands drain while a host is still closing. The session
waits for every cleanup before releasing the workspace lock.
`execution/worker-process.test.ts` exercises the same real message channel
on both platforms, request/cancel acknowledgements, startup cancellation before
user code runs, stdin isolation from the coordinator, disposal of an unconnected
channel, unanswered requests after worker exit or test cancellation, and a real
connection with a long Unicode POSIX temporary directory.

Windows lifecycle regressions use real Job Objects: ordinary and detached
grandchildren acknowledge startup before their root and intermediate processes
exit, then A → B → A preparation must observe the previous descendant already
gone. A non-detached child may also be terminated by its Node parent; the detached
case exercises descendants surviving that parent. Another test kills the CLI and
checks that control-channel disconnection drains its job. Host-worker success,
failure and cancellation tests also exercise the same Windows owner. The watcher
listens on a unique named pipe before signalling readiness. Subsequent context
preparation and the final assertion both check that this pipe has disappeared.
Portable OS-boundary tests require every job's drain acknowledgement even after root exit
and preserve a cleanup failure while waiting for other jobs. These tests do not
replace execution on a real Windows runner.

`execution/windows-job-native.test.ts` executes the actual PowerShell/C# backend.
Its portable fixture regressions cover assertion, supervisor termination and
exit-wait failures: recorded PID recovery still runs and preserves the original
error. The coordinator-death lifecycle fixture uses the same PID fallback for
its known processes; locks and directories are removed only after cleanup succeeds.
It pauses immediately after the native process-creation call and kills the
supervisor before resumption, verifying that the suspended process already belongs
to the job and cannot leak. The pause is injected into the test's helper script,
without production environment switches. Other cases cover invalid executables,
concurrent startup cancellation, control-pipe disconnection, supervisor crashes,
test cancellation while a supervisor owns a live tree,
quoted shell commands in Unicode directories, and eight successive running-job
cancellations with eight callers joining each disposal; process/pipe resource
counts must return to their initial level after each cycle. Portable
`execution/windows-job.test.ts` fault injection covers unconnected startup,
including Ctrl+C exit before or after disposal starts, and separates the
bootstrap error from any transport cleanup error before a request is submitted.
It also covers
transport-cleanup failures, missing or delayed shutdown certification, a failed
supervisor despite certification, and bounded stop/control-close timeouts.
Both startup and shutdown also simulate an ineffective OS kill: disposal must
reject within its deadline while the exit observer retains the communication
resource until the owner actually exits.
Startup failure remains the root result; cleanup errors cannot replace it or
prevent the remaining resources from being released.

For repeated startup, failure and cancellation acceptance, run the following in
an isolated Windows checkout with locked dependencies. The complete Windows suite
below additionally covers multi-product switching and coordinator termination:

```powershell
1..5 | ForEach-Object {
  pnpm exec vitest run --maxWorkers 2 test/execution/windows-job-native.test.ts test/execution/windows-job.test.ts test/execution/worker-process.test.ts test/execution/session.test.ts test/helpers/test-execution.test.ts test/helpers/test-resources.test.ts
  if ($LASTEXITCODE -ne 0) { throw "Native lifecycle iteration $_ failed" }
}
```

Real-process integration suites use the process/workflow budgets defined above.
Local VM parallelism may be bounded explicitly; hosted CI retains default concurrency.
The key ownership contracts and representative regressions are:

- `execution/session.test.ts`: join every cleanup batch, preserve operation,
  framework and backend failures, retain uncertain claims, and release the
  workspace lock when cleanup succeeds even if the operation failed.
- `execution/exec.test.ts`: retain nonzero command results when tree cleanup also
  fails; real process inspection failures must still drain all controlled groups.
  A shared graceful-shutdown fixture retains both finite-command and multiple-service
  cases, checking that reporting follows every cleanup. Descendant tests observe
  startup and actual process state instead of waiting for a delayed side effect.
- `helpers/test-execution.test.ts`: cancel in-process CLI calls, including late
  signal-handler registration. After executions settle, restore global state
  even if cleanup reports failure; do not delete uncertain fixture directories.
  Stop callbacks release test gates even after timeout, and one callback failure
  must not prevent other executions from draining.
- `helpers/test-resources.test.ts`: register disposal before acquisition settles
  and join it before directory deletion. The parent owns an isolated runner's
  temporary parent directory before launch, so cancellation before any receipt
  cannot lose directory ownership. Real timeout, assertion/cleanup failure and
  cancellation before/after receipt exercise this boundary. POSIX shutdown
  assertions reject live workers but allow exited zombies awaiting reaping by
  their new parent; Windows assertions require the PID to disappear.
- `helpers/process-fixture.test.ts`: a stopped orphan and a reaped direct child
  are different assertions. `expectProcessStopped` rejects live consumers and
  inspection failures; `processExists` retains permission failures rather than
  mistaking them for disappearance. Direct worker tests still await their result
  and require the PID to disappear. PID fallback is limited to recorded fixtures.
- CLI-driven plugin generation belongs to `typegen/prepare-types.test.ts`, with
  the execution owner and native host budget; plugin-only tests do not launch
  an unmanaged CLI. `typegen/nuxt-preparation.test.ts` also checks cancellation
  after collection while a POSIX container is still draining.

`createTestExecution` owns in-process CLI/host calls and their cancellation;
`testResources` owns isolated subprocesses, pending acquisitions and temporary
roots. An isolated CLI is registered only with its resource scope, not also with
the in-process owner. Both reuse the same failure aggregation rules.
Gate release belongs to the execution's stop callback. Directory cleanup awaits
the owner; independent directories are all attempted even if one removal fails.
Explicit disposal outside finish hooks is reserved for ordering assertions and
per-iteration disposal.
Deferred preparation checks the required product/variant/target contexts and
their generated inputs, including active-target restoration, rather than fixed
host-evaluation counts.
Run the complete Windows suite (`pnpm test --maxWorkers 2`) and
`pnpm test:pack --profile platform` separately.
Repeated local ARM64 acceptance does not replace Windows x64 hosted checks or
establish compatibility with restrictive PowerShell policies.

The representative latest Vite packed consumer also generates its host config
and inputs from an ordered preparation array, builds A → B → A, executes each
artifact and verifies shared types after deleting generated inputs and running
explicit prepare. Native Nuxt and Electron/Web acceptance use the new context
preparation semantics. A workspace lock covers preparation, target execution and
child cleanup; execution/cleanup uncertainty retains the lock for manual recovery.
Distinct workspaces and arbitrary writes outside declared directories are
not automatically coordinated.
