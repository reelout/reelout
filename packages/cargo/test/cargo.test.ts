// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/fs'

import { executeReleaseWorkflow, type ReleasePlan } from '@reelout/core'
import plugin, { PLUGIN_NAME } from '@reelout/cargo'
import { vol } from 'memfs'
import { readFile } from 'node:fs/promises'
import { beforeEach, expect, test, vi } from 'vitest'
import {
  context,
  createMockRepository,
  logger,
} from '../../../test/mock/context'

const execCommand = vi.hoisted(() => vi.fn())

const loadCargoPackages = vi.hoisted(() => vi.fn())

const resolveCargoToken = vi.hoisted(() => vi.fn())

const hasCargoCredentialProvider = vi.hoisted(() => vi.fn())

const usesCargoTokenProvider = vi.hoisted(() => vi.fn())

const isCargoTokenProviderTriedFirst = vi.hoisted(() => vi.fn())

const hasTrustedPublishingAuth = vi.hoisted(() => vi.fn())

const hasPreIssuedIdentityToken = vi.hoisted(() => vi.fn())

const createTrustedPublishingSession = vi.hoisted(() => vi.fn())

const sessionToken = vi.hoisted(() => vi.fn())

const sessionRenew = vi.hoisted(() => vi.fn())

const assertExistingCrates = vi.hoisted(() => vi.fn())

const assertCratesIoRateLimits = vi.hoisted(() => vi.fn())

const assertNoCratesIoSourceReplacement = vi.hoisted(() => vi.fn())

const assertCratesIoDefaultRegistry = vi.hoisted(() => vi.fn())

const refreshCargoLock = vi.hoisted(() => vi.fn())

const probeCrateReleasePlan = vi.hoisted(() => vi.fn())

const probePublishedCrate = vi.hoisted(() => vi.fn())

const isIdentical = vi.hoisted(() => vi.fn())

const publishCrate = vi.hoisted(() => vi.fn())

const createSparseIndexClient = vi.hoisted(() => vi.fn())

const resolveNetRetry = vi.hoisted(() => vi.fn())

const verifyCratesIoToken = vi.hoisted(() => vi.fn())

vi.mock(import('@reelout/core/util/execCommand'), () => ({
  execCommand: (command, args, options) => execCommand(command, args, options),
}))

vi.mock(import('@reelout/cargo/loadCargoPackages'), () => ({
  loadCargoPackages,
}))

vi.mock(import('@reelout/cargo/assertCratesIoDefaultRegistry'), () => ({
  assertCratesIoDefaultRegistry,
}))

vi.mock(import('@reelout/cargo/assertExistingCrates'), () => ({
  assertExistingCrates,
}))

vi.mock(import('@reelout/cargo/assertCratesIoRateLimits'), () => ({
  assertCratesIoRateLimits,
}))

vi.mock(import('@reelout/cargo/assertNoCratesIoSourceReplacement'), () => ({
  assertNoCratesIoSourceReplacement,
}))

vi.mock(import('@reelout/cargo/refreshCargoLock'), () => ({
  refreshCargoLock,
}))

vi.mock(import('@reelout/cargo/proveSameCratePublication'), () => ({
  proveSameCratePublication: isIdentical,
}))

vi.mock(import('@reelout/cargo/probeCrateReleasePlan'), () => ({
  probeCrateReleasePlan,
}))

vi.mock(import('@reelout/cargo/probePublishedCrate'), () => ({
  probePublishedCrate,
}))

vi.mock(import('@reelout/cargo/publishCrate'), () => ({
  publishCrate,
}))

vi.mock(import('@reelout/cargo/sparseIndex'), () => ({
  createSparseIndexClient,
}))

vi.mock(import('@reelout/cargo/resolveNetRetry'), () => ({
  resolveNetRetry,
}))

vi.mock(import('@reelout/cargo/verifyCratesIoToken'), () => ({
  verifyCratesIoToken,
}))

vi.mock(import('@reelout/cargo/resolveCargoToken'), () => ({
  resolveCargoToken,
}))

vi.mock(import('@reelout/cargo/hasCargoCredentialProvider'), () => ({
  hasCargoCredentialProvider,
  isCargoTokenProviderTriedFirst,
  usesCargoTokenProvider,
}))

vi.mock(import('@reelout/cargo/verifyTrustedPublishing'), () => ({
  hasTrustedPublishingAuth,
  hasPreIssuedIdentityToken,
  createTrustedPublishingSession,
}))

const CARGO_TOKEN_REMEDY =
  "Set the CARGO_REGISTRY_TOKEN environment variable, store the token in cargo's credentials file (CARGO_HOME/credentials.toml, written by cargo login, or its extension-less variant; CARGO_HOME defaults to ~/.cargo), or configure a cargo credential provider — the registry.credential-provider entry or registry.global-credential-providers of a cargo configuration file, or the CARGO_REGISTRY_CREDENTIAL_PROVIDER or CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS environment variables — so cargo authenticates itself."

interface CreatePlanOptions {
  name: string
  location: string
  releaseVersion?: string | null | undefined
  private?: boolean | undefined
  provider?: string | undefined
}

function createPlan(options: CreatePlanOptions): ReleasePlan {
  return {
    package: {
      provider: options.provider ?? PLUGIN_NAME,
      name: options.name,
      version: '1.2.2',
      private: options.private ?? false,
      root: options.location === '.',
      entry: options.location === '.',
      dependencies: [],
      location: options.location,
    },
    history: [],
    release:
      options.releaseVersion == null
        ? null
        : { type: 'patch', version: options.releaseVersion },
  }
}

function createCompletePlan(
  options: Partial<CreatePlanOptions> = {}
): ReleasePlan {
  return createPlan({
    name: 'a',
    location: '.',
    releaseVersion: '1.2.3',
    ...options,
  })
}

const mountManifest = (): void => {
  vol.fromJSON({
    '/repo/Cargo.toml': '[package]\nname = "a"\nversion = "1.2.2"\n',
  })
}

const publishOverError = () =>
  new Error('crate version `1.2.3` is already uploaded')

