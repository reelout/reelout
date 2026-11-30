// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { execCommand, type ExecCommandOptions } from '@reelout/core'
import { Writable } from 'node:stream'
import { temporaryDirectoryTask } from 'tempy'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

let options: ExecCommandOptions

beforeEach(() => {
  options = {
    cwd: '/repo',
    env: undefined,
  }
})

afterEach(() => {
  vi.unstubAllEnvs()
})

test('returns standard output string when executable finishes successfully', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    expect(await execCommand('git', ['--version'], options)).toMatch(
      /git version \d+\.\d+\.\d+/
    )
    expect(await execCommand('node', ['--version'], options)).toMatch(
      /\d+\.\d+\.\d+/
    )
    expect(await execCommand('npm', ['--version'], options)).toMatch(
      /\d+\.\d+\.\d+/
    )
  })
})

test('attaches child process reference and process id to returned promise object', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    const promise = execCommand('node', ['--version'], options)

    expect(promise.child).toBeDefined()
    expect(promise.child.pid).toBeTypeOf('number')

    await promise
  })
})

test('injects custom environment variables into spawned process environment when provided in options', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    const result = await execCommand(
      'node',
      ['-e', 'console.log(process.env.CUSTOM_VAR)'],
      { ...options, env: { CUSTOM_VAR: 'custom-value' } }
    )

    expect(result).toMatchInlineSnapshot(`
      "custom-value
      "
    `)
  })
})

test('passes SSH and proxy environment variables through to the spawned process', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    const expected: Record<string, string> = {
      SSH_AUTH_SOCK: '/tmp/ssh-agent.sock',
      GIT_SSH: '/usr/local/bin/ssh-wrapper',
      GIT_SSH_COMMAND: 'ssh -o StrictHostKeyChecking=no',
      http_proxy: 'http://127.0.0.1:8080',
      https_proxy: 'http://127.0.0.1:8443',
      no_proxy: 'localhost,127.0.0.1',
      HTTP_PROXY: 'http://10.0.0.1:8080',
      HTTPS_PROXY: 'http://10.0.0.1:8443',
      NO_PROXY: '.internal',
    }

    for (const [key, value] of Object.entries(expected)) {
      vi.stubEnv(key, value)
    }

    const keys = Object.keys(expected)
    const script = `console.log(JSON.stringify(Object.fromEntries(${JSON.stringify(
      keys
    )}.map((key) => [key, process.env[key]]))))`

    const result = await execCommand('node', ['-e', script], options)

    expect(JSON.parse(result)).toEqual(expected)
  })
})

test('pipes process standard streams to custom writable streams when provided in options', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []

    const stdout = new Writable({
      write(chunk, encoding, callback) {
        stdoutChunks.push(Buffer.from(chunk))
        callback()
      },
    })

    const stderr = new Writable({
      write(chunk, encoding, callback) {
        stderrChunks.push(Buffer.from(chunk))
        callback()
      },
    })

    const result = await execCommand(
      'node',
      ['-e', 'console.log("hello stdout"); console.error("hello stderr");'],
      { ...options, stdout, stderr }
    )

    expect(result).toBe('')
    expect(Buffer.concat(stdoutChunks).toString('utf-8')).toBe('hello stdout\n')
    expect(Buffer.concat(stderrChunks).toString('utf-8')).toBe('hello stderr\n')
  })
})

test('injects deterministic author and committer dates when executing mutating git commands in test mode', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    await execCommand('git', ['init'], options)
    await execCommand('git', ['config', 'user.name', 'Test User'], options)
    await execCommand(
      'git',
      ['config', 'user.email', 'test@example.com'],
      options
    )

    const stdout = await execCommand(
      'git',
      ['commit', '--allow-empty', '-m', 'Initial commit'],
      options
    )

    expect(stdout).toMatchInlineSnapshot(`
      "[master (root-commit) f168a6b] Initial commit
      "
    `)
  })
})

test('rejects with AbortError when abort signal triggers during execution', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    options = {
      ...options,
      signal: AbortSignal.abort(),
    }

    await expect(
      execCommand('node', ['-e', 'setTimeout(() => {}, 10000)'], options)
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `[AbortError: The operation was aborted]`
    )
  })
})

