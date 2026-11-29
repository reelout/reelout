// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { Transform, type Stream } from 'node:stream'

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

/** Marker replacing masked credential values in captured command output. */
const REDACTED = '[REDACTED]'

/**
 * Environment keys whose values never count as credentials: the SSH agent
 * socket, and the git author and committer identity, whose credential-like
 * names mask nothing.
 */
const NON_SECRET_ENV_KEYS = new Set([
  'SSH_AUTH_SOCK',
  'GIT_AUTHOR_DATE',
  'GIT_COMMITTER_DATE',
  'GIT_AUTHOR_NAME',
  'GIT_AUTHOR_EMAIL',
  'GIT_COMMITTER_NAME',
  'GIT_COMMITTER_EMAIL',
])

/** Shortest environment value that counts as a maskable credential. */
const MIN_REDACTION_LENGTH = 8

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
 * Spawns the target process, collects output streams, and intercepts mutating
 * `git` operations in test mode to inject deterministic commit timestamps.
 *
 * The child environment is assembled in two tiers: a fixed set of ambient
 * variables — `HOME`, `PATH`, `SSH_AUTH_SOCK`, `GIT_SSH`, `GIT_SSH_COMMAND`,
 * and the proxy variables — is always copied from `process.env`, and
 * `options.env` is spread on top of it. Nothing is filtered beyond that:
 * callers pass `{ ...context.env, ... }` — and the CLI's `context.env` is
 * the live `process.env` — so the child receives the full environment the
 * caller provides. Pass an explicit minimal `env` to restrict what the
 * child sees.
 *
 * As a backstop, the exact values of credential-like environment entries
 * are masked with `[REDACTED]` wherever captured command output could
 * surface them: the resolved stdout, the diagnostics embedded in failure
 * errors, and output streamed through the `stdout` and `stderr` sinks.
 * Credential values the child reads from its own configuration — an
 * ambient `.npmrc` token, for example — never cross the environment and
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

  const secrets = collectSecretEnvValues(env)

  const holdback = secrets.reduce(
    (max, secret) => Math.max(max, secret.length),
    0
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
        return safeResolve(redactSecrets(bufferArrayToString(stdout), secrets))
      }

      const quotedCommand = quoteCommandForMessage([command, ...args].join(' '))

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
        secrets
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
      secrets,
      holdback,
      onError
    )

    if (!stdoutSink) {
      child.stdout.on('data', (chunk) => stdout.push(chunk))
    }

    const stderrSink = pipeStream(
      child.stderr,
      options.stderr,
      secrets,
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
 * Collect the values of credential-like environment entries.
 *
 * Selects entries whose key mentions a credential and whose value is long
 * enough to be one, skipping known non-secrets such as the `SSH_AUTH_SOCK`
 * path and the GitHub Actions request URL. Longer values come first, so a
 * value containing another value is masked before its substring.
 *
 * @param env Environment the child process receives
 * @returns The maskable credential values, longest first
 */
function collectSecretEnvValues(env: NodeJS.ProcessEnv): string[] {
  const values = new Set<string>()

  for (const [key, value] of Object.entries(env)) {
    if (
      typeof value !== 'string' ||
      value.length < MIN_REDACTION_LENGTH ||
      NON_SECRET_ENV_KEYS.has(key) ||
      /URL$/i.test(key) ||
      !/token|secret|password|credential|auth|key|access/i.test(key)
    ) {
      continue
    }

    values.add(value)
  }

  return [...values].sort((left, right) => right.length - left.length)
}

/**
 * Mask the given credential values in a text.
 *
 * @param text Text the credential values are masked in
 * @param secrets Credential values to mask, longest first
 * @returns The text with every credential value replaced by `[REDACTED]`
 */
function redactSecrets(text: string, secrets: readonly string[]): string {
  let redacted = text

  for (const secret of secrets) {
    redacted = redacted.replaceAll(secret, REDACTED)
  }

  return redacted
}

/**
 * Create a transform stream masking the given credential values.
 *
 * Holds back a tail long enough to complete a credential split across
 * chunks, so the masked stream reassembles to the fully masked text; the
 * tail is flushed when the stream ends.
 *
 * @param secrets Credential values to mask, longest first
 * @param holdback Number of tail characters held back between chunks
 * @returns The masking transform stream
 */
function createRedactingTransform(
  secrets: readonly string[],
  holdback: number
): Transform {
  const decoder = new StringDecoder('utf-8')
  let carry = ''

  return new Transform({
    transform(chunk, _encoding, callback) {
      const text = carry + decoder.write(chunk)
      const redacted = redactSecrets(text, secrets)
      const emitted = Math.max(0, redacted.length - holdback)

      carry = redacted.slice(emitted)

      callback(null, redacted.slice(0, emitted))
    },
    flush(callback) {
      callback(null, redactSecrets(carry + decoder.end(), secrets))
    },
  })
}

/**
 * Pipe a child stream through an optional sink, masking credentials first.
 *
 * Attaches the error listener to the sink and pipes the child stream into
 * it — through a masking transform when credentials are configured — or
 * reports that the output stays uncaptured, so the caller can collect it.
 *
 * @param source Child process stream to pipe
 * @param target Sink the stream is piped through, or undefined to leave the
 * output to the caller
 * @param secrets Credential values to mask, longest first
 * @param holdback Number of tail characters the masking holds back
 * @param onError Listener attached to the sink
 * @returns The stream the child stream was piped into — undefined when the
 * output stays uncaptured
 */
function pipeStream(
  source: Stream.Readable,
  target: NodeJS.WritableStream | undefined,
  secrets: readonly string[],
  holdback: number,
  onError: (error: Error) => void
): NodeJS.WritableStream | undefined {
  if (!target) {
    return undefined
  }

  target.on('error', onError)

  if (secrets.length === 0) {
    source.pipe(target)

    return target
  }

  const redacting = createRedactingTransform(secrets, holdback)

  source.pipe(redacting).pipe(target)

  return redacting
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
