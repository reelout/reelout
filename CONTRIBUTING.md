# Contributing

## Set up the project

ReelOut requires Node.js `>=24.15` and pnpm. Install the workspace
dependencies:

```bash
pnpm install
```

Develop with the focused checks below; CI runs the full validation pipeline
on every pull request.

## Code and tests

Keep package-specific code and tests in the relevant workspace package:

```text
packages/<scope>/
├── src/
│   └── foo/
│       └── bar.ts
└── test/
    └── foo/
        └── bar.test.ts
```

- **Watch mode:** Run tests continuously:
  ```bash
  pnpm test
  ```
- **Focused tests:** Run the affected test file or pattern once:
  ```bash
  pnpm test run <file-or-pattern>
  ```
- **Update snapshots:** Regenerate snapshots after changing a package's public
  exports in `src/index.ts`:
  ```bash
  pnpm test run --update=all "index.test.ts"
  ```

## Run the CLI locally

Choose direct TypeScript execution for quick iteration, or build first to
test the compiled CLI.

### Run from TypeScript

```bash
pnpm tsx src/cli.ts --help
pnpm tsx src/cli.ts --dry-run
```

### Run the build

```bash
pnpm build
node dist/cli.js --help
node dist/cli.js --dry-run
```

## Source exports

Every published package resolves its `development` and `types` export
conditions to TypeScript sources under `src/`, keeping the workspace testable
without a build step — Vitest resolves workspace packages through these
conditions and reads `src/*.ts` directly. Consumers that activate the
`development` condition must be TS-aware: dev-mode bundlers handle `src/*.ts`
directly, and plain Node needs type stripping (`>=22.18`, already covered by
the `>=24.15` engines floor). Each package also ships a `default` condition
pointing at the compiled `dist/*.js`, which plain Node, production-mode
bundlers, and legacy resolvers use instead. There is deliberately no `module`
condition: it would hand `src/*.ts` to TS-unaware bundlers such as webpack, so
bundler consumers fall through to the compiled `default` output. The `files`
list publishes both `dist/` and `src/` so every condition resolves inside the
published tarball. Do not reorder or repoint these conditions:
`development`/`types` staying on `src/` is what keeps workspace tests
resolving sources and keeps sourcemaps aligned with the shipped `types`. Do
not add syntax that Node's type stripping cannot erase, such as `enum`
declarations or parameter properties.

## Validate changes

Run the smallest relevant checks during development:

```bash
pnpm lint
pnpm build
```

Run focused tests as shown above. CI runs `pnpm validate` on every pull
request. It installs dependencies, removes generated output, runs linting,
generates the API reference, builds the workspace, and runs the full test
suite with coverage. Do not run this full pipeline locally.

## Documentation

User guides live in [`docs/`](./docs). TypeDoc includes the Markdown files in
that directory through the `projectDocuments` setting in
[`typedoc.json`](./typedoc.json). Add new guides there to include them in the
API reference.

- **Build locally:** Generate the API reference in `generated/`, then open
  `generated/index.html` in a browser:
  ```bash
  pnpm exec typedoc --out generated
  ```
- **JSDoc:** Document every exported function with a `/** */` comment.
  `pnpm lint` checks this requirement with
  [`scripts/check-function-jsdoc.ts`](./scripts/check-function-jsdoc.ts).
- **Deployment:** Vercel builds and deploys the API reference at
  <https://reelout.overview.vercel.app/> on every push. See
  [`vercel.json`](./vercel.json) for the build settings.

## Submitting a pull request

### Guidelines

- **Branch naming:** Branch from `main` and use a descriptive prefix, such as
  `feature/<description>` for a new capability or `fix/<description>` for a
  bug fix.
- **Commit messages:** Follow the [Conventional Commits
  specification](https://www.conventionalcommits.org/) — for example,
  `feat(scope): add new feature` or `fix(scope): resolve issue`.

### Checklist

Confirm the following before requesting a review:

- [ ] The change has a focused scope and contains no unrelated changes.
- [ ] Public API changes are documented in the PR description.
- [ ] Relevant tests pass; run the focused suite with
      `pnpm test run <file-or-pattern>`.
- [ ] `pnpm lint` and `pnpm build` succeed.
- [ ] All CI pipeline checks pass.
