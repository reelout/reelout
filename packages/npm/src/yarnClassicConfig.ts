// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { Package, ReleaseContext } from '@reelout/core'
import nerfDart from '@npmcli/config/lib/nerf-dart.js'
import { parse as parseYarnrc } from '@yarnpkg/lockfile'
import { parse as parseIni } from 'ini'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { extractPackageScope } from './extractPackageScope'
import { getAuthTokenKey } from './getAuthTokenKey'
import { getOrCreateWeakMapValue } from './getOrCreateWeakMapValue'
import { readYarnClassicEnvToken } from './hasAuth'
import { DEFAULT_REGISTRY, normalizeRegistry } from './normalizeRegistry'
import { manifestPinsPublishRegistry } from './manifestPinsPublishRegistry'
import { packageDirectory } from './packageDirectory'

/**
 * Yarn Classic's built-in default registry, spelled the way Yarn Classic
 * compares it — without a trailing slash. An explicitly configured
 * `https://registry.yarnpkg.com/` therefore does not equal it, matching
 * Yarn Classic's exact comparison for its npm-registry credential
 * fallback.
 */
const YARN_CLASSIC_DEFAULT_REGISTRY = 'https://registry.yarnpkg.com'

/**
 * A registry credential Yarn Classic resolves for a publish.
 */
export interface YarnClassicAuth {
  /** The `Authorization` header value the credential produces. */
  readonly header: string

  /** The bearer token, when the credential is an `_authToken` value. */
  readonly token?: string | undefined

  /** The basic-auth value, when the credential is an `_auth` value. */
  readonly auth?: string | undefined

  /** The username of a `username`/`_password` credential pair. */
  readonly username?: string | undefined

  /** The base64-encoded password of a `username`/`_password` credential pair. */
  readonly password?: string | undefined

  /**
   * Where the credential came from: a `.npmrc` file, or Yarn Classic's
   * `YARN_AUTH_TOKEN`/`NPM_AUTH_TOKEN` environment token.
   */
  readonly source: 'file' | 'env'
}

/**
 * The Yarn Classic registry configuration of one package directory.
 */
export interface YarnClassicConfiguration {
  /**
   * Resolve the registry Yarn Classic publishes a package to.
   *
   * Mirrors `NpmRegistry.getRegistry`: for the package's scope and then
   * the unscoped key, an `.npmrc` `registry`-style setting wins over a
   * `.yarnrc` one, and without either Yarn Classic's built-in
   * `registry.yarnpkg.com` default applies. The value is returned as
   * configured, without normalization, because Yarn Classic's npm registry
   * credential fallback compares it exactly.
   *
   * @param packageName Name of the package whose registry is resolved
   * @returns The registry URL Yarn Classic publishes the package to
   */
  getRegistry(packageName: string | undefined): string

  /**
   * Resolve the credential Yarn Classic publishes a registry with.
   *
   * Tries the resolved registry's own credential first, then the
   * credential Yarn Classic resolves for the package — which also tries
   * the public npm registry's credential for the `registry.yarnpkg.com`
   * default — and finally the `YARN_AUTH_TOKEN`/`NPM_AUTH_TOKEN`
   * environment token.
   *
   * @param packageName Name of the package whose credential is resolved
   * @param registry The package's resolved publish registry
   * @returns The resolved credential, or undefined when none is configured
   */
  getAuth(
    packageName: string | undefined,
    registry: string
  ): YarnClassicAuth | undefined

  /**
   * Resolve the credential configured for a registry itself, without
   * falling back to the package's configured registry or the environment
   * token.
   *
   * @param registry Registry URL whose own credential is resolved
   * @returns The registry's configured credential, or undefined
   */
  getRegistryAuth(registry: string): YarnClassicAuth | undefined

  /**
   * Map a resolved credential onto the npm CLI's environment key for a
   * registry.
   *
   * @param auth The resolved credential
   * @param registry Registry URL the credential authenticates
   * @returns The npm CLI environment overrides authenticating the registry
   */
  getCredentialEnv(
    auth: YarnClassicAuth,
    registry: string
  ): Record<string, string>
}