const credentialRejectionError = () =>
  new Error(
    'failed to publish `a v1.2.3` to registry at `crates.io`\n\nCaused by:\n  the remote server responded with an error (status 401): unauthorized'
  )

const warnCalls = (): string[] =>
  logger.mock.calls.flatMap(([message]) =>
    typeof message === 'string' ? [message] : []
  )

beforeEach(() => {
  vi.resetAllMocks()
  execCommand.mockResolvedValue('')
  loadCargoPackages.mockResolvedValue([])
  resolveCargoToken.mockResolvedValue({
    status: 'resolved',
    token: 'mock-registry-token',
    source: 'CARGO_REGISTRY_TOKEN environment variable',
  })
  hasCargoCredentialProvider.mockResolvedValue(false)
  isCargoTokenProviderTriedFirst.mockResolvedValue(true)
  usesCargoTokenProvider.mockResolvedValue(true)
  hasTrustedPublishingAuth.mockReturnValue(false)
  hasPreIssuedIdentityToken.mockReturnValue(false)
  verifyCratesIoToken.mockResolvedValue(undefined)
  createTrustedPublishingSession.mockReturnValue({
    token: sessionToken,
    renew: sessionRenew,
  })
  sessionToken.mockResolvedValue('mock-publish-token')
  sessionRenew.mockResolvedValue('mock-renewed-token')
  assertExistingCrates.mockResolvedValue(undefined)
  assertCratesIoRateLimits.mockResolvedValue(undefined)
  assertCratesIoDefaultRegistry.mockResolvedValue(undefined)
  assertNoCratesIoSourceReplacement.mockResolvedValue(undefined)
  probePublishedCrate.mockResolvedValue({ status: 'absent' })
  isIdentical.mockResolvedValue(true)
  createSparseIndexClient.mockReturnValue({})
  resolveNetRetry.mockResolvedValue(3)
})

test('stays inactive without a Cargo manifest', async () => {
  await executeReleaseWorkflow(context, [plugin()])

  expect(context.repository).toBe(null)
  expect(loadCargoPackages).not.toHaveBeenCalled()
  expect(resolveCargoToken).not.toHaveBeenCalled()
  expect(publishCrate).not.toHaveBeenCalled()
  expect(context.outcome?.status).toBe('success')
})

test('resolves the repository from the root manifest', async () => {
  vol.fromJSON({
    '/repo/Cargo.toml':
      '[package]\nname = "a"\nversion = "1.2.3"\nrepository = "https://github.com/user/repo"\n',
  })

  await executeReleaseWorkflow(context, [plugin()])

  expect(context.repository).toEqual({
    host: 'github',
    owner: 'user',
    repo: 'repo',
    url: 'https://github.com/user/repo',
  })
})

test('keeps the existing repository when the manifest defines none', async () => {
  vol.fromJSON({
    '/repo/Cargo.toml': '[package]\nname = "a"\nversion = "1.2.3"\n',
  })

  const existing = createMockRepository('gitlab')

  context.repository = existing

  await executeReleaseWorkflow(context, [plugin()])

  expect(context.repository).toBe(existing)
})

test('discovers cargo packages and forwards the context logger to the loader', async () => {
  vol.fromJSON({
    '/repo/Cargo.toml': '[package]\nname = "a"\nversion = "1.2.3"\n',
  })

  loadCargoPackages.mockResolvedValue([
    {
      status: 'fulfilled',
      value: {
        name: 'root-crate',
        version: '0.2.0',
        private: false,
        root: true,
        entry: true,
        dependencies: ['child'],
        location: '.',
        files: '**/*',
      },
    },
    { status: 'rejected', reason: new Error('mock load failure') },
    {
      status: 'fulfilled',
      value: {
        name: 'child',
        version: '0.2.0',
        private: false,
        root: false,
        entry: false,
        dependencies: [],
        location: 'crates/child',
        files: ['crates/child/**/*'],
      },
    },
  ])

  await executeReleaseWorkflow(context, [plugin()])

  expect(context.packages.map((pkg) => [pkg.name, pkg.provider])).toEqual([
    ['child', PLUGIN_NAME],
    ['root-crate', PLUGIN_NAME],
  ])

  expect(loadCargoPackages).toHaveBeenCalledWith(context.cwd, {
    logger: context.logger,
  })
})

test('filters discovered packages against the context filter patterns', async () => {
  vol.fromJSON({
    '/repo/Cargo.toml': '[package]\nname = "a"\nversion = "1.2.3"\n',
  })

  loadCargoPackages.mockResolvedValue([
    {
      status: 'fulfilled',
      value: {
        name: 'root-crate',
        version: '0.2.0',
        private: false,
        root: true,
        entry: true,
        dependencies: [],
        location: '.',
        files: '**/*',
      },
    },
    {
      status: 'fulfilled',
      value: {
        name: 'child',
        version: '0.2.0',
        private: false,
        root: false,
        entry: false,
        dependencies: [],
        location: 'crates/child',
        files: ['crates/child/**/*'],
      },
    },
  ])

  context.filter = ['child']

  await executeReleaseWorkflow(context, [plugin()])

  expect(context.packages.map((pkg) => pkg.name)).toEqual(['child'])
})

test('warns and skips publishing when the registry token is missing', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(
    warnCalls().some((message) =>
      message.includes(
        `Crates will not be published: a crates.io registry token is required. ${CARGO_TOKEN_REMEDY}`
      )
    )
  ).toBe(true)
  expect(assertCratesIoDefaultRegistry).not.toHaveBeenCalled()
  expect(publishCrate).not.toHaveBeenCalled()
  expect(context.outcome?.status).toBe('success')
})

test('rejects in strict mode when the registry token is missing', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  context.strict = true

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    `A crates.io registry token is required in strict mode. ${CARGO_TOKEN_REMEDY}`
  )
})

test('warns and skips publishing when the registry token is blank', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({
    status: 'blank',
    source: 'CARGO_REGISTRY_TOKEN environment variable',
  })

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(
    warnCalls().some((message) =>
      message.includes(
        "Crates will not be published: the CARGO_REGISTRY_TOKEN environment variable carries a blank token, which cargo's cargo:token credential provider may use, stopping the provider chain there."
      )
    )
  ).toBe(true)
  expect(assertCratesIoDefaultRegistry).not.toHaveBeenCalled()
  expect(publishCrate).not.toHaveBeenCalled()
  expect(context.outcome?.status).toBe('success')
})

