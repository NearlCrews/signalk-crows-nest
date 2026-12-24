/**
 * The OpenSeaMap data-source card body. Field order follows the same
 * convention every per-source card uses: the connection override (the
 * Overpass endpoint, then its optional fallback mirrors) sits above the four
 * buckets; then layers (seamark groups); then refresh period (per-bbox
 * debounce in seconds); then update year; then merge option (dedupe toggle
 * plus merge radius).
 */

import type * as React from 'react'
import { use, type Dispatch } from 'react'
import { FieldGroup } from 'signalk-nearlcrews-ui'
import type { ConfigAction } from '../config-reducer.js'
import { endpointInvalidMessage } from '../endpoint-validation.js'
import { FieldValidityContext } from '../hooks/field-validity-context.js'
import { DEFAULT_MINIMUM_YEAR } from '../../shared/year-filter.js'
import { DEFAULT_OVERPASS_ENDPOINT } from '../../shared/overpass-endpoints.js'
import { DEFAULT_OPENSEAMAP_DEBOUNCE_SECONDS } from '../../shared/bbox-debounce-bounds.js'
import type { PluginConfig } from '../../shared/types.js'
import EndpointUrlField from './EndpointUrlField.js'
import FallbackEndpointsField from './FallbackEndpointsField.js'
import MergeWithActiveCaptain from './MergeWithActiveCaptain.js'
import MinimumYearField from './MinimumYearField.js'
import RefreshSecondsField from './RefreshSecondsField.js'
import SeamarkGroups from './SeamarkGroups.js'
import SourceAdvanced from './SourceAdvanced.js'

interface Props {
  state: PluginConfig
  dispatch: Dispatch<ConfigAction>
}

export const OPENSEAMAP_MIN_YEAR_FIELD_KEY = 'openseamap-min-year'

/** The configuration fields for the OpenSeaMap source. */
export default function OpenSeaMapSource ({ state, dispatch }: Props): React.ReactElement {
  // Dedupe defaults on: an absent value is treated as checked.
  const dedupeEnabled = state.openSeaMapDedupe !== false
  const validityContext = use(FieldValidityContext)
  const hasAdvancedError =
    endpointInvalidMessage(state) !== undefined ||
    validityContext?.validity.invalidFields.has(OPENSEAMAP_MIN_YEAR_FIELD_KEY) === true

  return (
    <>
      <SeamarkGroups
        selected={state.openSeaMapSeamarkGroups ?? []}
        onChange={(groups) => dispatch({ type: 'setOpenSeaMapSeamarkGroups', groups })}
      />
      <SourceAdvanced tone={hasAdvancedError ? 'danger' : undefined}>
        <FieldGroup legend='Connection'>
          <EndpointUrlField
            value={state.openSeaMapEndpoint ?? DEFAULT_OVERPASS_ENDPOINT}
            onChange={(endpoint) => dispatch({ type: 'setOpenSeaMapEndpoint', endpoint })}
          />
          <FallbackEndpointsField
            value={state.openSeaMapFallbackEndpoints ?? []}
            onChange={(endpoints) => dispatch({ type: 'setOpenSeaMapFallbackEndpoints', endpoints })}
          />
        </FieldGroup>
        <FieldGroup legend='Refresh and freshness'>
          <RefreshSecondsField
            upstreamHint={'OSM seamark edits trickle in slowly, and the Overpass ' +
            'mirrors are shared community infrastructure, so the 10 minute ' +
            'default is friendly to both; raise it freely.'}
            value={state.openSeaMapRefreshSeconds ?? DEFAULT_OPENSEAMAP_DEBOUNCE_SECONDS}
            onChange={(seconds) => dispatch({ type: 'setOpenSeaMapRefreshSeconds', seconds })}
          />
          <MinimumYearField
            fieldKey={OPENSEAMAP_MIN_YEAR_FIELD_KEY}
            label='Earliest update year'
            hint={'Hide OSM elements whose last-edit timestamp is older than ' +
            'this year. Leave at 0 to import every element. The timestamp is ' +
            'an OSM contributor freshness signal: an unedited element from ' +
            '2012 may still be correct, so old does not always mean stale. ' +
            'Elements with no recorded timestamp are always included.'}
            value={state.openSeaMapMinimumYear ?? DEFAULT_MINIMUM_YEAR}
            onChange={(year) => dispatch({ type: 'setOpenSeaMapMinimumYear', year })}
          />
        </FieldGroup>
        <MergeWithActiveCaptain
          sourceName='OpenSeaMap'
          enabled={dedupeEnabled}
          onToggleEnabled={(enabled) => dispatch({ type: 'setOpenSeaMapDedupe', enabled })}
          radiusMeters={state.openSeaMapDedupeRadiusMeters}
          onChangeRadius={(meters) => dispatch({ type: 'setOpenSeaMapDedupeRadius', meters })}
        />
      </SourceAdvanced>
    </>
  )
}
