// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import type { ReleaseContext } from '@reelout/core'
import { readCargoConfigurations } from './readCargoConfigurations'

/**
 * The built-in credential provider that reads the registry token from
 * cargo's credentials file.
 *
 * Naming it does not count as credential-provider configuration,
 * because it cannot authenticate without the very token the release
 * resolves itself, mirroring the global provider list, where only a
 * provider beyond `cargo:token` — the built-in default — detects.
 */
const BUILTIN_TOKEN_PROVIDER = 'cargo:token'

/**
 * Determine whether cargo resolves crates.io credentials through a
 * credential provider.
 *
 * Resolves cargo's credential-provider selection: a specific
 * `credential-provider` decides alone, because cargo uses it
 * exclusively and ignores the global provider list. The
 * `CARGO_REGISTRY_CREDENTIAL_PROVIDER` environment variable comes
 * first, otherwise the `[registry]` `credential-provider` entry of
 * the cargo configuration files applies, the highest-precedence
 * definition replacing the lower ones the way cargo replaces
 * non-mergeable configuration lists. Its value is a string or an
 * array of strings; the first whitespace-separated token of a
 * string, or the first array element, names the provider, and the
 * rest are its arguments, so an array never lists more than one
 * provider, and whitespace-only values count as absent.
 *
 * Without a specific provider, the global provider lists apply: the
 * `CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS` environment variable,
 * whitespace-separated, and the `[registry]`
 * `global-credential-providers` arrays of the configuration files
 * concatenate the way cargo merges them, each entry's first
 * whitespace-separated token naming its provider, and a selection
 * without any entry equals the built-in `cargo:token` default.
 *
 * Provider configuration is read from the environment and the cargo
 * configuration files only — the home configuration and the
 * configuration of every `.cargo` directory between the filesystem
 * root and the working directory — mirroring cargo, which reads
 * provider configuration from its main configuration store and never
 * from the credentials file: the credentials file only carries the
 * registry token, so a provider written into it does not detect.
 *
 * A selection whose providers are all `cargo:token` does not detect:
 * the built-in provider only reads the registry token of cargo's
 * credentials file, so it cannot authenticate without one, and the
 * release's own registry token detection already covers the token it
 * would read. The pre-1.73 `credential-process` key is not detected,
 * because cargo renamed it to `credential-provider` in 1.73 and
 * stabilized registry authentication in 1.74 without reading
 * `credential-process` again. A `[credential-alias]` table alone does
 * not detect either, because aliases only resolve provider entries
 * that reference them. The resolved providers are never written or
 * logged. Detection only decides whether cargo authenticates itself,
 * in which case no registry token is injected into any `cargo`
 * command.
 *
 * @param context Release context containing working directory,
 * environment variables, and logger
 * @returns True if cargo resolves registry credentials through a
 * credential provider, otherwise false
 */
export async function hasCargoCredentialProvider(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'>
): Promise<boolean> {
  const selection = await resolveCredentialProviderSelection(context)

  return selection.some((provider) => provider !== BUILTIN_TOKEN_PROVIDER)
}

/**
 * Determine whether cargo's credential-provider selection includes
 * the built-in `cargo:token` provider.
 *
 * Resolves the same selection as `hasCargoCredentialProvider`: a
 * specific `credential-provider` decides alone, otherwise the merged
 * global provider lists apply, and a selection without any provider
 * configuration equals the built-in `cargo:token` default. The
 * built-in provider matters even alongside another provider: cargo
 * tries the merged global provider list in reverse order, so a
 * mixed list such as `["cargo:token", "cargo:libsecret"]` has cargo
 * try `cargo:libsecret` first and fall back to the registry token,
 * and the token still authenticates the publish when the other
 * provider declines. The resolved providers are never written or
 * logged.
 *
 * @param context Release context containing working directory,
 * environment variables, and logger
 * @returns True when the selection includes `cargo:token`, otherwise
 * false
 */
export async function usesCargoTokenProvider(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'>
): Promise<boolean> {
  const selection = await resolveCredentialProviderSelection(context)

  return selection.includes(BUILTIN_TOKEN_PROVIDER)
}

