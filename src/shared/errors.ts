/**
 * Structured error helpers for Signal K resource provider contracts.
 *
 * `@signalk/server-api` 2.38+ specifies that `ResourceProviderMethods.getResource`
 * rejects with an error whose `code` is `'ENOENT'` when the requested resource
 * (or requested property on it) does not exist, while other rejections signal
 * retrieval failures. Tagging genuine misses with `ENOENT` lets Signal K 2.38+
 * answer HTTP 404 for missing POIs and HTTP 500 for upstream transport outages.
 */

/** An Error tagged with Node's standard `'ENOENT'` not-found code. */
export interface NotFoundError extends Error {
  code: 'ENOENT'
}

/** Create a Signal K resource-not-found error (`code: 'ENOENT'`). */
export function createNotFoundError (message: string): NotFoundError {
  return Object.assign(new Error(message), { code: 'ENOENT' as const })
}
