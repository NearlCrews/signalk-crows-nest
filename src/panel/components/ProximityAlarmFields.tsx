/**
 * The proximity hazard alarm controls: an opt-in toggle and the alarm radius,
 * grouped in a shared `FieldGroup`. The radius is disabled while the toggle is
 * off because the setting then has no effect.
 */

import type * as React from 'react'
import { Checkbox, FieldGroup } from 'signalk-nearlcrews-ui'
import LengthField from './LengthField.js'
import {
  MAX_PROXIMITY_ALARM_RADIUS_METERS,
  MIN_PROXIMITY_ALARM_RADIUS_METERS
} from '../../shared/proximity-radius.js'

interface Props {
  enabled: boolean
  radiusMeters: number
  onToggleEnabled: (enabled: boolean) => void
  onChangeRadius: (meters: number) => void
}

/** The proximity hazard alarm controls shown in the configuration panel. */
export default function ProximityAlarmFields ({
  enabled,
  radiusMeters,
  onToggleEnabled,
  onChangeRadius
}: Props): React.ReactElement {
  return (
    <FieldGroup legend='Proximity hazard alarms'>
      <Checkbox
        label='Emit an alarm when the vessel nears a hazard'
        description='When enabled, the plugin subscribes to the vessel position, scans for nearby hazards, and raises a Signal K notification for each hazard within the alarm radius.'
        checked={enabled}
        onChange={(event) => onToggleEnabled(event.target.checked)}
      />
      <LengthField
        label='Alarm radius'
        hint='A hazard closer than this distance to the vessel raises a proximity alarm.'
        valueMeters={radiusMeters}
        onChangeMeters={onChangeRadius}
        minMeters={MIN_PROXIMITY_ALARM_RADIUS_METERS}
        maxMeters={MAX_PROXIMITY_ALARM_RADIUS_METERS}
        integer
        disabled={!enabled}
        dense
      />
    </FieldGroup>
  )
}