test('rejects in strict mode when the registry token is blank', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({
    status: 'blank',
    source:
      '[registry] token of the credentials file "/home/.cargo/credentials.toml"',
  })

  context.strict = true

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'A crates.io registry token is required in strict mode, but the [registry] token of the credentials file "/home/.cargo/credentials.toml" carries a blank token, which cargo\'s cargo:token credential provider may use, stopping the provider chain there.'
  )
})

test('verifies the resolved registry token against crates.io for publishable plans', async () => {
  mountManifest()

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(verifyCratesIoToken).toHaveBeenCalledWith(
    context,
    'mock-registry-token',
    'CARGO_REGISTRY_TOKEN environment variable'
  )
})

test('verifies the resolved registry token before anything is released', async () => {
  mountManifest()

  verifyCratesIoToken.mockRejectedValueOnce(
    new Error(
      'The crates.io registry token resolved from the CARGO_REGISTRY_TOKEN environment variable is invalid or was revoked: crates.io rejected it with "authentication failed". Create a new API token at https://crates.io/settings/tokens, update the CARGO_REGISTRY_TOKEN environment variable, then retry the release.'
    )
  )

  context.plans = [createCompletePlan()]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'The crates.io registry token resolved from the CARGO_REGISTRY_TOKEN environment variable is invalid or was revoked'
  )

  expect(assertCratesIoDefaultRegistry).toHaveBeenCalledTimes(1)
  expect(publishCrate).not.toHaveBeenCalled()
  expect(await readFile('/repo/Cargo.toml', 'utf-8')).toBe(
    '[package]\nname = "a"\nversion = "1.2.2"\n'
  )
})

test('skips the registry token verification when no crate is publishable', async () => {
  mountManifest()

  verifyCratesIoToken.mockRejectedValueOnce(
    new Error(
      'The crates.io registry token resolved from the CARGO_REGISTRY_TOKEN environment variable is invalid or was revoked.'
    )
  )

  context.plans = [createCompletePlan({ provider: '@reelout/npm' })]

  await executeReleaseWorkflow(context, [plugin()])

  expect(verifyCratesIoToken).not.toHaveBeenCalled()
  expect(publishCrate).not.toHaveBeenCalled()
})

test('skips the registry token verification when the credential provider ignores the token', async () => {
  mountManifest()

  usesCargoTokenProvider.mockResolvedValue(false)

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(verifyCratesIoToken).not.toHaveBeenCalled()
  expect(publishCrate).toHaveBeenCalledTimes(1)
})

test('skips the registry assertions when the plugin is inactive', async () => {
  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(assertCratesIoDefaultRegistry).not.toHaveBeenCalled()
  expect(verifyCratesIoToken).not.toHaveBeenCalled()
})

test('skips the registry assertions when the publish phase was skipped', async () => {
  mountManifest()

  execCommand.mockRejectedValue(new Error('spawn cargo ENOENT'))

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(assertCratesIoDefaultRegistry).not.toHaveBeenCalled()
  expect(verifyCratesIoToken).not.toHaveBeenCalled()
  expect(publishCrate).not.toHaveBeenCalled()
})

test('publishes through a credential provider when the registry token is blank', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({
    status: 'blank',
    source: 'CARGO_REGISTRY_TOKEN environment variable',
  })

  usesCargoTokenProvider.mockResolvedValue(false)
  hasCargoCredentialProvider.mockResolvedValue(true)

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(
    warnCalls().some((message) => message.includes('carries a blank token'))
  ).toBe(false)
  expect(
    logger.mock.calls.some(
      (call) =>
        typeof call[0] === 'string' &&
        call[0].includes(
          'Cargo will authenticate with its configured credential provider: no registry token is injected.'
        )
    )
  ).toBe(true)
  expect(publishCrate).toHaveBeenCalledTimes(1)
  expect(context.outcome?.status).toBe('success')
})

test('publishes through the provider tried before cargo:token when the blank token is not reached first', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({
    status: 'blank',
    source: 'CARGO_REGISTRY_TOKEN environment variable',
  })

  usesCargoTokenProvider.mockResolvedValue(true)
  isCargoTokenProviderTriedFirst.mockResolvedValue(false)
  hasCargoCredentialProvider.mockResolvedValue(true)

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(
    warnCalls().some((message) =>
      message.includes(
        "cargo's cargo:token credential provider may use if the providers tried before it decline"
      )
    )
  ).toBe(true)
  expect(publishCrate).toHaveBeenCalledTimes(1)
  expect(context.outcome?.status).toBe('success')
})

test('publishes through trusted publishing when cargo:token is tried first with a blank token', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({
    status: 'blank',
    source: 'CARGO_REGISTRY_TOKEN environment variable',
  })

  hasTrustedPublishingAuth.mockReturnValue(true)

  const plan = createCompletePlan()

  context.plans = [plan]

  await executeReleaseWorkflow(context, [plugin()])

  expect(
    warnCalls().some((message) => message.includes('carries a blank token'))
  ).toBe(false)

  expect(assertExistingCrates).toHaveBeenCalledTimes(1)

  expect(createTrustedPublishingSession).toHaveBeenCalledTimes(1)

  expect(publishCrate).toHaveBeenCalledTimes(1)
  expect(publishCrate.mock.calls[0]?.[2]).toMatchObject({
    registryToken: 'mock-publish-token',
  })
  expect(context.outcome?.status).toBe('success')
})

test('publishes through trusted publishing beside a credential provider when the blank token is tried first', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({
    status: 'blank',
    source: 'CARGO_REGISTRY_TOKEN environment variable',
  })

  hasTrustedPublishingAuth.mockReturnValue(true)
  hasCargoCredentialProvider.mockResolvedValue(true)

  const plan = createCompletePlan()

  context.plans = [plan]

  await executeReleaseWorkflow(context, [plugin()])

  expect(
    warnCalls().some((message) => message.includes('carries a blank token'))
  ).toBe(false)
  expect(createTrustedPublishingSession).toHaveBeenCalledTimes(1)
  expect(publishCrate.mock.calls[0]?.[2]).toMatchObject({
    registryToken: 'mock-publish-token',
  })
  expect(context.outcome?.status).toBe('success')
})