/**
 * Yarn Classic configuration cache, keyed by release context and package
 * directory so a multi-package release reads each directory once.
 */
const yarnClassicConfigurations = new WeakMap<
  ReleaseContext,
  Map<string, Promise<YarnClassicConfiguration>>
>()

/**
 * Load the Yarn Classic registry configuration for a package.
 *
 * Reads the configuration the way Yarn Classic reads it when it publishes
 * the package: `.npmrc` files from the package directory, the user and
 * global npm configuration, the home directory, and the package
 * directory's ancestors; `.yarnrc` files from the package directory, the
 * home directory, the global Yarn configuration, and the ancestors; and
 * the `npm_config_*` environment variables, which outrank the files. The
 * `.npmrc` files merge in Yarn Classic's precedence order — the package
 * directory first, then the user and global configuration, then the home
 * directory, then the ancestors from the deepest to the root — and a
 * `${NAME}` reference resolves against the release environment the way
 * Yarn Classic expands it, failing when the variable is unset. The
 * `.yarnrc` files use Yarn Classic's lockfile format and provide only
 * registry settings; credentials come from `.npmrc`. The configuration
 * is cached per release context and package directory.
 *
 * @param context Release context containing environment and working directory
 * @param pkg Target package metadata object
 * @returns The package directory's Yarn Classic registry configuration
 */
export function loadYarnClassicConfig(
  context: ReleaseContext,
  pkg: Pick<Package, 'location' | 'name'>
): Promise<YarnClassicConfiguration> {
  const packageDir = packageDirectory(context, pkg)

  const cache = getOrCreateWeakMapValue(
    yarnClassicConfigurations,
    context,
    () => new Map<string, Promise<YarnClassicConfiguration>>()
  )

  let configuration = cache.get(packageDir)

  if (configuration === undefined) {
    configuration = readYarnClassicConfig(context, packageDir)
    cache.set(packageDir, configuration)
  }

  return configuration
}

/**
 * Read the Yarn Classic configuration of a package directory.
 *
 * @param context Release context containing environment and working directory
 * @param packageDir The package's directory
 * @returns The package directory's Yarn Classic registry configuration
 */
async function readYarnClassicConfig(
  context: ReleaseContext,
  packageDir: string
): Promise<YarnClassicConfiguration> {
  const npm = await readNpmrcConfiguration(context, packageDir)

  const yarn = await readYarnrcConfiguration(context, packageDir)

  const env = context.env

  const pinsPublishRegistry = await manifestPinsPublishRegistry(packageDir)

  const authForRegistry = (registry: string): YarnClassicAuth | undefined => {
    const token = readRegistryOption(npm, registry, '_authToken')

    if (token) {
      return { header: `Bearer ${token}`, token, source: 'file' }
    }

    const auth = readRegistryOption(npm, registry, '_auth')

    if (auth) {
      return { header: `Basic ${auth}`, auth, source: 'file' }
    }

    const username = readRegistryOption(npm, registry, 'username')

    const password = readRegistryOption(npm, registry, '_password')

    if (username && password) {
      const decoded = Buffer.from(password, 'base64').toString()

      return {
        header: `Basic ${Buffer.from(`${username}:${decoded}`).toString(
          'base64'
        )}`,
        username,
        password,
        source: 'file',
      }
    }

    return undefined
  }

  const environmentAuth = (): YarnClassicAuth | undefined => {
    const token = readYarnClassicEnvToken(env)

    return token === undefined
      ? undefined
      : { header: `Bearer ${token}`, token, source: 'env' }
  }

  const getRegistry = (packageName: string | undefined): string => {
    const scope = extractScope(packageName)

    for (const currentScope of [scope, '']) {
      const key = currentScope === '' ? 'registry' : `${currentScope}:registry`

      const npmRegistry = npm.get(key)

      if (npmRegistry) {
        return npmRegistry
      }

      const yarnRegistry = yarn.get(key)

      if (yarnRegistry) {
        return yarnRegistry
      }
    }

    return YARN_CLASSIC_DEFAULT_REGISTRY
  }

  const getAuth = (
    packageName: string | undefined,
    registry: string
  ): YarnClassicAuth | undefined => {
    const direct = authForRegistry(registry)

    if (direct) {
      return direct
    }

    if (!pinsPublishRegistry) {
      const base = getRegistry(packageName)

      const registries = [base]

      if (base === YARN_CLASSIC_DEFAULT_REGISTRY) {
        registries.push(DEFAULT_REGISTRY)
      }

      for (const candidate of registries) {
        const auth = authForRegistry(candidate)

        if (auth) {
          return auth
        }
      }
    }

    return environmentAuth()
  }

  const getCredentialEnv = (
    auth: YarnClassicAuth,
    registry: string
  ): Record<string, string> => {
    const normalized = normalizeRegistry(registry) ?? registry

    if (auth.token !== undefined) {
      return { [`npm_config_${getAuthTokenKey(normalized)}`]: auth.token }
    }

    if (auth.auth !== undefined) {
      return { [`npm_config_${nerfDart(normalized)}:_auth`]: auth.auth }
    }

    if (auth.username !== undefined && auth.password !== undefined) {
      return {
        [`npm_config_${nerfDart(normalized)}:username`]: auth.username,
        [`npm_config_${nerfDart(normalized)}:_password`]: auth.password,
      }
    }

    return {}
  }

  return {
    getRegistry,
    getAuth,
    getRegistryAuth: authForRegistry,
    getCredentialEnv,
  }
}

