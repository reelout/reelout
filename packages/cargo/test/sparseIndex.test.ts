// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { createSparseIndexClient, USER_AGENT } from '@reelout/cargo'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const fetchMock = vi.hoisted(() => vi.fn())

const INDEX_URL = 'https://index.crates.io'

const sleep = vi.fn(async (_ms: number) => {})

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', (...args: unknown[]) => fetchMock(...args))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const indexResponse = (lines: readonly string[]) =>
  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    text: async () => `${lines.join('\n')}\n`,
  })

const errorResponse = (status: number, retryAfter?: string) =>
  fetchMock.mockResolvedValueOnce({
    ok: false,
    status,
    headers:
      retryAfter === undefined
        ? undefined
        : new Headers({ 'Retry-After': retryAfter }),
  })

const bodyFailureResponse = () =>
  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    text: () => Promise.reject(new Error('mock body failure')),
  })

test('reads and parses crate records', async () => {
  indexResponse([
    '{"vers": "0.1.0", "cksum": "checksum-a", "yanked": false}',
    '{"vers": "0.2.0", "cksum": "checksum-b", "yanked": true}',
  ])

  const client = createSparseIndexClient()

  await expect(client.getRecords('a')).resolves.toEqual({
    status: 'found',
    records: [
      { vers: '0.1.0', cksum: 'checksum-a', yanked: false },
      { vers: '0.2.0', cksum: 'checksum-b', yanked: true },
    ],
  })

  expect(fetchMock.mock.calls[0]).toEqual([
    `${INDEX_URL}/1/a`,
    {
      headers: { 'User-Agent': USER_AGENT },
      signal: expect.any(AbortSignal),
    },
  ])
})

test('reports absent crates for 404 responses', async () => {
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient()

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(fetchMock).toHaveBeenCalledTimes(1)
})

test('reports absent crates for 410 and 451 responses', async () => {
  fetchMock.mockResolvedValueOnce({ ok: false, status: 410 })

  const gone = createSparseIndexClient()

  await expect(gone.getRecords('a')).resolves.toEqual({ status: 'absent' })

  fetchMock.mockResolvedValueOnce({ ok: false, status: 451 })

  const restricted = createSparseIndexClient()

  await expect(restricted.getRecords('a')).resolves.toEqual({
    status: 'absent',
  })

  expect(fetchMock).toHaveBeenCalledTimes(2)
})

test('maps crate names to their sparse index paths', async () => {
  fetchMock.mockResolvedValue({ ok: false, status: 404 })

  const client = createSparseIndexClient()

  for (const [name, indexPath] of [
    ['a', '1/a'],
    ['ab', '2/ab'],
    ['abc', '3/a/abc'],
    ['abcd', 'ab/cd/abcd'],
  ] as const) {
    await client.getRecords(name)

    expect(fetchMock).toHaveBeenLastCalledWith(`${INDEX_URL}/${indexPath}`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: expect.any(AbortSignal),
    })
  }
})

test('caches records across reads and reloads bypass the cache', async () => {
  fetchMock.mockResolvedValue({ ok: false, status: 404 })

  const client = createSparseIndexClient()

  await client.getRecords('a')
  await client.getRecords('a')

  expect(fetchMock).toHaveBeenCalledTimes(1)

  await client.reload('a')

  expect(fetchMock).toHaveBeenCalledTimes(2)

  await client.getRecords('a')

  expect(fetchMock).toHaveBeenCalledTimes(2)
})

test('does not cache failed reads', async () => {
  fetchMock.mockRejectedValue(new Error('mock network failure'))

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).rejects.toThrow('mock network failure')

  expect(fetchMock).toHaveBeenCalledTimes(4)

  fetchMock.mockReset()

  fetchMock.mockResolvedValue({ ok: false, status: 404 })

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(fetchMock).toHaveBeenCalledTimes(1)
})

