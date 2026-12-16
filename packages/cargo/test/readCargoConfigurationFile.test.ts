// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import { readCargoConfigurationFile } from '@reelout/cargo'
import { createConsola } from 'consola/core'
import { beforeEach, expect, test, vi } from 'vitest'
import { context } from '../../../test/mock/context'

const readFile = vi.hoisted(() => vi.fn())

const stat = vi.hoisted(() => vi.fn())

vi.mock('node:fs/promises', () => ({
  readFile,
  stat,
  default: { readFile, stat },
}))

beforeEach(() => {
  vi.resetAllMocks()
})

test('reads and parses a cargo configuration file', async () => {
  readFile.mockResolvedValueOnce('[registry]\ntoken = "mock-token"\n')

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({ registry: { token: 'mock-token' } })
})

test('resolves undefined for a missing file without logging', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  readFile.mockRejectedValueOnce(
    Object.assign(new Error('no such file'), { code: 'ENOENT' })
  )

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).not.toHaveBeenCalled()
})

test('resolves undefined for a missing parent directory without logging', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  readFile.mockRejectedValueOnce(
    Object.assign(new Error('not a directory'), { code: 'ENOTDIR' })
  )

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).not.toHaveBeenCalled()
})

test('logs a debug message when the file cannot be read', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  readFile.mockRejectedValueOnce(
    Object.assign(new Error('permission denied'), { code: 'EACCES' })
  )

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    'The cargo configuration file "/home/user/.cargo/config.toml" could not be read: permission denied'
  )
})

test('logs a debug message when the file is not valid TOML', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  readFile.mockResolvedValueOnce('not = [valid')

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('could not be parsed')
  )
})

const mockConfigurationFiles = (files: Record<string, string>) => {
  readFile.mockImplementation(async (file: unknown) => {
    const content = files[file as string]

    if (content === undefined) {
      throw Object.assign(new Error('no such file or directory'), {
        code: 'ENOENT',
      })
    }

    return content
  })

  stat.mockImplementation(async (file: unknown) => {
    if (files[file as string] === undefined) {
      throw Object.assign(new Error('no such file or directory'), {
        code: 'ENOENT',
      })
    }

    return {}
  })
}

test('follows the include entries of a configuration file', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["other.toml"]',
    '/home/user/.cargo/other.toml': '[registry]\ntoken = "included-token"',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({ registry: { token: 'included-token' } })
})

test('resolves include paths relative to the including file', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["../shared/base.toml"]',
    '/home/user/shared/base.toml': 'key = "value"',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({ key: 'value' })
})

test('follows include entries recursively', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["middle.toml"]',
    '/home/user/.cargo/middle.toml': 'include = ["base.toml"]',
    '/home/user/.cargo/base.toml': 'key = "base"',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({ key: 'base' })
})

test('lets the including file override its includes', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = ["other.toml"]\n\n[registry]\ntoken = "own-token"',
    '/home/user/.cargo/other.toml': '[registry]\ntoken = "included-token"',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({ registry: { token: 'own-token' } })
})

test('merges include entries left to right', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["first.toml", "second.toml"]',
    '/home/user/.cargo/first.toml': '[registry]\ntoken = "first"',
    '/home/user/.cargo/second.toml': '[registry]\ntoken = "second"',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({ registry: { token: 'second' } })
})

test('keeps entries only an included file defines', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = ["other.toml"]\n\nown-key = "own"',
    '/home/user/.cargo/other.toml': 'included-key = "included"',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({ 'included-key': 'included', 'own-key': 'own' })
})

test('fails an optional include that exists but cannot be parsed', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = [{ path = "other.toml", optional = true }]',
    '/home/user/.cargo/other.toml': 'broken =',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('could not be parsed')
  )
})

test('loads an include whose path carries a trailing dot segment', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["other.toml/."]',
    '/home/user/.cargo/other.toml': 'included-key = "included"',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({ 'included-key': 'included' })
})

test('skips an optional include whose path stat fails for another reason', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = [{ path = "other.toml", optional = true }]\nown-key = "own"',
    '/home/user/.cargo/other.toml': 'included-key = "included"',
  })

  stat.mockRejectedValueOnce(
    Object.assign(new Error('permission denied'), { code: 'EACCES' })
  )

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({ 'own-key': 'own' })
})

