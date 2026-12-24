/**
 * Number input for a per-source minimum-year filter.
 *
 * Accepts either `0` (filter disabled) or an integer year in
 * `[MIN_YEAR, MAX_YEAR]` (`1900..9999`). Intermediate keystrokes while typing
 * a four-digit year (`"2"`, `"20"`, `"201"`) stay in the local draft without
 * rewriting the input, instead of clamping mid-keystroke to `1900`. Invalid
 * drafts report to the panel's `FieldValidityContext` so Save stays blocked,
 * show a polite inline error once editing finishes (on blur or Enter), and
 * clear cleanly on Discard.
 */

import type * as React from 'react'
import { use, useEffect, useRef, useState } from 'react'
import { LabeledField, NumberInput } from 'signalk-nearlcrews-ui'
import { MAX_YEAR, MIN_YEAR } from '../../shared/year-filter.js'
import { FieldValidityContext } from '../hooks/field-validity-context.js'

const INVALID_YEAR_MESSAGE =
  `Enter 0 to include every year, or a year from ${MIN_YEAR} to ${MAX_YEAR}.`

const INTEGER_PATTERN = /^\d+$/

/** Parse a draft string into a valid minimum-year setting, or null when invalid. */
function parseValidMinimumYear (raw: string): number | null {
  const trimmed = raw.trim()
  if (trimmed === '') return 0
  if (!INTEGER_PATTERN.test(trimmed)) return null
  const parsed = Number(trimmed)
  if (parsed === 0) return 0
  if (parsed >= MIN_YEAR && parsed <= MAX_YEAR) return parsed
  return null
}

interface Props {
  /** Stable identifier for `useFieldValidity()` registration. */
  fieldKey: string
  /** Visible field label, e.g. `Earliest survey year`. */
  label: string
  /** Hint paragraph: should name the source's date semantic and the off value. */
  hint: React.ReactNode
  /** Committed value. */
  value: number
  /** Called with the validated value whenever the draft becomes valid. */
  onChange: (year: number) => void
}

/** The shared minimum-year filter field used by the per-source cards. */
export default function MinimumYearField ({
  fieldKey,
  label,
  hint,
  value,
  onChange
}: Props): React.ReactElement {
  const validityContext = use(FieldValidityContext)
  const registered = validityContext?.validity.register(fieldKey)
  const onValidityChange = registered?.onValidityChange
  const draftResetVersion = validityContext?.draftResetVersion ?? 0

  const [draftText, setDraftText] = useState<string | null>(null)
  const [showError, setShowError] = useState(false)
  const lastValidRef = useRef(true)
  const lastResetVersionRef = useRef(draftResetVersion)

  const reportValidity = (valid: boolean): void => {
    if (lastValidRef.current !== valid) {
      lastValidRef.current = valid
      onValidityChange?.(valid)
    }
  }

  useEffect(() => {
    if (lastResetVersionRef.current !== draftResetVersion) {
      lastResetVersionRef.current = draftResetVersion
      setDraftText(null)
      setShowError(false)
      if (!lastValidRef.current) {
        lastValidRef.current = true
        onValidityChange?.(true)
      }
    }
  }, [draftResetVersion, onValidityChange])

  const displayedValue = draftText ?? String(value)

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const nextRaw = event.target.value
    setDraftText(nextRaw)
    const parsed = parseValidMinimumYear(nextRaw)
    if (parsed !== null) {
      setShowError(false)
      reportValidity(true)
      if (parsed !== value) onChange(parsed)
    } else {
      reportValidity(false)
    }
  }

  const finishEditing = (): void => {
    if (draftText === null) return
    const parsed = parseValidMinimumYear(draftText)
    if (parsed !== null) {
      setDraftText(null)
      setShowError(false)
      reportValidity(true)
      if (parsed !== value) onChange(parsed)
    } else {
      setShowError(true)
      reportValidity(false)
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      finishEditing()
    }
  }

  return (
    <LabeledField
      ref={registered?.ref}
      label={label}
      description={hint}
      layout='inline'
      error={showError ? INVALID_YEAR_MESSAGE : undefined}
      errorLive='polite'
    >
      <NumberInput
        min={0}
        max={MAX_YEAR}
        step={1}
        inputMode='numeric'
        value={displayedValue}
        aria-invalid={showError ? true : undefined}
        onChange={handleChange}
        onBlur={finishEditing}
        onKeyDown={handleKeyDown}
      />
    </LabeledField>
  )
}