test('publishes through trusted publishing when no registry token exists', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasTrustedPublishingAuth.mockReturnValue(true)

  const plan = createCompletePlan()

  context.plans = [plan]

  await executeReleaseWorkflow(context, [plugin()])

  expect(
    warnCalls().some((message) =>
      message.includes(
        'Crates will not be published: a crates.io registry token is required.'
      )
    )
  ).toBe(false)

  expect(assertCratesIoDefaultRegistry).toHaveBeenCalledTimes(1)

  expect(assertExistingCrates).toHaveBeenCalledTimes(1)

  expect(assertExistingCrates.mock.calls[0]?.[0]).toEqual([plan])

  expect(createTrustedPublishingSession).toHaveBeenCalledTimes(1)

  expect(createTrustedPublishingSession.mock.calls[0]).toEqual([context])

  expect(sessionToken).toHaveBeenCalledTimes(2)

  expect(publishCrate).toHaveBeenCalledTimes(1)
  expect(publishCrate.mock.calls[0]).toEqual([
    context,
    plan,
    {
      dryRun: false,
      allowDirty: undefined,
      noVerify: undefined,
      registryToken: 'mock-publish-token',
    },
  ])
  expect(context.outcome?.status).toBe('success')
})

test('asserts only the crates a probe left to publish against the sparse index', async () => {
  vol.fromJSON({
    '/repo/Cargo.toml': '[package]\nname = "a"\nversion = "1.2.2"\n',
    '/repo/crates/published/Cargo.toml':
      '[package]\nname = "published"\nversion = "1.2.2"\n',
    '/repo/crates/pending/Cargo.toml':
      '[package]\nname = "pending"\nversion = "1.2.2"\n',
  })

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasTrustedPublishingAuth.mockReturnValue(true)

  const published = createCompletePlan({
    name: 'published',
    location: 'crates/published',
  })

  const pending = createCompletePlan({
    name: 'pending',
    location: 'crates/pending',
  })

  probeCrateReleasePlan.mockImplementation(
    async (
      _context: unknown,
      plan: ReleasePlan,
      _index: unknown,
      skipped: Set<ReleasePlan>
    ) => {
      if (plan === published) {
        skipped.add(plan)
      }
    }
  )

  context.plans = [published, pending]

  await executeReleaseWorkflow(context, [plugin()])

  expect(assertExistingCrates).toHaveBeenCalledTimes(1)

  expect(assertExistingCrates.mock.calls[0]?.[0]).toEqual([pending])
})

test('prefers the registry token over trusted publishing', async () => {
  mountManifest()

  hasTrustedPublishingAuth.mockReturnValue(true)

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(assertExistingCrates).not.toHaveBeenCalled()
  expect(createTrustedPublishingSession).not.toHaveBeenCalled()
  expect(publishCrate.mock.calls[0]?.[2]).toMatchObject({
    registryToken: undefined,
  })
})

test('warns when the credential-provider configuration will ignore the resolved token', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({
    status: 'resolved',
    token: 'mock-registry-token',
    source: 'CARGO_REGISTRY_TOKEN environment variable',
  })

  usesCargoTokenProvider.mockResolvedValue(false)

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(
    logger.mock.calls.some(
      (call) =>
        typeof call[0] === 'string' &&
        call[0].includes(
          'Cargo will ignore the resolved registry token: the credential-provider configuration does not include the cargo:token provider, and publishing will authenticate through the configured credential provider instead.'
        )
    )
  ).toBe(true)

  expect(createTrustedPublishingSession).not.toHaveBeenCalled()

  expect(publishCrate).toHaveBeenCalledTimes(1)
  expect(publishCrate.mock.calls[0]?.[2]).toMatchObject({
    registryToken: undefined,
  })
  expect(context.outcome?.status).toBe('success')
})

test('does not warn when the credential-provider configuration keeps the resolved token', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({
    status: 'resolved',
    token: 'mock-registry-token',
    source: 'CARGO_REGISTRY_TOKEN environment variable',
  })

  usesCargoTokenProvider.mockResolvedValue(true)

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(
    logger.mock.calls.some(
      (call) =>
        typeof call[0] === 'string' &&
        call[0].includes('Cargo will ignore the resolved registry token')
    )
  ).toBe(false)

  expect(publishCrate).toHaveBeenCalledTimes(1)
})

test('publishes without an injected token when cargo has a credential provider', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasCargoCredentialProvider.mockResolvedValue(true)

  const plan = createCompletePlan()

  context.plans = [plan]

  await executeReleaseWorkflow(context, [plugin()])

  expect(assertCratesIoDefaultRegistry).toHaveBeenCalledTimes(1)

  expect(
    logger.mock.calls.some(
      (call) =>
        typeof call[0] === 'string' &&
        call[0].includes(
          'Cargo will authenticate with its configured credential provider: no registry token is injected.'
        )
    )
  ).toBe(true)

  expect(assertExistingCrates).not.toHaveBeenCalled()

  expect(createTrustedPublishingSession).not.toHaveBeenCalled()

  expect(sessionToken).not.toHaveBeenCalled()

  expect(publishCrate).toHaveBeenCalledTimes(1)
  expect(publishCrate.mock.calls[0]?.[2]).toMatchObject({
    registryToken: undefined,
  })
  expect(context.outcome?.status).toBe('success')
})

test('prefers the credential provider over trusted publishing', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasCargoCredentialProvider.mockResolvedValue(true)

  hasTrustedPublishingAuth.mockReturnValue(true)

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(assertExistingCrates).not.toHaveBeenCalled()
  expect(createTrustedPublishingSession).not.toHaveBeenCalled()
  expect(sessionToken).not.toHaveBeenCalled()
  expect(publishCrate.mock.calls[0]?.[2]).toMatchObject({
    registryToken: undefined,
  })
})