/**
 * Read the merged `.npmrc` configuration Yarn Classic reads for a
 * package directory.
 *
 * @param context Release context containing environment and working directory
 * @param packageDir The package's directory
 * @returns The merged configuration, keyed like Yarn Classic's flat option
 * lookup
 * @throws If a configuration file cannot be read or parsed, or a value
 * references an unset environment variable
 */
async function readNpmrcConfiguration(
  context: ReleaseContext,
  packageDir: string
): Promise<Map<string, string>> {
  const merged = new Map<string, string>()

  for (const file of npmrcFiles(context.env, packageDir)) {
    const content = await readOptionalFile(file)

    if (content === undefined) {
      continue
    }

    let parsed: Record<string, unknown>

    try {
      parsed = parseIni(content) as Record<string, unknown>
    } catch (error) {
      throw new Error(
        `The Yarn Classic npm configuration file "${file}" could not be parsed.`,
        { cause: error }
      )
    }

    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value !== 'string' || merged.has(key)) {
        continue
      }

      merged.set(key, expandEnvironment(value, context.env, file))
    }
  }

  for (const [key, value] of Object.entries(context.env)) {
    if (value === undefined) {
      continue
    }

    const normalized = normalizeEnvironmentKey(key, 'npm_config_')

    if (normalized !== undefined) {
      merged.set(normalized, value)
    }
  }

  return merged
}

/**
 * Read the merged `.yarnrc` registry configuration Yarn Classic reads for
 * a package directory.
 *
 * @param context Release context containing environment and working directory
 * @param packageDir The package's directory
 * @returns The merged registry configuration, keyed like Yarn Classic's
 * flat option lookup
 * @throws If a configuration file cannot be read or parsed
 */
async function readYarnrcConfiguration(
  context: ReleaseContext,
  packageDir: string
): Promise<Map<string, string>> {
  const merged = new Map<string, string>()

  for (const file of yarnrcFiles(context.env, packageDir)) {
    const content = await readOptionalFile(file)

    if (content === undefined) {
      continue
    }

    let parsed: Record<string, unknown>

    try {
      parsed = parseYarnrc(content, file).object as unknown as Record<
        string,
        unknown
      >
    } catch (error) {
      throw new Error(
        `The Yarn Classic configuration file "${file}" could not be parsed.`,
        { cause: error }
      )
    }

    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string' && !merged.has(key)) {
        merged.set(key, value)
      }
    }
  }

  for (const [key, value] of Object.entries(context.env)) {
    if (value === undefined) {
      continue
    }

    const normalized = normalizeEnvironmentKey(key, 'yarn_')

    if (normalized !== undefined) {
      merged.set(normalized, value)
    }
  }

  return merged
}

