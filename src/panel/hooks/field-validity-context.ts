/**
 * React context threading the panel's `useFieldValidity()` tracker and Discard
 * reset counter to nested validated inputs (such as `MinimumYearField`)
 * without prop-drilling through every source card wrapper.
 */

import { createContext } from 'react'
import type { FieldValidity } from 'signalk-nearlcrews-ui'

export interface FieldValidityContextValue {
  /** Shared validity tracker owned by the panel root. */
  validity: FieldValidity
  /** Incremented on Discard so custom-validated drafts reset alongside `useResetDrafts()`. */
  draftResetVersion: number
}

export const FieldValidityContext = createContext<FieldValidityContextValue | null>(null)
