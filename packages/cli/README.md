# @reelout/cli

Command-line interface for [ReelOut](https://github.com/reelout/reelout), a
plugin-driven release automation toolkit for monorepos. This package provides
the Commander program factory used by the `reelout` executable.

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
    'Plugin-driven release automation for monorepos, with built-in npm, Cargo, Git, GitHub, and GitLab support.',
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
