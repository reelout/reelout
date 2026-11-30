// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { Transform, type Stream } from 'node:stream'
import { collectSecretValues } from './collectSecretValues'
import { redactSecrets } from './redactSecrets'

export interface PromiseWithChild<T> extends Promise<T> {
  child: ChildProcessByStdio<null, Stream.Readable, Stream.Readable>
}

const MUTATING_GIT_COMMANDS = new Set([
  'commit',
  'tag',
  'cherry-pick',
  'rebase',
  'merge',
  'revert',
  'commit-tree',
  'mktag',
])

let deterministicCounter = 0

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

export interface ExecCommandOptions {
  cwd: string
  env?: Readonly<NodeJS.ProcessEnv> | undefined
  signal?: AbortSignal | undefined
  stdout?: NodeJS.WritableStream | undefined
  stderr?: NodeJS.WritableStream | undefined
}

/**
 * Execute a system command with arguments as a child process.
 *
 * Spawns the target process, collects output streams, and intercepts
 * mutating `git` operations in test mode to inject deterministic commit
 * timestamps.
 *
 * Credential values are redacted at this single egress wherever command
 * output can surface: the resolved standard output, the quoted command
 * line and diagnostics of failure errors, and every chunk streamed
 * through the `stdout` and `stderr` sinks. The streaming redaction holds
 * back a bounded tail — a window covering incomplete URL and token
 * matches, plus a trailing run of token-continuation characters — so
 * secrets split across chunk boundaries are redacted whole. Credentials
 * spanning more than the window across a chunk boundary, or read by the
 * child from its own configuration such as an ambient `.npmrc` token,
 * are not covered.
 *
 * @param command Executable command name or path to spawn
 * @param args Array of string arguments passed to the command
 * @param options Execution environment, streaming, and signal options
 * @returns Promise attached to the child process resolving to standard output
 * @throws If process execution fails or exits with a non-zero status
 */
export function execCommand(
  command: string,
  args: readonly string[],
  options: ExecCommandOptions
): PromiseWithChild<string> {
  const { cwd, signal } = options

  const env: NodeJS.ProcessEnv = {
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK,
    GIT_SSH: process.env.GIT_SSH,
    GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND,
    http_proxy: process.env.http_proxy,
    https_proxy: process.env.https_proxy,
    no_proxy: process.env.no_proxy,
    HTTP_PROXY: process.env.HTTP_PROXY,
    HTTPS_PROXY: process.env.HTTPS_PROXY,
    NO_PROXY: process.env.NO_PROXY,
    ...options.env,
  }

  if (import.meta.env.MODE === 'test' && command === 'git') {
    const primaryArg = args.find((arg) => MUTATING_GIT_COMMANDS.has(arg))

    if (primaryArg) {
      const base = Date.parse('2026-01-01T00:00:00Z')
      const date = new Date(base + deterministicCounter * 1000).toISOString()
      deterministicCounter += 1
      env.GIT_AUTHOR_DATE = date
      env.GIT_COMMITTER_DATE = date
    }
  }

  const holdback = collectSecretValues(env).reduce(
    (max, secret) => Math.max(max, secret.length),
    MIN_STREAM_HOLDBACK
  )

  const child = spawn(command, args, {
    cwd,
    env,
    signal,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const promise = new Promise<string>((resolve, reject) => {
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    let settled = false

    function safeResolve(value: string) {
      /* istanbul ignore next */
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }

    function safeReject(err: Error) {
      /* istanbul ignore next */
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }

    function cleanup() {
      child.off('error', onError)
      child.off('close', onClose)

      child.stdout.removeAllListeners('data')
      child.stderr.removeAllListeners('data')

      if (stdoutSink) {
        child.stdout.unpipe(stdoutSink)
        options.stdout?.off('error', onError)
      }

      if (stderrSink) {
        child.stderr.unpipe(stderrSink)
        options.stderr?.off('error', onError)
      }
    }

    function onError(err: Error) {
      safeReject(err)
    }

    function onClose(code: number | null, signal: NodeJS.Signals | null) {
      /* istanbul ignore next */
      if (settled) return

      if (code === 0) {
        return safeResolve(redactSecrets(bufferArrayToString(stdout), env))
      }

      const quotedCommand = quoteCommandForMessage(
        redactSecrets([command, ...args].join(' '), env)
      )

      /* istanbul ignore next */
      const exitStatus =
        code !== null
          ? `exit code ${code}`
          : signal
            ? `signal ${signal}`
            : 'unknown status'

      const errorDiagnostics = redactSecrets(
        bufferArrayToString(stderr).trim() ||
          bufferArrayToString(stdout).trim(),
        env
      )

      const errorMessage = [
        `Command ${quotedCommand} failed (${exitStatus})`,
        errorDiagnostics,
      ]
        .filter(Boolean)
        .join('\n')

      const err = new Error(errorMessage, {
        cause: { code, signal, diagnostics: errorDiagnostics },
      })

      /* istanbul ignore else */
      if (code != null) {
        Object.defineProperty(err, 'code', { value: code })
      }

      safeReject(err)
    }

    child.on('error', onError)
    child.on('close', onClose)

    const stdoutSink = pipeStream(
      child.stdout,
      options.stdout,
      env,
      holdback,
      onError
    )

    if (!stdoutSink) {
      child.stdout.on('data', (chunk) => stdout.push(chunk))
    }

    const stderrSink = pipeStream(
      child.stderr,
      options.stderr,
      env,
      holdback,
      onError
    )

    if (!stderrSink) {
      child.stderr.on('data', (chunk) => stderr.push(chunk))
    }
  }) as PromiseWithChild<string>

  promise.child = child

  return promise
}

function bufferArrayToString(chunks: Buffer[]): string {
  return Buffer.concat(chunks).toString('utf-8')
}

/**
 * Pipe a child process stream through a redacting transform into an
 * optional sink.
 *
 * Attaches the error listener to the sink and pipes the child stream
 * into it — always through a redacting transform, so live output is
 * redacted too — or reports that the output stays uncaptured, so the
 * caller can collect it.
 *
 * @param source Child process stream to pipe
 * @param target Sink the redacted stream is piped into, or undefined to
 * leave the output to the caller
 * @param env Environment whose credential values are redacted
 * @param holdback Number of tail characters the redaction holds back
 * @param onError Listener attached to the sink
 * @returns The stream the child stream was piped into — undefined when
 * the output stays uncaptured
 */
function pipeStream(
  source: Stream.Readable,
  target: NodeJS.WritableStream | undefined,
  env: NodeJS.ProcessEnv,
  holdback: number,
  onError: (error: Error) => void
): NodeJS.WritableStream | undefined {
  if (!target) {
    return undefined
  }

  target.on('error', onError)

  const redacting = createRedactingTransform(env, holdback)

  source.pipe(redacting).pipe(target)

  return redacting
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
  env: NodeJS.ProcessEnv,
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

function quoteCommandForMessage(command: string): string {
  if (!command.includes("'")) {
    return `'${command}'`
  }

  if (!command.includes('"')) {
    return `"${command}"`
  }

  return JSON.stringify(command)
}