test('fails the release when the trusted-publishing exchange is rejected', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasTrustedPublishingAuth.mockReturnValue(true)

  sessionToken.mockRejectedValueOnce(
    new Error('Trusted publishing could not be verified: HTTP 404.')
  )

  context.plans = [createCompletePlan()]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Trusted publishing could not be verified: HTTP 404.'
  )

  expect(probeCrateReleasePlan).toHaveBeenCalledTimes(1)
  expect(publishCrate).not.toHaveBeenCalled()
})

test('skips the trusted-publishing exchange when no plan is publishable', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasTrustedPublishingAuth.mockReturnValue(true)

  context.plans = [createCompletePlan({ private: true })]

  await executeReleaseWorkflow(context, [plugin()])

  expect(assertCratesIoDefaultRegistry).not.toHaveBeenCalled()
  expect(createTrustedPublishingSession).not.toHaveBeenCalled()
  expect(context.outcome?.status).toBe('success')
})

test('discards the exchanged trusted-publishing token in dry runs', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasTrustedPublishingAuth.mockReturnValue(true)

  context.dryRun = true

  const plan = createCompletePlan()

  context.plans = [plan]

  await executeReleaseWorkflow(context, [plugin()])

  expect(createTrustedPublishingSession).toHaveBeenCalledTimes(1)

  expect(sessionToken).toHaveBeenCalledTimes(1)

  expect(publishCrate).toHaveBeenCalledTimes(1)
  expect(publishCrate.mock.calls[0]?.[2]).toMatchObject({
    dryRun: true,
    registryToken: undefined,
  })
  expect(context.outcome?.status).toBe('success')
})

test('warns in dry runs when the exchange consumes a pre-issued identity token', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasTrustedPublishingAuth.mockReturnValue(true)

  hasPreIssuedIdentityToken.mockReturnValue(true)

  context.dryRun = true

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(
    warnCalls().some((message) =>
      message.includes(
        '[DRY RUN] The pre-issued identity token was consumed by the verification exchange: crates.io accepts each identity token once, so the real release needs a fresh identity token or a CARGO_REGISTRY_TOKEN.'
      )
    )
  ).toBe(true)
})

test('skips the trusted-publishing exchange when every probe skips the crate', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasTrustedPublishingAuth.mockReturnValue(true)

  context.plans = [createCompletePlan()]

  probeCrateReleasePlan.mockImplementation(
    async (
      _context: unknown,
      plan: ReleasePlan,
      _index: unknown,
      skipped: Set<ReleasePlan>
    ) => {
      skipped.add(plan)
    }
  )

  await executeReleaseWorkflow(context, [plugin()])

  expect(probeCrateReleasePlan).toHaveBeenCalledTimes(1)
  expect(assertCratesIoRateLimits).toHaveBeenCalledTimes(1)
  expect(assertCratesIoRateLimits.mock.calls[0]?.[1]).toEqual([])
  expect(assertExistingCrates).not.toHaveBeenCalled()
  expect(createTrustedPublishingSession).not.toHaveBeenCalled()
  expect(sessionToken).not.toHaveBeenCalled()
  expect(publishCrate).not.toHaveBeenCalled()
  expect(context.outcome?.status).toBe('success')
})

test('keeps the trusted-publishing exchange in dry runs when every probe skips the crate', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasTrustedPublishingAuth.mockReturnValue(true)

  context.dryRun = true

  context.plans = [createCompletePlan()]

  probeCrateReleasePlan.mockImplementation(
    async (
      _context: unknown,
      plan: ReleasePlan,
      _index: unknown,
      skipped: Set<ReleasePlan>
    ) => {
      skipped.add(plan)
    }
  )

  await executeReleaseWorkflow(context, [plugin()])

  expect(probeCrateReleasePlan).toHaveBeenCalledTimes(1)
  expect(assertExistingCrates).toHaveBeenCalledTimes(1)
  expect(createTrustedPublishingSession).toHaveBeenCalledTimes(1)
  expect(sessionToken).toHaveBeenCalledTimes(1)
  expect(publishCrate).not.toHaveBeenCalled()
  expect(context.outcome?.status).toBe('success')
})

test('fails the release when a planned crate is missing from the sparse index', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasTrustedPublishingAuth.mockReturnValue(true)

  assertExistingCrates.mockRejectedValueOnce(
    new Error(
      'Trusted publishing cannot create the new crate "a": crates.io rejects trusted-publishing tokens for new crates ("Trusted Publishing tokens do not support creating new crates"). Publish this crate manually with a registry token first, then retry the release.'
    )
  )

  context.plans = [createCompletePlan()]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Trusted publishing cannot create the new crate "a"'
  )

  expect(probeCrateReleasePlan).toHaveBeenCalledTimes(1)
  expect(sessionToken).not.toHaveBeenCalled()
  expect(publishCrate).not.toHaveBeenCalled()
})

test('fails the release when the default registry is not crates.io', async () => {
  mountManifest()

  assertCratesIoDefaultRegistry.mockRejectedValueOnce(
    new Error(
      'The cargo default registry is set to "my-registry" instead of crates.io: ReelOut publishes crates to crates.io only. Remove the [registry] default entry from "/repo/.cargo/config.toml" or the configuration file it includes, then retry the release.'
    )
  )

  context.plans = [createCompletePlan()]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'The cargo default registry is set to "my-registry" instead of crates.io'
  )

  expect(probeCrateReleasePlan).not.toHaveBeenCalled()
  expect(sessionToken).not.toHaveBeenCalled()
  expect(publishCrate).not.toHaveBeenCalled()
  expect(await readFile('/repo/Cargo.toml', 'utf-8')).toBe(
    '[package]\nname = "a"\nversion = "1.2.2"\n'
  )
})

test('fails the release when the crates.io source is replaced', async () => {
  mountManifest()

  assertNoCratesIoSourceReplacement.mockRejectedValueOnce(
    new Error(
      'The crates.io registry is replaced by the [source.crates-io] replace-with entry of "/repo/.cargo/config.toml" (or of a configuration file it includes), so remove the replacement entry, then retry the release.'
    )
  )

  context.plans = [createCompletePlan()]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'The crates.io registry is replaced by the [source.crates-io] replace-with entry of "/repo/.cargo/config.toml"'
  )

  expect(probeCrateReleasePlan).not.toHaveBeenCalled()
  expect(publishCrate).not.toHaveBeenCalled()
  expect(await readFile('/repo/Cargo.toml', 'utf-8')).toBe(
    '[package]\nname = "a"\nversion = "1.2.2"\n'
  )
})