test('rejects with error when custom writable stream emits an error event during execution', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    const stdout = new Writable({
      write(chunk, encoding, callback) {
        callback(new Error('custom stdout stream error'))
      },
    })

    const stderr = new Writable({
      write(chunk, encoding, callback) {
        callback(new Error('custom stderr stream error'))
      },
    })

    await expect(
      execCommand('node', ['-e', 'console.log("data")'], {
        ...options,
        stdout,
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `[Error: custom stdout stream error]`
    )

    await expect(
      execCommand('node', ['-e', 'console.error("error")'], {
        ...options,
        stderr,
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `[Error: custom stderr stream error]`
    )
  })
})

test('rejects with error when error and close events fire concurrently on child process', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    const promise = execCommand(
      'node',
      ['-e', 'setTimeout(() => {}, 500)'],
      options
    )

    promise.child.emit('error', new Error('forced concurrent error'))

    await expect(promise).rejects.toMatchInlineSnapshot(
      `[Error: forced concurrent error]`
    )
  })
})

test('rejects with detailed diagnostic output and exit code when command execution fails', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    await expect(execCommand('invalid', ['--help'], options)).rejects.toThrow(
      'spawn invalid ENOENT'
    )

    await expect(execCommand('git', ['commit'], options)).rejects
      .toMatchInlineSnapshot(`
      [Error: Command 'git commit' failed (exit code 128)
      fatal: not a git repository (or any of the parent directories): .git]
    `)

    await execCommand('git', ['init'], options)
    await execCommand('git', ['config', 'user.name', 'Test User'], options)
    await execCommand(
      'git',
      ['config', 'user.email', 'test@example.com'],
      options
    )

    await expect(execCommand('git', ['rev-parse', 'HEAD'], options)).rejects
      .toMatchInlineSnapshot(`
      [Error: Command 'git rev-parse HEAD' failed (exit code 128)
      fatal: ambiguous argument 'HEAD': unknown revision or path not in the working tree.
      Use '--' to separate paths from revisions, like this:
      'git <command> [<revision>...] -- [<file>...]']
    `)

    await expect(
      execCommand('git', ['symbolic-ref', '-q', '--short', 'v1.0.0'], options)
    ).rejects.toMatchInlineSnapshot(
      `[Error: Command 'git symbolic-ref -q --short v1.0.0' failed (exit code 1)]`
    )
  })
})

test('falls back to standard output in error message diagnostics when standard error stream is empty on failure', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    await expect(
      execCommand(
        'node',
        ['-e', 'console.log("stdout error message"); process.exit(42);'],
        options
      )
    ).rejects.toMatchInlineSnapshot(`
      [Error: Command 'node -e console.log("stdout error message"); process.exit(42);' failed (exit code 42)
      stdout error message]
    `)
  })
})

test('quotes and escapes command arguments with mixed quote types correctly in error messages', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    await expect(
      execCommand('node', ['-e', 'process.exit(1)', "'single-quoted'"], options)
    ).rejects.toMatchInlineSnapshot(
      `[Error: Command "node -e process.exit(1) 'single-quoted'" failed (exit code 1)]`
    )

    await expect(
      execCommand('node', ['-e', 'process.exit(1)', '"double-quoted"'], options)
    ).rejects.toMatchInlineSnapshot(
      `[Error: Command 'node -e process.exit(1) "double-quoted"' failed (exit code 1)]`
    )

    await expect(
      execCommand('node', ['-e', 'process.exit(1)', `'"mixed"'`], options)
    ).rejects.toMatchInlineSnapshot(
      `[Error: Command "node -e process.exit(1) '\\"mixed\\"'" failed (exit code 1)]`
    )
  })
})

test('redacts secret environment values from the failure diagnostics', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    const error = (await execCommand(
      'node',
      ['-e', 'console.error(process.env.NPM_TOKEN); process.exitCode = 1'],
      { ...options, env: { NPM_TOKEN: 'mock-registry-token-value' } }
    ).catch((err) => err)) as Error

    expect(error).toBeInstanceOf(Error)
    expect(error.message).toContain('[REDACTED]')
    expect(error.message).not.toContain('mock-registry-token-value')

    const cause = error.cause as { diagnostics?: string } | undefined

    expect(cause?.diagnostics).toBe('[REDACTED]')
  })
})

