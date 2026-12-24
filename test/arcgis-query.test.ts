import test from 'node:test'
import assert from 'node:assert/strict'
import {
  arcgisByIdParams,
  arcgisEnvelopeParams,
  arcgisPagedQuery,
  arcgisQueryById,
  splitArcgisEnvelope
} from '../src/inputs/arcgis-query.js'
import { startStubServer } from './helpers.js'

test('splitArcgisEnvelope leaves an ordinary bbox intact', () => {
  const bbox = { south: 40, west: -75, north: 42, east: -73 }
  assert.deepEqual(splitArcgisEnvelope(bbox), [bbox])
})

test('splitArcgisEnvelope rejects invalid coordinate ranges and latitude order', () => {
  assert.throws(
    () => splitArcgisEnvelope({ south: -91, west: 0, north: 1, east: 2 }),
    /invalid bounding box/
  )
  assert.throws(
    () => splitArcgisEnvelope({ south: 2, west: 0, north: 1, east: 2 }),
    /invalid bounding box/
  )
})

test('arcgisEnvelopeParams rejects a wrapped bbox that was not split', () => {
  assert.throws(
    () => arcgisEnvelopeParams({ south: 40, west: 170, north: 42, east: -170 }, 0),
    /must not cross the antimeridian/
  )
})

test('ArcGIS parameter builders reject invalid paging and object ids', () => {
  const bbox = { south: 40, west: -75, north: 42, east: -73 }
  assert.throws(
    () => arcgisEnvelopeParams(bbox, -1),
    /result offset must be a non-negative safe integer/
  )
  assert.throws(
    () => arcgisEnvelopeParams(bbox, Number.NaN),
    /result offset must be a non-negative safe integer/
  )
  assert.throws(
    () => arcgisByIdParams(0),
    /object id must be a positive safe integer/
  )
  assert.throws(
    () => arcgisByIdParams(1.5),
    /object id must be a positive safe integer/
  )
})

test('arcgisPagedQuery and arcgisQueryById reject HTTP 200 ArcGIS error envelopes instead of returning empty results', async () => {
  const server = await startStubServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (req.url === '/error') {
      res.end(JSON.stringify({ error: { code: 500, message: 'Unable to complete operation' } }))
      return
    }
    res.end(JSON.stringify({ status: 'unexpected' }))
  })
  try {
    await assert.rejects(
      () => arcgisPagedQuery({
        label: 'ENC Direct',
        context: 'coastal/wreck',
        buildPageUrl: () => `${server.url}/error`
      }),
      /ENC Direct error 500 for coastal\/wreck: Unable to complete operation/
    )
    await assert.rejects(
      () => arcgisPagedQuery({
        label: 'ENC Direct',
        context: 'coastal/wreck',
        buildPageUrl: () => `${server.url}/missing-features`
      }),
      /missing GeoJSON features array/
    )
    await assert.rejects(
      () => arcgisQueryById(`${server.url}/error`, 'USACE'),
      /USACE error 500 for by-id query: Unable to complete operation/
    )
  } finally {
    await server.close()
  }
})
