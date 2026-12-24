/**
 * The ActiveCaptain POI-type selector: the 13 toggles laid out in four labeled
 * groups, with a tri-state select-all checkbox over the whole set. A warning
 * appears when nothing is selected because chart notes stop while enabled
 * safety alerts continue to request the types they require.
 *
 * Each group is a shared `CheckboxGroup` bridged to the plugin's per-flag
 * boolean config through `toCheckboxGroupValue` and `applyCheckboxGroupValue`;
 * the outer `FieldGroup` carries the select-all box in its legend row because
 * the shared group's own select-all covers one group, and here the operator
 * selects across all four.
 */

import type * as React from 'react'
import { useId } from 'react'
import { Checkbox, FieldGroup, StatusIndicator } from 'signalk-nearlcrews-ui'
import {
  applyCheckboxGroupValue,
  CheckboxGroup,
  toCheckboxGroupValue,
  type CheckboxGroupOption
} from 'signalk-nearlcrews-ui/composites'
import { ACTIVE_CAPTAIN_POI_TYPE_GROUPS } from '../active-captain-poi-types.js'
import { selectAllState, selectAllTarget } from '../select-all-state.js'
import type { PluginConfig, PoiTypeFlag } from '../../shared/types.js'

/** Shown, and announced, while no POI type is selected. */
const NOTHING_SELECTED_WARNING =
  'No POI types are selected, so no notes appear on the chart. ' +
  'Enabled safety alerts still fetch the hazard types they need.'

interface Props {
  config: PluginConfig
  onToggle: (flag: PoiTypeFlag, enabled: boolean) => void
  onSetAll: (enabled: boolean) => void
}

/** The grouped ActiveCaptain POI-type checkboxes shown in the configuration panel. */
export default function ActiveCaptainPoiTypes ({ config, onToggle, onSetAll }: Props): React.ReactElement {
  const flags: Partial<Record<PoiTypeFlag, boolean>> = {}
  const groups = ACTIVE_CAPTAIN_POI_TYPE_GROUPS.map((group) => {
    const options: Array<CheckboxGroupOption<PoiTypeFlag>> = group.options.map((option) => {
      flags[option.flag] = config[option.flag] === true
      return { value: option.flag, label: option.label }
    })
    return {
      title: group.title,
      options,
      value: toCheckboxGroupValue(flags, options)
    }
  })
  const totalCount = groups.reduce((count, group) => count + group.options.length, 0)
  const selectedCount = groups.reduce((count, group) => count + group.value.length, 0)
  const selectAll = selectAllState(selectedCount, totalCount)
  // The outer fieldset points at the warning while it shows, the way each
  // inner CheckboxGroup points at its own empty-selection warning.
  const warningId = useId()
  const nothingSelected = selectedCount === 0

  return (
    <FieldGroup
      legend='Import layers'
      groupDescribedBy={nothingSelected ? warningId : undefined}
      actions={
        <Checkbox
          label='All types'
          checked={selectAll.checked}
          indeterminate={selectAll.indeterminate}
          onChange={() => onSetAll(selectAllTarget(selectedCount, totalCount))}
        />
      }
    >
      {groups.map((group) => (
        <CheckboxGroup
          key={group.title}
          legend={group.title}
          options={group.options}
          value={group.value}
          onValueChange={(nextValues) => {
            const nextFlags = applyCheckboxGroupValue(nextValues, group.options)
            for (const option of group.options) {
              const checked = nextFlags[option.value] === true
              if (checked !== (config[option.value] === true)) {
                onToggle(option.value, checked)
              }
            }
          }}
        />
      ))}
      {/* One announcing indicator, mounted before the warning arrives so the
          announcement is not lost. It renders empty, and takes up no space,
          while a type is selected. */}
      <StatusIndicator id={warningId} tone='warning' live='polite'>
        {nothingSelected ? NOTHING_SELECTED_WARNING : null}
      </StatusIndicator>
    </FieldGroup>
  )
}
