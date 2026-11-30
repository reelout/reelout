// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { StringDecoder } from 'node:string_decoder'
import { Transform, type Stream } from 'node:stream'
import { collectSecretValues } from './collectSecretValues'
import { redactSecrets } from './redactSecrets'

/**
 * Floor for the streaming holdback window, in characters. Credential
 * patterns spanning a chunk boundary — an incomplete URL userinfo or a
 * short token prefix — stay inside this window until the rest arrives.
 */
const MIN_STREAM_HOLDBACK = 1024

/**
 * Cap for the trailing run of token-continuation characters the
 * streaming redaction holds back between chunks. Runs longer than this
 * cannot be a realistic credential and are committed up to the cap.
 */
const MAX_TOKEN_RUN_HOLDBACK = 4096

/** Characters that can continue a known credential token match. */
const TOKEN_RUN_PATTERN = /[A-Za-z0-9_-]/

/**
 * Redacted view of a command output stream.
 *
 * `text` reads the redacted output once the stream ended, and `close`
 * detaches the stream plumbing once the command settled.
 */
export interface RedactedStream {
  /**
   * The redacted stream text collected from the redacting transform,
   * empty when the output was piped into a sink.
   */
  text(): string
  /** Detach the stream listeners and pipes; safe to call more than once. */
  close(): void
}

/**
 * Redact credential values from a command output stream.
 *
 * The stream is piped through a redacting transform — onward into the
 * given sink or, without one, collected for `text`. Live output is
 * redacted chunk by chunk — a bounded tail is held back, so secrets
 * split across chunk boundaries are redacted whole. Errors the sink
 * emits are reported through `onError`.
 *
 * @param source Command output stream to redact
 * @param sink Sink the redacted stream is piped into, or undefined to
 * collect the output for `text`
 * @param env Environment whose credential values are redacted
 * @param onError Listener invoked when the sink emits an error
 * @returns The redacted view of the stream
 */
export function redactStream(
  source: Stream.Readable,
  sink: NodeJS.WritableStream | undefined,
  env: Readonly<NodeJS.ProcessEnv>,
  onError: (error: Error) => void
): RedactedStream {
  const chunks: string[] = []
  const redacted = source.pipe(
    createRedactingTransform(env, streamingHoldback(env))
  )

  if (!sink) {
    redacted.on('data', (chunk: string) => {
      chunks.push(chunk)
    })
  } else {
    sink.on('error', onError)

    redacted.pipe(sink)
  }

  return {
    text: () => chunks.join(''),
    close: () => {
      source.unpipe(redacted)
      sink?.off('error', onError)
    },
  }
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
 * split across chunks is redacted whole once the rest arrives; the
 * held-back tail is flushed when the stream ends.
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
      const safeEnd = text.length - trailingTokenRunLength(text)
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
