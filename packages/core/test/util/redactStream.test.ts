// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { redactStream } from '@reelout/core'
import { finished } from 'node:stream/promises'
import { Readable, Writable } from 'node:stream'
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

test('redacts a secret split across chunks', async () => {
  const source = createChunkedSource([
    'publish failed: mock-registry',
    '-token-value',
  ])
  const stream = redactStream(source, {
    NPM_TOKEN: 'mock-registry-token-value',
  })
  const chunks: string[] = []
  stream.on('data', (chunk: string) => chunks.push(chunk))

  await finished(stream)

  expect(chunks.join('')).toBe('publish failed: [REDACTED]')
})

test('redacts a URL credential longer than 1024 characters', async () => {
  const password = `${'x'.repeat(1200)}mock-registry-token-value`
  const url = `https://x-access-token:${password}@github.com/owner/repo.git/`
  const midpoint = Math.floor(url.length / 2)
  const source = createChunkedSource([
    url.slice(0, midpoint),
    url.slice(midpoint),
  ])
  const stream = redactStream(source, {})
  const chunks: string[] = []
  stream.on('data', (chunk: string) => chunks.push(chunk))

  await finished(stream)

  expect(chunks.join('')).toBe(
    'https://x-access-token:[REDACTED]@github.com/owner/repo.git/'
  )
})

test('redacts output piped into a sink', async () => {
  const sinkChunks: string[] = []
  const sink = createCollectingSink(sinkChunks)
  const source = createChunkedSource([
    'publish failed: mock-registry',
    '-token-value',
  ])
  const stream = redactStream(source, {
    NPM_TOKEN: 'mock-registry-token-value',
  })

  stream.pipe(sink)

  await finished(sink)

  expect(sinkChunks.join('')).toBe('publish failed: [REDACTED]')
})
