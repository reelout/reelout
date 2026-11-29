// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { Writable } from 'node:stream'

/**
 * Create a writable stream that records every chunk written to it.
 *
 * @returns The recording stream and the chunks written so far
 */
export function createRecordingStream(): {
  stream: Writable
  chunks: string[]
} {
  const chunks: string[] = []

  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk))
      callback()
    },
  })

  return { stream, chunks }
}

/**
 * Write a chunk to a stream and wait for the write to complete.
 *
 * @param stream Stream to write to, if any
 * @param chunk Chunk to write
 * @returns A promise that resolves once the chunk was written, or
 * immediately when no stream is given
 */
export function writeThrough(
  stream: NodeJS.WritableStream | undefined,
  chunk: string
): Promise<void> {
  if (!stream) {
    return Promise.resolve()
  }

  const { promise, resolve, reject } = Promise.withResolvers<void>()

  stream.write(chunk, (error) => {
    if (error) {
      reject(error)
    } else {
      resolve()
    }
  })

  return promise
}
