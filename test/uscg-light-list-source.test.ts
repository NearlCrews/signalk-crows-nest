/**
 * Tests for the USCG Light List PoiSource adapter.
 *
 * The adapter wraps the HTTP client and the on-disk store in a PoiSource:
 * `listPointsOfInterest` filters the in-memory index by bbox; `getDetails`
 * reads from the in-memory map; `refreshAll` iterates the (district, page)
 * pairs and gates the outbound HTTP on `isInUsWaters` so a vessel that has
 * left US waters keeps its already-loaded index without issuing a refresh.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createUscgLightListSource,
  DISTRICTS
} from '../src/inputs/uscg-light-list/uscg-light-list-source.js'
import { USCG_LIGHT_LIST_SOURCE_ID } from '../src/shared/source-ids.js'
import { createLightListStore } from '../src/inputs/uscg-light-list/light-list-store.js'
import type {
  DownloadResult,
  LightListClient
} from '../src/inputs/uscg-light-list/light-list-client.js'
import type { LightListStore } from '../src/inputs/uscg-light-list/light-list-store.js'
import type { LightListRecord } from '../src/inputs/uscg-light-list/light-list-types.js'
import { createStubStatus } from './helpers.js'

/** The page count the source expects for one district. */
function expectedPages (district: string): number {
  const entry = DISTRICTS.find(([id]) => id === district)
  assert.ok(entry !== undefined, `${district} is a published district`)
  return entry[1]
}

/** Every page the source expects, across all districts. */
const EXPECTED_TOTAL = DISTRICTS.reduce((sum, [, pages]) => sum + pages, 0)

/**
 * A fake NAVCEN that publishes `pages[district]` pages (the expected count when
 * omitted), answers each with `page`, and reports every later page as missing.
 */
function publishingClient (
  pages: Record<string, number> = {},
  page: (district: string, page: number) => DownloadResult = () => ({ status: 'not-modified' })
): { client: LightListClient, requested: string[] } {
  const requested: string[] = []
  return {
    requested,
    client: {
      downloadDistrict: async (district, number): Promise<DownloadResult> => {
        requested.push(`${district}_${number}`)
        return number <= (pages[district] ?? expectedPages(district))
          ? page(district, number)
          : { status: 'missing' }
      }
    }
  }
}

/** A fake client that answers "not-modified" for every published page. */
function fakeClient (): LightListClient {
  return publishingClient().client
}

function sampleRecord (overrides: Partial<LightListRecord> = {}): LightListRecord {
  return {
    llnr: 12345,
    name: 'Test Light',
    position: { latitude: 42.0, longitude: -71.0 },
    district: 'D01',
    volume: 1,
    source: 'usclightlist',
    inactive: false,
    ...overrides
  }
}

function loadOne (store: LightListStore, record: LightListRecord = sampleRecord()): void {
  store.upsertDistrict('D01', 1, [record], {})
}

test('a refresh in flight when close() runs does not flush after stop', async () => {
  // On plugin stop (or a config-change restart) the input module clears the
  // scheduler timers and calls the source's close while a refreshAll may still
  // be running. That late refresh must not flush onto a torn-down (or a freshly
  // restarted) run's store at the same data dir. A fake store counts flushes.
  let flushes = 0
  let closed = false
  const fakeStore: LightListStore = {
    load: async () => ({ generated: '', districts: {}, records: {} }),
    upsertDistrict: () => {},
    pruneDistricts: () => {},
    flush: async () => { if (!closed) flushes += 1 },
    snapshot: () => ({ generated: '', districts: {}, records: {} }),
    recordCount: () => 0,
    close: () => { closed = true },
    queryBbox: () => []
  }
  const { status } = createStubStatus()
  const source = createUscgLightListSource({
    client: fakeClient(),
    store: fakeStore,
    minimumYear: 0,
    status,
    getCurrentPosition: () => undefined
  })
  const pass = source.refreshAll() // fans out; suspends awaiting the downloads
  source.close() // stop while the refresh is in flight
  await pass
  assert.equal(flushes, 0, 'a refresh completing after close must not flush')
})

