# Development

## Prerequisites

- Node.js 20.3 or newer, or 22 or newer (`engines.node` is
  `^20.3.0 || >=22`; Node 21 is excluded because `lru-cache` does not support
  it)
- Node.js `^22.22.2 || ^24.15.0 || ^26.0.0` for the complete development
  toolchain. The panel build alone needs the Babel 8 range
  (`^22.18.0 || >=24.11.0`), so Node 23 and Node 24.0 through 24.10 cannot
  build it.
- TypeScript 7 for builds and type checks, with TypeScript 6 beside it for
  the lint chain (both installed as dev dependencies under npm aliases; see
  the contributing guide)
- npm 12.0.2; `packageManager` pins that version for repository commands

## Setup

```bash
git clone https://github.com/NearlCrews/signalk-crows-nest.git
cd signalk-crows-nest
npm install
```

## Build commands

```bash
npm run build         # Build the plugin and the configuration panel
npm run build:plugin  # Compile src/ (excluding src/panel/) to dist/ with tsc
npm run build:panel   # Bundle the React panel to public/ with webpack and write tmp/panel-stats.json (skipped with a notice outside Babel 8's Node range)
npm run build:icons   # Copy the Signal K admin-UI icon set into public/assets/icons/
npm run watch:panel   # Rebuild the panel on every change while iterating on it
npm test              # Run the test suite under test/
npm run typecheck     # Type-check the plugin, panel, tests, and browser suite (no emit)
npm run typecheck:ts6 # The same four projects under the TypeScript 6 API the lint chain uses
npm run lint          # Lint with ESLint 10 and neostandard
npm run lint:fix      # Lint and auto-fix
npm run format        # Format source, documentation, and configuration files
npm run format:check  # Check formatting without writing files
npm run test:coverage # Run unit tests with coverage reporting
npm run test:browser  # Build and test the panel in Chromium
npm run test:upstreams # Build the plugin and probe all eight live upstream sources
npm run deadcode      # Report unused files, exports, and dependencies
npm run check:panel   # Check the built panel against the shared UI consumer contract, then render it as the Admin host does
npm run package:check # Validate package metadata and packed contents
npm run test:integration # Mount the installed panel in a running Signal K Admin UI (SIGNALK_URL)
npm run hooks         # Enable the pre-commit and pre-push hooks once per clone
npm run verify:commit # Run the fast commit gate (the pre-commit hook)
npm run verify        # Run the complete local verification gate (the pre-push hook)
npm run verify:browser # Add the full browser matrix
npm run verify:release # Add the full browser matrix and full dependency audit
npm run clean         # Remove dist/ and the panel build artifacts
```

`watch:panel` runs the same guarded bundler `build:panel` uses, so a Node below
the panel toolchain floor prints the skip notice instead of a raw Babel engine
error. Webpack clears `public/` on every rebuild, so run `npm run build:icons`
again after a watch session before packing or checking the package.

The `prepack` lifecycle runs `clean` then `build` automatically before
`npm pack` or `npm publish`. It does not run when a registry consumer installs
the published package.

## Architecture

The plugin imports points of interest (POIs) from multiple marine data sources
(Garmin ActiveCaptain, OpenSeaMap via the OpenStreetMap Overpass API, the USCG
Light List of US Aids to Navigation, NOAA ENC Direct's authoritative US
wrecks, obstructions, and underwater rocks, NOAA CO-OPS tide and current
stations, the USCG Local Notice to Mariners feeds, the NGA World Port Index,
and USACE locks and dams) and exposes them as Signal K `notes` resources, so
chartplotters such as Freeboard-SK can render them as an extra chart layer.

