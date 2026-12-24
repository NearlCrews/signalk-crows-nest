/**
 * Live upstream health and schema-drift probe for all 8 POI data sources.
 *
 * Run manually or during release maintenance (`npm run test:upstreams`). This
 * script is intentionally excluded from `npm run verify` and push CI so a
 * transient external outage (such as an agency maintenance window) does not
 * block unrelated pull requests.
 *
 * Flags:
 *   --allow-maintenance  Treat an HTTP 503 maintenance page on NGA World Port
 *                        Index as a warning instead of a hard failure.
 */

import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

const { createActiveCaptainClient } = require('../dist/inputs/active-captain/active-captain-client.js')
const { createOverpassClient } = require('../dist/inputs/openseamap/overpass-client.js')
const { createLightListClient } = require('../dist/inputs/uscg-light-list/light-list-client.js')
const { DISTRICTS } = require('../dist/inputs/uscg-light-list/uscg-light-list-source.js')
const { createLnmClient } = require('../dist/inputs/uscg-lnm/lnm-client.js')
const { LNM_LAYERS } = require('../dist/inputs/uscg-lnm/lnm-layers.js')
const { createEncDirectClient } = require('../dist/inputs/noaa-enc/enc-direct-client.js')
const { LAYER_IDS_BY_BAND } = require('../dist/inputs/noaa-enc/enc-direct-types.js')
const { createCoopsClient } = require('../dist/inputs/noaa-coops/coops-client.js')
const { createWpiClient } = require('../dist/inputs/wpi/wpi-client.js')
const { createUsaceClient } = require('../dist/inputs/usace/usace-client.js')
const { verifyArcGisLayerName } = require('../dist/inputs/arcgis-query.js')
const { conditionalGet } = require('../dist/inputs/http-conditional-get.js')
const {
  DEFAULT_OVERPASS_ENDPOINT,
  RECOMMENDED_OVERPASS_FALLBACK_ENDPOINTS
} = require('../dist/shared/overpass-endpoints.js')
const { DEFAULT_SEAMARK_GROUPS } = require('../dist/shared/seamark-groups.js')
const { seamarkRegex } = require('../dist/inputs/openseamap/seamark-mapping.js')

const allowMaintenance = process.argv.includes('--allow-maintenance')
const silentLog = { debug: () => {} }
const failures = []
const warnings = []

function recordPass (name, detail) {
  console.log(`PASS  ${name}: ${detail}`)
}

function recordWarn (name, detail) {
  warnings.push(`${name}: ${detail}`)
  console.warn(`WARN  ${name}: ${detail}`)
}

function recordFail (name, detail) {
  failures.push(`${name}: ${detail}`)
  console.error(`FAIL  ${name}: ${detail}`)
}

async function checkActiveCaptain () {
  const client = createActiveCaptainClient(silentLog)
  try {
    const bbox = { south: 38.95, west: -76.52, north: 38.99, east: -76.46 }
    const list = await client.listPointsOfInterest(bbox, 'Marina,Anchorage,Hazard,Bridge')
    if (list.length === 0) throw new Error('expected at least one POI in Annapolis bbox')
    const detail = await client.pointOfInterestDetails(list[0].id)
    if (!detail?.pointOfInterest?.name) throw new Error('detail payload missing pointOfInterest.name')
    recordPass('Garmin ActiveCaptain', `${list.length} POIs listed; detail ok (${detail.pointOfInterest.name})`)
  } catch (error) {
    recordFail('Garmin ActiveCaptain', String(error))
  } finally {
    client.close()
  }
}