test('retries spurious 429 responses until the index responds', async () => {
  errorResponse(429)
  errorResponse(429)
  indexResponse(['{"vers": "0.1.0", "cksum": "checksum-a", "yanked": false}'])

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).resolves.toEqual({
    status: 'found',
    records: [{ vers: '0.1.0', cksum: 'checksum-a', yanked: false }],
  })

  expect(fetchMock).toHaveBeenCalledTimes(3)
})

test('retries spurious 500 responses before rejecting', async () => {
  fetchMock.mockResolvedValue({ ok: false, status: 500 })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).rejects.toThrow(
    'The sparse index could not be read for crate "a": HTTP 500.'
  )

  expect(fetchMock).toHaveBeenCalledTimes(4)
})

test('does not retry non-spurious client errors', async () => {
  fetchMock.mockResolvedValue({ ok: false, status: 403 })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).rejects.toThrow(
    'The sparse index could not be read for crate "a": HTTP 403.'
  )

  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(sleep).not.toHaveBeenCalled()
})

test('honors the Retry-After delay of 429 responses', async () => {
  errorResponse(429, '2')
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(sleep).toHaveBeenCalledTimes(1)
  expect(sleep).toHaveBeenCalledWith(2000, undefined)
})

test('honors the Retry-After delay of 503 responses', async () => {
  errorResponse(503, '1')
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(sleep).toHaveBeenCalledWith(1000, undefined)
})

test('caps long Retry-After delays', async () => {
  errorResponse(429, '60')
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(sleep).toHaveBeenCalledWith(10_000, undefined)
})

test('parses future HTTP-date Retry-After values into capped delays', async () => {
  errorResponse(429, 'Sat, 01 Jan 2028 00:00:00 GMT')
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(sleep).toHaveBeenCalledTimes(1)
  expect(sleep).toHaveBeenCalledWith(10_000, undefined)
})

test('ignores past HTTP-date Retry-After values, the way cargo does', async () => {
  errorResponse(429, 'Wed, 21 Oct 2015 07:28:00 GMT')
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(sleep).toHaveBeenCalledTimes(1)

  const delay = sleep.mock.calls[0]?.[0]

  expect(delay).toBeGreaterThanOrEqual(500)
  expect(delay).toBeLessThan(1500)
})

test('falls back to the backoff for invalid Retry-After values', async () => {
  errorResponse(429, 'soon')
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(sleep).toHaveBeenCalledTimes(1)

  const delay = sleep.mock.calls[0]?.[0]

  expect(delay).toBeGreaterThanOrEqual(500)
  expect(delay).toBeLessThan(1500)
})

test('accepts plus-prefixed Retry-After seconds', async () => {
  errorResponse(429, '+2')
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(sleep).toHaveBeenCalledTimes(1)
  expect(sleep).toHaveBeenCalledWith(2000, undefined)
})

test('ignores Retry-After seconds beyond the range cargo parses', async () => {
  errorResponse(429, '4294967296')
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(sleep).toHaveBeenCalledTimes(1)

  const delay = sleep.mock.calls[0]?.[0]

  expect(delay).toBeGreaterThanOrEqual(500)
  expect(delay).toBeLessThan(1500)
})

test('ignores Retry-After outside 429 and 503 responses', async () => {
  errorResponse(502, '9')
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  const delay = sleep.mock.calls[0]?.[0]

  expect(delay).toBeGreaterThanOrEqual(500)
  expect(delay).toBeLessThan(1500)
})

test('applies the cargo backoff schedule to network failures', async () => {
  fetchMock
    .mockRejectedValueOnce(new Error('mock network failure'))
    .mockRejectedValueOnce(new Error('mock network failure'))
    .mockRejectedValueOnce(new Error('mock network failure'))
    .mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(sleep).toHaveBeenCalledTimes(3)

  const firstDelay = sleep.mock.calls[0]?.[0]

  expect(firstDelay).toBeGreaterThanOrEqual(500)
  expect(firstDelay).toBeLessThan(1500)
  expect(sleep.mock.calls[1]?.[0]).toBe(3500)
  expect(sleep.mock.calls[2]?.[0]).toBe(6500)
})

