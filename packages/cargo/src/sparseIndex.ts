// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { formatError, requestSignal } from '@reelout/core'
import { USER_AGENT } from './cratesIoApi'

const SPARSE_INDEX_URL = 'https://index.crates.io'

/** Timeout for sparse index requests, in milliseconds. */
const REQUEST_TIMEOUT_MS = 30_000

/** Default additional attempts per request, mirroring cargo's net.retry. */
const DEFAULT_RETRIES = 3

/** Longest delay between retries, in milliseconds, mirroring cargo. */
const MAX_RETRY_SLEEP_MS = 10_000

/** Largest Retry-After seconds value cargo's integer parse accepts. */
const MAX_RETRY_AFTER_SECONDS = 4_294_967_295

/** One published version record of a crate in the sparse index. */
export interface CrateIndexRecord {
  /** The published version string. */
  vers: string

  /** The SHA-256 checksum of the published `.crate` file. */
  cksum: string

  /** Whether the version has been yanked. */
  yanked: boolean
}

/** The result of reading a crate's records from the sparse index. */
export type SparseIndexResult =
  { status: 'absent' } | { status: 'found'; records: CrateIndexRecord[] }

/** A per-run client for the crates.io sparse index. */
export interface SparseIndexClient {
  /**
   * Read a crate's records, reusing the cached result of a prior read.
   */
  getRecords(name: string): Promise<SparseIndexResult>

  /** Read a crate's records again, bypassing the cached result. */
  reload(name: string): Promise<SparseIndexResult>
}

/** A logger receiving sparse index retry warnings. */
export interface SparseIndexLogger {
  /** Warn that a failed sparse index read is being retried. */
  warn: (message: string) => void
}

/** Options for creating a sparse index client. */
export interface SparseIndexClientOptions {
  /**
   * Abort signal of the release; an aborted release stops retrying,
   * and the default retry sleep ends at the abort.
   */
  signal?: AbortSignal | undefined

  /**
   * Additional attempts per request beyond the first, mirroring
   * cargo's `net.retry`; defaults to 3.
   */
  retries?: number | undefined

  /**
   * Delay function the client sleeps between retries, receiving the
   * delay in milliseconds and the release's abort signal; defaults to
   * a timer-based sleep that an aborted release ends early.
   */
  sleep?: ((ms: number, signal?: AbortSignal) => Promise<void>) | undefined

  /** Logger receiving a warning for every retried read. */
  logger?: SparseIndexLogger | undefined
}

/**
 * Create a per-run client for the crates.io sparse index.
 *
 * Reads crate version records over the sparse index protocol, caching
 * each crate's result so the published-version probe, the rate-limit
 * check, and the existing-crates assert share a single request.
 * `reload` bypasses the cache for
 * recovery after an already-published rejection, when the index may
 * have changed since the first read. Each request aborts after the
 * sparse index request timeout or when the release aborts. Failed
 * reads are not cached, so a retry starts clean.
 *
 * Spurious failures are retried the way cargo retries its own network
 * requests: HTTP 429 and 500-599 responses, and network errors of
 * releases that have not aborted, retry up to `retries` additional
 * attempts — 3 by default, cargo's `net.retry` — with the first
 * backoff between 500 and 1500 ms, later backoffs growing by 3 s each
 * and capped at 10 s. A 429 or 503 response honors its Retry-After
 * header — whole seconds, a leading plus included, or a future HTTP
 * date, capped at 10 s — over the backoff. A 404, 410, or 451
 * response reports the crate absent without retrying, the statuses
 * cargo's own sparse index read maps to not-found; other client
 * errors fail the read without retrying, and neither record parse
 * failures nor an aborted release retry.
 *
 * @param options Client options carrying the release abort signal,
 * the retry count, the retry sleep, and the retry logger
 * @returns A sparse index client
 */
