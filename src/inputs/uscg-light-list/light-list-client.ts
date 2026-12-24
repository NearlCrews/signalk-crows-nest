/**
 * USCG Light List HTTP client.
 *
 * Issues GET requests against the NAVCEN MSI GeoJSON files and parses each
 * feature into a LightListRecord. Supports conditional GET via
 * If-Modified-Since and If-None-Match so a daily refresh tick that finds no
 * upstream change does no work. The file URLs follow the pattern
 * `<baseUrl>/sites/default/files/msi/lightList{district}_{page}.geojson`.
 */

import type {
  DistrictHeaders,
  LightListFeature,
  LightListProperties,
  LightListRecord
} from './light-list-types.js'
import { conditionalGet } from '../http-conditional-get.js'
import { USCG_LIGHT_LIST_SOURCE_ID } from '../../shared/source-ids.js'
import { finiteOrUndefined, isValidLatitude, isValidLongitude, isWireTruthy } from '../../shared/numbers.js'
import { presentString } from '../../shared/strings.js'

/** Default upstream host for the NAVCEN Maritime Safety Information files. */
const DEFAULT_BASE_URL = 'https://navcen.uscg.gov'

/** HTTP status NAVCEN answers for a page it does not publish. */
const HTTP_NOT_FOUND = 404

/** Result of a single district download attempt. */
export type DownloadResult =
  | { status: 'ok', records: LightListRecord[], headers: DistrictHeaders }
  | { status: 'not-modified' }
  | { status: 'missing' }
  | { status: 'error', message: string }

/** Public surface of the USCG Light List client. */
export interface LightListClient {
  /**
   * Download one district file. Supplies the previous request's headers, when
   * known, for conditional GET; the upstream returns 304 (and this resolves
   * with `{ status: 'not-modified' }`) when the file has not changed. A page
   * NAVCEN does not publish resolves with `{ status: 'missing' }`.
   */
  downloadDistrict: (
    district: string,
    page: number,
    previousHeaders?: DistrictHeaders,
    signal?: AbortSignal
  ) => Promise<DownloadResult>
}

/** Optional overrides for the client. The base URL is the only knob today. */
export interface LightListClientConfig {
  /** Upstream origin to fetch from. Defaults to the public NAVCEN host. */
  baseUrl?: string
}

/** Parse a single GeoJSON feature into the in-memory record shape. */
function parseFeature (
  feature: LightListFeature,
  district: string
): LightListRecord | null {
  const properties = feature.properties
  if (typeof properties?.LIGHT_LIST_NUMBER !== 'number') {
    return null
  }
  const latitude = properties.DECIMAL_LATITUDE
  const longitude = properties.DECIMAL_LONGITUDE
  if (!isValidLatitude(latitude) || !isValidLongitude(longitude)) {
    return null
  }
  // The wire ships VOLUME_NUMBER as a zero-padded string (`"01"`), but the
  // parsed record carries a clean numeric volume so the renderer reads as
  // "Volume 1" rather than "Volume 01". A non-numeric volume is treated as
  // an invalid record.
  const volume = Number(properties.VOLUME_NUMBER)
  if (!Number.isFinite(volume)) {
    return null
  }
  // Fall back to a synthesized "Unnamed <aid type>" when NAME is null so
  // the chart marker carries a popup title rather than rendering blank.
  // This mirrors OpenSeaMap's `Unnamed ${type}` fallback.
  const aidType = presentString(properties.AID_TYPE)
  const name = presentString(properties.NAME) ?? `Unnamed ${aidType ?? 'navigation aid'}`
  const record: LightListRecord = {
    llnr: properties.LIGHT_LIST_NUMBER,
    name,
    position: { latitude, longitude },
    district,
    volume,
    source: USCG_LIGHT_LIST_SOURCE_ID,
    inactive: isWireTruthy(properties.INACTIVE)
  }
  // aidType is read above for the name fallback; set it here so copyOptionalProperties
  // does not read AID_TYPE a second time.
  if (aidType !== undefined) record.aidType = aidType
  copyOptionalProperties(properties, record)
  return record
}

/**
 * Copy every optional wire field the renderer reads onto the parsed record.
 * Pulled out of {@link parseFeature} so the construction of the required
 * fields stays readable. Every copy goes through {@link presentString} or
 * {@link finiteOrUndefined} so a wire `null` is treated as "absent" rather
 * than leaking into the parsed shape.
 */