test('warns and skips publishing when the cargo command is not available', async () => {
  mountManifest()

  execCommand.mockRejectedValue(new Error('spawn cargo ENOENT'))

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(
    warnCalls().some((message) =>
      message.includes(
        'Crates will not be published: the cargo command is not available.'
      )
    )
  ).toBe(true)
  expect(publishCrate).not.toHaveBeenCalled()
  expect(context.outcome?.status).toBe('success')
})

test('rejects in strict mode when the cargo command is not available', async () => {
  mountManifest()

  execCommand.mockRejectedValue(new Error('spawn cargo ENOENT'))

  context.strict = true

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'The cargo command is required for Cargo releases in strict mode.'
  )
})

test('skips manifest updates in dry runs', async () => {
  const manifest = '[package]\nname = "a"\nversion = "1.2.2"\n'

  vol.fromJSON({ '/repo/Cargo.toml': manifest })

  context.dryRun = true

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(await readFile('/repo/Cargo.toml', 'utf-8')).toBe(manifest)
  expect(refreshCargoLock).not.toHaveBeenCalled()
})

test('bumps crate manifests and refreshes the lockfile', async () => {
  vol.fromJSON({
    '/repo/Cargo.toml':
      '[package]\nname = "a"\nversion = "1.2.2"\n\n[dependencies]\nb = "^1.2.2"\n',
    '/repo/crates/b/Cargo.toml': '[package]\nname = "b"\nversion = "1.2.2"\n',
  })

  context.plans = [
    createPlan({ name: 'a', location: '.', releaseVersion: '1.2.3' }),
    createPlan({
      name: 'b',
      location: 'crates/b',
      releaseVersion: '1.2.3',
    }),
  ]

  await executeReleaseWorkflow(context, [plugin()])

  expect(await readFile('/repo/Cargo.toml', 'utf-8')).toBe(
    '[package]\nname = "a"\nversion = "1.2.3"\n\n[dependencies]\nb = "^1.2.3"\n'
  )
  expect(await readFile('/repo/crates/b/Cargo.toml', 'utf-8')).toBe(
    '[package]\nname = "b"\nversion = "1.2.3"\n'
  )
  expect(refreshCargoLock).toHaveBeenCalledWith(context)
})

test('skips the lockfile refresh when no manifest changed', async () => {
  vol.fromJSON({
    '/repo/Cargo.toml': '[package]\nname = "a"\nversion = "1.2.3"\n',
  })

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(refreshCargoLock).not.toHaveBeenCalled()
})

test('skips the lockfile refresh for plans without a release', async () => {
  const manifest = '[package]\nname = "a"\nversion = "1.2.2"\n'

  vol.fromJSON({ '/repo/Cargo.toml': manifest })

  context.plans = [
    createPlan({ name: 'a', location: '.', releaseVersion: null }),
  ]

  await executeReleaseWorkflow(context, [plugin()])

  expect(refreshCargoLock).not.toHaveBeenCalled()
  expect(await readFile('/repo/Cargo.toml', 'utf-8')).toBe(manifest)
})

test('does not modify crate manifests when owned by another provider', async () => {
  const manifest = '[package]\nname = "x"\nversion = "9.9.9"\n'

  vol.fromJSON({
    '/repo/Cargo.toml': '[package]\nname = "a"\nversion = "1.2.3"\n',
    '/repo/other/Cargo.toml': manifest,
  })

  context.plans = [
    createPlan({
      name: 'x',
      location: 'other',
      releaseVersion: '9.9.10',
      provider: '@reelout/npm',
    }),
  ]

  await executeReleaseWorkflow(context, [plugin()])

  expect(await readFile('/repo/other/Cargo.toml', 'utf-8')).toBe(manifest)
})

test('probes and publishes each plan', async () => {
  mountManifest()

  const plan = createCompletePlan()

  context.plans = [plan]

  await executeReleaseWorkflow(context, [plugin()])

  expect(assertCratesIoDefaultRegistry).toHaveBeenCalledTimes(1)
  expect(assertCratesIoRateLimits).toHaveBeenCalledTimes(1)
  expect(assertCratesIoRateLimits.mock.calls[0]?.[0]).toBe(context)
  expect(assertCratesIoRateLimits.mock.calls[0]?.[1]).toEqual([plan])

  expect(probeCrateReleasePlan).toHaveBeenCalledTimes(1)
  expect(probeCrateReleasePlan.mock.calls[0]?.[0]).toBe(context)
  expect(probeCrateReleasePlan.mock.calls[0]?.[1]).toBe(plan)

  expect(publishCrate).toHaveBeenCalledTimes(1)
  expect(publishCrate.mock.calls[0]).toEqual([
    context,
    plan,
    {
      dryRun: false,
      allowDirty: undefined,
      noVerify: undefined,
      registryToken: undefined,
    },
  ])
})

test('builds the sparse index client from the release context', async () => {
  mountManifest()

  resolveNetRetry.mockResolvedValue(4)

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(createSparseIndexClient).toHaveBeenCalledTimes(1)
  expect(createSparseIndexClient.mock.calls[0]?.[0]).toEqual({
    signal: context.signal,
    retries: 4,
    logger: context.logger,
  })
})

test('checks the rate limits only for the plans the probes left pending', async () => {
  vol.fromJSON({
    '/repo/Cargo.toml': '[package]\nname = "a"\nversion = "1.2.2"\n',
    '/repo/b/Cargo.toml': '[package]\nname = "b"\nversion = "1.2.2"\n',
  })

  const published = createCompletePlan({ name: 'a', location: '.' })
  const pending = createCompletePlan({ name: 'b', location: './b' })

  context.plans = [published, pending]

  probeCrateReleasePlan.mockImplementation(
    async (
      _context: unknown,
      plan: ReleasePlan,
      _index: unknown,
      skipped: Set<ReleasePlan>
    ) => {
      if (plan === published) {
        skipped.add(plan)
      }
    }
  )

  await executeReleaseWorkflow(context, [plugin()])

  expect(assertCratesIoRateLimits).toHaveBeenCalledTimes(1)
  expect(assertCratesIoRateLimits.mock.calls[0]?.[1]).toEqual([pending])

  expect(publishCrate).toHaveBeenCalledTimes(1)
})