/**
 * Resolve the credential providers cargo authenticates crates.io with,
 * mirroring cargo's own resolution.
 *
 * A specific provider decides alone, because cargo uses it
 * exclusively and ignores the global provider list: the
 * `CARGO_REGISTRY_CREDENTIAL_PROVIDER` environment variable when it
 * carries a provider, otherwise the `[registry]`
 * `credential-provider` entry of the highest-precedence cargo
 * configuration file that defines one, the way cargo replaces
 * non-mergeable configuration lists. A blank entry counts as unset,
 * so a blank `credential-provider` in a higher-precedence file
 * leaves a lower file's provider selected, where cargo would carry
 * the blank name into its provider invocation and fail. Otherwise
 * every global provider
 * list applies: the `[registry]` `global-credential-providers`
 * arrays of the cargo configuration files and the
 * `CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS` environment variable,
 * whitespace-separated, concatenate the way cargo merges lists. A
 * selection without any entry equals the built-in `cargo:token`
 * default cargo falls back to.
 *
 * @param context Release context containing working directory,
 * environment variables, and logger
 * @returns The selected provider names, each the first token of its
 * configuration entry
 */
async function resolveCredentialProviderSelection(
  context: Pick<ReleaseContext, 'cwd' | 'env' | 'logger'>
): Promise<string[]> {
  const envProvider = readProviderName(
    context.env.CARGO_REGISTRY_CREDENTIAL_PROVIDER
  )

  if (envProvider !== undefined) {
    return [envProvider]
  }

  let specificProvider: string | undefined

  const globalProviders: string[] = []

  // The configuration files come in ascending precedence, so the
  // last non-blank `credential-provider` definition replaces the
  // earlier ones, and the global lists of every layer concatenate.
  for (const { data } of await readCargoConfigurations(context)) {
    const provider = readCredentialProvider(data)

    if (provider !== undefined) {
      specificProvider = provider
    }

    globalProviders.push(...readGlobalCredentialProviders(data))
  }

  if (specificProvider !== undefined) {
    return [specificProvider]
  }

  const envGlobalProviders =
    context.env.CARGO_REGISTRY_GLOBAL_CREDENTIAL_PROVIDERS?.trim()

  if (envGlobalProviders) {
    globalProviders.push(...envGlobalProviders.split(/\s+/))
  }

  return globalProviders.length > 0 ? globalProviders : [BUILTIN_TOKEN_PROVIDER]
}

/**
 * Read the `[registry]` `credential-provider` entry of parsed cargo
 * configuration data.
 *
 * The entry is a string or an array of strings; the first
 * whitespace-separated token of a string, or the first array
 * element, names the provider, and the rest are its arguments, so an
 * array never lists more than one provider. Whitespace-only entries
 * and non-string array heads count as absent.
 *
 * @param data The parsed TOML data of a cargo configuration file
 * @returns The provider name, or undefined when the entry is absent
 */
function readCredentialProvider(
  data: Record<string, unknown> | undefined
): string | undefined {
  const provider = readRegistryEntry(data, 'credential-provider')

  if (typeof provider === 'string') {
    return readProviderName(provider)
  }

  if (Array.isArray(provider) && typeof provider[0] === 'string') {
    return provider[0].trim() || undefined
  }

  return undefined
}

/**
 * Read the `[registry]` `global-credential-providers` entry of parsed
 * cargo configuration data.
 *
 * @param data The parsed TOML data of a cargo configuration file
 * @returns The provider names of the entry, the first
 * whitespace-separated token of each string entry, skipping
 * non-string and blank entries
 */
function readGlobalCredentialProviders(
  data: Record<string, unknown> | undefined
): string[] {
  const providers = readRegistryEntry(data, 'global-credential-providers')

  if (!Array.isArray(providers)) {
    return []
  }

  const entries: string[] = []

  for (const provider of providers) {
    if (typeof provider === 'string') {
      const name = readProviderName(provider)

      if (name !== undefined) {
        entries.push(name)
      }
    }
  }

  return entries
}

/**
 * Read the provider name of a credential provider entry.
 *
 * The name is the first whitespace-separated token of the entry, the
 * rest being the provider's arguments.
 *
 * @param entry The credential provider entry
 * @returns The provider name, or undefined when the entry is blank
 */
function readProviderName(entry: string | undefined): string | undefined {
  const provider = entry?.trim().split(/\s+/)[0]

  return provider || undefined
}

/**
 * Read an entry of the `[registry]` table of parsed cargo configuration
 * data.
 *
 * @param data The parsed TOML data of a cargo configuration file
 * @param key The kebab-case key of the entry within the `[registry]`
 * table
 * @returns The entry value, or undefined when the data carries none
 */
function readRegistryEntry(
  data: Record<string, unknown> | undefined,
  key: string
): unknown {
  const registry = data?.registry

  return typeof registry === 'object' && registry !== null
    ? (registry as Record<string, unknown>)[key]
    : undefined
}