async function checkOpenSeaMap () {
  const bbox = { south: 38.95, west: -76.52, north: 38.99, east: -76.46 }
  const regex = seamarkRegex(DEFAULT_SEAMARK_GROUPS)
  const primary = createOverpassClient(DEFAULT_OVERPASS_ENDPOINT, silentLog)
  try {
    const list = await primary.listPointsOfInterest(bbox, regex, true)
    if (list.length === 0) throw new Error('expected at least one seamark element in Annapolis bbox')
    const first = list[0]
    const byId = await primary.getById(`${first.type}/${first.id}`)
    if (byId === undefined) throw new Error(`getById returned undefined for ${first.type}/${first.id}`)
    recordPass('OpenSeaMap (primary)', `${list.length} elements; getById ok (${first.type}/${first.id})`)
  } catch (error) {
    recordFail('OpenSeaMap (primary)', String(error))
  } finally {
    primary.close()
  }

  for (const mirror of RECOMMENDED_OVERPASS_FALLBACK_ENDPOINTS) {
    const client = createOverpassClient(mirror, silentLog, { maxRetries: 1, backoffBaseMs: 500 })
    try {
      const list = await client.listPointsOfInterest(bbox, '^(rock|wreck|bridge|harbour)$', false)
      recordPass(`OpenSeaMap fallback (${mirror})`, `${list.length} elements`)
    } catch (error) {
      recordWarn(`OpenSeaMap fallback (${mirror})`, String(error))
    } finally {
      client.close()
    }
  }
}

async function checkUscgLightList () {
  const client = createLightListClient()
  try {
    const results = await Promise.all(DISTRICTS.map(async ([district, expectedPages]) => {
      const [first, last, next] = await Promise.all([
        client.downloadDistrict(district, 1),
        client.downloadDistrict(district, expectedPages),
        client.downloadDistrict(district, expectedPages + 1)
      ])
      return { district, expectedPages, first, last, next }
    }))
    const drift = []
    for (const { district, expectedPages, first, last, next } of results) {
      if (first.status !== 'ok' || first.records.length === 0) {
        throw new Error(`${district}_1 status=${first.status}`)
      }
      if (last.status !== 'ok' || last.records.length === 0) {
        drift.push(`${district}_${expectedPages} status=${last.status}`)
      }
      if (next.status === 'ok' && next.records.length > 0) {
        drift.push(`${district}_${expectedPages + 1} now published (${next.records.length} records)`)
      }
    }
    const firstDistrict = results[0]
    const cond = await client.downloadDistrict(
      firstDistrict.district,
      1,
      firstDistrict.first.headers
    )
    if (cond.status !== 'not-modified') {
      recordWarn('USCG Light List (304)', `expected not-modified, got ${cond.status}`)
    }
    if (drift.length > 0) {
      recordWarn('USCG Light List (floor drift)', drift.join('; '))
    }
    recordPass('USCG Light List', `all ${DISTRICTS.length} districts active; conditional GET=${cond.status}`)
  } catch (error) {
    recordFail('USCG Light List', String(error))
  }
}

async function checkUscgLnm () {
  const client = createLnmClient()
  try {
    let totalRecords = 0
    const expansions = []
    for (const layer of LNM_LAYERS) {
      let page1ModifiedMs = null
      for (const page of layer.pages) {
        const res = await client.downloadLayerPage(layer, page)
        if (res.status !== 'ok') {
          throw new Error(`${layer.fileBase}_${page} status=${res.status}`)
        }
        totalRecords += res.records.length
        if (page === 1 && res.headers.lastModified) {
          page1ModifiedMs = Date.parse(res.headers.lastModified)
        }
      }
      const nextPage = Math.max(...layer.pages) + 1
      const probe = await conditionalGet(
        `https://navcen.uscg.gov/sites/default/files/msi/${layer.fileBase}_${nextPage}.geojson`,
        'USCG LNM probe'
      )
      if (probe.status === 'ok' && probe.headers.lastModified && page1ModifiedMs !== null) {
        const nextModifiedMs = Date.parse(probe.headers.lastModified)
        if (Number.isFinite(nextModifiedMs) && Math.abs(nextModifiedMs - page1ModifiedMs) < 300_000) {
          expansions.push(`${layer.fileBase}_${nextPage} has fresh Last-Modified (${probe.headers.lastModified})`)
        }
      }
    }
    if (expansions.length > 0) {
      recordFail('USCG LNM (page expansion)', expansions.join('; '))
    } else {
      recordPass('USCG LNM', `${LNM_LAYERS.length} layers active, ${totalRecords} records, no unpinned active next pages`)
    }
  } catch (error) {
    recordFail('USCG LNM', String(error))
  }
}