export function createSparseIndexClient(
  options: SparseIndexClientOptions = {}
): SparseIndexClient {
  const cache = new Map<string, SparseIndexResult>()

  const maxAttempts = (options.retries ?? DEFAULT_RETRIES) + 1

  const sleep = options.sleep ?? defaultSleep

  const fetchRecords = async (name: string): Promise<SparseIndexResult> => {
    for (let attempt = 1; ; attempt += 1) {
      let response: Response

      try {
        response = await fetch(`${SPARSE_INDEX_URL}/${sparseIndexPath(name)}`, {
          headers: { 'User-Agent': USER_AGENT },
          signal: requestSignal(options.signal, REQUEST_TIMEOUT_MS),
        })
      } catch (error) {
        // An aborted release must not retry: every further attempt
        // would abort the same way, so fail the read immediately.
        if (options.signal?.aborted === true || attempt >= maxAttempts) {
          throw indexReadError(name, error)
        }

        await retryRead(name, attempt, sleep, {
          error,
          logger: options.logger,
          maxAttempts,
          signal: options.signal,
        })

        continue
      }

      if (
        response.status === 404 ||
        response.status === 410 ||
        response.status === 451
      ) {
        await releaseBody(response)

        return { status: 'absent' }
      }

      if (isSpuriousStatus(response.status)) {
        // Every spurious outcome abandons the response body, so release
        // it before the read retries or fails, keeping its socket from
        // staying pinned until garbage collection.
        await releaseBody(response)

        if (attempt >= maxAttempts) {
          throw httpReadError(name, response.status)
        }

        await retryRead(name, attempt, sleep, {
          status: response.status,
          retryAfter: response.headers?.get('retry-after') ?? null,
          logger: options.logger,
          maxAttempts,
          signal: options.signal,
        })

        continue
      }

      if (!response.ok) {
        await releaseBody(response)

        throw httpReadError(name, response.status)
      }

      let content: string

      try {
        content = await response.text()
      } catch (error) {
        if (options.signal?.aborted === true || attempt >= maxAttempts) {
          throw indexReadError(name, error)
        }

        await retryRead(name, attempt, sleep, {
          error,
          logger: options.logger,
          maxAttempts,
          signal: options.signal,
        })

        continue
      }

      return {
        status: 'found',
        records: parseIndexRecords(name, content),
      }
    }
  }

  return {
    async getRecords(name) {
      const cached = cache.get(name)

      if (cached) {
        return cached
      }

      const result = await fetchRecords(name)

      cache.set(name, result)

      return result
    },

    async reload(name) {
      const result = await fetchRecords(name)

      cache.set(name, result)

      return result
    },
  }
}

/** The reason and schedule of one retried sparse index read. */
interface RetryOptions {
  /** The spurious HTTP status that failed the read, when there was one. */
  status?: number | undefined

  /** The Retry-After header of the spurious response, when there was one. */
  retryAfter?: string | null | undefined

  /** The network error that failed the read, when there was one. */
  error?: unknown

  /** Logger receiving the retry warning. */
  logger: SparseIndexLogger | undefined

  /** Total number of attempts, including the first. */
  maxAttempts: number

  /** Abort signal of the release, which the retry sleep ends early at. */
  signal?: AbortSignal | undefined
}

/**
 * Warn about a failed read and sleep before its retry.
 *
 * @param name The crate name whose read is retried
 * @param attempt The one-based number of the failed attempt
 * @param sleep The delay function slept between retries
 * @param options The retry's reason and schedule
 */
async function retryRead(
  name: string,
  attempt: number,
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>,
  options: RetryOptions
): Promise<void> {
  const delay = retryDelay(attempt, options)

  const reason =
    options.status !== undefined
      ? `HTTP ${options.status}`
      : formatError(options.error)

  options.logger?.warn(
    `Retrying the sparse index read for crate "${name}" after ${reason} in ${Math.round(delay)} ms (attempt ${attempt + 1} of ${options.maxAttempts}).`
  )

  await sleep(delay, options.signal)
}

/**
 * Compute the delay before a retry.
 *
 * A 429 or 503 response honors its Retry-After header — whole
 * seconds, a leading plus included, or a future HTTP date, capped at
 * the longest retry sleep — over the backoff, the way cargo applies
 * the header and counts an invalid header or one not in the future
 * as absent. The backoff itself waits between 500 and 1500 ms before
 * the first retry and grows by 3 s per further retry, capped at the
 * longest retry sleep.
 *
 * @param attempt The one-based number of the failed attempt
 * @param options The retry's reason and schedule
 * @returns The delay in milliseconds
 */
function retryDelay(attempt: number, options: RetryOptions): number {
  if (options.status === 429 || options.status === 503) {
    const honored = parseRetryAfter(options.retryAfter ?? null)

    if (honored !== undefined) {
      return honored
    }
  }

  return attempt === 1
    ? 500 + Math.random() * 1000
    : Math.min((attempt - 1) * 3000 + 500, MAX_RETRY_SLEEP_MS)
}

/**
 * Parse a Retry-After header value into a delay.
 *
 * Parses the header the way cargo parses it: whole seconds — a
 * leading plus sign included, values beyond cargo's integer range
 * counting as invalid — or an HTTP date, which must lie in the
 * future; a past or present date counts as an absent header, so the
 * standard backoff applies instead of an immediate retry. The date
 * parse stays more permissive than cargo's strict RFC 2822 reader
 * on purpose: a future date in another format `Date.parse` accepts
 * is honored where cargo falls back to the backoff, and conforming
 * HTTP dates parse the same in both.
 *
 * The WHATWG Headers interface the value came through joins
 * duplicate `Retry-After` headers into one comma-separated value,
 * which parses as neither seconds nor a date, so a non-conformant
 * response carrying more than one such header falls back to the
 * backoff where cargo would honor its first header.
 *
 * @param header The Retry-After header value, whole seconds or a
 * future HTTP date
 * @returns The delay in milliseconds, capped at the longest retry
 * sleep, or undefined when the header is absent, invalid, or not in
 * the future
 */
