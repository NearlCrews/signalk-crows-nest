/**
 * Save readback verification for safety-relevant plugin settings.
 *
 * Signal K Admin's federated `save(configuration)` callback returns `void` and
 * echoes the panel's own object immediately without waiting for the server
 * POST to complete. Because Crow's Nest controls proximity, route-corridor,
 * and bridge air-draft alarm thresholds, this hook polls Signal K's plugin
 * configuration endpoint after Save to confirm the server actually persisted
 * the requested snapshot, and surfaces a persistent `danger` outcome on
 * `SaveActionBar` when confirmation fails so Save stays enabled for retry.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { SaveActionBarOutcome } from 'signalk-nearlcrews-ui/composites'
import { PLUGIN_ID } from '../../shared/plugin-id.js'
import type { PluginConfig } from '../../shared/types.js'
import { normalizeConfig } from '../normalize-config.js'
import { PANEL_REQUEST_TIMEOUT_MS } from '../request-timeout.js'

const CONFIG_URL = `/skServer/plugins/${PLUGIN_ID}/config`

/** Backoff delays (ms) while waiting for Signal K Admin's async save POST to commit. */
const RETRY_DELAYS_MS: readonly number[] = [150, 400, 800, 1200]

const UNCONFIRMED_MESSAGE =
  'Signal K did not confirm the saved configuration. Retry Save or check the server connection.'

/** Sleep for `ms`, resolving early (rejecting with AbortError) if `signal` aborts. */
function waitMs (ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new Error('Aborted'))
      return
    }
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(signal.reason ?? new Error('Aborted'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Canonical JSON comparison after running both configs through `normalizeConfig`. */
function sameNormalizedConfig (a: PluginConfig, rawServerConfig: unknown): boolean {
  if (rawServerConfig === undefined || rawServerConfig === null || typeof rawServerConfig !== 'object') {
    return false
  }
  return JSON.stringify(normalizeConfig(rawServerConfig)) === JSON.stringify(a)
}

export interface UseSaveVerificationResult {
  /** Failure outcome when readback did not confirm persistence, else null. */
  outcome: SaveActionBarOutcome | null
  /** Start background readback verification for the saved snapshot. */
  verifySave: (snapshot: PluginConfig) => void
  /** Clear any displayed outcome (for example on Discard). */
  clearOutcome: () => void
}

/** Verify that Signal K persisted the last saved configuration snapshot. */
export function useSaveVerification (): UseSaveVerificationResult {
  const [outcome, setOutcome] = useState<SaveActionBarOutcome | null>(null)
  const controllerRef = useRef<AbortController | null>(null)

  useEffect(() => () => {
    controllerRef.current?.abort()
    controllerRef.current = null
  }, [])

  const clearOutcome = useCallback((): void => {
    controllerRef.current?.abort()
    controllerRef.current = null
    setOutcome(null)
  }, [])

  const verifySave = useCallback((snapshot: PluginConfig): void => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setOutcome(null)

    const run = async (): Promise<void> => {
      for (const delayMs of RETRY_DELAYS_MS) {
        try {
          await waitMs(delayMs, controller.signal)
        } catch {
          return
        }
        try {
          const response = await fetch(CONFIG_URL, {
            credentials: 'same-origin',
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(PANEL_REQUEST_TIMEOUT_MS)
            ])
          })
          if (controller.signal.aborted) return
          if (!response.ok) {
            if (response.status === 401 || response.status === 403) {
              setOutcome({
                tone: 'danger',
                message: 'Your Signal K admin session expired before the save was confirmed. Sign in again and retry Save.'
              })
              return
            }
            if (response.status >= 500) {
              setOutcome({ tone: 'danger', message: UNCONFIRMED_MESSAGE })
              return
            }
            continue
          }
          const body: unknown = await response.json()
          const persisted = (body as { configuration?: unknown } | null)?.configuration
          if (sameNormalizedConfig(snapshot, persisted)) {
            setOutcome(null)
            return
          }
        } catch {
          if (controller.signal.aborted) return
        }
      }
      if (!controller.signal.aborted) {
        setOutcome({ tone: 'danger', message: UNCONFIRMED_MESSAGE })
      }
    }

    void run()
  }, [])

  return { outcome, verifySave, clearOutcome }
}