test('caps the backoff schedule at the longest retry sleep', async () => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    errorResponse(429)
  }

  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient({ retries: 5, sleep })

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(sleep).toHaveBeenCalledTimes(5)
  expect(sleep.mock.calls[3]?.[0]).toBe(9500)
  expect(sleep.mock.calls[4]?.[0]).toBe(10_000)
})

test('cancels the abandoned response body when a 404 reports the crate absent', async () => {
  const cancel = vi.fn(async () => {})

  fetchMock.mockResolvedValueOnce({ ok: false, status: 404, body: { cancel } })

  const client = createSparseIndexClient()

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(cancel).toHaveBeenCalledTimes(1)
})

test('cancels the abandoned response body before a spurious retry', async () => {
  const cancel = vi.fn(async () => {})

  fetchMock.mockResolvedValueOnce({ ok: false, status: 429, body: { cancel } })
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(cancel).toHaveBeenCalledTimes(1)
})

test('cancels the abandoned response body of the final spurious failure', async () => {
  const cancel = vi.fn(async () => {})

  fetchMock.mockResolvedValueOnce({ ok: false, status: 429, body: { cancel } })

  const client = createSparseIndexClient({ retries: 0, sleep })

  await expect(client.getRecords('a')).rejects.toThrow('HTTP 429')

  expect(cancel).toHaveBeenCalledTimes(1)
})

test('cancels the abandoned response body of non-spurious failures', async () => {
  const cancel = vi.fn(async () => {})

  fetchMock.mockResolvedValueOnce({ ok: false, status: 403, body: { cancel } })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).rejects.toThrow('HTTP 403')

  expect(cancel).toHaveBeenCalledTimes(1)
})

test('swallows a response body cancellation failure when a 404 reports the crate absent', async () => {
  const cancel = vi.fn(async () => {
    throw new Error('mock cancel failure')
  })

  fetchMock.mockResolvedValueOnce({ ok: false, status: 404, body: { cancel } })

  const client = createSparseIndexClient()

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(cancel).toHaveBeenCalledTimes(1)
})

test('retries response body read failures until the index responds', async () => {
  bodyFailureResponse()
  indexResponse(['{"vers": "0.1.0", "cksum": "checksum-a", "yanked": false}'])

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).resolves.toEqual({
    status: 'found',
    records: [{ vers: '0.1.0', cksum: 'checksum-a', yanked: false }],
  })

  expect(fetchMock).toHaveBeenCalledTimes(2)
})

test('fails the read when the response body keeps failing', async () => {
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    text: () => Promise.reject(new Error('mock body failure')),
  })

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).rejects.toThrow('mock body failure')

  expect(fetchMock).toHaveBeenCalledTimes(4)
})

test('waits through the default sleep between retries', async () => {
  vi.useFakeTimers()

  try {
    errorResponse(503, '0')
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

    const client = createSparseIndexClient({ retries: 1 })

    const read = client.getRecords('a')

    await vi.advanceTimersByTimeAsync(10)

    await expect(read).resolves.toEqual({ status: 'absent' })
  } finally {
    vi.useRealTimers()
  }
})

test('uses the configured retry count', async () => {
  fetchMock.mockResolvedValue({ ok: false, status: 429 })

  const single = createSparseIndexClient({ retries: 0, sleep })

  await expect(single.getRecords('a')).rejects.toThrow('HTTP 429')

  expect(fetchMock).toHaveBeenCalledTimes(1)

  const double = createSparseIndexClient({ retries: 1, sleep })

  await expect(double.getRecords('ab')).rejects.toThrow('HTTP 429')

  expect(fetchMock).toHaveBeenCalledTimes(3)
})

test('does not retry after the release aborts', async () => {
  const controller = new AbortController()

  fetchMock.mockRejectedValue(new Error('mock network failure'))

  const client = createSparseIndexClient({
    signal: controller.signal,
    sleep,
  })

  controller.abort()

  await expect(client.getRecords('a')).rejects.toThrow('mock network failure')

  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(sleep).not.toHaveBeenCalled()
})