function parseRetryAfter(header: string | null): number | undefined {
  if (header === null) {
    return undefined
  }

  const trimmed = header.trim()

  if (/^\+?\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10)

    return seconds <= MAX_RETRY_AFTER_SECONDS
      ? clampRetryDelay(seconds * 1000)
      : undefined
  }

  const retryAt = Date.parse(trimmed)

  if (!Number.isNaN(retryAt) && retryAt > Date.now()) {
    return clampRetryDelay(retryAt - Date.now())
  }

  return undefined
}

/**
 * Clamp a retry delay between an immediate retry and the longest
 * retry sleep.
 *
 * @param delay The requested delay in milliseconds
 * @returns The clamped delay in milliseconds
 */
function clampRetryDelay(delay: number): number {
  return Math.min(Math.max(delay, 0), MAX_RETRY_SLEEP_MS)
}

/**
 * Release a response body the read abandons.
 *
 * Cancels the body so its socket is not pinned until garbage
 * collection, swallowing a cancellation failure the abandoned read
 * cannot act on.
 *
 * @param response The response whose body the read abandons
 */
async function releaseBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined)
}

/**
 * Decide whether an HTTP status is spurious, the way cargo classifies
 * retryable responses.
 *
 * @param status The HTTP status of the response
 * @returns True when the status warrants a retry
 */
function isSpuriousStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599)
}

/**
 * Build the error for a sparse index read that failed with an HTTP
 * status.
 *
 * @param name The crate name whose records could not be read
 * @param status The HTTP status of the failed response
 * @returns The error to throw for the failed read
 */
function httpReadError(name: string, status: number): Error {
  return new Error(
    `The sparse index could not be read for crate "${name}": HTTP ${status}.`
  )
}

/**
 * Sleep for a delay, the default between sparse index retries.
 *
 * @param ms The delay in milliseconds
 * @param signal The release's abort signal, which ends the sleep early
 * @returns A promise that resolves when the delay elapsed or the
 * signal aborted
 */
const defaultSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }

    const timer = setTimeout((): void => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)

    if (signal?.aborted === true) {
      onAbort()
      return
    }

    signal?.addEventListener('abort', onAbort, { once: true })
  })

/**
 * Map a crate name to its sparse index path.
 *
 * Follows the sparse index prefix rules: one-, two-, and three-character
 * names live under their length directories, and longer names under their
 * first two and next two characters.
 *
 * @param name The crate name
 * @returns The path of the crate's index records
 */
function sparseIndexPath(name: string): string {
  if (name.length === 1) {
    return `1/${name}`
  }

  if (name.length === 2) {
    return `2/${name}`
  }

  if (name.length === 3) {
    return `3/${name.charAt(0)}/${name}`
  }

  return `${name.slice(0, 2)}/${name.slice(2, 4)}/${name}`
}

/**
 * Parse the newline-delimited JSON records of a crate's index file.
 *
 * @param name The crate name the records belong to
 * @param text The raw index file text
 * @returns The parsed index records
 */
function parseIndexRecords(name: string, text: string): CrateIndexRecord[] {
  const records: CrateIndexRecord[] = []

  for (const line of text.split('\n')) {
    if (line === '') {
      continue
    }

    records.push(parseIndexRecord(name, line))
  }

  return records
}

/**
 * Parse one sparse index record.
 *
 * @param name The crate name the record belongs to
 * @param line The raw record line
 * @returns The parsed index record
 * @throws If the line is not valid JSON or does not carry a version,
 * checksum, and yanked flag
 */
function parseIndexRecord(name: string, line: string): CrateIndexRecord {
  let data: unknown

  try {
    data = JSON.parse(line)
  } catch (error) {
    throw indexReadError(name, error)
  }

  const record =
    typeof data === 'object' && data !== null
      ? (data as { vers?: unknown; cksum?: unknown; yanked?: unknown })
      : undefined

  const vers = record?.vers

  const cksum = record?.cksum

  const yanked = record?.yanked

  if (
    typeof vers !== 'string' ||
    typeof cksum !== 'string' ||
    typeof yanked !== 'boolean'
  ) {
    throw new Error(
      `The sparse index could not be read for crate "${name}": unexpected record format.`
    )
  }

  return { vers, cksum, yanked }
}

/**
 * Build the error for a failed sparse index read of a crate.
 *
 * @param name The crate name whose records could not be read
 * @param error The underlying read failure
 * @returns The error to throw for the failed read
 */
function indexReadError(name: string, error: unknown): Error {
  return new Error(
    `The sparse index could not be read for crate "${name}": ${formatError(error)}`,
    { cause: error }
  )
}