/**
 * List the `.npmrc` files Yarn Classic reads for a package directory, in
 * precedence order.
 *
 * @param env Environment variables to inspect
 * @param packageDir The package's directory
 * @returns The configuration files, highest precedence first
 */
function npmrcFiles(
  env: Readonly<NodeJS.ProcessEnv>,
  packageDir: string
): string[] {
  const home = env.HOME ?? process.env.HOME ?? homedir()

  const userconfig =
    env.npm_config_userconfig ??
    env.NPM_CONFIG_USERCONFIG ??
    path.join(home, '.npmrc')

  const files = [
    path.join(packageDir, '.npmrc'),
    userconfig,
    path.join(globalPrefix(env), 'etc', 'npmrc'),
    path.join(home, '.npmrc'),
    ...ancestorFiles(packageDir, '.npmrc'),
  ]

  return deduplicatePaths(files)
}

/**
 * List the `.yarnrc` files Yarn Classic reads for a package directory, in
 * precedence order.
 *
 * @param env Environment variables to inspect
 * @param packageDir The package's directory
 * @returns The configuration files, highest precedence first
 */
function yarnrcFiles(
  env: Readonly<NodeJS.ProcessEnv>,
  packageDir: string
): string[] {
  const home = env.HOME ?? process.env.HOME ?? homedir()

  const files = [
    path.join(packageDir, '.yarnrc'),
    path.join(home, '.yarnrc'),
    path.join(globalPrefix(env), 'etc', 'yarnrc'),
    ...ancestorFiles(packageDir, '.yarnrc'),
  ]

  return deduplicatePaths(files)
}

/**
 * List a file name in the package directory's ancestors, deepest first,
 * excluding the package directory itself.
 *
 * @param packageDir The package's directory
 * @param fileName Name of the file to list
 * @returns The ancestor file paths, deepest first
 */
function ancestorFiles(packageDir: string, fileName: string): string[] {
  const files: string[] = []

  for (
    let directory = path.dirname(packageDir);
    ;
    directory = path.dirname(directory)
  ) {
    files.push(path.join(directory, fileName))

    const parent = path.dirname(directory)

    if (parent === directory) {
      break
    }
  }

  return files
}

/**
 * Deduplicate configuration file paths, keeping the first occurrence.
 *
 * @param files The file paths to deduplicate
 * @returns The deduplicated file paths
 */
function deduplicatePaths(files: readonly string[]): string[] {
  const seen = new Set<string>()

  return files.filter((file) => {
    const resolved = path.resolve(file)

    if (seen.has(resolved)) {
      return false
    }

    seen.add(resolved)

    return true
  })
}

/**
 * Read an optional configuration file.
 *
 * @param file The file to read
 * @returns The file's content, or undefined when it does not exist
 * @throws If the file exists but cannot be read
 */
async function readOptionalFile(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf-8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined
    }

    throw new Error(
      `The Yarn Classic configuration file "${file}" could not be read.`,
      { cause: error }
    )
  }
}

/**
 * Expand `${NAME}` references in a configuration value the way Yarn
 * Classic expands them.
 *
 * A reference preceded by an odd number of backslashes stays literal, a
 * reference naming an unset environment variable fails the configuration
 * read, and a set variable is substituted with its value.
 *
 * @param value The configuration value to expand
 * @param env Environment variables to expand against
 * @param file The configuration file the value was read from
 * @returns The expanded value
 * @throws If the value references an unset environment variable
 */
