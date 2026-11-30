// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { redactStream } from '@reelout/core'
import { finished } from 'node:stream/promises'
import { PassThrough, Readable, Writable } from 'node:stream'
import { expect, test } from 'vitest'

function createCollectingSink(chunks: string[]): Writable {
  return new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(chunk.toString())
      callback()
    },
  })
}

function createChunkedSource(parts: string[]): Readable {
  return Readable.from(parts.map((part) => Buffer.from(part)))
}

test('redacts a secret split across chunks when no sink is provided', async () => {
  const source = createChunkedSource([
    'publish failed: mock-registry',
    '-token-value',
  ])
  const stream = redactStream(
    source,
    undefined,
    { NPM_TOKEN: 'mock-registry-token-value' },
    () => {}
  )

  await finished(source)
  await new Promise((resolve) => setImmediate(resolve))

  expect(stream.text()).toBe('publish failed: [REDACTED]')
})

test('redacts a URL credential longer than 1024 characters when no sink is provided', async () => {
  const password = `${'x'.repeat(1200)}mock-registry-token-value`
  const url = `https://x-access-token:${password}@github.com/owner/repo.git/`
  const midpoint = Math.floor(url.length / 2)
  const source = createChunkedSource([
    url.slice(0, midpoint),
    url.slice(midpoint),
  ])
  const stream = redactStream(source, undefined, {}, () => {})

  await finished(source)
  await new Promise((resolve) => setImmediate(resolve))

  expect(stream.text()).toBe(
    'https://x-access-token:[REDACTED]@github.com/owner/repo.git/'
  )
})

test('returns empty text and pipes redacted output to a provided sink', async () => {
  const chunks: string[] = []
  const sink = createCollectingSink(chunks)
  const source = createChunkedSource([
    'publish failed: mock-registry-token-value',
  ])
  const stream = redactStream(
    source,
    sink,
    { NPM_TOKEN: 'mock-registry-token-value' },
    () => {}
  )

  await finished(sink)

  expect(stream.text()).toBe('')
  expect(chunks.join('')).toBe('publish failed: [REDACTED]')
})

test('redacts a secret split across chunks when piping to a sink', async () => {
  const chunks: string[] = []
  const sink = createCollectingSink(chunks)
  const source = createChunkedSource([
    'publish failed: mock-registry',
    '-token-value',
  ])

  redactStream(
    source,
    sink,
    { NPM_TOKEN: 'mock-registry-token-value' },
    () => {}
  )

  await finished(sink)

  expect(chunks.join('')).toBe('publish failed: [REDACTED]')
})

test('reports sink errors through onError', async () => {
  const errors: Error[] = []
  const sink = new Writable({
    write(_chunk, _encoding, callback) {
      callback(new Error('custom sink error'))
    },
  })
  const source = createChunkedSource(['data'])

  redactStream(source, sink, {}, (error) => {
    errors.push(error)
  })

  await expect(finished(sink)).rejects.toThrow('custom sink error')
  expect(errors.map((error) => error.message)).toEqual(['custom sink error'])
})

test('detaches the sink error listener on close', () => {
  const sink = new Writable()
  const stream = redactStream(Readable.from([]), sink, {}, () => {})
  const attachedListeners = sink.listenerCount('error')

  stream.close()
  stream.close()

  expect(sink.listenerCount('error')).toBe(attachedListeners - 1)
})

test('stops collecting output after close when no sink is provided', () => {
  const source = new PassThrough()
  const stream = redactStream(source, undefined, {}, () => {})

  stream.close()
  source.write('late output')

  expect(stream.text()).toBe('')
})

test('stops piping output to the sink after close', () => {
  const chunks: string[] = []
  const sink = createCollectingSink(chunks)
  const source = new PassThrough()
  const stream = redactStream(source, sink, {}, () => {})

  stream.close()
  source.write('late output')

  expect(chunks).toEqual([])
})
