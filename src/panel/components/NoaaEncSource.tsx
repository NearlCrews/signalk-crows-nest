/**
 * The NOAA ENC Direct data-source card body. Field order follows the same
 * convention every per-source card uses: layers (the scale-band selector
 * picks WHAT layer set the layer toggles operate on, so it groups with
 * them), then refresh period (per-bbox debounce in seconds), then the
 * minimum-survey-year filter, then the merge option (dedupe toggle).
 */

import type * as React from 'react'
import { use, type Dispatch } from 'react'
import { Code, FieldGroup, LabeledField, Select } from 'signalk-nearlcrews-ui'
import type { ConfigAction } from '../config-reducer.js'
import { FieldValidityContext } from '../hooks/field-validity-context.js'
import { DEFAULT_MINIMUM_YEAR } from '../../shared/year-filter.js'
import { DEFAULT_NOAA_ENC_DEBOUNCE_SECONDS } from '../../shared/bbox-debounce-bounds.js'
import { DEFAULT_SCALE_BAND, SCALE_BAND_LABELS, SCALE_BANDS } from '../../shared/scale-band.js'
import type { PluginConfig } from '../../shared/types.js'
import IncludeToggles from './IncludeToggles.js'
import MergeWithActiveCaptain from './MergeWithActiveCaptain.js'
import MinimumYearField from './MinimumYearField.js'
import RefreshSecondsField from './RefreshSecondsField.js'
import SourceAdvanced from './SourceAdvanced.js'

interface Props {
  state: PluginConfig
  dispatch: Dispatch<ConfigAction>
}

export const NOAA_ENC_MIN_YEAR_FIELD_KEY = 'noaa-enc-min-year'

/** The configuration fields for the NOAA ENC Direct source. */
export default function NoaaEncSource ({ state, dispatch }: Props): React.ReactElement {
  // Dedupe defaults on: an absent value is treated as checked.
  const dedupeEnabled = state.noaaEncDedupe !== false
  // Wrecks and obstructions default on; rocks default off.
  const includeWrecks = state.noaaEncIncludeWrecks !== false
  const includeObstructions = state.noaaEncIncludeObstructions !== false
  const includeRocks = state.noaaEncIncludeRocks === true
  const band = state.noaaEncScaleBand ?? DEFAULT_SCALE_BAND
  const minimumSurveyYear = state.noaaEncMinimumSurveyYear ?? DEFAULT_MINIMUM_YEAR
  const validityContext = use(FieldValidityContext)
  const hasAdvancedError =
    validityContext?.validity.invalidFields.has(NOAA_ENC_MIN_YEAR_FIELD_KEY) === true

  return (
    <>
      <IncludeToggles
        legend='Import layers'
        emptyWarning='Choose at least one layer; with all three off the source is enabled but imports nothing.'
        description={'Underwater rocks default off because a coastal-band query can ' +
          'return tens of thousands of rocks, which slows the chartplotter and ' +
          'obscures other hazards.'}
        options={[
          {
            value: 'wrecks',
            label: 'Wrecks',
            checked: includeWrecks,
            onChange: (enabled) => dispatch({ type: 'setNoaaEncIncludeWrecks', enabled })
          },
          {
            value: 'obstructions',
            label: 'Obstructions',
            checked: includeObstructions,
            onChange: (enabled) => dispatch({ type: 'setNoaaEncIncludeObstructions', enabled })
          },
          {
            value: 'rocks',
            label: 'Underwater rocks',
            checked: includeRocks,
            onChange: (enabled) => dispatch({ type: 'setNoaaEncIncludeRocks', enabled })
          }
        ]}
      >
        <LabeledField
          label='Chart scale band'
          layout='inline'
          description={'Which ENC chart scale to query. Overview returns large-area ' +
            'features only; berthing returns the densest, finest detail. ' +
            'Coastal is the recommended default for most underway use.'}
        >
          <Select
            value={band}
            onChange={(event) => dispatch({ type: 'setNoaaEncScaleBand', band: event.target.value })}
          >
            {SCALE_BANDS.map((bandId) => (
              <option key={bandId} value={bandId}>{SCALE_BAND_LABELS[bandId]}</option>
            ))}
          </Select>
        </LabeledField>
      </IncludeToggles>
      <SourceAdvanced tone={hasAdvancedError ? 'danger' : undefined}>
        <FieldGroup legend='Refresh and freshness'>
          <RefreshSecondsField
            upstreamHint={'NOAA refreshes ENC data weekly, so the 30 minute ' +
            'default only spares the ArcGIS service from re-serving identical ' +
            'wrecks; raise it freely.'}
            value={state.noaaEncRefreshSeconds ?? DEFAULT_NOAA_ENC_DEBOUNCE_SECONDS}
            onChange={(seconds) => dispatch({ type: 'setNoaaEncRefreshSeconds', seconds })}
          />
          <MinimumYearField
            fieldKey={NOAA_ENC_MIN_YEAR_FIELD_KEY}
            label='Earliest survey year'
            hint={
              <>
                Hide features whose hydrographic survey was conducted before
                this year. Leave at 0 to import every survey.{' '}
                <Code break='segments'>SORDAT</Code> is the survey date, not
                the chart refresh date, so a feature surveyed in 1985 carries
                that year even though NOAA refreshes the chart weekly. Features
                with no recorded survey date are always included.
              </>
            }
            value={minimumSurveyYear}
            onChange={(year) => dispatch({ type: 'setNoaaEncMinimumSurveyYear', year })}
          />
        </FieldGroup>
        <MergeWithActiveCaptain
          sourceName='NOAA ENC'
          enabled={dedupeEnabled}
          onToggleEnabled={(enabled) => dispatch({ type: 'setNoaaEncDedupe', enabled })}
          radiusMeters={state.noaaEncDedupeRadiusMeters}
          onChangeRadius={(meters) => dispatch({ type: 'setNoaaEncDedupeRadius', meters })}
        />
      </SourceAdvanced>
    </>
  )
}