test('forwards the allow-dirty and no-verify options to the publish', async () => {
  mountManifest()

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [
    plugin({ allowDirty: true, noVerify: true }),
  ])

  expect(publishCrate.mock.calls[0]?.[2]).toEqual({
    dryRun: false,
    allowDirty: true,
    noVerify: true,
    registryToken: undefined,
  })
})

test('forwards the dry-run status to the publish', async () => {
  mountManifest()

  context.dryRun = true

  context.plans = [createCompletePlan()]

  await executeReleaseWorkflow(context, [plugin()])

  expect(publishCrate.mock.calls[0]?.[2]).toMatchObject({ dryRun: true })
})

test('skips the publish when the probe marks the plan as already published', async () => {
  mountManifest()

  context.plans = [createCompletePlan()]

  probeCrateReleasePlan.mockImplementation(
    async (
      _context: unknown,
      plan: ReleasePlan,
      _index: unknown,
      skipped: Set<ReleasePlan>
    ) => {
      skipped.add(plan)
    }
  )

  await executeReleaseWorkflow(context, [plugin()])

  expect(publishCrate).not.toHaveBeenCalled()
  expect(context.outcome?.status).toBe('success')
})

test('rejects when the registry already holds a different version', async () => {
  mountManifest()

  context.plans = [createCompletePlan()]

  probeCrateReleasePlan.mockRejectedValueOnce(
    new Error(
      'Version "a@1.2.3" was not published: the registry already has this version and its content could not be verified as identical.'
    )
  )

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'Version "a@1.2.3" was not published: the registry already has this version and its content could not be verified as identical.'
  )

  expect(publishCrate).not.toHaveBeenCalled()
})

test('recovers when an identical version was published concurrently', async () => {
  mountManifest()

  context.plans = [createCompletePlan()]

  publishCrate.mockRejectedValueOnce(publishOverError())

  probePublishedCrate.mockResolvedValue({
    status: 'published',
    cksum: 'checksum-published',
    yanked: false,
  })

  await executeReleaseWorkflow(context, [plugin()])

  expect(probePublishedCrate.mock.calls[0]).toEqual([
    'a',
    '1.2.3',
    { index: expect.anything(), fresh: true },
  ])
  expect(
    warnCalls().some((message) =>
      message.includes(
        'Treating publish of "a@1.2.3" as complete: an identical version was published concurrently.'
      )
    )
  ).toBe(true)
  expect(context.outcome?.status).toBe('success')
})

test('rethrows the original publish error when the concurrently published version differs', async () => {
  mountManifest()

  context.plans = [createCompletePlan()]

  probePublishedCrate.mockResolvedValue({
    status: 'published',
    cksum: 'checksum-published',
    yanked: false,
  })

  isIdentical.mockResolvedValue(false)

  const failure = publishOverError()

  publishCrate.mockRejectedValueOnce(failure)

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toBe(
    failure
  )
})

test('renews the trusted-publishing token and retries the publish on a credential rejection', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasTrustedPublishingAuth.mockReturnValue(true)

  const plan = createCompletePlan()

  context.plans = [plan]

  sessionRenew.mockImplementation(async () => {
    sessionToken.mockResolvedValue('mock-renewed-token')

    return 'mock-renewed-token'
  })

  publishCrate
    .mockRejectedValueOnce(credentialRejectionError())
    .mockResolvedValueOnce('published')

  await executeReleaseWorkflow(context, [plugin()])

  expect(
    warnCalls().some((message) =>
      message.includes(
        'The registry rejected the trusted-publishing token while publishing "a": exchanging a fresh token and retrying the publish.'
      )
    )
  ).toBe(true)

  expect(sessionRenew).toHaveBeenCalledTimes(1)

  expect(publishCrate).toHaveBeenCalledTimes(2)
  expect(publishCrate.mock.calls[0]?.[2]).toMatchObject({
    registryToken: 'mock-publish-token',
  })
  expect(publishCrate.mock.calls[1]?.[2]).toMatchObject({
    registryToken: 'mock-renewed-token',
  })
  expect(context.outcome?.status).toBe('success')
})

test('fails the release when the renewed token is rejected again', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasTrustedPublishingAuth.mockReturnValue(true)

  context.plans = [createCompletePlan()]

  publishCrate.mockRejectedValue(credentialRejectionError())

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'the remote server responded with an error (status 401): unauthorized'
  )

  expect(sessionRenew).toHaveBeenCalledTimes(1)
  expect(publishCrate).toHaveBeenCalledTimes(2)
})

test('fails the release when the forced renewal cannot mint an identity token', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasTrustedPublishingAuth.mockReturnValue(true)

  sessionRenew.mockRejectedValueOnce(
    new Error(
      'The trusted-publishing publish token has expired and the pre-issued identity token cannot be exchanged again, because crates.io accepts each identity token only once. Restart the release with a fresh identity token, or publish with CARGO_REGISTRY_TOKEN.'
    )
  )

  context.plans = [createCompletePlan()]

  publishCrate.mockRejectedValueOnce(credentialRejectionError())

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toThrow(
    'The trusted-publishing publish token has expired and the pre-issued identity token cannot be exchanged again'
  )

  expect(sessionRenew).toHaveBeenCalledTimes(1)
  expect(publishCrate).toHaveBeenCalledTimes(1)
})

test('does not retry credential rejections without a trusted-publishing session', async () => {
  mountManifest()

  const failure = credentialRejectionError()

  publishCrate.mockRejectedValueOnce(failure)

  context.plans = [createCompletePlan()]

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toBe(
    failure
  )

  expect(sessionRenew).not.toHaveBeenCalled()
  expect(publishCrate).toHaveBeenCalledTimes(1)
})

