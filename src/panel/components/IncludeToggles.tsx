/**
 * The shared "import layers" checkbox group used by the US-source cards.
 *
 * NOAA ENC, NOAA CO-OPS, and USACE each present the same thing: a titled
 * group of layer checkboxes, plus a warning shown only when every box is off
 * (the source is enabled but would import nothing). The shared `CheckboxGroup`
 * renders the fieldset, the responsive grid, and the polite empty-selection
 * warning, and `toCheckboxGroupValue` / `applyCheckboxGroupValue` from
 * `signalk-nearlcrews-ui/composites` bridge the plugin's per-layer boolean
 * reducer actions to the group's value array.
 */

import type * as React from 'react'
import {
  applyCheckboxGroupValue,
  CheckboxGroup,
  toCheckboxGroupValue,
  type CheckboxGroupOption
} from 'signalk-nearlcrews-ui/composites'

/** One boolean layer exposed to a `CheckboxGroup`. */
interface LayerToggleOption<Value extends string = string> extends CheckboxGroupOption<Value> {
  /** Whether the layer is currently on. */
  checked: boolean
  /** Called with the new state when the selection flips this layer. */
  onChange: (checked: boolean) => void
}

interface Props {
  /** The fieldset legend. */
  legend: string
  /** The layer checkboxes, in render order. */
  options: ReadonlyArray<LayerToggleOption>
  /** Warning shown, and announced, only while every option is off. */
  emptyWarning: string
  /** Optional standing note rendered under the legend. */
  description?: React.ReactNode
  /** Optional controls rendered inside the group, above the grid. */
  children?: React.ReactNode
}

/** A titled group of import-layer checkboxes with the shared empty-selection warning. */
export default function IncludeToggles ({
  legend,
  options,
  emptyWarning,
  description,
  children
}: Props): React.ReactElement {
  const flags: Record<string, boolean> = {}
  for (const option of options) {
    flags[option.value] = option.checked
  }
  const value = toCheckboxGroupValue(flags, options)
  const handleValueChange = (nextValues: readonly string[]): void => {
    const nextFlags = applyCheckboxGroupValue(nextValues, options)
    for (const option of options) {
      const checked = nextFlags[option.value] === true
      if (checked !== option.checked) option.onChange(checked)
    }
  }
  return (
    <CheckboxGroup
      legend={legend}
      description={description}
      options={options}
      value={value}
      onValueChange={handleValueChange}
      emptyWarning={emptyWarning}
    >
      {children}
    </CheckboxGroup>
  )
}