test('fails an optional include whose file exists but cannot be read', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = [{ path = "other.toml", optional = true }]',
    '/home/user/.cargo/other.toml': 'key = "value"',
  })

  readFile.mockImplementation(async (file: unknown) => {
    if (file === '/home/user/.cargo/other.toml') {
      throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
    }

    return 'include = [{ path = "other.toml", optional = true }]'
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('could not be read: permission denied')
  )
})

test('skips a missing optional include', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = [{ path = "other.toml", optional = true }]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({})
})

test('resolves undefined when a required include is missing', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["other.toml"]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('does not exist')
  )
})

test('resolves undefined when an included file is not valid TOML', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["other.toml"]',
    '/home/user/.cargo/other.toml': 'not = [valid',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('could not be parsed')
  )
})

test('resolves undefined on a cyclic include', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["other.toml"]',
    '/home/user/.cargo/other.toml': 'include = ["config.toml"]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('already loaded')
  )
})

test('resolves undefined when a file is included twice', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["first.toml", "second.toml"]',
    '/home/user/.cargo/first.toml': 'include = ["shared.toml"]',
    '/home/user/.cargo/second.toml': 'include = ["shared.toml"]',
    '/home/user/.cargo/shared.toml': 'key = "value"',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('already loaded')
  )
})

test('resolves undefined when the include entry is not a list', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = "other.toml"\nkey = "value"',
    '/home/user/.cargo/other.toml': 'key = "value"',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('include entry is invalid')
  )
})

test('resolves undefined when an include entry table carries no path', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = [{ optional = true }]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('missing field path')
  )
})

test('resolves undefined when a configuration carries a date in a list', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'dates = [2024-01-01]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('unsupported TOML configuration type `datetime`')
  )
})

test('resolves undefined when an include entry is neither a string nor a table', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = [1]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('expected a string or a table at include[0]')
  )
})

test('resolves undefined when an include entry path is not a string', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = [{ path = 1 }]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('include entry is invalid')
  )
})

test('resolves undefined when an include entry optional flag is not a boolean', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = [{ path = "other.toml", optional = "yes" }]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('include entry is invalid')
  )
})

test('resolves undefined when an include path does not end with .toml', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["other.conf"]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('ending with .toml')
  )
})

test('resolves undefined when an include path hides the .toml extension', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = [".toml"]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('ending with .toml')
  )
})

test('resolves undefined when an include path carries a glob pattern', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  for (const includePath of [
    '*.toml',
    'other?.toml',
    'other[0].toml',
    '{a,b}.toml',
  ]) {
    debugLogger.mockClear()

    mockConfigurationFiles({
      '/home/user/.cargo/config.toml': `include = ["${includePath}"]`,
    })

    await expect(
      readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
    ).resolves.toBe(undefined)

    expect(debugLogger).toHaveBeenCalledWith(
      expect.stringContaining('glob patterns or template braces')
    )
  }
})

test('concatenates lists an include and the including file define', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = ["other.toml"]\n\n[foo]\nlist = ["own"]',
    '/home/user/.cargo/other.toml': '[foo]\nlist = ["included"]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({ foo: { list: ['included', 'own'] } })
})

test('replaces non-mergeable lists instead of concatenating', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = ["other.toml"]\n\n[registry]\ncredential-provider = ["cargo:own"]',
    '/home/user/.cargo/other.toml':
      '[registry]\ncredential-provider = ["cargo:included"]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({ registry: { 'credential-provider': ['cargo:own'] } })
})

test('concatenates lists two included files define', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["first.toml", "second.toml"]',
    '/home/user/.cargo/first.toml': '[foo]\nlist = ["first"]',
    '/home/user/.cargo/second.toml': '[foo]\nlist = ["second"]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({ foo: { list: ['first', 'second'] } })
})

test('replaces a non-mergeable list an earlier include defines', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["first.toml", "second.toml"]',
    '/home/user/.cargo/first.toml':
      '[registries.crates-io]\ncredential-provider = ["cargo:token"]',
    '/home/user/.cargo/second.toml':
      '[registries.crates-io]\ncredential-provider = ["cargo:libsecret"]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({
    registries: { 'crates-io': { 'credential-provider': ['cargo:libsecret'] } },
  })
})