function expandEnvironment(
  value: string,
  env: Readonly<NodeJS.ProcessEnv>,
  file: string
): string {
  return value.replace(
    /(\\*)\$\{([^}]+)\}/g,
    (match, escapes: string, name: string) => {
      if (escapes.length > 0 && escapes.length % 2 === 1) {
        return match
      }

      const replacement = env[name]

      if (replacement === undefined) {
        throw new Error(
          `The Yarn Classic npm configuration file "${file}" could not expand "${match}".`
        )
      }

      return replacement
    }
  )
}

/**
 * Normalize a prefixed environment variable name the way Yarn Classic
 * merges it.
 *
 * Yarn Classic lowercases the key, strips the prefix, turns `__` into `.`,
 * and `_` into `-` except at the start. URL-scoped credential keys become
 * nested paths in Yarn Classic's configuration and never surface through
 * its flat option lookup, so they are skipped here too.
 *
 * @param key The environment variable name
 * @param prefix The configuration prefix to strip
 * @returns The normalized option name, or undefined when Yarn Classic
 * never surfaces the variable through its flat option lookup
 */
function normalizeEnvironmentKey(
  key: string,
  prefix: string
): string | undefined {
  const lower = key.toLowerCase()

  if (!lower.startsWith(prefix)) {
    return undefined
  }

  const option = lower
    .slice(prefix.length)
    .replace(/__/g, '.')
    .replace(/([^_])_/g, '$1-')

  if (option.includes('/')) {
    return undefined
  }

  return option
}

/**
 * Resolve the global npm prefix Yarn Classic reads its global
 * configuration from.
 *
 * @param env Environment variables to inspect
 * @returns The global npm prefix
 */
function globalPrefix(env: Readonly<NodeJS.ProcessEnv>): string {
  if (env.PREFIX) {
    return env.PREFIX
  }

  if (process.platform === 'win32') {
    return path.dirname(process.execPath)
  }

  let prefix = path.dirname(path.dirname(process.execPath))

  if (env.DESTDIR) {
    prefix = path.join(env.DESTDIR, prefix)
  }

  return prefix
}

/**
 * Extract the scope of a package name, with its `@` and without its
 * trailing slash.
 *
 * @param packageName The package name to inspect
 * @returns The package's scope, or undefined for an unscoped package
 */
function extractScope(packageName: string | undefined): string | undefined {
  const scope = extractPackageScope(packageName)

  return scope === null ? undefined : `@${scope}`
}

/**
 * Read a registry-scoped option, falling back to the global option, the
 * way Yarn Classic's `getRegistryOrGlobalOption` reads it.
 *
 * @param configuration The merged `.npmrc` configuration
 * @param registry Registry URL whose option is read
 * @param option Name of the option to read
 * @returns The option's value, or undefined when neither form is set
 */
function readRegistryOption(
  configuration: ReadonlyMap<string, string>,
  registry: string,
  option: string
): string | undefined {
  return (
    readRegistryScopedOption(configuration, registry, option) ??
    configuration.get(option)
  )
}

/**
 * Read a registry-scoped option, trying the registry URL with its
 * protocol and `registry` suffix stripped, the way Yarn Classic reads it.
 *
 * @param configuration The merged `.npmrc` configuration
 * @param registry Registry URL whose option is read
 * @param option Name of the option to read
 * @returns The option's value, or undefined when no form is set
 */
function readRegistryScopedOption(
  configuration: ReadonlyMap<string, string>,
  registry: string,
  option: string
): string | undefined {
  let candidate = registry.endsWith('/') ? registry : `${registry}/`

  const seen = new Set<string>()

  for (;;) {
    const key = `${candidate}:${option}`

    if (seen.has(key)) {
      return undefined
    }

    seen.add(key)

    const value = configuration.get(key)

    if (value) {
      return value
    }

    if (/^https?:/i.test(candidate)) {
      candidate = candidate.replace(/^https?:/i, '')

      continue
    }

    if (/registry\/?$/i.test(candidate)) {
      candidate = candidate.replace(/registry\/?$/i, '')

      continue
    }

    return undefined
  }
}
