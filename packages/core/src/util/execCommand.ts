// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { spawn, type ChildProcessByStdio } from 'node:child_process'
import type { Stream } from 'node:stream'
import { redactSecrets } from './redactSecrets'
import { redactStream } from './redactStream'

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

  const child = spawn(command, args, {
    cwd,
    env,
    signal,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const promise = new Promise<string>((resolve, reject) => {
    const stdoutChunks: string[] = []
    const stderrChunks: string[] = []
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

      child.stdout.unpipe(stdout)
      child.stderr.unpipe(stderr)

      options.stdout?.off('error', onError)
      options.stderr?.off('error', onError)
    }

    function onError(err: Error) {
      safeReject(err)
    }

    function onClose(code: number | null, signal: NodeJS.Signals | null) {
      /* istanbul ignore next */
      if (settled) return

      if (code === 0) {
        return safeResolve(stdoutChunks.join(''))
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

      const errorDiagnostics =
        stderrChunks.join('').trim() || stdoutChunks.join('').trim()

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

    const stdout = redactStream(child.stdout, env)
    const stderr = redactStream(child.stderr, env)

    if (options.stdout) {
      options.stdout.on('error', onError)
      stdout.pipe(options.stdout)
    } else {
      stdout.on('data', (chunk: string) => stdoutChunks.push(chunk))
    }

    if (options.stderr) {
      options.stderr.on('error', onError)
      stderr.pipe(options.stderr)
    } else {
      stderr.on('data', (chunk: string) => stderrChunks.push(chunk))
    }
  }) as PromiseWithChild<string>

  promise.child = child

  return promise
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