test('ends an in-flight retry sleep when the release aborts', async () => {
  vi.useFakeTimers()

  try {
    const controller = new AbortController()

    errorResponse(429, '10')

    fetchMock.mockImplementation((_url: unknown, init?: RequestInit) =>
      Promise.reject(
        init?.signal?.aborted
          ? new Error('This operation was aborted')
          : new Error('mock network failure')
      )
    )

    const client = createSparseIndexClient({
      signal: controller.signal,
      retries: 2,
    })

    const records = client.getRecords('a')

    await vi.advanceTimersByTimeAsync(100)

    controller.abort()

    await expect(records).rejects.toThrow(
      'The sparse index could not be read for crate "a": This operation was aborted'
    )

    expect(fetchMock).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})

test('resolves the retry sleep immediately when the release aborted before it', async () => {
  vi.useFakeTimers()

  try {
    const controller = new AbortController()

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 503,
      body: {
        cancel: async () => {
          controller.abort()
        },
      },
    })

    fetchMock.mockImplementation((_url: unknown, init?: RequestInit) =>
      Promise.reject(
        init?.signal?.aborted
          ? new Error('This operation was aborted')
          : new Error('mock network failure')
      )
    )

    const client = createSparseIndexClient({
      signal: controller.signal,
      retries: 1,
    })

    const records = client.getRecords('a')

    await expect(records).rejects.toThrow(
      'The sparse index could not be read for crate "a": This operation was aborted'
    )

    expect(fetchMock).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})

test('rejects when a record is not valid JSON', async () => {
  indexResponse(['{"vers": '])

  const client = createSparseIndexClient({ sleep })

  await expect(client.getRecords('a')).rejects.toThrow(
    'The sparse index could not be read for crate "a"'
  )

  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(sleep).not.toHaveBeenCalled()
})

test('rejects records without the expected fields', async () => {
  indexResponse(['{"vers": "1.0.0", "cksum": "checksum-a"}'])

  const client = createSparseIndexClient()

  await expect(client.getRecords('a')).rejects.toThrow(
    'The sparse index could not be read for crate "a": unexpected record format.'
  )
})

test('rejects records that are not JSON objects', async () => {
  indexResponse(['123'])

  const client = createSparseIndexClient()

  await expect(client.getRecords('a')).rejects.toThrow(
    'The sparse index could not be read for crate "a": unexpected record format.'
  )
})

test('warns through the logger when retrying', async () => {
  const warn = vi.fn()

  errorResponse(429, '1')
  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient({ sleep, logger: { warn } })

  await expect(client.getRecords('a')).resolves.toEqual({ status: 'absent' })

  expect(warn).toHaveBeenCalledWith(
    'Retrying the sparse index read for crate "a" after HTTP 429 in 1000 ms (attempt 2 of 4).'
  )
})

test('wraps index fetch failures with the crate name', async () => {
  const failure = new Error('mock network failure')

  fetchMock.mockRejectedValue(failure)

  const client = createSparseIndexClient({ sleep })

  const error: unknown = await client.getRecords('a').catch((err) => err)

  expect(error).toMatchInlineSnapshot(
    `[Error: The sparse index could not be read for crate "a": mock network failure]`
  )

  expect((error as Error).cause).toBe(failure)

  expect(fetchMock).toHaveBeenCalledTimes(4)
})

test('aborts the index fetch when the release aborts', async () => {
  const controller = new AbortController()

  fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })

  const client = createSparseIndexClient({ signal: controller.signal })

  const pending = client.getRecords('a')

  await vi.waitFor(() => {
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  const signal = (fetchMock.mock.calls[0]?.[1] as RequestInit)
    .signal as AbortSignal

  expect(signal.aborted).toBe(false)

  controller.abort()

  expect(signal.aborted).toBe(true)

  await expect(pending).resolves.toEqual({ status: 'absent' })
})
