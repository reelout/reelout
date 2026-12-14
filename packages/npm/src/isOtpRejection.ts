// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Fai

const OTP_REJECTION_PATTERN =
  /EOTP|This operation requires a one-time password|OTP required for authentication|ERR_PNPM_OTP_NON_INTERACTIVE|ERR_PNPM_OTP_SECOND_CHALLENGE|Invalid OTP token|Incorrect one-time password|not running in an interactive terminal/i

/**
 * Determine whether an error reports that the registry requires a
 * one-time password.
 *
 * Matches the rejections the package managers emit when a publish needs
 * the account's one-time password: npm answers with the `EOTP` code and
 * the `This operation requires a one-time password` and
 * `OTP required for authentication` messages, pnpm reports a challenge
 * its non-interactive terminal cannot answer as
 * `ERR_PNPM_OTP_NON_INTERACTIVE` and a repeated challenge as
 * `ERR_PNPM_OTP_SECOND_CHALLENGE`, Yarn Berry reports a rejected
 * one-time password as `Invalid OTP token` — a signature no other
 * package manager emits — and, when no one-time password exists to
 * attach, as the same non-interactive-terminal phrase pnpm prints, and
 * Yarn Classic reports a wrong one-time password as
 * `Incorrect one-time password`.
 *
 * @param error The error thrown by a publish command
 * @returns True when the error reports a one-time-password requirement,
 * otherwise false
 */
export function isOtpRejection(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)

  return OTP_REJECTION_PATTERN.test(message)
}
