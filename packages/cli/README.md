# @reelout/cli

The command-line interface of
[ReelOut](https://github.com/reelout/reelout), a plugin-driven release
toolkit for monorepos. This package builds the Commander program that the
`reelout` executable runs.

## Installation

```sh
npm install @reelout/cli
```

This ESM-only package requires Node.js `>=24.15`.

## API

- `createProgram(options)` — create a Commander program configured to run the release workflow.
- `createProcessAbortSignal()` — create an `AbortSignal` that fires on `SIGINT` or `SIGTERM`.

```ts
import { createProgram, createProcessAbortSignal } from '@reelout/cli'

const program = await createProgram({
  name: 'reelout',
  version: '1.0.0',
  description:
    'Turn Conventional Commits into monorepo releases: versions, changelogs, tags, and npm, Cargo, GitHub, and GitLab publishing — driven by plugins.',
  cwd: process.cwd(),
  env: process.env,
  stdout: process.stdout,
  stderr: process.stderr,
  signal: createProcessAbortSignal(),
})

await program.parseAsync(process.argv)
```

## Documentation

- [CLI and configuration guides](https://github.com/reelout/reelout/tree/main/docs)
- [API reference](https://reelout.overview.vercel.app/)