test('an aborted refresh cancels active downloads and stops dequeuing pages', async () => {
  let calls = 0
  const client: LightListClient = {
    downloadDistrict: async (_district, _page, _headers, signal) => {
      calls++
      return await new Promise<DownloadResult>((_resolve, reject) => {
        signal?.addEventListener('abort', () => { reject(signal.reason) }, { once: true })
      })
    }
  }
  const store: LightListStore = {
    load: async () => ({ generated: '', districts: {}, records: {} }),
    upsertDistrict: () => {},
    pruneDistricts: () => {},
    flush: async () => {},
    snapshot: () => ({ generated: '', districts: {}, records: {} }),
    recordCount: () => 0,
    close: () => {},
    queryBbox: () => []
  }
  const source = createUscgLightListSource({
    client,
    store,
    minimumYear: 0,
    status: createStubStatus().status,
    getCurrentPosition: () => undefined
  })
  const controller = new AbortController()
  const pass = source.refreshAll(controller.signal)
  await Promise.resolve()
  controller.abort()

  await assert.rejects(pass)
  assert.equal(calls, 4, 'only the initial worker pool started downloads')
})

test('listPointsOfInterest filters by bbox and tags every summary with the source', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'll-src-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    loadOne(store)
    const { status } = createStubStatus()
    const source = createUscgLightListSource({
      client: fakeClient(),
      store,
      minimumYear: 0,
      status,
      getCurrentPosition: () => undefined
    })
    const inside = await source.listPointsOfInterest(
      { south: 41, west: -72, north: 43, east: -70 }, '')
    assert.equal(inside.length, 1)
    assert.equal(inside[0].source, USCG_LIGHT_LIST_SOURCE_ID)
    assert.equal(inside[0].id, 'v1_12345')
    assert.equal(inside[0].type, 'Navigational')
    assert.equal(inside[0].skIcon, 'navigation-structure')
    // The deep link points at OpenSeaMap with a marker at the record's
    // lat/lon; the canonical NAVCEN search-result deep link returns 404.
    assert.ok(inside[0].url.includes('map.openseamap.org'))
    assert.ok(inside[0].url.includes('mlat=42'))
    const outside = await source.listPointsOfInterest(
      { south: 0, west: 0, north: 1, east: 1 }, '')
    assert.equal(outside.length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('getDetails returns a fully rendered detail view with attribution', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'll-src-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    loadOne(store, sampleRecord({ remark: 'Visible 015° to 195°' }))
    const { events, status } = createStubStatus()
    const source = createUscgLightListSource({
      client: fakeClient(),
      store,
      minimumYear: 0,
      status,
      getCurrentPosition: () => undefined
    })
    const view = await source.getDetails('v1_12345')
    assert.equal(view.source, USCG_LIGHT_LIST_SOURCE_ID)
    assert.equal(view.type, 'Navigational')
    assert.ok(view.description !== undefined)
    assert.ok(view.description.includes('Visible 015° to 195°'))
    // The credit no longer rides inline in the description; it lives on
    // `properties.attribution` of the produced note (covered by the
    // note-builder tests). This source-level check confirms the inline
    // footer has been removed.
    assert.doesNotMatch(view.description, /crows-nest-attribution/)
    // getDetails serves from the in-memory index with no HTTP, so it records
    // no reachability evidence: a local serve must not flip apiReachable and
    // mask a failing NAVCEN refresh. This mirrors the OpenSeaMap and NOAA ENC
    // cache-hit paths.
    assert.ok(!events.includes(`detail-ok:${USCG_LIGHT_LIST_SOURCE_ID}`))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('getDetails rejects for an unknown id', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'll-src-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    const { status } = createStubStatus()
    const source = createUscgLightListSource({
      client: fakeClient(),
      store,
      minimumYear: 0,
      status,
      getCurrentPosition: () => undefined
    })
    await assert.rejects(
      () => source.getDetails('does-not-exist'),
      (error: Error & { code?: string }) => error.code === 'ENOENT'
    )
    await assert.rejects(
      () => source.getDetails('toString'),
      (error: Error & { code?: string }) => error.code === 'ENOENT'
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('refreshAll skips outbound HTTP when the vessel is outside US waters', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'll-src-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    const { events, status } = createStubStatus()
    let calls = 0
    const client: LightListClient = {
      downloadDistrict: async (): Promise<DownloadResult> => {
        calls++
        return { status: 'not-modified' }
      }
    }
    const source = createUscgLightListSource({
      client,
      store,
      minimumYear: 0,
      status,
      // Sydney Harbour, decidedly not US.
      getCurrentPosition: () => ({ latitude: -33.85, longitude: 151.22 })
    })
    await source.refreshAll()
    assert.equal(calls, 0)
    assert.ok(events.some(event => event.startsWith(`skipped:${USCG_LIGHT_LIST_SOURCE_ID}`)))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('refreshAll requests every expected page when the vessel is in US waters', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'll-src-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    const { client, requested } = publishingClient()
    const source = createUscgLightListSource({
      client,
      store,
      minimumYear: 0,
      status: createStubStatus().status,
      // Boston Harbor.
      getCurrentPosition: () => ({ latitude: 42.36, longitude: -71.05 })
    })
    await source.refreshAll()
    for (const [district, pages] of DISTRICTS) {
      // Two pages past the last one confirm that the district ends there.
      const expected = Array.from({ length: pages + 2 }, (_unused, index) => `${district}_${index + 1}`)
      assert.deepEqual(requested.filter((key) => key.startsWith(`${district}_`)), expected)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('refreshAll follows a district past its expected page count', async () => {
  // NAVCEN halved its page size, which doubled the page count, and a fixed
  // page table then dropped every aid past the old last page.
  const dir = await mkdtemp(join(tmpdir(), 'll-grow-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    const grown = expectedPages('D11') + 3
    const { client } = publishingClient({ D11: grown }, (district, page) => district === 'D11'
      ? { status: 'ok', records: [sampleRecord({ llnr: page, district })], headers: {} }
      : { status: 'not-modified' })
    const { events, status } = createStubStatus()
    const source = createUscgLightListSource({
      client,
      store,
      minimumYear: 0,
      status,
      getCurrentPosition: () => ({ latitude: 42.36, longitude: -71.05 })
    })
    await source.refreshAll()
    assert.equal(store.recordCount(), grown, 'every published page is ingested')
    assert.ok(events.includes(`list:${USCG_LIGHT_LIST_SOURCE_ID}:${grown}`),
      'the pages past the end are not failures')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('files left behind by a larger export are not read as further pages', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'll-left-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    store.upsertDistrict('D11', 3, [sampleRecord({ llnr: 99, district: 'D11' })], {})
    // Pages 1 and 2 are the live export. Pages 3 and 4 are older files that
    // repeat it, and one still carries a retired aid.
    const files = [[1, 2, 3], [4, 5, 6], [2, 3, 99], [4, 5, 6]]
    const { client } = publishingClient({ D11: files.length }, (district, page) => district === 'D11'
      ? { status: 'ok', records: (files[page - 1] ?? []).map((llnr) => sampleRecord({ llnr, district })), headers: {} }
      : { status: 'not-modified' })
    const { events, status } = createStubStatus()
    const source = createUscgLightListSource({
      client,
      store,
      minimumYear: 0,
      status,
      getCurrentPosition: () => ({ latitude: 42.36, longitude: -71.05 })
    })
    await source.refreshAll()
    assert.deepEqual(Object.keys(store.snapshot().records), ['v1_1', 'v1_2', 'v1_3', 'v1_4', 'v1_5', 'v1_6'])
    assert.ok(!events.some((event) => event.startsWith('error:')), 'a leftover file is not a failure')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a missing page between published pages is a failure, not the end of the district', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'll-gap-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    store.upsertDistrict('D11', 2, [sampleRecord({ llnr: 2, district: 'D11' })], {})
    store.upsertDistrict('D11', 3, [sampleRecord({ llnr: 3, district: 'D11' })], {})
    const { client } = publishingClient({}, (district, page) =>
      district === 'D11' && page === 2 ? { status: 'missing' } : { status: 'not-modified' })
    const { events, status } = createStubStatus()
    const source = createUscgLightListSource({
      client,
      store,
      minimumYear: 0,
      status,
      getCurrentPosition: () => ({ latitude: 42.36, longitude: -71.05 })
    })
    await source.refreshAll()
    assert.equal(store.recordCount(), 2, 'the stored pages survive the gap')
    assert.ok(events.some((event) => event.startsWith('error:') && event.includes('D11_2')))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a district with no published page is a failure and keeps its stored pages', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'll-gone-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    store.upsertDistrict('D11', 1, [sampleRecord({ llnr: 1, district: 'D11' })], {})
    const { events, status } = createStubStatus()
    const source = createUscgLightListSource({
      client: publishingClient({ D11: 0 }).client,
      store,
      minimumYear: 0,
      status,
      getCurrentPosition: () => ({ latitude: 42.36, longitude: -71.05 })
    })
    await source.refreshAll()
    assert.equal(store.recordCount(), 1)
    assert.ok(events.some((event) => event.startsWith('error:') && event.includes('D11_1')))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a failed district download records an error and keeps the stored page', async () => {
  // Every wire failure reaches the source as an error result, the client's
  // "the page arrived full and nothing parsed" report included, and none of
  // them may reach `upsertDistrict`: replacing the page would drop every
  // stored aid and take the proximity alarm quiet, and advancing the
  // validators would earn a 304 against the bad body and make the outage
  // stick until NAVCEN changed again.
  const dir = await mkdtemp(join(tmpdir(), 'll-src-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    store.upsertDistrict('D01', 1, [sampleRecord()], {
      lastModified: 'Mon, 01 Sep 2026 00:00:00 GMT',
      etag: '"good"'
    })
    const { events, status } = createStubStatus()
    let downloads = 0
    const client: LightListClient = {
      downloadDistrict: async (): Promise<DownloadResult> => {
        downloads++
        return { status: 'error', message: 'HTTP 500' }
      }
    }
    const source = createUscgLightListSource({
      client,
      store,
      minimumYear: 0,
      status,
      // Boston Harbor.
      getCurrentPosition: () => ({ latitude: 42.36, longitude: -71.05 })
    })
    await source.refreshAll()
    assert.ok(events.some(event => event.startsWith(`error:${USCG_LIGHT_LIST_SOURCE_ID}`)))
    assert.ok(!events.some(event => event.startsWith(`list:${USCG_LIGHT_LIST_SOURCE_ID}`)),
      'a failed pass must not report a successful fetch')
    assert.equal(store.recordCount(), 1, 'the stored aid survives a failed refresh')
    assert.equal(downloads, EXPECTED_TOTAL, 'an outage never requests pages past the expected ones')
    const meta = store.snapshot().districts.D01_1
    assert.equal(meta?.lastModified, 'Mon, 01 Sep 2026 00:00:00 GMT')
    assert.equal(meta?.etag, '"good"')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('summary carries timestamp when the record has modifiedDate', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'll-src-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    loadOne(store, sampleRecord({ modifiedDate: '2020-06-15T00:00:00.000Z' }))
    const { status } = createStubStatus()
    const source = createUscgLightListSource({
      client: fakeClient(),
      store,
      minimumYear: 0,
      status,
      getCurrentPosition: () => undefined
    })
    const summaries = await source.listPointsOfInterest(
      { north: 50, south: 30, east: -60, west: -80 }, '')
    assert.equal(summaries.length, 1)
    assert.equal(summaries[0].timestamp, '2020-06-15T00:00:00.000Z')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('summary has no timestamp when the record has no modifiedDate', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'll-src-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    loadOne(store)
    const { status } = createStubStatus()
    const source = createUscgLightListSource({
      client: fakeClient(),
      store,
      minimumYear: 0,
      status,
      getCurrentPosition: () => undefined
    })
    const summaries = await source.listPointsOfInterest(
      { north: 50, south: 30, east: -60, west: -80 }, '')
    assert.equal(summaries[0].timestamp, undefined)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('minimumYear drops records whose modifiedDate is older than the threshold', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'll-src-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    const oldRecord = sampleRecord({
      llnr: 100,
      name: 'Stale Daymark',
      modifiedDate: '1985-03-21T00:00:00.000Z'
    })
    const newRecord = sampleRecord({
      llnr: 200,
      name: 'Active Light',
      modifiedDate: '2022-01-10T00:00:00.000Z'
    })
    store.upsertDistrict('D01', 1, [oldRecord, newRecord], {})
    const { status } = createStubStatus()
    const source = createUscgLightListSource({
      client: fakeClient(),
      store,
      minimumYear: 2000,
      status,
      getCurrentPosition: () => undefined
    })
    const summaries = await source.listPointsOfInterest(
      { north: 50, south: 30, east: -60, west: -80 }, '')
    assert.equal(summaries.length, 1, 'only the post-2000 record survives')
    assert.equal(summaries[0].id, 'v1_200')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('an undated record always survives the year filter', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'll-src-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    loadOne(store)
    const { status } = createStubStatus()
    const source = createUscgLightListSource({
      client: fakeClient(),
      store,
      minimumYear: 2050,
      status,
      getCurrentPosition: () => undefined
    })
    const summaries = await source.listPointsOfInterest(
      { north: 50, south: 30, east: -60, west: -80 }, '')
    assert.equal(summaries.length, 1, 'an undated record is always kept')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('DISTRICTS lists each district NAVCEN publishes once', () => {
  assert.deepEqual(DISTRICTS.map(([district]) => district),
    ['D01', 'D02', 'D05', 'D07', 'D08', 'D09', 'D11', 'D13', 'D14', 'D17'])
  for (const [district, pages] of DISTRICTS) {
    assert.ok(Number.isInteger(pages) && pages > 0, `${district} expects at least one page`)
  }
})

test('refreshAll prunes a stored page past the end of its district', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'll-prune-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    // Seed a record under a page the upstream no longer publishes, plus one
    // under a live key.
    store.upsertDistrict('D08', 11, [sampleRecord({ llnr: 900, district: 'D08' })], {})
    loadOne(store)
    const { status } = createStubStatus()
    const source = createUscgLightListSource({
      client: publishingClient({ D08: 10 }).client,
      store,
      minimumYear: 0,
      status,
      getCurrentPosition: () => ({ latitude: 42, longitude: -71 })
    })
    await source.refreshAll()
    assert.equal(store.snapshot().districts.D08_11, undefined,
      'the retired page metadata is gone')
    const llnrs = store
      .queryBbox({ south: 41, west: -72, north: 43, east: -70 })
      .map((record) => record.llnr)
    assert.deepEqual(llnrs, [12345], 'the retired page record no longer serves')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a refresh pass aggregates its page failures into one recorded error', async () => {
  const { client } = publishingClient({}, (district, page) =>
    district === 'D01' && (page === 1 || page === 2)
      ? { status: 'error', message: 'HTTP 503' }
      : { status: 'not-modified' })
  const { events, status } = createStubStatus()
  const source = createUscgLightListSource({
    client,
    store: createLightListStore(await mkdtemp(join(tmpdir(), 'll-agg-'))),
    minimumYear: 0,
    status,
    getCurrentPosition: () => ({ latitude: 42, longitude: -71 })
  })
  await source.refreshAll()
  const errors = events.filter((event) => event.startsWith('error:'))
  assert.equal(errors.length, 1, 'one aggregated error per pass, not one per page')
  assert.ok(errors[0]?.includes(`2 of ${EXPECTED_TOTAL} pages`), errors[0])
  assert.ok(!events.some((event) => event.startsWith('list:')),
    'a failing pass records no reachable list fetch')
})

test('an all-304 refresh pass records the ingested count, not the index size', async () => {
  const { events, status } = createStubStatus()
  const dir = await mkdtemp(join(tmpdir(), 'll-304-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    loadOne(store)
    const source = createUscgLightListSource({
      client: fakeClient(),
      store,
      minimumYear: 0,
      status,
      getCurrentPosition: () => ({ latitude: 42, longitude: -71 })
    })
    await source.refreshAll()
    assert.ok(events.includes(`list:${USCG_LIGHT_LIST_SOURCE_ID}:0`),
      'a pass where every page answered 304 ingested nothing')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a page the upstream really publishes empty clears its stored records', async () => {
  // The other half of the guard: a page NAVCEN genuinely empties still
  // replaces its record set, so a retired aid stops serving. Only "features
  // arrived and none parsed" is treated as a failure.
  const dir = await mkdtemp(join(tmpdir(), 'll-empty-'))
  try {
    const store = createLightListStore(dir)
    await store.load()
    loadOne(store)
    const { events, status } = createStubStatus()
    const { client } = publishingClient({}, (district, page) => district === 'D01' && page === 1
      ? { status: 'ok', records: [], headers: { etag: '"empty"' } }
      : { status: 'not-modified' })
    const source = createUscgLightListSource({
      client,
      store,
      minimumYear: 0,
      status,
      getCurrentPosition: () => ({ latitude: 42.36, longitude: -71.05 })
    })
    await source.refreshAll()

    assert.equal(store.recordCount(), 0, 'a genuinely empty page still replaces its records')
    assert.ok(events.includes(`list:${USCG_LIGHT_LIST_SOURCE_ID}:0`),
      'an empty page is a successful fetch, not an error')
    assert.equal(store.snapshot().districts.D01_1?.etag, '"empty"',
      'a successful empty page still advances its validators')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