async function checkNoaaEnc () {
  const client = createEncDirectClient()
  const expectedPatterns = { wreck: /wreck/i, obstruction: /obstruct/i, rock: /rock/i }
  try {
    const checks = []
    for (const [band, layerIds] of Object.entries(LAYER_IDS_BY_BAND)) {
      for (const [layerKey, layerId] of Object.entries(layerIds)) {
        const url = `https://encdirect.noaa.gov/arcgis/rest/services/encdirect/enc_${band}/MapServer/${layerId}?f=json`
        checks.push(verifyArcGisLayerName(url, expectedPatterns[layerKey], 'NOAA ENC Direct', `${band}/${layerKey}`))
      }
    }
    await Promise.all(checks)
    const bbox = { south: 41.1, west: -71.5, north: 41.6, east: -70.8 }
    const res = await client.queryLayer({ band: 'coastal', layerKey: 'wreck', bbox })
    if (res.features.length === 0) throw new Error('expected coastal wrecks in Narragansett/Buzzards Bay bbox')
    const objectId = Number(res.features[0].id ?? res.features[0].properties?.OBJECTID)
    const byId = await client.queryById({ band: 'coastal', layerKey: 'wreck', objectId })
    if (byId === undefined) throw new Error(`queryById returned undefined for objectId ${objectId}`)
    recordPass('NOAA ENC Direct', `all ${checks.length} layer IDs verified; coastal wrecks=${res.features.length}`)
  } catch (error) {
    recordFail('NOAA ENC Direct', String(error))
  }
}

async function checkNoaaCoops () {
  const client = createCoopsClient()
  try {
    const [tide, current] = await Promise.all([
      client.downloadStations('tide'),
      client.downloadStations('current')
    ])
    if (tide.status !== 'ok' || tide.records.length === 0) {
      throw new Error(`tide status=${tide.status}`)
    }
    if (current.status !== 'ok' || current.records.length === 0) {
      throw new Error(`current status=${current.status}`)
    }
    recordPass('NOAA CO-OPS', `tide=${tide.records.length}, current=${current.records.length}`)
  } catch (error) {
    recordFail('NOAA CO-OPS', String(error))
  }
}

async function checkWpi () {
  const client = createWpiClient()
  try {
    const ports = await client.fetchAllPorts()
    if (ports.length < 1000) throw new Error(`unexpectedly small port dump (${ports.length})`)
    recordPass('NGA World Port Index', `${ports.length} ports`)
  } catch (error) {
    const message = String(error)
    if (allowMaintenance && /HTTP 503/.test(message)) {
      recordWarn('NGA World Port Index', `${message} (upstream maintenance allowed via --allow-maintenance)`)
    } else {
      recordFail('NGA World Port Index', message)
    }
  }
}

async function checkUsace () {
  const client = createUsaceClient()
  try {
    const lockBbox = { south: 40.4, west: -80.6, north: 40.8, east: -79.9 }
    const damBbox = { south: 40.4, west: -80.2, north: 40.6, east: -80.0 }
    const [locks, dams] = await Promise.all([
      client.queryLayer({ layerKey: 'lock', bbox: lockBbox }),
      client.queryLayer({ layerKey: 'dam', bbox: damBbox })
    ])
    if (locks.features.length === 0) throw new Error('expected at least one USACE lock in Ohio River bbox')
    if (dams.features.length === 0) throw new Error('expected at least one USACE dam in sample bbox')
    const lockId = Number(locks.features[0].id ?? locks.features[0].properties?.OBJECTID)
    const lockById = await client.queryById({ layerKey: 'lock', objectId: lockId })
    if (lockById === undefined) throw new Error(`queryById returned undefined for lock ${lockId}`)
    recordPass('USACE Locks and Dams', `locks=${locks.features.length}, dams=${dams.features.length}; queryById ok`)
  } catch (error) {
    recordFail('USACE Locks and Dams', String(error))
  }
}

await Promise.all([
  checkActiveCaptain(),
  checkOpenSeaMap(),
  checkUscgLightList(),
  checkUscgLnm(),
  checkNoaaEnc(),
  checkNoaaCoops(),
  checkWpi(),
  checkUsace()
])

console.log(`\nSummary: ${failures.length} failure(s), ${warnings.length} warning(s).`)
if (failures.length > 0) {
  process.exit(1)
}
