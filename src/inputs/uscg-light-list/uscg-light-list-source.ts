/**
 * USCG Light List POI source.
 *
 * Wraps the HTTP client and the on-disk store in a PoiSource. The list query
 * filters the in-memory index by bbox; `getDetails` is always a cache hit
 * because the full index is loaded into memory on start. Outbound HTTP is
 * gated on `isInUsWaters(currentPosition)`: a vessel that has left US waters
 * keeps its already-loaded index but issues no refresh against NAVCEN until
 * it returns.
 *
 * The districts are pinned here, but not their pages: a refresh follows each
 * district from page 1 until NAVCEN has no more.
 */

import type { LightListClient } from './light-list-client.js'
import type { LightListStore } from './light-list-store.js'
import { lightListRecordId } from './light-list-types.js'
import { LIGHT_LIST_POI_TYPE, recordSkIcon } from './light-list-mapping.js'
import { renderLightListDetail } from './light-list-detail.js'
import { buildLightListSections } from './light-list-sections.js'
import { withListProvenance, type PoiSource } from '../poi-source.js'
import { createNotFoundError } from '../../shared/errors.js'
import type { Bbox, PoiDetailView, PoiSummary, Position } from '../../shared/types.js'
import { shouldSkipOutsideUsWaters } from '../../shared/us-waters.js'
import { openSeaMapMarkerUrl } from '../../shared/map-link.js'
import { filterByMinimumYear } from '../../shared/year-filter.js'
import { mapWithConcurrency } from '../../shared/concurrency.js'
import type { PluginStatus } from '../../status/plugin-status.js'

import { USCG_LIGHT_LIST_SOURCE_ID } from '../../shared/source-ids.js'

/** Human-readable attribution credit for USCG Light List data. */
const ATTRIBUTION = '© USCG (US Government public domain)'

/**
 * The districts NAVCEN publishes, each with the page count it had when last
 * probed (December 2026). Every district is a run of `lightListD{NN}_{n}.geojson`
 * files starting at page 1.
 *
 * The count is a floor, not a limit: it only says how far to keep requesting
 * after a failed page. The refresh finds the real end of each district, because
 * the count moves without notice. NAVCEN has halved its page size, which doubled
 * the count, and a fixed table then dropped half of the list with every request
 * still answering 200.
 */
export const DISTRICTS: ReadonlyArray<readonly [string, number]> = [
  ['D01', 19], ['D02', 8], ['D05', 18], ['D07', 29], ['D08', 20],
  ['D09', 10], ['D11', 4], ['D13', 6], ['D14', 2], ['D17', 4]
]

/**
 * How many absent pages in a row end a district. One alone may be a page caught
 * while NAVCEN rewrites it, and must not retire the pages after it.
 */
const ABSENT_PAGES_AT_END = 2

/** Backstop on one district, should an upstream never report a missing page. */
const MAX_DISTRICT_PAGES = 100

/** What requesting one page came to. */
type PageOutcome =
  | { status: 'published', ids: readonly string[], ingested: number }
  | { status: 'absent', message: string }
  | { status: 'failed', message: string }

/** What refreshing one district came to. */
interface DistrictOutcome {
  /** Pages up to the end of the district, or up to where the refresh gave up. */
  pages: number
  /** Records ingested from pages that changed. */
  ingested: number
  /** One description per failed page. */
  failures: string[]
}

/** Split a store key such as `D01_10` into its district and page number. */
function parseKey (key: string): [district: string, page: number] {
  const [district = '', page = ''] = key.split('_')
  return [district, Number(page)]
}

/**
 * Whether a page mostly repeats records that earlier pages of its district have
 * already supplied. NAVCEN's pages do not overlap, but it leaves files behind
 * when an export shrinks, and those still answer 200 with outdated aids.
 */
function repeatsEarlierPages (ids: readonly string[], seen: ReadonlySet<string>): boolean {
  const repeated = ids.reduce((count, id) => seen.has(id) ? count + 1 : count, 0)
  return repeated * 2 > ids.length
}

/** Dependencies for {@link createUscgLightListSource}. */
export interface UscgLightListSourceConfig {
  /** The HTTP client that downloads NAVCEN district files. */
  client: LightListClient
  /** The on-disk store holding the merged index. */
  store: LightListStore
  /**
   * Hide records whose `MODIFIED_DATE` year is older than this. `0` (the off
   * sentinel) disables the filter; records with no modification date are
   * always included.
   */
  minimumYear: number
  /** Status recorder for per-source outcomes. */
  status: PluginStatus
  /** Returns the most recent vessel position, or undefined when unknown. */
  getCurrentPosition: () => Position | undefined
}

/**
 * The USCG Light List PoiSource extended with `refreshAll`, the periodic
 * refresh entry point owned by the input module. Declared as a public
 * extension of `PoiSource` so the input module reads it without casts and
 * the registry sees the source as a plain `PoiSource`.
 */