test('replaces every list cargo marks non-mergeable', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = ["other.toml"]\n\n[credential-alias]\nalias = ["own-alias"]\n\n[doc]\nbrowser = ["own-browser"]\n\n[host]\nrunner = ["own-host"]\n\n[target."cfg(unix)"]\nrunner = ["own-target"]',
    '/home/user/.cargo/other.toml':
      '[credential-alias]\nalias = ["included-alias"]\n\n[doc]\nbrowser = ["included-browser"]\n\n[host]\nrunner = ["included-host"]\n\n[target."cfg(unix)"]\nrunner = ["included-target"]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({
    'credential-alias': { alias: ['own-alias'] },
    doc: { browser: ['own-browser'] },
    host: { runner: ['own-host'] },
    target: { 'cfg(unix)': { runner: ['own-target'] } },
  })
})

test('treats a quoted dotted registry name as one key part', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = ["other.toml"]\n\n[registries."a.b"]\ncredential-provider = ["cargo:own"]',
    '/home/user/.cargo/other.toml':
      '[registries."a.b"]\ncredential-provider = ["cargo:included"]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toEqual({
    registries: { 'a.b': { 'credential-provider': ['cargo:own'] } },
  })
})

test('reads a __proto__ table without replacing the object prototype', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = ["other.toml"]\n\n[__proto__]\nown-key = true',
    '/home/user/.cargo/other.toml': '[__proto__]\ninclude-key = true',
  })

  const data = await readCargoConfigurationFile(
    context,
    '/home/user/.cargo/config.toml'
  )

  expect(Object.keys(data ?? {})).toEqual(['__proto__'])

  expect(data?.['__proto__']).toEqual({
    'include-key': true,
    'own-key': true,
  })

  expect(Object.getPrototypeOf(data as object)).toBe(Object.prototype)

  expect(Object.hasOwn(data ?? {}, '__proto__')).toBe(true)
})

test('resolves undefined when the configuration carries a TOML date', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      '[registry]\nwhen = 2024-01-01\ndates = [2024-01-01]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('unsupported TOML configuration type `datetime`')
  )
})

test('resolves undefined when an included configuration carries a TOML date', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["other.toml"]',
    '/home/user/.cargo/other.toml': 'when = 2024-01-01',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('unsupported TOML configuration type `datetime`')
  )
})

test('resolves undefined when the configuration carries a TOML float', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': '[registry]\nretry = 1.5',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('unsupported TOML configuration type `float`')
  )
})

test('does not log the source line of an unparseable configuration', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'token = "cio-secret"\nbroken =',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  const logged = debugLogger.mock.calls.flat().join('\n')

  expect(logged).toContain('could not be parsed')

  expect(logged).not.toContain('cio-secret')
})

test('resolves undefined when two includes conflict in a nested table', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["first.toml", "second.toml"]',
    '/home/user/.cargo/first.toml': '[registry.nested]\ntoken = "first"',
    '/home/user/.cargo/second.toml': '[registry.nested]\ntoken = ["list"]',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('conflicts with an earlier merged entry')
  )
})

test('resolves undefined when two includes conflict', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml': 'include = ["first.toml", "second.toml"]',
    '/home/user/.cargo/first.toml': '[registry]\ntoken = "first"',
    '/home/user/.cargo/second.toml': 'registry = "scalar"',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining('conflicts with an earlier merged entry')
  )
})

test('resolves undefined when an include conflicts with the including file', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = ["other.toml"]\n\nregistry = "scalar"',
    '/home/user/.cargo/other.toml': '[registry]\ntoken = "included-token"',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining("conflicts with the included configuration's value")
  )
})

test('resolves undefined when an including file conflicts with an included scalar', async () => {
  const debugLogger = vi.fn()

  context.logger = createConsola({ mockFn: () => debugLogger })

  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = ["other.toml"]\n\n[registry]\ntoken = "own-token"',
    '/home/user/.cargo/other.toml': 'registry = "scalar"',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml')
  ).resolves.toBe(undefined)

  expect(debugLogger).toHaveBeenCalledWith(
    expect.stringContaining("conflicts with the included configuration's value")
  )
})

test('reads the file without following its includes when disabled', async () => {
  mockConfigurationFiles({
    '/home/user/.cargo/config.toml':
      'include = "other.toml"\n\nown-key = "own"',
    '/home/user/.cargo/other.toml': 'included-key = "included"',
  })

  await expect(
    readCargoConfigurationFile(context, '/home/user/.cargo/config.toml', {
      followIncludes: false,
    })
  ).resolves.toEqual({ include: 'other.toml', 'own-key': 'own' })
})