function copyOptionalProperties (
  properties: LightListProperties,
  record: LightListRecord
): void {
  const lightChar = presentString(properties.LIGHT_CHAR)
  if (lightChar !== undefined) record.lightChar = lightChar
  const range = finiteOrUndefined(properties.LIGHT_NOM_RANGE)
  const rangeUnit = presentString(properties.LIGHT_NOM_RANGE_UNIT)
  if (range !== undefined && rangeUnit !== undefined) {
    record.nominalRange = { value: range, unit: rangeUnit }
  }
  const focal = finiteOrUndefined(properties.LIGHT_FOCAL_PLANE)
  const focalUnit = presentString(properties.LIGHT_FOCAL_PLANE_UNIT)
  if (focal !== undefined && focalUnit !== undefined) {
    record.focalPlane = { value: focal, unit: focalUnit }
  }
  const structureType = presentString(properties.STRUCTURE_TYPE)
  if (structureType !== undefined) record.structureType = structureType
  const height = finiteOrUndefined(properties.STRUCTURE_HEIGHT)
  const heightUnit = presentString(properties.STRUCTURE_HEIGHT_UNIT)
  if (height !== undefined && heightUnit !== undefined) {
    record.structureHeight = { value: height, unit: heightUnit }
  }
  const daymarkShape = presentString(properties.DAYMARK_SHAPE)
  if (daymarkShape !== undefined) record.daymarkShape = daymarkShape
  const daymarkColor = presentString(properties.DAYMARK_COLOR)
  if (daymarkColor !== undefined) record.daymarkColor = daymarkColor
  const sound = presentString(properties.SOUND_EMITTER_TYPE)
  if (sound !== undefined) record.soundEmitterType = sound
  const racon = presentString(properties.RACON_MORSE_CHARACTER)
  if (racon !== undefined) record.racon = racon
  const aidSubtype = presentString(properties.AID_SUBTYPE)
  if (aidSubtype !== undefined) record.aidSubtype = aidSubtype
  const remark = presentString(properties.REMARK)
  if (remark !== undefined) record.remark = remark
  // MSI occasionally ships `0` as the "unknown" sentinel for MODIFIED_DATE.
  // Treat it as absent so the year filter does not silently drop the record
  // (a January 1970 timestamp would fail every meaningful cutoff). MSI
  // values otherwise are millisecond epochs from the 2010s onwards, so
  // discarding `0` poses no realistic data loss.
  const modified = finiteOrUndefined(properties.MODIFIED_DATE)
  if (modified !== undefined && modified > 0) {
    record.modifiedDate = new Date(modified).toISOString()
  }
}

/** Create a new USCG Light List client. */
export function createLightListClient (
  config: LightListClientConfig = {}
): LightListClient {
  const baseUrl = config.baseUrl ?? DEFAULT_BASE_URL
  return {
    async downloadDistrict (district, page, previousHeaders, signal) {
      const url = `${baseUrl}/sites/default/files/msi/lightList${district}_${page}.geojson`
      const result = await conditionalGet(url, 'USCG Light List', previousHeaders, signal)
      if (result.status === 'error' && result.httpStatus === HTTP_NOT_FOUND) {
        return { status: 'missing' }
      }
      if (result.status !== 'ok') {
        return result
      }
      let collection: { features?: LightListFeature[] } | null
      try {
        collection = JSON.parse(result.body) as { features?: LightListFeature[] } | null
      } catch (error) {
        return { status: 'error', message: `invalid JSON response: ${String(error)}` }
      }
      const features = collection?.features
      // A GeoJSON page always ships a features array, empty when the page
      // holds nothing. Anything else is valid JSON in a shape this parser does
      // not know, so it is reported as a failure rather than coerced to an
      // empty page: the refresh treats an empty page as authoritative and
      // would drop every aid stored for this district.
      if (!Array.isArray(features)) {
        return { status: 'error', message: 'response carried no GeoJSON features array' }
      }
      const records: LightListRecord[] = []
      for (const feature of features) {
        const parsed = parseFeature(feature, district)
        if (parsed !== null) {
          records.push(parsed)
        }
      }
      // A page that arrived full and yielded no record is what an upstream
      // property rename looks like, and it is reported as a failure rather
      // than as an empty page. The caller replaces a district page wholesale
      // with what it is handed, and an empty page is authoritative there, so
      // passing this up as a success would drop every stored aid for the page
      // and take the proximity alarm quiet behind a green status row.
      if (records.length === 0 && features.length > 0) {
        return {
          status: 'error',
          message: `${features.length} features on the wire, none parseable`
        }
      }
      return { status: 'ok', records, headers: result.headers }
    }
  }
}