export interface UscgLightListSource extends PoiSource {
  /** Run one refresh pass across every page of every district. */
  refreshAll: (signal?: AbortSignal) => Promise<void>
}

/**
 * Concurrency cap for the parallel NAVCEN refresh, in districts. Each district's
 * pages are requested in order, so this is also the number of conditional GETs in
 * flight: four is well-mannered against a CDN-fronted static-file feed.
 */
const REFRESH_CONCURRENCY = 4

/** Create the USCG Light List PoiSource. */
export function createUscgLightListSource (
  config: UscgLightListSourceConfig
): UscgLightListSource {
  const { client, store, minimumYear, status, getCurrentPosition } = config

  /** Drop every stored page that `keep` rejects. */
  function pruneStoredPages (keep: (district: string, page: number) => boolean): void {
    const keys = Object.keys(store.snapshot().districts)
    store.pruneDistricts(new Set(keys.filter((key) => keep(...parseKey(key)))))
  }

  /**
   * Refresh one (district, page). `seen` holds the records earlier pages of the
   * district supplied in this pass. Failures are returned rather than recorded
   * onto the status, so the pass can aggregate: per-page error recording
   * flooded the small capped recent-errors list during a NAVCEN outage and
   * hid every other source's failures.
   */
  async function refreshOnePage (
    district: string, page: number, seen: ReadonlySet<string>, signal?: AbortSignal
  ): Promise<PageOutcome> {
    const previous = store.snapshot().districts[`${district}_${page}`]
    const previousHeaders = previous !== undefined
      ? {
          ...(previous.lastModified !== undefined ? { lastModified: previous.lastModified } : {}),
          ...(previous.etag !== undefined ? { etag: previous.etag } : {})
        }
      : undefined
    try {
      const result = await client.downloadDistrict(district, page, previousHeaders, signal)
      if (result.status === 'missing') return { status: 'absent', message: 'not published' }
      if (result.status === 'error') return { status: 'failed', message: result.message }
      const ids = result.status === 'ok'
        ? result.records.map(lightListRecordId)
        : previous?.ids ?? []
      if (repeatsEarlierPages(ids, seen)) {
        return { status: 'absent', message: 'repeats earlier pages' }
      }
      if (result.status === 'ok') {
        store.upsertDistrict(district, page, result.records, result.headers)
      }
      return { status: 'published', ids, ingested: result.status === 'ok' ? ids.length : 0 }
    } catch (error) {
      if (signal?.aborted === true) throw error
      return { status: 'failed', message: String(error) }
    }
  }

  /**
   * Refresh one district page by page until it ends, then drop any stored page
   * past the end. A failed page is neither the end nor a reason to stop short of
   * the pages known to exist, but nothing past those is requested after one, so
   * an outage costs a bounded number of requests.
   */
  async function refreshDistrict (
    district: string, expectedPages: number, signal?: AbortSignal
  ): Promise<DistrictOutcome> {
    const storedPages = Object.keys(store.snapshot().districts)
      .map(parseKey)
      .filter(([storedDistrict]) => storedDistrict === district)
      .map(([, page]) => page)
    const knownPages = Math.max(expectedPages, ...storedPages)
    const seen = new Set<string>()
    const failures: string[] = []
    let ingested = 0
    let absent: string[] = []
    for (let page = 1; page <= MAX_DISTRICT_PAGES; page++) {
      const outcome = await refreshOnePage(district, page, seen, signal)
      if (outcome.status === 'absent') {
        absent.push(`${district}_${page}: ${outcome.message}`)
        if (absent.length < ABSENT_PAGES_AT_END) continue
        const lastPage = page - absent.length
        if (lastPage === 0) {
          // A whole district does not retire overnight, so keep what is stored.
          return { pages: 1, ingested, failures: absent.slice(0, 1) }
        }
        pruneStoredPages((storedDistrict, storedPage) =>
          storedDistrict !== district || storedPage <= lastPage)
        return { pages: lastPage, ingested, failures }
      }
      // The district goes on, so an absent page before this one is a gap.
      failures.push(...absent)
      absent = []
      if (outcome.status === 'failed') {
        failures.push(`${district}_${page}: ${outcome.message}`)
        if (page >= knownPages) return { pages: page, ingested, failures }
        continue
      }
      ingested += outcome.ingested
      for (const id of outcome.ids) seen.add(id)
    }
    return { pages: MAX_DISTRICT_PAGES, ingested, failures }
  }

  async function refreshAll (signal?: AbortSignal): Promise<void> {
    // Drop districts NAVCEN no longer publishes. Runs before the US-waters gate:
    // it is a local operation with no outbound HTTP, and stale aids should
    // disappear regardless of where the vessel is.
    pruneStoredPages((district) => DISTRICTS.some(([published]) => published === district))
    if (shouldSkipOutsideUsWaters(getCurrentPosition, status, USCG_LIGHT_LIST_SOURCE_ID)) {
      return
    }
    // Concurrency-capped fan-out: a small worker pool pulls districts off the
    // shared cursor until the table is drained. Per-page failures are collected
    // and do not abort the rest of the pass.
    const outcomes = await mapWithConcurrency(DISTRICTS, REFRESH_CONCURRENCY,
      async ([district, expectedPages]) => await refreshDistrict(district, expectedPages, signal), signal)
    const failures = outcomes.flatMap((outcome) => outcome.failures)
    if (failures.length > 0) {
      // One aggregated error per pass, so a NAVCEN-wide outage occupies one
      // slot in the capped recent-errors list rather than all of them.
      const pages = outcomes.reduce((sum, outcome) => sum + outcome.pages, 0)
      status.recordError(
        USCG_LIGHT_LIST_SOURCE_ID,
        `Refresh failed for ${failures.length} of ${pages} pages (first: ${failures[0]})`
      )
    }
    // The store no-ops this flush if the run has been closed mid-refresh, so a
    // torn-down run cannot write over a freshly started one at the same dir.
    await store.flush()
    // The count reports what this pass actually ingested (0 when every page
    // answered 304), never the on-disk index size.
    if (failures.length === 0) {
      status.recordListFetch(
        USCG_LIGHT_LIST_SOURCE_ID,
        outcomes.reduce((sum, outcome) => sum + outcome.ingested, 0)
      )
    }
  }

  return {
    id: USCG_LIGHT_LIST_SOURCE_ID,
    // The aggregate's `poiTypes` argument is deliberately ignored, matching
    // the NOAA ENC source: that string is the ActiveCaptain type selection,
    // and this source's own enable toggle is its type filter (every record
    // is an aid to navigation).
    listPointsOfInterest: async (bbox: Bbox): Promise<PoiSummary[]> => {
      // The store's spatial tile index narrows the candidate set from the
      // full ~57,700-record map to the records in the bbox's tiles.
      const records = store.queryBbox(bbox)
      const result: PoiSummary[] = []
      for (const record of records) {
        const summary: PoiSummary = {
          id: lightListRecordId(record),
          type: LIGHT_LIST_POI_TYPE,
          position: { ...record.position },
          name: record.name,
          source: USCG_LIGHT_LIST_SOURCE_ID,
          // NAVCEN has no per-LLNR deep link, so the "view in a browser" link
          // falls back to an OpenSeaMap marker (see map-link.ts).
          url: openSeaMapMarkerUrl(record.position.latitude, record.position.longitude),
          attribution: ATTRIBUTION,
          skIcon: recordSkIcon(record)
        }
        // record.modifiedDate is already ISO-8601 UTC (parsed from epoch ms
        // by the client), so PoiSummary.timestamp accepts it as-is for the
        // year-filter helper.
        if (record.modifiedDate !== undefined) {
          summary.timestamp = record.modifiedDate
        }
        result.push(summary)
      }
      // Year filter is applied source-side so the rest of the pipeline
      // (dedupe, notes output, alarms) never sees filtered records.
      return withListProvenance(filterByMinimumYear(result, minimumYear), 'local')
    },
    getDetails: async (id: string): Promise<PoiDetailView> => {
      const records = store.snapshot().records
      const record = Object.hasOwn(records, id) ? records[id] : undefined
      if (record === undefined) {
        throw createNotFoundError(`No Light List record for "${id}"`)
      }
      const description = renderLightListDetail(record)
      const view: PoiDetailView = {
        name: record.name,
        position: { ...record.position },
        type: LIGHT_LIST_POI_TYPE,
        url: openSeaMapMarkerUrl(record.position.latitude, record.position.longitude),
        source: USCG_LIGHT_LIST_SOURCE_ID,
        attribution: ATTRIBUTION,
        description,
        // Normalized detail alongside the HTML: a structured client renders
        // these sections natively, a generic client renders `description`.
        sections: buildLightListSections(record),
        skIcon: recordSkIcon(record)
      }
      if (record.modifiedDate !== undefined) {
        view.timestamp = record.modifiedDate
      }
      // The light list is held in memory, so getDetails always serves from the
      // local index without issuing HTTP. A purely local serve is not evidence
      // of NAVCEN reachability, so it records no status: only the refresh path's
      // real requests drive apiReachable. This mirrors the OpenSeaMap and NOAA
      // ENC cache-hit paths, so a failing refresh is not masked while the user
      // clicks already-loaded markers.
      return view
    },
    // The store exposes its live record total in O(1) (per-record tile
    // bookkeeping). That avoids both the per-poll 57.7 k-key allocation of
    // `Object.keys(records).length` (the status snapshot polls every 5 s) AND
    // the stale over-count of summing the per-district `recordCount` metas,
    // which a partial-decode recovery leaves higher than the records actually
    // loaded.
    cacheSize: () => store.recordCount(),
    close: () => {
      // The refresh scheduler is owned by the input module, which clears its
      // timers before chaining onto this close. Closing the store makes an
      // in-flight refreshAll's final flush a no-op, so a late refresh cannot
      // write onto a torn-down or restarted run's store.
      store.close()
    },
    refreshAll
  }
}
