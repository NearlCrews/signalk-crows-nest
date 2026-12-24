import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_OVERPASS_ENDPOINT,
  RECOMMENDED_OVERPASS_FALLBACK_ENDPOINTS,
  canonicalOverpassMirrorKey,
  normalizeFallbackEndpoints,
  resolvePrimaryEndpoint
} from '../src/shared/overpass-endpoints.js'

test('the default endpoint is the FOSSGIS main instance', () => {
  assert.equal(DEFAULT_OVERPASS_ENDPOINT, 'https://overpass-api.de/api/interpreter')
})

test('the recommended fallbacks are full-planet mirrors and exclude regional extracts and aliases', () => {
  assert.deepEqual(RECOMMENDED_OVERPASS_FALLBACK_ENDPOINTS, [
    'https://overpass.private.coffee/api/interpreter'
  ])
  // osm.ch is a Switzerland-only extract and kumi.systems is a DNS CNAME alias
  // for private.coffee; neither belongs in the recommended fallback list.
  for (const endpoint of RECOMMENDED_OVERPASS_FALLBACK_ENDPOINTS) {
    assert.ok(!endpoint.includes('osm.ch'), 'osm.ch is regional and must not be a recommended fallback')
    assert.ok(!endpoint.includes('kumi.systems'), 'kumi.systems aliases private.coffee and must not be duplicated')
  }
})

test('normalizeFallbackEndpoints collapses known mirror CNAME aliases to a single entry', () => {
  assert.equal(
    canonicalOverpassMirrorKey('https://overpass.kumi.systems/api/interpreter'),
    'https://overpass.private.coffee/api/interpreter'
  )
  assert.deepEqual(
    normalizeFallbackEndpoints([
      'https://overpass.kumi.systems/api/interpreter',
      'https://overpass.private.coffee/api/interpreter'
    ]),
    ['https://overpass.kumi.systems/api/interpreter']
  )
  assert.deepEqual(
    normalizeFallbackEndpoints([
      'https://overpass.private.coffee/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter'
    ]),
    ['https://overpass.private.coffee/api/interpreter']
  )
})

test('normalizeFallbackEndpoints trims, drops blanks and non-strings, and dedupes in order', () => {
  assert.deepEqual(
    normalizeFallbackEndpoints([' https://a.test/api ', '', '   ', 'https://a.test/api', 'https://b.test/api', 7, null]),
    ['https://a.test/api', 'https://b.test/api']
  )
})

test('normalizeFallbackEndpoints returns an empty list for a non-array value', () => {
  assert.deepEqual(normalizeFallbackEndpoints(undefined), [])
  assert.deepEqual(normalizeFallbackEndpoints('https://a.test/api'), [])
  assert.deepEqual(normalizeFallbackEndpoints(null), [])
})

test('Overpass endpoint normalization accepts only absolute HTTP and HTTPS URLs', () => {
  assert.equal(resolvePrimaryEndpoint(' http://localhost:8080/api '), 'http://localhost:8080/api')
  assert.equal(resolvePrimaryEndpoint('https://10.0.0.2/api'), 'https://10.0.0.2/api')
  for (const endpoint of ['file:///tmp/query', 'data:text/plain,query', 'relative/api', 'https://user:secret@example.test/api']) {
    assert.equal(resolvePrimaryEndpoint(endpoint), DEFAULT_OVERPASS_ENDPOINT, endpoint)
  }

  assert.deepEqual(
    normalizeFallbackEndpoints([
      'https://mirror.example.test/api',
      'file:///tmp/query',
      'relative/api',
      'http://localhost:8080/api',
      'https://mirror.example.test/api'
    ]),
    ['https://mirror.example.test/api', 'http://localhost:8080/api']
  )
})
