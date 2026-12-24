/**
 * Wire and parsed types for the USCG Light List GeoJSON feed.
 *
 * The MSI GeoJSON files at navcen.uscg.gov return a standard FeatureCollection
 * with one Feature per Aid to Navigation. The wire shape carries every USCG
 * field; the parsed shape (LightListRecord) strips the fields the plugin
 * never displays.
 *
 * The wire ships an absent value as an explicit JSON `null` rather than a
 * missing key, so every optional wire field below is widened to allow `null`
 * alongside the declared type. The parsed shape never carries `null`: the
 * client treats null and undefined identically as "absent".
 */

import type { Position } from '../../shared/types.js'
import type { USCG_LIGHT_LIST_SOURCE_ID } from '../../shared/source-ids.js'

/** A single USCG Light List feature off the wire. */
export interface LightListFeature {
  type: 'Feature'
  id?: number | string
  geometry: { type: 'Point', coordinates: [number, number] }
  properties: LightListProperties
}

/** Every wire property the USCG MSI feed publishes that the plugin reads. */
export interface LightListProperties {
  LIGHT_LIST_NUMBER: number
  // The wire ships an absent name as an explicit null; the parser routes it through
  // presentString and falls back to an "Unnamed ..." label, so the type stays honest.
  NAME?: string | null
  DECIMAL_LATITUDE: number
  DECIMAL_LONGITUDE: number
  LIGHT_CHAR?: string | null
  LIGHT_NOM_RANGE?: number | null
  LIGHT_NOM_RANGE_UNIT?: string | null
  LIGHT_FOCAL_PLANE?: number | null
  LIGHT_FOCAL_PLANE_UNIT?: string | null
  STRUCTURE_TYPE?: string | null
  STRUCTURE_HEIGHT?: number | null
  STRUCTURE_HEIGHT_UNIT?: string | null
  DAYMARK_SHAPE?: string | null
  DAYMARK_COLOR?: string | null
  SOUND_EMITTER_TYPE?: string | null
  RACON_MORSE_CHARACTER?: string | null
  AID_TYPE?: string | null
  AID_SUBTYPE?: string | null
  REMARK?: string | null
  /**
   * Volume number. Arrives on the wire as a zero-padded string (`"01"`,
   * `"02"`), and the client coerces it to a number at parse time.
   */
  VOLUME_NUMBER: string | number
  MODIFIED_DATE?: number | null
  INACTIVE?: string | null
  // Other fields exist on the wire; the client ignores them on parse.
}

/** A single Light List feature as stored in the plugin's in-memory index. */
export interface LightListRecord {
  llnr: number
  name: string
  position: Position
  lightChar?: string
  nominalRange?: { value: number, unit: string }
  focalPlane?: { value: number, unit: string }
  structureType?: string
  structureHeight?: { value: number, unit: string }
  daymarkShape?: string
  daymarkColor?: string
  soundEmitterType?: string
  racon?: string
  aidType?: string
  aidSubtype?: string
  remark?: string
  district: string
  volume: number
  source: typeof USCG_LIGHT_LIST_SOURCE_ID
  modifiedDate?: string
  inactive: boolean
}

/**
 * Build the unique record id for one USCG Light List aid.
 *
 * In the official USCG Light List, `LIGHT_LIST_NUMBER` restarts at 5 in each
 * of the seven Volumes (Volumes I through VII), so bare LLNRs collide across
 * districts (over half of all US aids share an LLNR with another volume).
 * Qualifying the LLNR with its volume keeps every volume's aids distinct while
 * remaining path-safe (`/^[A-Za-z0-9_-]+$/`) for Signal K resource and
 * notification paths.
 */
export function lightListRecordId (
  record: Pick<LightListRecord, 'volume' | 'llnr'>
): string {
  return `v${record.volume}_${record.llnr}`
}

/** Headers from a successful GeoJSON download, used for conditional GET. */
export interface DistrictHeaders {
  lastModified?: string
  etag?: string
}

/** Metadata about one downloaded district file. */
export interface DistrictMeta extends DistrictHeaders {
  recordCount: number
  fetchedAt: string
  /**
   * Record ids (`v<volume>_<llnr>`) that came from this district file.
   * Persisted so a re-upsert can remove the previous record set before adding
   * the new one, even across a cold start.
   */
  ids?: string[]
  /**
   * Legacy numeric LLNR list from older on-disk indexes. Read only to detect
   * format drift on load so metadata reconciliation upgrades the file cleanly.
   */
  llnrs?: number[]
}

/** The on-disk index: per-district metadata plus the merged record map. */
export interface LightListIndex {
  generated: string
  districts: Record<string, DistrictMeta>
  records: Record<string, LightListRecord>
}