When the Signal K resources API receives a `notes` query, the plugin resolves
the query into a bounding box and asks the aggregate POI source for POIs in
that box. The aggregate fans the query out to every enabled input, namespaces
each resource id with its source slug, unions the results, and merges
duplicates that more than one source reports. POI detail summaries are fetched
lazily and rendered into HTML descriptions. The queued sources' HTTP clients
(ActiveCaptain and Overpass) rate-limit requests, retry `429` and `5xx`
responses with exponential backoff, and honor `Retry-After`; the low-volume
sources use a bounded one-shot client with a wall-clock deadline. A shared
conditional-GET envelope (`http-conditional-get.ts`) serves the periodic bulk
downloads (USCG Light List, Local Notice to Mariners, and NOAA CO-OPS), a
shared ArcGIS REST paging protocol (`arcgis-query.ts`) and a shared ArcGIS
POI source factory (`arcgis-poi-source.ts`) serve the bbox-queried services
(NOAA ENC Direct and USACE), and World Port Index downloads its full
snapshot on demand. ArcGIS requests split wrapped bounding boxes at the
antimeridian, and every long-running source carries plugin shutdown through an
`AbortSignal`. Disk-backed detail and dataset stores preserve usable data
across restarts.

The plugin ships its own configuration panel: a federated React app, loaded by
the Signal K admin UI through Module Federation, that replaces the generated
settings form with a live status section and grouped POI-type toggles. The
panel uses the exact `signalk-nearlcrews-ui` package pinned in `package.json`
for its shell, themes, and shared controls, while the Signal K host supplies
React and React DOM at `^19.2.0`. The theme toggle offers a host-matching
default, a device-matching choice, and Light, Dark, and Night; the
[configuration guide](configuration.md#panel-themes) describes what each
automatic choice follows. The panel build transpiles with Babel 8, whose React
preset keeps
`development: false` pinned (see the comment in `webpack.config.cjs` and the
`test/panel-babel-config.test.ts` contract test): a development transform would
emit runtime JSX that the bundled production React does not implement.

Signal K Admin currently disables Content Security Policy and does not expose
a documented style-nonce API to federated panels. Crow's Nest therefore does
not scan arbitrary host `script` or `style` elements for a nonce, because that
cannot establish a trusted value. An independently hardened host that enforces
a strict nonce-based `style-src` policy is unsupported for the embedded panel
until Signal K provides a trusted nonce contract. If that contract is added,
pass the host-provided value to `PanelShell`, which forwards it to
`PanelRoot` through its `styleNonce` prop.

## Project structure

A POI data source is an "input"; a Signal K consumer of POI data is an "output".
Each is a self-contained module registered on one line in `src/index.ts`.
See [CLAUDE.md](../CLAUDE.md) for the complete file-by-file module map.

| Path              | Role                                                                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts`    | Plugin entrypoint: registers input and output modules                                                                                                                                             |
| `src/plugin/`     | Plugin factory, config-schema assembly, and start/stop lifecycle                                                                                                                                  |
| `src/inputs/`     | Shared HTTP/ArcGIS/refresh/dedupe plumbing and the eight POI source directories (`active-captain/`, `openseamap/`, `uscg-light-list/`, `noaa-enc/`, `noaa-coops/`, `uscg-lnm/`, `wpi/`, `usace/`) |
| `src/outputs/`    | Signal K consumers: `notes-resource/`, `proximity-alarm/`, `route-hazard/`, `bridge-air-draft/`, and shared alarm retention                                                                       |
| `src/monitoring/` | `position-monitor.ts` and `scan-cadence.ts` driving per-tick scans                                                                                                                                |
| `src/geo/`        | Bounding-box, great-circle, and corridor-projection helpers                                                                                                                                       |
| `src/status/`     | Per-source status recorder, snapshot types, and admin-only router                                                                                                                                 |
| `src/shared/`     | Cross-module contracts, bounds/schema builders, caches, stores, and formatters                                                                                                                    |
| `src/panel/`      | Federated React configuration panel (bundled to `public/`), hooks, and components                                                                                                                 |
| `test/`           | `node:test` suites run through `tsx`                                                                                                                                                              |
| `dist/`           | Compiled plugin output (generated, not committed)                                                                                                                                                 |
| `public/`         | Webpack Module Federation output for the panel (generated, not committed)                                                                                                                         |
| `docs/`           | Project documentation                                                                                                                                                                             |
| `.github/`        | Community files, issue templates, and CI workflows                                                                                                                                                |

`dist/`, `public/`, `assets/`, `CHANGELOG.md`, and `THIRD_PARTY_NOTICES.md` are
allowlisted for npm (see the `files` field in `package.json`); npm also includes
`package.json`, `README.md`, and `LICENSE`. `assets/icons/` holds the Signal K
admin UI icon set: the master SVG, the 192-pixel PNG that `signalk.appIcon`
points at, and a 512-pixel PNG for listings that want a larger raster. The
`build:icons` script copies them under `public/assets/icons/` so the Signal K
admin's `express.static` mount can serve them at runtime.

## Testing

Tests run on the Node.js built-in `node:test` runner through `tsx`, so there is
no separate test framework. The suite lives under `test/`, with one test file
per module, named for the module it covers (for example,
`test/active-captain-client.test.ts` covers the HTTP client and
`test/position-monitor.test.ts` covers the per-tick scan).

`npm run typecheck` runs four `tsc` passes with no emit: the plugin runtime
(`tsconfig.json`, which excludes `test/` and `src/panel/`), the React panel
(`tsconfig.panel.json`), the test suite (`tsconfig.test.json`), and the browser
suite with its fixture (`tsconfig.browser.json`).

Enable the git hooks once per clone with `npm run hooks`. The pre-commit hook
runs `npm run verify:commit`: code, documentation, spelling, formatting,
workflow, and dead-code checks. The pre-push hook runs `npm run verify`, which
adds type checking, coverage, builds, the panel consumer check with its size
limit, package validation, and the runtime audit. Neither runs a browser or
the development-dependency audit. Run `npm run verify:browser` after a panel
change to add the full browser matrix, and `npm run verify:release` before a
release to add that matrix and the development-dependency audit.

CI runs `npm run verify` once on Node 22, builds the plugin and runs the unit
tests on Node 20, runs the cross-browser panel suite once in its
`panel-browser` job, and runs the `signalk-admin` job, which installs the
release tarball into a real Signal K server and mounts the production panel
through the Admin UI. To run that check locally, install `signalk-server` and the
packed tarball into a temporary directory, start the server on a free port
other than 3000 with `SIGNALK_NODE_CONFIG_DIR` pointing at that directory, and
run `npm run test:integration` with `SIGNALK_URL` set to its address. The
development-dependency audit runs in the weekly checks workflow rather than on
every push.

## Adding functionality

This repository ships exactly ONE npm package and ONE Signal K plugin. New
functionality is a new focused module under `src/`, never a new package or a
monorepo. A new POI data source is a new `InputModule` under `src/inputs/`, and
a new consumer of POI data is a new `OutputModule` under `src/outputs/`, each
registered in `src/index.ts`. Keep modules small and put shared types in
`src/shared/types.ts`. Every `PoiSummary` and `PoiDetailView` a source produces
must set `skIcon` to a Freeboard-registered icon name; the field is required, so
an omission is a compile error. See [CLAUDE.md](../CLAUDE.md) for the full
architecture rule and conventions.

### The four acquisition patterns

Every input follows one of four acquisition patterns. A new source should reuse
the matching transport, cache, lifecycle, and status machinery:

- **Queued at-runtime bounding-box query.** ActiveCaptain and OpenSeaMap query
  the current chart or alarm box through `src/inputs/http-client.ts`. The shared
  queue limits concurrency, throttles each upstream, retries selected transient
  statuses with `Retry-After`, and aborts queued and in-flight work on close.
  Their geographic stale-while-revalidate caches suppress duplicate viewport
  bursts while keeping the chart responsive, remember a failed tile fetch for
  a one-minute cool-down so a dead upstream is not re-queried per poll, and
  keep the single-flight collapse even when a user disables the cache.
- **One-shot ArcGIS bounding-box query.** NOAA ENC Direct and USACE fan a list
  request across the configured layers, page each result through
  `src/inputs/arcgis-query.ts`, and keep raw features in a hydrated detail
  cache. Both sources are thin wrappers over the shared
  `src/inputs/arcgis-poi-source.ts` factory, which owns the layer fan-out,
  bbox-debounce, offline stale fallback, and US-waters gate. Wrapped boxes are
  split into ordinary ArcGIS envelopes and merged by object identity. This
  pattern fits bbox-aware services whose result sets are bounded but whose
  protocol does not need the queued client's retries.

- **Periodic download with conditional GET.** `src/inputs/uscg-light-list/`
  is the reference: it fetches the full NAVCEN district file set on a
  background scheduler (default daily), records HTTP `Last-Modified` and
  `ETag` responses, and replays them as `If-Modified-Since` and
  `If-None-Match` headers on the next refresh. The parsed records land in an
  on-disk index under the plugin data directory, so list queries are served
  entirely from memory and survive a restart. This pattern fits datasets
  that are large but rarely change. The NOAA CO-OPS
  (`src/inputs/noaa-coops/`) and USCG Local Notice to Mariners
  (`src/inputs/uscg-lnm/`) inputs follow it too. The scheduler lives in
  `src/inputs/refresh-scheduler.ts`, the conditional-GET envelope in
  `src/inputs/http-conditional-get.ts`, and the crash-safe store write in
  `src/shared/atomic-write-json.ts`.
- **On-demand full snapshot.** World Port Index has no bbox endpoint and no
  conditional validators. `src/inputs/wpi/` downloads the complete worldwide
  set through `http-one-shot.ts` on the first request and after its configured
  freshness period, replaces the prior snapshot atomically, and filters the
  in-memory rows by bbox. Its hydrated store is the offline fallback. A failed
  download starts a ten-minute cool-down (`FAILED_REFRESH_RETRY_MS` in
  `wpi-source.ts`) during which list polls serve the last known ports instead
  of re-launching the multi-megabyte fetch against a failing upstream.

Every list result carries request-scoped provenance: `fresh`, `local`,
`skipped`, or `stale`. The aggregate marks a source reachable only for a fresh
upstream result, so a concurrent cache hit or intentional skip cannot overwrite
a real failure. A source that serves stale disk data records the outage while
still returning usable markers. New async work must also honor source close,
recheck lifecycle state immediately before persistence, and avoid recording a
late result onto a later plugin run.

The US-only inputs (USCG Light List, NOAA ENC Direct, NOAA CO-OPS, USCG
Local Notice to Mariners, and USACE) are gated on the vessel position: they
call `shouldSkipOutsideUsWaters` (in `src/shared/us-waters.ts`), which reads
`InputContext.getCurrentPosition`, checks `isInUsWaters`, and records the skip,
so the source issues no outbound HTTP when the vessel has left US waters. A new
US-only source follows the same pattern.

Each input is registered on one line in `src/index.ts`. The
`InputModule.configSchema` fragment is merged automatically into the
plugin schema by the input registry; the matching panel card is added to
`src/panel/components/DataSourcesSection.tsx` with `DataSourceCard` as the
collapsible shell. Per-source dedupe against the ActiveCaptain base layer
is opt-in via `InputModule.isDedupeEnabled` and a `<source>Dedupe` config
key.

A source whose wire data carries a date per record can opt into the
earliest-year filter by populating `PoiSummary.timestamp` (ISO-8601 UTC)
and calling `filterByMinimumYear` from `src/shared/year-filter.ts` at the
end of `listPointsOfInterest`. The matching panel card mounts the shared
`MinimumYearField` component with a source-specific label and hint, and
the input module's config-schema fragment adds the source's
`<source>MinimumXxxYear` key normalized to the off sentinel `0` or the shared
`[MIN_YEAR, MAX_YEAR]` range. Three sources today follow this pattern: NOAA ENC
Direct, USCG Light List, and OpenSeaMap.

For details of the ActiveCaptain API the client talks to, see
[docs/garmin-api.md](garmin-api.md).

## Releasing

The release process and checklist live in
[docs/maintainers/releasing.md](maintainers/releasing.md).

## Contributing

See [CONTRIBUTING.md](../.github/CONTRIBUTING.md). In short: fork, create a
feature branch from `main`, make changes with proper TypeScript types, add
tests for new functionality, ensure lint, type-check, tests, and the build all
pass, then open a pull request.
