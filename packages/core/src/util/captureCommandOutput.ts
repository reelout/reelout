// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { Writable } from 'node:stream'
import type { ReleaseContext } from '../types'
import { redactSecrets } from './redactSecrets'

/** Maximum bytes of command output kept per stream for failure diagnostics. */
const MAX_TAIL_BYTES = 64 * 1024

/** Wrapping streams that keep a bounded tail of everything written through them. */
export interface CommandOutputCapture {
  stdout: NodeJS.WritableStream
  stderr: NodeJS.WritableStream
  readStdout(): string
  readDiagnostics(): string
}

/** Options controlling where the captured output is streamed. */
export interface CaptureCommandOutputOptions {
  pipe: boolean
}

/**
 * Capture command output at the call site, optionally streaming it live.
 *
 * The returned wrappers keep a tail-bounded capture of everything written
 * through them. When `pipe` is set they also forward the output to the
 * context streams, so it keeps flowing live into the terminal or the CI
 * job log; otherwise the output stays inside the capture. Everything read
 * back out of the capture is redacted with `redactSecrets` against the
 * context environment, so credential values in captured output never
 * reach failure errors or publish output.
 *
 * @param context Release context carrying the environment and the
 * destination streams
 * @param options Whether the captured output is forwarded to the context
 * streams
 * @returns Wrapping streams plus the captured tail readers
 */
export function captureCommandOutput(
  context: Pick<ReleaseContext, 'env' | 'stdout' | 'stderr'>,
  options: CaptureCommandOutputOptions
): CommandOutputCapture {
  const redact = (text: string): string => redactSecrets(text, context.env)
  const stdoutTail = new OutputTail(redact)
  const stderrTail = new OutputTail(redact)

  return {
    stdout: createCapturingStream(
      options.pipe ? context.stdout : undefined,
      stdoutTail
    ),
    stderr: createCapturingStream(
      options.pipe ? context.stderr : undefined,
      stderrTail
    ),
    readStdout: () => stdoutTail.read().trim(),
    readDiagnostics: () => stderrTail.read().trim() || stdoutTail.read().trim(),
  }
}

/**
 * Append captured command output to a failure error message.
 *
 * Command runs that stream through call-site wrappers carry no
 * `execCommand` diagnostics of their own; this appends the captured tail
 * — already redacted by the capture — so the publish-rejection
 * classifiers keep reading the command output from the error message.
 *
 * @param cause The error thrown by the command
 * @param capture The capture created for the run
 * @returns The error, with the captured output appended to its message
 */
export function appendCapturedDiagnostics(
  cause: unknown,
  capture: CommandOutputCapture
): unknown {
  const error = cause instanceof Error ? cause : new Error(String(cause))
  const diagnostics = capture.readDiagnostics()

  if (diagnostics) {
    error.message = `${error.message}\n${diagnostics}`
  }

  return error
}

class OutputTail {
  private chunks: Buffer[] = []
  private size = 0
  private readonly redact: (text: string) => string

  constructor(redact: (text: string) => string) {
    this.redact = redact
  }

  push(chunk: Buffer): void {
    this.chunks.push(chunk)
    this.size += chunk.length

    while (this.size > MAX_TAIL_BYTES && this.chunks.length > 1) {
      const head = this.chunks.shift()

      if (!head) break

      this.size -= head.length
    }
  }

  read(): string {
    let buffer: Buffer = Buffer.concat(this.chunks)

    if (buffer.length > MAX_TAIL_BYTES) {
      buffer = trimUtf8Start(buffer.subarray(buffer.length - MAX_TAIL_BYTES))
    }

    return this.redact(buffer.toString('utf-8'))
  }
}

function trimUtf8Start(buffer: Buffer): Buffer {
  let start = 0

  while (start < 3 && start < buffer.length) {
    const byte = buffer[start]

    if (byte === undefined || (byte & 0xc0) !== 0x80) break

    start += 1
  }

  return start === 0 ? buffer : buffer.subarray(start)
}

function createCapturingStream(
  target: NodeJS.WritableStream | undefined,
  tail: OutputTail
): Writable {
  return new Writable({
    write(chunk, _encoding, callback) {
      tail.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))

      if (target) {
        target.write(chunk, callback)
      } else {
        callback()
      }
    },
  })
}