test('redacts credential-bearing URLs from the failure diagnostics', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    const error = (await execCommand(
      'node',
      [
        '-e',
        "console.error('fatal: unable to access https://x-access-token:' + process.env.NPM_TOKEN + '@github.com/owner/repo.git/'); process.exitCode = 1",
      ],
      { ...options, env: { NPM_TOKEN: 'mock-registry-token-value' } }
    ).catch((err) => err)) as Error

    expect(error.message).toContain(
      'https://x-access-token:[REDACTED]@github.com/owner/repo.git/'
    )
    expect(error.message).not.toContain('mock-registry-token-value')

    const cause = error.cause as { diagnostics?: string } | undefined

    expect(cause?.diagnostics).toContain(
      'https://x-access-token:[REDACTED]@github.com/owner/repo.git/'
    )
  })
})

test('redacts token arguments from the quoted command line', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    const error = (await execCommand(
      'node',
      ['-e', 'process.exitCode = 1', 'npm_SecretToken1234567890abcdef'],
      options
    ).catch((err) => err)) as Error

    expect(error.message).toContain('[REDACTED]')
    expect(error.message).not.toContain('npm_SecretToken1234567890abcdef')
  })
})

test('keeps plain failure diagnostics intact when no secrets are present', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    const error = (await execCommand(
      'node',
      [
        '-e',
        "console.error('npm ERR! code EPUBLISHCONFLICT'); process.exitCode = 1",
      ],
      options
    ).catch((err) => err)) as Error

    expect(error.message).toContain('npm ERR! code EPUBLISHCONFLICT')
  })
})

test('redacts secret environment values from the resolved output', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    const result = await execCommand(
      'node',
      ['-e', 'process.stdout.write(process.env.NPM_TOKEN ?? "")'],
      { ...options, env: { NPM_TOKEN: 'mock-registry-token-value' } }
    )

    expect(result).toBe('[REDACTED]')
  })
})

test('redacts secrets streamed through a sink even when split across chunks', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    const chunks: string[] = []
    const stdout = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk.toString())
        callback()
      },
    })

    await execCommand(
      'node',
      [
        '-e',
        'const token = process.env.NPM_TOKEN ?? ""; process.stdout.write(token.slice(0, 10)); setTimeout(() => process.stdout.write(token.slice(10)), 100)',
      ],
      { ...options, env: { NPM_TOKEN: 'mock-registry-token-value' }, stdout }
    )

    for (const chunk of chunks) {
      expect(chunk).not.toContain('mock-registry-token-value')
    }

    expect(chunks.join('')).toBe('[REDACTED]')
  })
})

test('redacts token prefixes streamed through a sink when split across chunk boundaries', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    const chunks: string[] = []
    const stdout = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk.toString())
        callback()
      },
    })

    await execCommand(
      'node',
      [
        '-e',
        "const token = 'ghp_0123456789abcdefghijklmnopqrstuvwxyz'; process.stdout.write(token.slice(0, 29)); setTimeout(() => process.stdout.write(token.slice(29)), 100)",
      ],
      { ...options, stdout }
    )

    for (const chunk of chunks) {
      expect(chunk).not.toContain('ghp_0123456789')
    }

    expect(chunks.join('')).toBe('[REDACTED]')
  })
})

test('redacts URL credentials streamed through a sink when split across chunk boundaries', async () => {
  await temporaryDirectoryTask(async (cwd) => {
    options.cwd = cwd

    const chunks: string[] = []
    const stdout = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk.toString())
        callback()
      },
    })

    await execCommand(
      'node',
      [
        '-e',
        'const url = "https://x-access-token:mock-registry-token-value@github.com/owner/repo.git/"; process.stdout.write(url.slice(0, 34)); setTimeout(() => process.stdout.write(url.slice(34)), 100)',
      ],
      { ...options, stdout }
    )

    for (const chunk of chunks) {
      expect(chunk).not.toContain('mock-registry-token-value')
    }

    expect(chunks.join('')).toBe(
      'https://x-access-token:[REDACTED]@github.com/owner/repo.git/'
    )
  })
})
