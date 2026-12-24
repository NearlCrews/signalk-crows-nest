/**
 * OpenSeaMap vertical-clearance parsing.
 *
 * OpenStreetMap tags a bridge's headroom under several keys, most often
 * `seamark:bridge:clearance_height` or the generic `maxheight`, and the value
 * is loosely typed: a bare number is meters, but mappers also write `"3.5 m"`,
 * `"11 ft"`, `"11'"`, or feet-and-inches like `"10'6\""`, and sometimes a
 * non-data placeholder like `default` or `none`. This module turns whatever a
 * bridge element carries into SI meters for the air-draft check, or `undefined`
 * when no usable clearance can be read. A wrong feet-versus-meters guess is a
 * safety bug, so anything unrecognized is treated as unknown rather than
 * assumed.
 */

import { metersFromFeet, metersFromFeetInches } from '../../shared/length.js'
import { positiveFiniteNumber } from '../../shared/numbers.js'

/**
 * Primary seamark bridge clearance tags. Fixed bridges tag
 * `seamark:bridge:clearance_height` (IHO S-57 VERCLR) while opening, bascule,
 * swing, and lift bridges tag `seamark:bridge:clearance_height_closed` (VERCCL)
 * and frequently omit the fixed tag. Both are checked and, when both parse,
 * the smaller (more conservative) height wins for mast safety.
 */
const PRIMARY_SEAMARK_CLEARANCE_KEYS: readonly string[] = [
  'seamark:bridge:clearance_height',
  'seamark:bridge:clearance_height_closed'
]

/**
 * Fallback generic OSM clearance tag keys in priority order when no seamark
 * bridge clearance tag yields a usable height.
 */
const FALLBACK_CLEARANCE_TAG_KEYS: readonly string[] = [
  'maxheight',
  'maxheight:physical',
  'clearance'
]

/**
 * Placeholder values OSM mappers use to mean "no real height here." They are
 * compared lowercased, so `Default` and `NONE` are covered too.
 */
const NON_DATA_VALUES: ReadonlySet<string> = new Set([
  'default', 'none', 'unsigned', 'no', 'below_default', 'unknown'
])

/** Feet and inches, e.g. `10'6"` or `10' 6"`. The closing quote is optional. */
const FEET_INCHES_RE = /^(\d+(?:\.\d+)?)\s*'\s*(\d+(?:\.\d+)?)\s*"?$/
/** Feet only, e.g. `11'`, `11 ft`, or `11 feet`. */
const FEET_RE = /^(\d+(?:\.\d+)?)\s*(?:'|ft|feet)$/
/** Meters, e.g. `3.5 m`, `3.5m`, `3.5 meter`, or `3.5 metre`. */
const METERS_RE = /^(\d+(?:\.\d+)?)\s*(?:m|meter|metre|meters|metres)$/
/** A bare number with no unit, treated as meters. */
const BARE_NUMBER_RE = /^\d+(?:\.\d+)?$/

/**
 * Narrow a computed height to a positive finite value, else `undefined`. Wraps
 * the shared `positiveFiniteNumber` to adapt its `null` to this module's
 * `undefined` convention rather than re-implement the positive-finite predicate.
 */
function positiveMeters (meters: number): number | undefined {
  return positiveFiniteNumber(meters) ?? undefined
}

/**
 * Parse one raw clearance tag value into SI meters, or `undefined` when it is a
 * placeholder, empty, or otherwise unrecognized. Unit detection is
 * case-insensitive.
 */
function parseClearanceValue (raw: string): number | undefined {
  const value = raw.trim().toLowerCase()
  if (value === '' || NON_DATA_VALUES.has(value)) return undefined

  const feetInches = FEET_INCHES_RE.exec(value)
  if (feetInches !== null) {
    return positiveMeters(metersFromFeetInches(Number(feetInches[1]), Number(feetInches[2])))
  }
  const feet = FEET_RE.exec(value)
  if (feet !== null) return positiveMeters(metersFromFeet(Number(feet[1])))
  const meters = METERS_RE.exec(value)
  if (meters !== null) return positiveMeters(Number(meters[1]))
  if (BARE_NUMBER_RE.test(value)) return positiveMeters(Number(value))
  return undefined
}

/**
 * Read a bridge's vertical clearance from its OSM tags, in SI meters. Checks
 * both fixed (`seamark:bridge:clearance_height`) and closed-span movable
 * (`seamark:bridge:clearance_height_closed`) seamark tags first, taking the
 * smaller (more conservative) height when both parse. Falls back through
 * generic OSM height tags when neither seamark tag yields a usable height.
 * Returns `undefined` when no clearance tag yields a usable height.
 */
export function parseOsmClearanceMeters (tags: Record<string, string>): number | undefined {
  let primaryMin: number | undefined
  for (const key of PRIMARY_SEAMARK_CLEARANCE_KEYS) {
    const raw = tags[key]
    if (raw === undefined) continue
    const meters = parseClearanceValue(raw)
    if (meters !== undefined && (primaryMin === undefined || meters < primaryMin)) {
      primaryMin = meters
    }
  }
  if (primaryMin !== undefined) return primaryMin

  for (const key of FALLBACK_CLEARANCE_TAG_KEYS) {
    const raw = tags[key]
    if (raw === undefined) continue
    const meters = parseClearanceValue(raw)
    if (meters !== undefined) return meters
  }
  return undefined
}
