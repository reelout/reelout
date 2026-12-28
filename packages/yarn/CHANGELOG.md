# Changelog

## [0.7.3](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.7.2...%40reelout%2Fyarn%400.7.3) (2026-12-28)

### Bug Fixes

- **core:** fetch the checked-out ref in shallow clones ([e377408](https://github.com/reelout/reelout/commit/e37740878d2d40b30b62bcb74e947bb1bd27a513))

## [0.7.2](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.7.1...%40reelout%2Fyarn%400.7.2) (2026-12-28)

### Bug Fixes

- **core:** keep released commits out of shallow history ranges ([#75](https://github.com/reelout/reelout/issues/75)) ([5b2af6c](https://github.com/reelout/reelout/commit/5b2af6c58a662b7bf641b4f2b1303a71fddce53e))

## [0.7.1](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.7.0...%40reelout%2Fyarn%400.7.1) (2026-12-26)

### Bug Fixes

- **core:** complete shallow history across merged side branches ([408a8bb](https://github.com/reelout/reelout/commit/408a8bb7a4534ba6d685cce0d4537b28f158beb7))

## [0.7.0](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.6.1...%40reelout%2Fyarn%400.7.0) (2026-12-18)

### ⚠ BREAKING CHANGES

- **cargo,npm,yarn:** verify registry authentication per package

### Bug Fixes

- **cargo,npm,yarn:** verify registry authentication per package ([20fa190](https://github.com/reelout/reelout/commit/20fa190441c9d85c468bb4cdef4113ed329a4f9e))

## [0.6.1](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.6.0...%40reelout%2Fyarn%400.6.1) (2026-12-16)

### ⚠ BREAKING CHANGES

- **cargo,npm:** follow cargo's include and credentials semantics and rethrow unverifiable publish recoveries ([#71](https://github.com/reelout/reelout/issues/71))

### Bug Fixes

- **cargo,npm:** follow cargo's include and credentials semantics and rethrow unverifiable publish recoveries ([#71](https://github.com/reelout/reelout/issues/71)) ([720bfb2](https://github.com/reelout/reelout/commit/720bfb2a82b058e796d156998059a9c608b2885b))

## [0.6.0](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.5.0...%40reelout%2Fyarn%400.6.0) (2026-12-14)

### ⚠ BREAKING CHANGES

- **core,cargo,npm,yarn:** verify releases before writing and diagnose publish rejections precisely ([#70](https://github.com/reelout/reelout/issues/70))

### Bug Fixes

- **core,cargo,npm,yarn:** verify releases before writing and diagnose publish rejections precisely ([#70](https://github.com/reelout/reelout/issues/70)) ([c5ea946](https://github.com/reelout/reelout/commit/c5ea9468b9e1f7a5dbe554e9298d84bbc8f91de9))

## [0.5.0](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.4.9...%40reelout%2Fyarn%400.5.0) (2026-12-13)

### ⚠ BREAKING CHANGES

- **cargo,npm,yarn:** align registry authentication checks with official registry behavior ([#69](https://github.com/reelout/reelout/issues/69))

### Bug Fixes

- **cargo,npm,yarn:** align registry authentication checks with official registry behavior ([#69](https://github.com/reelout/reelout/issues/69)) ([5db5107](https://github.com/reelout/reelout/commit/5db5107b5b7acc5617db9783d4c977ef6c5e38bd)), closes [pnpm#11495](https://github.com/reelout/reelout/issues/11495) [npm/cli#9379](https://github.com/reelout/reelout/issues/9379) [#9201](https://github.com/reelout/reelout/issues/9201)
- **core:** include commits behind merges when paging readGitHistory ([#62](https://github.com/reelout/reelout/issues/62)) ([4f7ff9e](https://github.com/reelout/reelout/commit/4f7ff9e8c450e7b2eda4d807994960da08fb3bdf))

## [0.4.9](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.4.8...%40reelout%2Fyarn%400.4.9) (2026-12-10)

### ⚠ BREAKING CHANGES

- `ExpandGitHistoryResult.more` is renamed to `hasMore`
  and `ExpandGitHistoryResult.shallow` to `isShallow`. Both internal
  callers discard the result; external consumers must update field reads.

### Code Refactoring

- rename the expandGitHistory outcome fields to predicates ([#67](https://github.com/reelout/reelout/issues/67)) ([1cea834](https://github.com/reelout/reelout/commit/1cea8344aa13da858628fe2ab4c78e245574bab7))

## [0.4.8](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.4.7...%40reelout%2Fyarn%400.4.8) (2026-12-09)

### Bug Fixes

- **core:** report no more fetchable history once the clone completes ([#66](https://github.com/reelout/reelout/issues/66)) ([2156d78](https://github.com/reelout/reelout/commit/2156d78244195dd22950381b493cedc468528a54))

## [0.4.7](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.4.6...%40reelout%2Fyarn%400.4.7) (2026-12-09)

### Bug Fixes

- **core:** report the shallow state at return time from expandGitHistory ([#65](https://github.com/reelout/reelout/issues/65)) ([f875488](https://github.com/reelout/reelout/commit/f875488bb293eb27261f32b8fe8ffe7813b9c102))

## [0.4.6](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.4.5...%40reelout%2Fyarn%400.4.6) (2026-12-08)

### Bug Fixes

- **core:** report no more fetchable history after a successful until fetch ([#64](https://github.com/reelout/reelout/issues/64)) ([39887f7](https://github.com/reelout/reelout/commit/39887f7aea958f5d16051f6b29c8bb98811ebe40))

## [0.4.5](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.4.4...%40reelout%2Fyarn%400.4.5) (2026-12-08)

### ⚠ BREAKING CHANGES

- return a structured outcome from expandGitHistory ([#63](https://github.com/reelout/reelout/issues/63))

### Code Refactoring

- return a structured outcome from expandGitHistory ([#63](https://github.com/reelout/reelout/issues/63)) ([194b473](https://github.com/reelout/reelout/commit/194b47387a2dc0bfcef61b6bed27ad89d4c03c48))

## [0.4.4](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.4.3...%40reelout%2Fyarn%400.4.4) (2026-12-07)

### ⚠ BREAKING CHANGES

- surface local git tag deletion failures and close coverage gaps ([#60](https://github.com/reelout/reelout/issues/60))

### Bug Fixes

- surface local git tag deletion failures and close coverage gaps ([#60](https://github.com/reelout/reelout/issues/60)) ([af34d81](https://github.com/reelout/reelout/commit/af34d81617389f5e63b08af5288167cb950604f2)), closes [#57](https://github.com/reelout/reelout/issues/57) [#58](https://github.com/reelout/reelout/issues/58)

## [0.4.3](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.4.2...%40reelout%2Fyarn%400.4.3) (2026-12-07)

### Bug Fixes

- address the full-codebase review findings ([#57](https://github.com/reelout/reelout/issues/57)) ([b7361f9](https://github.com/reelout/reelout/commit/b7361f98dbceb8596559b45cf129a5a825a6a4b0))

## [0.4.2](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.4.1...%40reelout%2Fyarn%400.4.2) (2026-12-06)

### Bug Fixes

- pass --no-provenance to npm and pnpm when provenance is disabled ([#55](https://github.com/reelout/reelout/issues/55)) ([90adf97](https://github.com/reelout/reelout/commit/90adf975ec23ee3c304cdc194d0bb2112def8f28)), references [npm/cli#8336](https://github.com/reelout/reelout/issues/8336) [npm/cli#8457](https://github.com/reelout/reelout/issues/8457) [pnpm/pnpm#16721](https://github.com/reelout/reelout/issues/16721)

## [0.4.1](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.4.0...%40reelout%2Fyarn%400.4.1) (2026-12-06)

### Bug Fixes

- make channel and registry wording ecosystem-neutral ([#53](https://github.com/reelout/reelout/issues/53)) ([327588b](https://github.com/reelout/reelout/commit/327588b7886b9a49d79e2d9e6a63c662cc9fba14))

## [0.4.0](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.3.7...%40reelout%2Fyarn%400.4.0) (2026-12-05)

### ⚠ BREAKING CHANGES

- align API names, runtime messages, and documentation ([#52](https://github.com/reelout/reelout/issues/52))

### Code Refactoring

- align API names, runtime messages, and documentation ([#52](https://github.com/reelout/reelout/issues/52)) ([dcd6135](https://github.com/reelout/reelout/commit/dcd6135d12b41f39deef700608845c943a9b021e))

## [0.3.7](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.3.6...%40reelout%2Fyarn%400.3.7) (2026-12-04)

### Bug Fixes

- validate registry credentials per package and anchor registry resolution ([#50](https://github.com/reelout/reelout/issues/50)) ([0adaf75](https://github.com/reelout/reelout/commit/0adaf750161729e8e249e47adda4c3e41406695f))

## [0.3.6](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.3.5...%40reelout%2Fyarn%400.3.6) (2026-12-04)

### Bug Fixes

- address the remaining npm and cargo authentication review findings ([0e133a8](https://github.com/reelout/reelout/commit/0e133a8afde52e24da5c526c76f722e351081b7b))

## [0.3.5](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.3.4...%40reelout%2Fyarn%400.3.5) (2026-12-04)

### Bug Fixes

- resolve the npm and cargo authentication review findings ([0ddae8b](https://github.com/reelout/reelout/commit/0ddae8b5fd111e44ca9373b17d2ac7828b6a2eb4))

## [0.3.4](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.3.3...%40reelout%2Fyarn%400.3.4) (2026-12-02)

### Bug Fixes

- **npm:** scope the NPM_TOKEN fallback to the publish registry's path ([#47](https://github.com/reelout/reelout/issues/47)) ([e02f694](https://github.com/reelout/reelout/commit/e02f694d4551f289363c6fc4f128fca4d12ed699))

## [0.3.3](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.3.2...%40reelout%2Fyarn%400.3.3) (2026-12-02)

### Bug Fixes

- harden registry credential matching and registry targeting across npm and Yarn ([#46](https://github.com/reelout/reelout/issues/46)) ([fbd351e](https://github.com/reelout/reelout/commit/fbd351ee7cac8606a704cd4a791dc4a9a1cae873))

## [0.3.2](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.3.1...%40reelout%2Fyarn%400.3.2) (2026-12-02)

### Bug Fixes

- harden credential detection and name missing-auth remedies across npm, Yarn, and Cargo ([#45](https://github.com/reelout/reelout/issues/45)) ([bc2ab53](https://github.com/reelout/reelout/commit/bc2ab5327f1cba2e07fd74c860a80289747089bd))

## [0.3.1](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.3.0...%40reelout%2Fyarn%400.3.1) (2026-12-02)

### Bug Fixes

- correct authentication detection and publishing gates ([#43](https://github.com/reelout/reelout/issues/43)) ([74948e5](https://github.com/reelout/reelout/commit/74948e58370e7662f7507c5fb83e1dbd5dd1587e))

## [0.3.0](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.2.3...%40reelout%2Fyarn%400.3.0) (2026-12-01)

### ⚠ BREAKING CHANGES

- Package.name narrows from `string | undefined` to `string`. Third-party plugins must provide real names for every non-entry package and treat the entry's empty name as the anonymous package.

### Features

- validate package names during discovery ([#42](https://github.com/reelout/reelout/issues/42)) ([2a31df1](https://github.com/reelout/reelout/commit/2a31df145e6e9da01f5c7222f8c3449fea677ed3))

## [0.2.3](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.2.2...%40reelout%2Fyarn%400.2.3) (2026-11-30)

### Features

- **core:** redact secrets from command output at a single egress ([#39](https://github.com/reelout/reelout/issues/39)) ([acc220b](https://github.com/reelout/reelout/commit/acc220b6632d6fb852d38b47e54532f50b4daa54))

## [0.2.2](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.2.1...%40reelout%2Fyarn%400.2.2) (2026-11-30)

### Bug Fixes

- harden credential verification, trusted publishing, and dry-run semantics across npm, Yarn, and Cargo ([#38](https://github.com/reelout/reelout/issues/38)) ([290dbcf](https://github.com/reelout/reelout/commit/290dbcf41ea2f6f87cf4b53b251b64652fa21349)), references [#37](https://github.com/reelout/reelout/issues/37)

## [0.2.1](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.2.0...%40reelout%2Fyarn%400.2.1) (2026-11-29)

### Bug Fixes

- correct registry credential resolution, OIDC trusted publishing, and publish output handling ([#37](https://github.com/reelout/reelout/issues/37)) ([d6c01ee](https://github.com/reelout/reelout/commit/d6c01eeb03c35e87a2ebef87838ec77e85738f59))

## [0.2.0](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.1.1...%40reelout%2Fyarn%400.2.0) (2026-11-27)

### ⚠ BREAKING CHANGES

- remove the public exports saveConfigSafely
  (@reelout/npm), extractPreviousVersion and promotePrereleaseVersions
  (root API), the InMemoryStore subpath (@reelout/context), and the
  unused private option from the exported BumpVersionOptions type
  (root API).

### Bug Fixes

- comprehensive codebase remediation across review findings ([#36](https://github.com/reelout/reelout/issues/36)) ([8388949](https://github.com/reelout/reelout/commit/838894957838d47bb45e8408ed0b4f9ce83e3c94))

## [0.1.1](https://github.com/reelout/reelout/compare/%40reelout%2Fyarn%400.1.0...%40reelout%2Fyarn%400.1.1) (2026-11-26)

### Bug Fixes

- **npm:** harden registry authentication and OIDC trusted publishing ([#35](https://github.com/reelout/reelout/issues/35)) ([f866315](https://github.com/reelout/reelout/commit/f866315c6561c41517c63be1075f56c5d7d22aa3))

## 0.1.0 (2026-11-24)

### Features

- **cargo:** add Cargo workspace release plugin ([#30](https://github.com/reelout/reelout/issues/30)) ([8aa7abc](https://github.com/reelout/reelout/commit/8aa7abcf201477d2cf029d6c7567baf5b071e556))
- **cli:** add command-line interface ([57f1b39](https://github.com/reelout/reelout/commit/57f1b39957645f7ba7c73f05c113690510acd134))
- **config:** load and resolve user configuration ([fe85818](https://github.com/reelout/reelout/commit/fe85818a71774ed9b263ed641387b890a161cef2))
- **core:** match files with glob patterns ([50b4f9d](https://github.com/reelout/reelout/commit/50b4f9d9fcbf48cc41d19f2b38c4a85b31721168))
- **core:** parse conventional commits ([d1f85cb](https://github.com/reelout/reelout/commit/d1f85cb9ed783d262050e2236cb79698f9c259fd))
- **core:** read and write changelog files ([3241e38](https://github.com/reelout/reelout/commit/3241e38e0e1b52f5b7c0b7f949e81baf354c7a73))
- **core:** read and write JSON files ([5697e8e](https://github.com/reelout/reelout/commit/5697e8ed29d818a9270a8410c2645cee8c74acf2))
- make releases credential-aware ([#20](https://github.com/reelout/reelout/issues/20)) ([e4504a7](https://github.com/reelout/reelout/commit/e4504a709adea9f208589f4b2ad6027ae40bdf69))
- **npm:** publish packages ([ad319ff](https://github.com/reelout/reelout/commit/ad319ff7aee4943789b57fa41186f102cde275aa))
- **npm:** read and write package manifest files ([8240254](https://github.com/reelout/reelout/commit/8240254774489065db74da9fd7100e382db0b467))
- **npm:** resolve workspace packages ([bbc1a04](https://github.com/reelout/reelout/commit/bbc1a046d44d0172ca79e45ee835cd9b22858bb8))
- **yarn:** split Yarn support into the @reelout/yarn plugin ([#34](https://github.com/reelout/reelout/issues/34)) ([bd2b5ce](https://github.com/reelout/reelout/commit/bd2b5ce51ac7ce933c98428eef53732e33cde97c))

### Bug Fixes

- **deps:** pin @yarnpkg/core to 4.9.1 and update dependencies ([#11](https://github.com/reelout/reelout/issues/11)) ([fe2845e](https://github.com/reelout/reelout/commit/fe2845e4b6409b37f2195b6fa94f19ff11c31570)), references [yarnpkg/berry#7282](https://github.com/reelout/reelout/issues/7282) [pnpm/pnpm#16590](https://github.com/reelout/reelout/issues/16590)
