// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

import '../../../test/mock/env'

import {
  credentialPlaceholderVariable,
  getAmbientCredentialPlaceholder,
  markAmbientCredentialPlaceholder,
} from '@reelout/npm'
import { expect, test } from 'vitest'
import { createMockContext } from '../../../test/mock/context'

const NPMJS = 'https://registry.npmjs.org/'

test('resolves the variable a wholly unexpanded placeholder references', () => {
  expect(credentialPlaceholderVariable('${NPM_TOKEN}')).toBe('NPM_TOKEN')
})

test('resolves undefined for an absent credential', () => {
  expect(credentialPlaceholderVariable(undefined)).toBeUndefined()
})

test('resolves undefined for a credential without a placeholder', () => {
  expect(
    credentialPlaceholderVariable('npm_mock-registry-token')
  ).toBeUndefined()
})

test('resolves undefined for a partly unexpanded placeholder', () => {
  expect(
    credentialPlaceholderVariable('prefix-${NPM_TOKEN}-suffix')
  ).toBeUndefined()
})

test('resolves undefined for the empty-string placeholder modifier', () => {
  expect(credentialPlaceholderVariable('${NPM_TOKEN?}')).toBeUndefined()
})

test('resolves undefined for a placeholder with a default value', () => {
  expect(
    credentialPlaceholderVariable('${NPM_TOKEN:-fallback}')
  ).toBeUndefined()
})

test('records the placeholder variable a registry credential references', () => {
  const context = createMockContext()

  markAmbientCredentialPlaceholder(context, NPMJS, 'NPM_TOKEN')

  expect(getAmbientCredentialPlaceholder(context, NPMJS)).toBe('NPM_TOKEN')
})

test('normalizes the registry the placeholder variable is recorded for', () => {
  const context = createMockContext()

  markAmbientCredentialPlaceholder(
    context,
    'https://registry.npmjs.org',
    'NPM_TOKEN'
  )

  expect(getAmbientCredentialPlaceholder(context, NPMJS)).toBe('NPM_TOKEN')
})

test('clears the placeholder variable when the credential is no placeholder', () => {
  const context = createMockContext()

  markAmbientCredentialPlaceholder(context, NPMJS, 'NPM_TOKEN')

  markAmbientCredentialPlaceholder(context, NPMJS, undefined)

  expect(getAmbientCredentialPlaceholder(context, NPMJS)).toBeUndefined()
})

test('keeps the placeholder state scoped to one release context', () => {
  const context = createMockContext()

  const other = createMockContext()

  markAmbientCredentialPlaceholder(context, NPMJS, 'NPM_TOKEN')

  expect(getAmbientCredentialPlaceholder(other, NPMJS)).toBeUndefined()
})
