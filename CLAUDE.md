# CLAUDE.md

Guidance for Claude Code (and contributors) working in this repository.

## What this is

`signalk-crows-nest` is a single [Signal K server](https://github.com/SignalK/signalk-server)
plugin. It imports points of interest from multiple marine data sources
(Garmin ActiveCaptain, OpenSeaMap via the OpenStreetMap Overpass API, the USCG
Light List of US Aids to Navigation, the NOAA ENC Direct database of wrecks,
obstructions, and underwater rocks, NOAA CO-OPS tide and current stations, the
USCG Local Notice to Mariners live safety feed, the NGA World Port Index, and
USACE locks and dams) and exposes them as Signal K `notes` resources so
chartplotters such as Freeboard-SK can display them. It also runs three safety
outputs: a proximity hazard alarm, a route-corridor hazard scan, and a bridge
air-draft check.

## Architecture rule: ONE plugin, modular files

This is the architectural rule for this repository. It must not be violated:

> One plugin, modular TypeScript files under `src/`, never split into multiple
> npm packages.

In practice:

- This repository ships exactly ONE npm package and ONE Signal K plugin.
- Keep the code modular by splitting it into focused files under `src/`.
- Never split the project into multiple npm packages or a monorepo.
- New functionality is a new module under `src/`, not a new package. A new POI
  data source is a new `InputModule` under `src/inputs/`, and a new consumer of
  POI data is a new `OutputModule` under `src/outputs/`, each registered in
  `src/index.ts`. This modular extension path is how the plugin grows, and it
  does not change the one-plugin rule.

## Layout

The code is organized into purpose-named directories under `src/`. A POI data
source is an "input"; a Signal K consumer of POI data is an "output". Each is a
self-contained module registered on one line in `src/index.ts`.

- `src/` - TypeScript source. The Node plugin (everything except `src/panel/`)
  is compiled to `dist/` by `tsc`; the React panel under `src/panel/` is
  bundled to `public/` by webpack.
  - `index.ts` - plugin entrypoint. Registers the input and output modules and
    hands them to the plugin factory. It holds no wiring of its own.
  - `plugin/` - the plugin shell.
    - `plugin.ts` - the plugin factory: assembles the config schema from the
      registries' fragments and owns the `start`/`stop` lifecycle, including
      the shared position monitor.
    - `plugin-config.ts` - merges the per-module config-schema fragments into
      the single schema the Signal K admin UI renders.
  - `inputs/` - POI data sources.
    - `poi-source.ts` - the `PoiSource` and `InputModule` contracts an input
      implements, plus the shared per-source policy helpers:
      `fetchDetailRecorded` (the miss-vs-outage detail policy),
      `fetchListWithOfflineFallback` (the offline list-fallback control flow
      the OpenSeaMap, NOAA ENC, and USACE sources share), and
      `staleSummariesWithinBbox` (the cheap-position-first stale-summary
      rebuild the fallback consumes).
    - `input-registry.ts` - holds the registered inputs and builds the
      aggregate `PoiSource` for a plugin start: it fans each list request out
      to every enabled input, namespaces resource ids with the producing
      source's slug, unions the results, records per-source status, and runs
      the dedupe pass. Its per-source status recording skips `recordListFetch`
      for a source whose request-scoped list provenance is local, skipped, or
      stale, so none is laundered into a reachable fetch.
    - `http-client.ts` - shared HTTP client plumbing for the queued clients
      (ActiveCaptain and Overpass): a concurrency-limited, depth-capped, and
      throttled request queue (overflow rejects the oldest waiter), retry
      with exponential backoff that honors HTTP 429/503 `Retry-After`, and a
      `close()` that aborts in-flight work.
    - `http-one-shot.ts` - the `requestText` one-shot GET the raw-client
      sources build on: it selects the `http`/`https` transport, buffers the
      body up to a fixed ceiling, enforces a wall-clock deadline, and honors an
      optional caller `AbortSignal`; plus `requestJson`, the status-guarded
      JSON envelope the ArcGIS protocol and the World Port Index client share.
      Those feeds are low-volume and deliberately skip the queue and retry of
      `http-client.ts`.
    - `http-conditional-get.ts` - the `conditionalGet` download envelope built
      on `http-one-shot.ts` and shared by the USCG Light List, USCG LNM, and
      NOAA CO-OPS clients: the ok / not-modified / error result union, the
      `If-Modified-Since` and `If-None-Match` request headers, the 304 branch,
      and the `Last-Modified` / `ETag` response-header extraction, leaving
      each caller its own body parsing.
    - `arcgis-query.ts` - the ArcGIS REST query protocol shared by the NOAA
      ENC Direct and USACE clients: the envelope and by-id query parameters,
      antimeridian envelope splitting and result deduplication, the JSON fetch
      with status guard, and the bounded
      `exceededTransferLimit` pagination loop, parameterized by a per-request
      URL resolver and an upstream label for error messages.
    - `arcgis-poi-source.ts` - the shared `PoiSource` factory the NOAA ENC
      Direct and USACE sources are built on. Both are ArcGIS REST point
      services that share the same fan-out, bbox-debounce, hydrated-detail-cache,
      offline-fallback, and US-waters gate patterns; the factory parameterizes
      the source-specific bits (layer keys, feature mappers, the client
      closures) so each source file is a thin config wrapper. A layer-query
      request fans out across every enabled layer in parallel via
      `Promise.allSettled`; a partial failure is served AND retained as a
      degraded result whose freshness is shortened to a minute, so the failed
      layer retries through background revalidation instead of the whole
      fan-out re-running per poll, and an all-layers failure rejects so the
      aggregate registry's reachability check trips correctly. Each client
      also verifies its pinned layer ids once per session against the layer
      metadata name, so a service republish that renumbers layers fails
      loudly instead of silently mislabeling another layer's features.
    - `refresh-scheduler.ts` - `startRefreshScheduler`, the periodic-refresh
      installer the USCG Light List, USCG LNM, and NOAA CO-OPS input modules
      share: the in-flight guard, the initial and periodic timers, and the
      close-wrap that clears both timers before chaining the source's own
      `close`. It also holds `loadStoreInBackground`, the cold-start store
      load those same three inputs kick off without awaiting: a load failure
      is logged and swallowed so plugin start is never blocked, leaving an
      empty index the next successful refresh repopulates.
    - `dedupe-pois.ts` - merges non-base POIs that duplicate an ActiveCaptain
      base POI, then runs a same-source pass that collapses internal
      duplicates within a configurable radius (default 150 feet, 45.72 m), so
      a feature reported by several sources becomes one corroborated note
      rather than overlapping markers. It also owns the `dedupeToggleSchema` /
      `dedupeRadiusSchema` config-fragment builders every non-base input's
      schema reuses.
    - `active-captain/` - the ActiveCaptain input: `active-captain-input.ts`
      (the `InputModule`), `active-captain-source.ts` (the `PoiSource` adapter
      over the client, cache, and store), `active-captain-client.ts` (the
      ActiveCaptain-specific HTTP client built on `http-client.ts`),
      `active-captain-types.ts` (the ActiveCaptain summary-API wire types,
      private to this input, plus the `poiTypeShowsReviews` review-type gate
      and the `isDefiniteAvailability` predicate the renderer, the section
      builder, and the rating filter all share so the popup star rating and
      the rating filter cannot diverge), `poi-cache.ts` (TTL detail cache
      with stale-on-error: a lapsed entry whose refetch fails, offline or
      API down, is served rather than rejected), `poi-store.ts`
      (the ActiveCaptain binding of the shared `detail-store.ts` disk store:
      the `PoiDetails` guard, the file name, and the version gate; long
      retention independent of the freshness TTL, so offline data survives
      restarts and hydrates as stale-but-usable),
      `poi-detail-renderer.ts`
      (Handlebars helpers and POI detail rendering), `templates.ts` (inlined
      Handlebars templates), `rating-filter.ts` (drops list entries below
      the configured minimum rating), and `active-captain-sections.ts` (builds
      the normalized `properties.crowsNest` detail sections from the
      `PoiDetails`, reusing the renderer's shared helpers, the note-field
      humanizer and the review-type gate, so the structured sections and the
      HTML cannot drift; reviews are emitted only for review-bearing POI types).
    - `openseamap/` - the OpenSeaMap input (OpenStreetMap marine data via the
      OSM Overpass API): `openseamap-input.ts` (the `InputModule`),
      `openseamap-source.ts` (the `PoiSource` adapter over the client, an
      in-memory detail cache, and the shared disk-backed detail store that
      hydrates the cache on a cold start so a restart offline still renders
      previously fetched elements; when an upstream list fails it falls back to
      rebuilding summaries from the hydrated cache within the requested bbox and
      records a stale serve (see `plugin-status.ts`), so previously visited
      areas reappear offline without laundering the outage into a reachable
      fetch; uses an underscore-separated internal id form
      like `node_123` so the slash in raw OSM ids never splits the resource
      URL), `overpass-client.ts` (the Overpass HTTP client built on
      `http-client.ts`, with the required `User-Agent`; it takes an ordered
      endpoint list, a primary plus any configured fallback mirrors, and fails
      over to the next on a failure so a single instance outage does not take
      the source offline, under a ninety-second wall-clock budget for the
      whole chain so the per-endpoint retry bounds cannot compound across
      mirrors. Its list query conditionally includes plain
      `leisure=marina` features only when the Harbours and moorings group is
      enabled, clamps oversized viewports, and threads an optional
      `AbortSignal` so an abandoned check cancels its in-flight requests),
      `seamark-mapping.ts` (one table mapping every `seamark:type` value to
      the plugin's `PoiType` union, a Freeboard-registered `:sk-` icon, and a
      plain-English label in lockstep, with isolated-danger marks rendered as
      hazards; exposes `seamarkLabel` to the detail renderer and defines the
      seamark feature groups), `openseamap-detail.ts` (the plain-English HTML
      detail renderer), `clearance.ts` (parses the OSM vertical-clearance tags for the
      bridge air-draft check), `openseamap-sections.ts` (the
      normalized-detail section builder), and `element-summary.ts` (the shared
      element-to-`PoiSummary` mapper extracted from the source so the icon,
      type, and name logic lives once).
    - `uscg-light-list/` - the USCG Light List input (US Aids to Navigation,
      US-only, defaults off): `uscg-light-list-input.ts` (the `InputModule`
      with the periodic refresh scheduler), `uscg-light-list-source.ts` (the
      `PoiSource` adapter over the client and store, with a position-gated
      `refreshAll` that follows each district from page 1 until NAVCEN has no
      more, because the page count moves without notice, and skips outbound
      HTTP when the vessel is outside US waters),
      `light-list-client.ts` (the NAVCEN HTTP client built on
      `http-one-shot.ts`, with conditional-GET via `If-Modified-Since` and
      `If-None-Match`), `light-list-store.ts` (the persistent on-disk index
      under the plugin data directory), `light-list-types.ts` (the parsed and
      wire record types, private to this input), `light-list-mapping.ts`
      (maps each AID_TYPE to the plugin's `PoiType` union and the matching
      Freeboard-registered `:sk-` icon, with isolated-danger marks rendered
      as hazards), `light-list-detail.ts` (renders the record's
      characteristic, structure, sectors, and remarks as plain-English HTML),
      and `light-list-sections.ts` (the normalized-detail section builder,
      reusing the renderer's humanizers).
    - `noaa-enc/` - the NOAA ENC Direct input (US authoritative wrecks,
      obstructions, and underwater rocks, US-only, defaults off):
      `noaa-enc-input.ts` (the `InputModule`), `noaa-enc-source.ts` (a thin
      wrapper that builds an `ArcGisSourceConfig` from the source-specific
      mappers and client, then delegates to the shared `arcgis-poi-source.ts`
      factory; the factory owns the layer fan-out, hydrated detail cache,
      offline stale fallback, and US-waters gate, and uses an
      underscore-separated id form like `wreck_12345` so the slash in
      `wreck/12345` does not split the resource URL),
      `enc-direct-client.ts` (the ArcGIS REST client built on
      `http-one-shot.ts`, with band-and-layer-id query and paging),
      `enc-direct-types.ts` (the ENC Direct wire types, including JSDoc on
      the wire-shape quirks: CATWRK as a decoded string, WATLEV as a
      number, OBJNAM frequently null), and `s57-mapping.ts` (the S-57 enum
      tables (WATLEV, QUASOU, TECSOU) plus per-layer `PoiType` and
      `:sk-` icon mappings, the `humanizeCategory` and `categoryLabel`
      readers for the decoded CATWRK/CATOBS strings, the `classifyDangerous`
      helper that turns a hazard's category into its dangerous or
      non-dangerous status, and `encDepthLabel`, the datum-tagged
      least-depth or charted-depth label shared by the HTML renderer and the
      section builder), `enc-direct-detail.ts` (the plain-English S-57 HTML
      detail renderer), and `noaa-enc-sections.ts` (the normalized-detail
      section builder).
    - `noaa-coops/` - the NOAA CO-OPS input (US tide and current stations,
      US-only, defaults off): `noaa-coops-input.ts` (the `InputModule` with the
      periodic refresh scheduler on `noaaCoopsRefreshHours`),
      `noaa-coops-source.ts` (the `PoiSource` over the client and store),
      `coops-client.ts` (the keyless mdapi client built on `http-one-shot.ts`
      with best-effort conditional GET), `coops-store.ts` (the on-disk station
      index under the plugin data directory), `coops-mapping.ts` (station to
      summary mapping; ids are `tide_<id>` / `current_<id>`),
      `coops-detail.ts` (the plain-English HTML renderer),
      `coops-sections.ts` (the normalized-detail section builder), and
      `noaa-coops-types.ts` (the mdapi wire types, private to this input).
    - `uscg-lnm/` - the USCG Local Notice to Mariners input (live US safety
      notices, US-only, defaults off): `uscg-lnm-input.ts` (the `InputModule`
      with the periodic refresh on `uscgLnmRefreshSeconds`, where a configured
      `0` means the default cadence, not no-cache), `uscg-lnm-source.ts` (the
      `PoiSource`; serves bbox-filtered from the in-memory record set),
      `lnm-client.ts` (the NAVCEN per-category GeoJSON client on
      `http-one-shot.ts` with conditional GET), `lnm-layers.ts` (the pinned
      file list and layer-to-`PoiType` mapping; danger layers map to `Hazard`
      so the alarms fire, and NAVCEN's overlapping-page quirk is neutralized
      by unioning records by business id), `lnm-store.ts` (the single-file
      on-disk store, pruned against the pinned catalog on each refresh so a
      retired page's notices stop serving), `lnm-detail.ts`, `lnm-sections.ts`, and `lnm-types.ts`
      (the notice and discrepancy wire shapes normalized into one
      kind-discriminated record).
    - `wpi/` - the NGA World Port Index input (worldwide ports, defaults
      off): `wpi-input.ts` (the `InputModule`), `wpi-source.ts` (the
      `PoiSource`; the authoritative NGA endpoint is not bbox-queryable, so
      the source single-flight fetches the full near-static dataset on the
      `wpiRefreshHours` cadence, holds it complete in the hydrated detail
      cache with a WPI-specific entry cap, and bbox-filters in memory per
      list call; a failed download starts a ten-minute cool-down during which
      list polls serve the last known ports instead of re-launching the
      multi-megabyte fetch), `wpi-client.ts` (the msi.nga.mil publications client on
      `http-one-shot.ts`), `wpi-mapping.ts` (Pub 150 coded-value decoding;
      ports map to `Marina` so they dedupe against ActiveCaptain markers),
      `wpi-detail.ts`, `wpi-sections.ts`, and `wpi-types.ts`.
    - `usace/` - the USACE locks and dams input (US inland waterways,
      defaults off; locks default on, dams default off because the National
      Inventory of Dams would bury the chart): `usace-input.ts` (the
      `InputModule`), `usace-source.ts` (a thin wrapper that builds an
      `ArcGisSourceConfig` and delegates to the shared `arcgis-poi-source.ts`
      factory, mirroring the NOAA ENC shape),
      `usace-client.ts` (the ArcGIS REST client on `http-one-shot.ts` with
      envelope query and paging), `usace-mapping.ts` (locks map to `Lock`
      and dams to `Dam`, the types the route-hazard scan treats specially;
      wire dimensions are feet, stored SI via `metersFromFeet`),
      `usace-detail.ts`, `usace-sections.ts`, and `usace-types.ts`.
  - `outputs/` - Signal K consumers of POI data.
    - `output.ts` - the `OutputModule`, `OutputHandle`, `OutputContext`, and
      `PositionScanContributor` contracts an output implements.
    - `output-registry.ts` - holds the registered outputs and starts the
      enabled ones. A failing `isEnabled` check or `start` is isolated and
      logged so one broken output cannot block the rest.
    - `alarm-retention.ts` - holds a point of interest at the position a list
      last reported it at, so a partial or failed upstream result cannot clear
      and re-raise a standing alarm. A held point clears on the ordinary exit
      geometry, or after thirty minutes unreported, whichever comes first.
    - `notes-resource/` - the `notes` resource output: `notes-resource-output.ts`
      (the `OutputModule` that registers the Signal K `notes` provider),
      `note-builder.ts` (turns a POI into a `notes` resource object, publishing
      the source-agnostic normalized detail on `properties.crowsNest` alongside
      the HTML description so a structured client can render it natively), and
      `resource-query.ts` (parses a resource query into a bounding box).
    - `proximity-alarm/` - the proximity-alarm output: `proximity-alarm-output.ts`
      (the `OutputModule`) and `proximity-alarms.ts` (emits Signal K hazard
      notifications, with hysteresis, near a Hazard).
    - `route-hazard/` - the route-corridor hazard output: `route-hazard-output.ts`
      (the `OutputModule`, which also resolves a too-low-bridge verdict when the
      bridge air-draft check is on), `route-hazard-alarms.ts` (emits Signal K
      route notifications, raised once and cleared once, with a
      clearance-specific message for a too-low bridge), `route-corridor.ts` (pure
      corridor geometry), and `course-reader.ts` (reads the active route from
      the Signal K Course API and forces a scan only when the resolved route
      actually changed, since external NMEA course sources re-publish an
      unchanged destination continuously).
    - `bridge-air-draft/` - the bridge air-draft check (US and worldwide,
      defaults off): warns when a bridge's vertical clearance is at or below the
      vessel air draft plus a configurable margin. `bridge-air-draft-output.ts`
      (the `OutputModule`, a proximity scan over Bridge POIs),
      `bridge-clearance-alarms.ts` (emits Signal K alarm notifications with the
      same raise-once, clear-once hysteresis as the proximity hazard alarm), and
      `bridge-clearance-resolver.ts` (resolves a bridge's clearance: a
      synchronous OpenSeaMap summary hit, or a deduped, cached ActiveCaptain
      detail fetch with a per-fetch timeout that releases the in-flight slot
      if the detail hangs and ignores any late response after that timeout).
      Built once per run and held on the plugin runtime, so `teardown` can
      `close` it: that drops the pending timeout timers and discards whatever
      a fetch outstanding at stop time eventually resolves to.
      The route-hazard output consumes this resolver too, for its route-ahead
      clearance warning.
  - `monitoring/` - `position-monitor.ts` subscribes to `navigation.position`,
    exposes the latest fix through `getCurrentPosition` (read by the US-only
    inputs to gate outbound HTTP), and drives the per-tick scan from the
    position-driven outputs' scan contributors. A contributor that declares an
    `alarmRadiusMeters` is re-evaluated against the last list on every position
    fix, while the list request itself stays on the tick throttle, so a hazard
    cannot cross the alarm radius unexamined without costing extra requests.
    `scan-cadence.ts` derives that sampling from the tightest declared radius.
  - `geo/` - `position-utilities.ts`: geo helpers (`toPosition` parsing,
    position to bounding box, great-circle `distanceMeters`, `unionBbox`,
    the antimeridian-aware `bboxContainsPoint` (a box whose `west` exceeds
    its `east` wraps across the 180-degree line), and `projectPointOntoLeg`
    for corridor geometry).
  - `status/` - `plugin-status.ts` (records request outcomes, produces a
    `StatusSnapshot`; besides list, detail, error, and skip outcomes it exposes
    `recordStaleServe` so a source that serves cached markers while its
    upstream is unreachable reads as in error, and `unreachableSources`, the
    cheap reader the notes output uses to append an offline note to the
    server-wide plugin status line. Request-scoped list provenance
    tells the aggregate registry whether a fulfilled list proves upstream
    reachability),
    `status-router.ts` (serves the snapshot as a directly registered,
    admin-only route through the host's public `PluginRouter` contract), and
    `status-types.ts` (the `StatusSnapshot` type, shared by plugin and panel).
  - `shared/` - source-agnostic contracts and helpers shared across the
    plugin: `types.ts` (the cross-module type contracts; ActiveCaptain-only
    wire types live next to the ActiveCaptain input, not here),
    `plugin-id.ts` (the plugin id, the canonical repo URL, and the shared
    `PLUGIN_USER_AGENT` every upstream client consumes, all in one
    module so a rename touches one place),
    `source-ids.ts` (the eight PoiSource id constants, the `SOURCE_SLUGS`
    runtime list, and the `SourceSlug` union derived from it, shared by the
    input modules and the panel; extracted so the browser-bundled panel can
    import them without pulling in any node-only dependencies the source
    modules reach),
    `longitude.ts` (the inclusive longitude-wrap helper shared by projection,
    bbox-cache neighbor prefetch, and Overpass span clamping),
    `poi-type-selection.ts` (maps the config POI-type toggles to the
    `poiTypes` string the aggregate source uses), `seamark-groups.ts` (the
    OpenSeaMap seamark group ids, labels, and config normalizer, the single
    source of truth consumed by the OpenSeaMap input, source, schema, and
    panel), `overpass-endpoints.ts` (the browser-safe single source of truth
    for the default Overpass endpoint, the vetted fallback-mirror suggestions,
    `resolvePrimaryEndpoint`, and `normalizeFallbackEndpoints`, shared by the
    OpenSeaMap input, the panel's normalize-config, and the fallback-endpoints
    field; `overpass.osm.ch` is deliberately excluded from the suggestions as a
    Switzerland-only extract), `us-waters.ts` (the `isInUsWaters` gate plus the
    `shouldSkipOutsideUsWaters` helper the US-only inputs call to skip
    outbound HTTP, and record the skip, when the vessel is outside US
    waters), `abort.ts` (the `combineAbortSignals`
    helper, shared by the queued HTTP client, that folds an optional caller
    signal into an `AbortSignal.any` and returns the lone signal when only one
    is defined),
    `concurrency.ts` (the `mapWithConcurrency` bounded-concurrency fan-out, a
    shared-cursor worker pool that runs an async operation over a list with a
    small number in flight and returns the results in input order, shared by the
    USCG Light List refresh),
    `bbox-debounce.ts`
    (the per-source geographic stale-while-revalidate cache, which snaps each
    viewport to a coarse tile so a small pan reuses the previous fetch, serves
    a stale tile immediately while revalidating it in the background,
    collapses a concurrent same-tile burst into one upstream request, and
    prefetches the neighbor tile in the background when a small viewport
    approaches a tile edge, so a vessel underway crosses the grid cliff onto
    a warm tile. A failed fetch is remembered on its tile and not retried for
    a one-minute cool-down (the per-poll retry storm guard), a vetoed partial
    result is retained as degraded with shortened freshness, and the
    cache-disabled mode still collapses concurrent identical requests onto
    one in-flight fetch; it depends on the node-only `lru-cache`), `bbox-debounce-bounds.ts`
    (the dependency-free, browser-safe companion holding the canonical
    `MIN_BBOX_DEBOUNCE_SECONDS` / `MAX_BBOX_DEBOUNCE_SECONDS` bounds, the
    per-source defaults, the `clampBboxDebounceSeconds` helper, and the
    `refreshSecondsSchema` config-fragment builder the at-runtime inputs share;
    split out of `bbox-debounce.ts` so the panel imports the bounds without
    pulling `lru-cache` into the browser bundle), `map-link.ts` (the
    OpenSeaMap-marker fallback deep link USCG Light List and NOAA ENC popups
    use), `html-escape.ts` (the shared `escapeHtml` helper every source's
    detail renderer consumes, plus `labeledParagraph`, the
    `<p><strong>Label:</strong> value.</p>` builder the structured detail
    renderers share, and `labeledMeters`, its meters-formatting sibling),
    `atomic-write-json.ts` (the async temp-file-and-rename JSON write the
    USCG Light List, USCG LNM, and NOAA CO-OPS stores share, with a commit-time
    lifecycle predicate that prevents a stopped run from publishing),
    `url-safety.ts` (the `safeLinkUrl` scheme allowlist both
    the Handlebars detail templates and the structured section builders gate a
    link value through), `notification-path.ts` (builds path-safe Signal K
    notification deltas, shared by the alarm outputs, with a `sourceSuffix`
    arg so proximity and route alarms get distinct `$source` brands),
    `notification-tracker.ts` (raise/clear bookkeeping shared by the
    proximity, route-hazard, and bridge air-draft outputs, keyed by the
    sanitized POI id so the in-memory and on-wire identities cannot drift,
    with a `clearStale` sweep and an episode clock that stamps `raisedAt` on
    the first `set` and preserves it across refreshes),
    `year-filter.ts` (the `filterByMinimumYear` helper plus the shared
    `MIN_YEAR` / `MAX_YEAR` / `DEFAULT_MINIMUM_YEAR` bounds, the
    `clampMinimumYear` helper, and the `minimumYearSchema` config-fragment
    builder), `rating.ts` (the `MIN_RATING` / `MAX_RATING` /
    `DEFAULT_MINIMUM_RATING` bounds and the `clampMinimumRating` helper),
    `cache-duration.ts`, `dedupe-radius.ts`, `refresh-hours.ts`,
    `scale-band.ts`, and `route-corridor.ts` (browser-safe single-source-of-truth
    homes for, respectively, the ActiveCaptain cache-duration bounds and schema;
    the dedupe merge-radius default and bounds; the refresh-hours bounds and
    schema the bulk-download sources share; the NOAA `ScaleBand` type plus
    constants; and the
    route-corridor-width bounds, `clampRouteCorridorWidth`, and schema),
    `config-schema.ts` (the `boundedNumberSchema` fragment constructor every
    bounds module's schema builder delegates to), `numbers.ts` (the
    `toFiniteNumber`, `finiteOrUndefined`, and `positiveFiniteNumber` narrowing
    helpers, the `isFiniteNumber` type guard, plus `isValidLatitude`,
    `isValidLongitude`, `isWireTruthy`, the `clampNumber` helper, the `roundTo`
    helper, and the `positiveCappedNumber` helper), `retry-after.ts` (the
    `parseRetryAfterMs` header parser shared by the queued upstream HTTP client),
    `strings.ts` (the `presentString` trim-and-reject-blank reader, plus
    `capitalizeFirst`), `debug.ts` (the `debugIsEnabled` guard), `cache.ts`
    (the `MAX_POI_CACHE_ENTRIES` and `MAX_BBOX_CACHE_ENTRIES` ceilings),
    `detail-store.ts` (the generic disk-backed detail store: an atomic-write,
    debounced, retention-bounded, entry-capped JSON store generic over the
    value type with a caller-supplied guard, node-only; the ActiveCaptain
    `poi-store.ts` binds it directly, and the OpenSeaMap, NOAA ENC, and USACE
    sources reach it through `hydrated-detail-cache.ts`, so a restart offline
    does not blank them), `hydrated-detail-cache.ts` (the LRU-plus-store
    lifecycle glue the OpenSeaMap, NOAA ENC, and USACE sources share: hydrates
    the detail LRU from disk at construction, mirrors inserts to the store, and
    on close flushes the pending write, drops the store reference so a late
    list resolution persists nothing, and clears the cache),
    `errors.ts` (the `createNotFoundError` helper that tags missing resource
    and property lookups with `code: 'ENOENT'` so Signal K returns HTTP 404),
    `relative-time-format.ts` (the `formatRelativeDelta` unit-stepping used by
    the ActiveCaptain detail renderer; the configuration panel uses
    `signalk-nearlcrews-ui`'s `RelativeAge`),
    `namespaced-id.ts` (the `splitOnFirstSeparator` helper, plus its
    `splitOnFirstUnderscore` wrapper), `time.ts` (the millisecond and
    second constants the relative-time formatters share), `length.ts` (the
    `METERS_PER_FOOT`, `METERS_PER_KM`, `METERS_PER_NAUTICAL_MILE`, and
    `METERS_PER_DEGREE` constants, and the `metersFromFeet` /
    `metersFromFeetInches` conversions), `format-meters.ts` (the
    `formatMeters` one-decimal meter formatter),
    `bridge-clearance.ts` (the bridge air-draft comparison: `readVesselAirDraft`,
    `bridgeBlocksVessel`, the margin bounds, and the config-fragment builders),
    `proximity-radius.ts` (the vessel-proximity alarm geometry shared by the
    proximity outputs: the radius bounds, `clampProximityAlarmRadius`,
    `proximityRadiusSchema`, `hysteresisThreshold`, and `vesselScanRadiusMeters`),
    `light-character.ts` (the IALA light-character humanizer the OpenSeaMap and
    USCG Light List detail renderers share), `self-paths.ts` (the
    `SELF_POSITION_PATH` and `SELF_SOG_PATH` constants), and
    `normalized-detail.ts` (the source-agnostic structured-notes schema:
    `NormalizedSection`, `NormalizedItem`, the item-`kind` union, the
    `schemaVersion`, and the shared `pushSection`, `textItem`, and
    `meterMeasureItem` builders).
  - `panel/` - federated React configuration panel. Root and reducer:
    `index.tsx` (Module Federation entry), `PluginConfigurationPanel.tsx`
    (the shared `PanelShell` frame, the status poll, the configuration state,
    and the shared `SaveActionBar`), `config-reducer.ts`,
    `normalize-config.ts`, plus the UI-metadata modules
    `active-captain-poi-types.ts` (the grouped options and collapsed
    selection summary), `source-status-pill.ts` (the pure `pillVariant` +
    `pillContent` helpers behind the per-source status pill on each card
    header and the detail line in its body), `select-all-state.ts` (the pure tri-state
    select-all derivation for the ActiveCaptain POI-type selector),
    `endpoint-validation.ts` (the usable-endpoint checks the two OpenSeaMap
    connection fields and the save bar report from, built on the same
    `usableEndpoint` predicate the plugin itself coerces with, so the panel and
    the plugin cannot drift on what counts as usable), `source-names.ts` (the
    display name per source, read by the accordion card titles and by the
    status section's jump buttons, including for a source the status snapshot
    carries no row for), `request-timeout.ts` (the panel-wide per-request
    timeout the status poller and the unit-preferences fetch share), and
    `unit-system.ts` (the React-free display-units module keyed off the server
    unit-preset's `categories.length.targetUnit`). `hooks/` holds `use-config`,
    `use-status` (which also exposes `lastUpdatedMs` and applies a brief
    post-save restart grace window), `use-unit-system`
    (resolves the display system from the server's unit preferences),
    `field-validity-context` (tracks per-field draft validity and discard reset
    versions across cards), and `use-save-verification` (polls the server config
    endpoint after Save to confirm persistence).
    `components/` holds the layout pieces: `StatusBar` (a shared `Section`
    holding the per-source health `Table` and the recent-error `Banner`),
    `DataSourcesSection` (the per-source accordion shell),
    `DataSourceCard` (one `CollapsibleSection` per source at heading level 3,
    with the enable `Checkbox` in its leading slot and the status pill in its
    actions slot), `ActiveCaptainSource`, `OpenSeaMapSource`,
    `UscgLightListSource`, `NoaaEncSource`, `NoaaCoopsSource`,
    `UscgLnmSource`, `WpiSource`, and `UsaceSource` (the per-source card
    bodies), `IncludeToggles` (the shared import-layers `CheckboxGroup` with
    its empty-selection warning), `AlertsSection` (the proximity,
    route-hazard, and bridge air-draft controls); plus the per-field
    components `LengthField`, `CacheDurationField`, `EndpointUrlField`,
    `FallbackEndpointsField`, `RatingFilterField`, `MinimumYearField`,
    `RefreshSecondsField`, `RefreshHoursField` (the bulk-download cadence
    field the USCG Light List, NOAA CO-OPS, and World Port Index cards
    share), `MergeWithActiveCaptain`, `ProximityAlarmFields`,
    `RouteHazardScanFields`, `BridgeAirDraftFields`,
    `ActiveCaptainPoiTypes`, and `SeamarkGroups`. Every component composes
    the shared `signalk-nearlcrews-ui` primitives directly (`NumberField`,
    `LabeledField`, `FieldGroup`, `Checkbox`, `CheckboxGroup`,
    `CollapsibleSection`, `Text`, `RelativeAge`); the panel carries no rename
    adapters, no draft hook, no inline style module, and no stylesheet of its
    own. The panel is a per-source accordion: the status section, a
    collapsible card per data source (each with an h4 Advanced disclosure),
    the Alerts section, the sticky save bar, and last the shared theme toggle,
    which `PanelShell` places with `themeToggle='end'` so chrome does not take
    the first tab stop ahead of the operator's own task. The shell carries no
    `title`, which keeps its sections at the level the Admin's card header
    expects; note that adding one would both derive a deeper heading level and
    make `themeToggle='between'` meaningful again.
    Card disclosure state lives at the panel root so the card bodies share one
    stable map.
- `test/` - `node:test` test suite, run through `tsx`.
- `docs/` - project documentation: the development guide, troubleshooting, the
  notes-resource integration guide (`notes-resource-format.md`), the Garmin API
  research notes, decision records, and maintainer notes.
- `assets/` - committed, published static files: `icons/` (the plugin icon as
  the master SVG plus 192-pixel and 512-pixel PNGs, with the 192 wired
  through the `signalk.appIcon` field), and
  `screenshots/` (the admin-panel and Freeboard-SK images declared under
  `signalk.screenshots` for the plugin-registry listing).
- `dist/` and `public/` - compiled plugin and bundled panel. Generated, not
  committed. They are published to npm alongside `assets/`, `CHANGELOG.md`, and
  `THIRD_PARTY_NOTICES.md` (see the `files` field in `package.json`). npm also
  includes `package.json`, `README.md`, and `LICENSE` by default.

## Toolchain

- Two TypeScript compilers, under npm aliases. `@typescript/native` is the
  real `typescript` package at 7.x; `scripts/tsc7.mjs` resolves its compiler
  by package name, and `npm run build:plugin` and `npm run typecheck` go
  through that wrapper (`tsconfig.json`, `tsconfig.panel.json`,
  `tsconfig.test.json`, `tsconfig.browser.json`). The bare `typescript` specifier is aliased to
  `@typescript/typescript6`, which provides the TypeScript 6 compiler API plus
  a `tsc6` binary, because typescript-eslint (through neostandard) imports that
  API and still declares a `typescript >=4.8.4 <6.1.0` peer range.
  `npm run typecheck:ts6` type-checks the same four projects under
  TypeScript 6 and runs inside `verify:fast`, so the compiler the lint rules
  reason with and the compiler that emits `dist/` cannot diverge silently.
  Never call the bare `tsc` binary from a script: the shim's own TypeScript 6
  dependency also declares `tsc`, so which package `node_modules/.bin/tsc`
  links to depends on install order. Dependabot does not bump npm-alias
  ranges, so both `typescript` and `@typescript/native` need a manual
  `npm outdated` check. Collapse back to one `typescript` dependency once
  typescript-eslint supports TypeScript 7.
- The React panel under `src/panel/` is bundled to `public/` by webpack as a
  Module Federation remote (`webpack.config.cjs`, `tsconfig.panel.json`),
  transpiled by `babel-loader` with Babel 8. Babel 8 declares
  `node: ^22.18.0 || >=24.11.0`, so the panel build toolchain needs Node
  22.18 or newer (or 24.11 or newer), which excludes Node 23 and Node 24.0
  through 24.10, while `engines.node` stays `^20.3.0 || >=22` for the plugin
  runtime: Signal K server itself requires Node 22, and a build-time major is
  not held back for a runtime lane. `npm run build:panel` goes through
  `scripts/build-panel.mjs`, which skips the webpack bundle with a printed
  notice on a Node below that floor (`scripts/panel-toolchain.mjs` holds the
  predicate, tested by `scripts/test-panel-toolchain.mjs` in `package:check`),
  because `public/` is a prebuilt release artifact that a Node 20 install
  never rebuilds. So `npm run build` and `npm test` stay green on Node 20:
  the build compiles the plugin and skips the panel, and the Babel contract
  test skips itself below Node 22. No CI lane runs `npm run build` on Node 20.
  The ci.yml Node 20 leg runs only what varies by Node, `build:plugin` and
  `test`, because lint, type checks, and the audits run once in the Node 22
  `verify` leg. It is the only Node 20 coverage: the Signal K plugin CI
  removed its armv7 (Cerbo GX) Node 20 job upstream, so it runs Node 22, 24,
  and 26 only, and no CI exercises 32-bit ARM. The React preset
  pins `development: false` so an unset `NODE_ENV`
  cannot select a development transform and emit `jsxDEV` calls that the
  bundled production `react/jsx-dev-runtime` does not implement, which breaks
  the panel at first render. The `test/panel-babel-config.test.ts` contract
  test locks this in.
- `signalk-nearlcrews-ui` supplies the panel shell (`PanelShell`, with
  the browser preflight and the error boundary built in), the theme system,
  the save bar (`SaveActionBar` plus `useUnsavedChangesGuard`), the numeric
  field (`NumberField`), collapsible sections, checkbox groups, the status
  indicators, and the relative-age formatter. It is pinned exactly, and
  `npm run check:panel` runs the library's own `snui-check-consumer` against
  the built remote. The static half checks the exact pin and its placement as a
  development dependency, the version stamp, no bundled React, the published
  share map (`signalk-nearlcrews-ui/federation`, which `webpack.config.cjs`
  spreads), the host loading contract, the module graph from
  `tmp/panel-stats.json` (which `build:panel` writes: one copy of the library,
  no stray React or React Aria copies, `--stats`), and the gzip size baseline in
  `scripts/panel-size-baseline.json`. `--styles` is not used: the panel has no
  CSS modules, and the check refuses a directory that holds none. On top of that,
  `--runtime --expose ./PluginConfigurationPanel --expect "Plugin status"`
  renders the built panel the way the Signal K Admin host does, on `node:vm`
  with no extra dependency, and asserts that the exposed module evaluates and
  mounts, that the production JSX runtime was bundled rather than the
  development one, that the version stamp reaches the markup, that the rendered
  panel contains its Plugin status section, and that the panel does not call
  `save` while it renders. That half needs a built `public/remoteEntry.js`,
  which `verify` already sequences before it. The `--expect` anchor is the same
  string `tests/browser/panel.spec.ts` asserts, so three places now depend on
  that heading text. The browser fixture (`fixtures/browser/main.tsx`) loads
  the built remote through `signalk-nearlcrews-ui/host-harness`, the library's
  stand-in for the Admin loader, and the browser tests read the theme choices
  by `data-snui-theme-choice` and the save confirmation from
  `PANEL_LABEL_DEFAULTS`.
  A fresh profile follows the host theme and falls back to Light; the
  configuration panel tour in README.md describes every theme choice, and is
  the only place that does. The host supplies React and React DOM `^19.2.0`
  singletons without bundled fallbacks.
- Two shared components own state the panel used to hold, so do not rebuild
  either by hand. `SaveActionBar` owns how long its saved message stays up,
  measured from `saveRequestedAt`, so the panel records that timestamp and
  keeps no timer, no duration constant, and no effect writing the prop back to
  null. `Banner` and `StatusIndicator` mount their live region before its
  first message when given `live`, and render nothing and occupy no space
  while empty, so the correct spelling is one always-mounted component with
  conditional CONTENT: `<Banner live="polite">{message}</Banner>`, never
  `{message && <Banner live="polite">{message}</Banner>}`. The conditional form
  builds the region and its first message in one commit, which screen readers
  do not announce reliably, and a hidden `LiveRegion` beside a conditional
  banner says the same words twice.
- `CollapsibleSection` defaults to `mountStrategy="retain"`, which wraps its
  children in React `Activity`. Collapsing runs every effect cleanup in the
  subtree and reopening re-runs those effects, while component state and refs
  survive. A mount effect is therefore NOT run-once. Any effect inside a
  retained section that resets state, reports validity upward, or holds an
  abortable request must be written to tolerate being replayed. The shared
  `NumberField` stores its draft beside the value it was typed against, so a
  collapse cannot discard an edit, and Discard reaches it through the shared
  `useResetDrafts()` rather than through an effect.
- The shared UI package is ESM-only, and every entry in its export map
  declares a `default` condition beside `import`, so Node's `require(esm)`
  (Node 20.19 and 22.12 or newer; the CI lanes install the latest Node 20,
  22, and 24) loads it from this CommonJS package. The `node:test` suite
  therefore imports the package's pure utilities and constants directly,
  `tsconfig.test.json` sets `module` and `moduleResolution` to `nodenext` so
  `tsc` accepts a `require` of an ES module (the plugin build keeps `node16`
  and never touches the package), and `test/shared-ui-package.test.ts` pins
  that contract together with the installed version. The components
  themselves still render only in the browser: keep component usage in the
  `.tsx` files webpack bundles, and import only utilities such as
  `formatRelativeAgeSince` or `resolveSaveActionBarState` from node-tested
  code. Verified 2026-09-06 on Node 24.20 with tsx 4; 0.8.2 and earlier
  carried only an `import` condition, which is why the panel used to keep its
  own relative-time formatter.
- The test suite (`tsconfig.test.json`) and the browser suite with its fixture
  (`tsconfig.browser.json`) are type-checked separately; all four configs run
  under `npm run typecheck`.
- ESLint 10 with [neostandard](https://github.com/neostandard/neostandard)
  flat config (`eslint.config.mjs`). The panel adds
  [`@eslint-react/eslint-plugin`](https://eslint-react.xyz), because neostandard
  carries no React rules for ESLint 10 and eslint-plugin-react does not support
  it. Everything under `src/` is also held to `no-floating-promises` and
  `no-misused-promises`: a rejection nobody handles takes the whole Signal K
  server down, so await it, handle it, or mark it `void` when it cannot reject.
- `.npmrc` fails an install that meets a lifecycle script `package.json` has not
  approved in `allowScripts`.
- `devEngines.runtime` keeps `onFail: "warn"`, and it must stay that way. The
  toolchain range starts at Node 22.22.2, while ci.yml runs a Node 20 matrix
  leg whose first step is `npm ci`. With `onFail: "error"` npm exits 1 with
  EBADDEVENGINES on a runtime outside the range, which would abort that leg
  before it tested anything. That leg is this repository's only Node 20
  defense, because the Signal K plugin CI has no Node 20 or armv7 job. Treat
  any proposal to normalize this to "error" as refuted.
- Node.js 20.3 or newer (the ActiveCaptain client uses `AbortSignal.any`).
  `engines.node` is `^20.3.0 || >=22` rather than `>=20.3.0`: `lru-cache`
  declares `20 || >=22` and deliberately excludes Node 21, so the plain
  lower bound advertised a runtime the dependency closure does not support.
- Tests run on `node:test` via `tsx`, so no separate test framework.

## Commands

- `npm run build` - build the plugin and the configuration panel.
- `npm run build:plugin` - compile `src/` to `dist/` with `tsc`.
- `npm run build:panel` - bundle the React panel to `public/` with webpack
  and write the module graph to `tmp/panel-stats.json` for `check:panel`;
  on a Node outside Babel 8's range it prints a notice and skips instead,
  because the
  panel toolchain (Babel 8) cannot run there.
- `npm run check:panel` - run the shared UI's consumer check against the
  built panel: exact pin, version stamp, host shares, module graph, and the gzip
  size baseline, then render it as the Admin host does and assert it mounts on the
  production JSX runtime with its Plugin status section present.
- `npm test` - run the test suite under `test/`.
- `npm run test:upstreams` - build the plugin and probe all eight live upstream
  data sources (`--allow-maintenance` tolerates transient upstream maintenance
  windows).
- `npm run typecheck` - type-check the plugin, the panel, the tests, and the
  browser suite without emitting.
- `npm run lint` - run code, Markdown, and spelling checks.
- `npm run lint:fix` - lint and auto-fix.
- `npm run verify:commit` - the fast commit gate: lint, documentation,
  spelling, formatting, workflow and script shape (`ci:workflows`), and dead
  code.
- `npm run verify` - run the complete local verification gate without
  browsers or the development-tree audit.
- `npm run verify:browser` - `verify` plus the cross-browser Playwright matrix.
- `npm run verify:release` - `verify:browser` plus the development-tree audit
  (`audit:full`). The publish workflow runs it.
- `npm run hooks` - enable the `.githooks/` pre-commit (`verify:commit`) and
  pre-push (`verify`) hooks, once per clone.
- `npm run test:integration` - mount the installed production panel in a
  running Signal K Admin UI (`SIGNALK_URL`). The ci.yml `signalk-admin` job
  installs the release tarball into signalk-server 2.26.0, the README panel
  floor, and `latest`, starts it, and runs this. Run it locally only against a
  throwaway server on a port other than 3000 and a temporary config directory.
- `npm run licenses` - regenerate `THIRD_PARTY_NOTICES.md` from the packages
  webpack bundles into the panel. `npm run licenses:check`, wired into
  `package:check`, verifies the committed file still matches the installed
  tree without paying for a webpack build.
- `npm run clean` - remove `dist/` and the panel build artifacts.
- `npm run prepack` - clean and rebuild before packaging or publishing (runs
  automatically on `npm pack` and `npm publish`).

## Conventions

- All new code is TypeScript under `src/`.
- Keep modules focused and small. Shared types belong in `src/shared/types.ts`.
- Do not edit `dist/` or `public/`; they are generated.
- Enable the git hooks once per clone with `npm run hooks`. The pre-commit
  hook runs `npm run verify:commit` and the pre-push hook runs
  `npm run verify`; neither runs a browser suite or the development-tree
  audit; the ci.yml `panel-browser` job runs the cross-browser suite once per
  push instead. `scripts/check-workflows.mjs` pins both hooks, the gate placement,
  workflow concurrency and timeouts, the Playwright browser installs (derived
  from `playwright.config.ts`), and the Admin integration matrix floor, with
  its rules tested by `scripts/test-workflow-guards.mjs`.
- The development-tree audit (`audit:full`) is never a push or pull request
  gate. It runs in `weekly.yml` and inside `verify:release`. The runtime audit
  (`audit:runtime`) gates every push inside `verify`.
- `weekly.yml` is the only workflow with a `schedule`, and it runs nothing that
  gates a change. GitHub switches off a workflow that has a schedule after 60
  days without repository activity, and its push and pull request runs stop with
  it, which is how this repository once lost its CodeQL, plugin CI, and workflow
  security checks. `weekly.yml` calls `codeql.yml` and `workflow-security.yml`
  for their weekly runs, so those two name their own concurrency groups: a
  called workflow sees its caller's name in `github.workflow`, and sharing the
  caller's group would cancel the caller. `scripts/check-workflows.mjs` enforces
  all of this. Plugin CI needs no schedule: the plugin registry reads up to 1,000
  runs of a release commit, so a later run cannot hide the one it credits.
- `README.md` carries NO relative Markdown file links. The Signal K App Store
  renders the npm README and rewrites relative IMAGE paths against the package
  root, but leaves every other link target untouched, so a relative link to
  `CHANGELOG.md`, `LICENSE`, `docs/`, or `.github/` is dead there. Name a
  shipped guide in plain text and use an absolute `https://github.com/...` URL
  only where a working link is essential. Relative image paths are correct as
  long as the file ships in the tarball, which is why `assets/screenshots/`
  stays relative. This shipped as a fix in 0.15.6. The rule does not apply to
  `docs/` or `.github/`, which are read on GitHub and are not packed.
  `scripts/check-package.mjs` enforces it with `scripts/readme-links.mjs`.
- The README carries exactly one `## What's new in X.Y.Z` section, describing
  the current release alone and matching the `package.json` version. Overwrite
  it every release rather than letting it accumulate.
- Write the product name as `Signal K` in prose. `signalk` stays as it is
  inside package names, keywords, paths, URLs, and the plugin id.
- No `prepare`, `preinstall`, or `postinstall` lifecycle script, ever. Build
  steps hang off `prepack`, and git hooks belong behind a non-lifecycle script
  a contributor opts into once. `scripts/check-package.mjs` fails the packaging
  gate on all three and its comment carries the reasoning: npm 10, which
  Node 22 bundles and the ci.yml Node 22 leg runs, executes `prepare` during
  `npm pack --ignore-scripts` and prints it on stdout, so any caller reading a
  bare pack capture takes that banner for the tarball name. The Signal K
  plugin CI installs npm 11 on its Node 22 lanes, which does not, but the rule
  stands for every other npm 10 caller.

## Shared skills

Domain expertise for this repository lives in the shared skills installed for both Codex and Claude Code from `~/src/nearlcrews-agent-toolkit` (Claude Code: `/skill-name`; Codex: `$skill-name`; both hosts also select them from their descriptions). Load these before working here:

- `signalk-development`: Signal K plugin and webapp lifecycle, server APIs, deltas, route security, package metadata, App Store, registry score, plugin CI, and release readiness.
- `maritime-ui`: the lookout, alarm, and helm-facing UI surfaces.
- `standardize-project-toolchain`: toolchain audits, lint, type, test, and CI alignment, and Node or TypeScript floor decisions.
- `better-accessibility, better-colors, better-layout, better-typography, and better-writing`: UI copy, layout, color, type, and accessibility.

To delegate, spawn a general-purpose subagent and tell it which of these to load; there are no per-host agent definitions.