test('rejects publish failures that are not already-published rejections', async () => {
  mountManifest()

  context.plans = [createCompletePlan()]

  const failure = new Error('network unreachable')

  publishCrate.mockRejectedValueOnce(failure)

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toBe(
    failure
  )

  expect(probePublishedCrate).not.toHaveBeenCalled()
  expect(sessionRenew).not.toHaveBeenCalled()
})

test('fails a token-authenticated release before publishing when the crates.io rate limits are exceeded', async () => {
  mountManifest()

  context.plans = [createCompletePlan()]

  const failure = new Error(
    'The release would publish 6 new crates, but crates.io accepts at most 5 new crate publishes per 10 minutes, so publishing would fail partway. Reduce the release to at most 5 new crates, or wait for the rate-limit window to reset, then retry the release.'
  )

  assertCratesIoRateLimits.mockRejectedValue(failure)

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toBe(
    failure
  )

  expect(assertExistingCrates).not.toHaveBeenCalled()
  expect(createTrustedPublishingSession).not.toHaveBeenCalled()
  expect(publishCrate).not.toHaveBeenCalled()
})

test('skips the per-user rate-limit check for a trusted-publishing release', async () => {
  mountManifest()

  resolveCargoToken.mockResolvedValue({ status: 'missing' })

  hasTrustedPublishingAuth.mockReturnValue(true)

  context.dryRun = true

  context.plans = [createCompletePlan()]

  assertCratesIoRateLimits.mockRejectedValue(
    new Error('the per-user bucket must not be checked')
  )

  await executeReleaseWorkflow(context, [plugin()])

  expect(assertCratesIoRateLimits).not.toHaveBeenCalled()
  expect(createTrustedPublishingSession).toHaveBeenCalledTimes(1)
  expect(publishCrate).toHaveBeenCalledTimes(1)
  expect(context.outcome?.status).toBe('success')
})

test('names the crates left unpublished when a publish fails partway', async () => {
  vol.fromJSON({
    '/repo/Cargo.toml': '[package]\nname = "a"\nversion = "1.2.2"\n',
    '/repo/b/Cargo.toml': '[package]\nname = "b"\nversion = "1.2.2"\n',
  })

  context.plans = [
    createCompletePlan({ name: 'a', location: '.' }),
    createCompletePlan({ name: 'b', location: './b' }),
  ]

  const failure = new Error('mock publish failure')

  publishCrate.mockRejectedValueOnce(failure)

  const error: unknown = await executeReleaseWorkflow(context, [
    plugin(),
  ]).catch((err) => err)

  expect(error).toMatchInlineSnapshot(
    `[Error: Crates "a", "b" were not published because the publish of "a" failed. Re-running the release is safe: published crates are detected and skipped.]`
  )

  expect((error as Error).cause).toBe(failure)

  expect(publishCrate).toHaveBeenCalledTimes(1)
})

test('leaves the publish error unchanged for the last remaining crate', async () => {
  vol.fromJSON({
    '/repo/Cargo.toml': '[package]\nname = "a"\nversion = "1.2.2"\n',
    '/repo/b/Cargo.toml': '[package]\nname = "b"\nversion = "1.2.2"\n',
  })

  context.plans = [
    createCompletePlan({ name: 'a', location: '.' }),
    createCompletePlan({ name: 'b', location: './b' }),
  ]

  const failure = new Error('mock publish failure')

  publishCrate.mockResolvedValueOnce(undefined)
  publishCrate.mockRejectedValueOnce(failure)

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toBe(
    failure
  )

  expect(publishCrate).toHaveBeenCalledTimes(2)
})

test('does not count private plans among the crates left unpublished', async () => {
  vol.fromJSON({
    '/repo/Cargo.toml': '[package]\nname = "a"\nversion = "1.2.2"\n',
    '/repo/b/Cargo.toml': '[package]\nname = "b"\nversion = "1.2.2"\n',
    '/repo/c/Cargo.toml': '[package]\nname = "c"\nversion = "1.2.2"\n',
  })

  context.plans = [
    createCompletePlan({ name: 'a', location: '.' }),
    createCompletePlan({ name: 'b', location: './b', private: true }),
    createCompletePlan({ name: 'c', location: './c' }),
  ]

  const failure = new Error('mock publish failure')

  publishCrate.mockRejectedValueOnce(failure)

  const error: unknown = await executeReleaseWorkflow(context, [
    plugin(),
  ]).catch((err) => err)

  expect(error).toMatchInlineSnapshot(
    `[Error: Crates "a", "c" were not published because the publish of "a" failed. Re-running the release is safe: published crates are detected and skipped.]`
  )

  expect((error as Error).cause).toBe(failure)

  expect(publishCrate).toHaveBeenCalledTimes(1)
})

test('leaves the publish error unchanged when only private plans follow the failure', async () => {
  vol.fromJSON({
    '/repo/Cargo.toml': '[package]\nname = "a"\nversion = "1.2.2"\n',
    '/repo/b/Cargo.toml': '[package]\nname = "b"\nversion = "1.2.2"\n',
  })

  context.plans = [
    createCompletePlan({ name: 'a', location: '.' }),
    createCompletePlan({ name: 'b', location: './b', private: true }),
  ]

  const failure = new Error('mock publish failure')

  publishCrate.mockRejectedValueOnce(failure)

  await expect(executeReleaseWorkflow(context, [plugin()])).rejects.toBe(
    failure
  )

  expect(publishCrate).toHaveBeenCalledTimes(1)
})

test('publishes private crates without registry checks', async () => {
  mountManifest()

  context.plans = [createCompletePlan({ private: true })]

  await executeReleaseWorkflow(context, [plugin()])

  expect(assertCratesIoDefaultRegistry).not.toHaveBeenCalled()
  expect(probeCrateReleasePlan).not.toHaveBeenCalled()
  expect(publishCrate).toHaveBeenCalledTimes(1)
})

test('does not publish crates when owned by another provider', async () => {
  mountManifest()

  context.plans = [createCompletePlan({ provider: '@reelout/npm' })]

  await executeReleaseWorkflow(context, [plugin()])

  expect(publishCrate).not.toHaveBeenCalled()
})
