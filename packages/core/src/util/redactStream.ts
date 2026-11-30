// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { StringDecoder } from 'node:string_decoder'
import { Transform, type Stream } from 'node:stream'
import { collectSecretValues } from './collectSecretValues'
import { redactSecrets } from './redactSecrets'

/**
 * Floor for the streaming holdback window, in characters.
 *
 * Credential patterns spanning a chunk boundary — an incomplete URL
 * userinfo or a short token prefix — stay inside this window until the
 * rest arrives.
 */
const MIN_STREAM_HOLDBACK = 1024

/**
 * Cap for the trailing run of token-continuation characters the
 * streaming redaction holds back between chunks.
 *
 * A run reaching this cap cannot be a realistic credential tail: it is
 * committed through redaction whole, so the token prefix match consumes
 * the entire run instead of being cut inside it and leaking the
 * remainder as raw fragments.
 */
const MAX_TOKEN_RUN_HOLDBACK = 4096

/** Characters that can continue a known credential token match. */
const TOKEN_RUN_PATTERN = /[A-Za-z0-9_-]/

/**
 * Redact credential values from a command output stream.
 *
 * The source is piped through a redacting transform and the redacted
 * stream is returned — attach consumers to collect the output or pipe
 * it onward into a sink. Live output is redacted chunk by chunk: a
 * bounded tail is held back, so secrets split across chunk boundaries
 * are redacted whole, and the held-back tail is flushed once the
 * source ends.
 *
 * @param source Command output stream to redact
 * @param env Environment whose credential values are redacted
 * @returns The redacted stream
 */
export function redactStream(
  source: Stream.Readable,
  env: Readonly<NodeJS.ProcessEnv>
): Transform {
  return source.pipe(createRedactingTransform(env, streamingHoldback(env)))
}

/**
 * Compute the streaming holdback window covering every secret value in
 * the environment.
 *
 * @param env Environment whose credential values are covered
 * @returns The streaming holdback window, in characters
 */
function streamingHoldback(env: Readonly<NodeJS.ProcessEnv>): number {
  return collectSecretValues(env).reduce(
    (max, secret) => Math.max(max, secret.length),
    MIN_STREAM_HOLDBACK
  )
}

/**
 * Create a transform stream redacting credential values from every
 * chunk flowing through it.
 *
 * Text is redacted up to a bounded holdback tail, and a trailing run of
 * token-continuation characters is held back raw, so a credential token
 * split across chunks is redacted whole once the rest arrives. A run
 * that reaches the run cap is committed through redaction whole
 * instead — cutting inside it would match the token prefix prematurely
 * and leak the remainder as raw fragments. The held-back tail is
 * flushed when the stream ends.
 *
 * @param env Environment whose credential values are redacted
 * @param holdback Number of tail characters the redaction holds back
 * @returns The redacting transform stream
 */
function createRedactingTransform(
  env: Readonly<NodeJS.ProcessEnv>,
  holdback: number
): Transform {
  const decoder = new StringDecoder('utf-8')
  let redactedCarry = ''
  let rawCarry = ''

  return new Transform({
    transform(chunk, _encoding, callback) {
      const text = redactedCarry + rawCarry + decoder.write(chunk)
      const run = trailingTokenRunLength(text)
      const safeEnd =
        run === MAX_TOKEN_RUN_HOLDBACK ? text.length : text.length - run
      const redacted = redactSecrets(text.slice(0, safeEnd), env)
      const emitted = Math.max(0, redacted.length - holdback)

      redactedCarry = redacted.slice(emitted)
      rawCarry = text.slice(safeEnd)

      callback(null, redacted.slice(0, emitted))
    },
    flush(callback) {
      callback(
        null,
        redactSecrets(redactedCarry + rawCarry + decoder.end(), env)
      )
    },
  })
}

/**
 * Measure the trailing run of token-continuation characters, capped so
 * a pathological run cannot grow the holdback indefinitely.
 *
 * Reaching the cap marks the run as committed whole rather than held
 * back, since no realistic credential tail is that long.
 *
 * @param text Text whose trailing token run is measured
 * @returns The length of the trailing token-continuation run
 */
function trailingTokenRunLength(text: string): number {
  let run = 0

  while (
    run < text.length &&
    run < MAX_TOKEN_RUN_HOLDBACK &&
    TOKEN_RUN_PATTERN.test(text.charAt(text.length - 1 - run))
  ) {
    run += 1
  }

  return run
}
