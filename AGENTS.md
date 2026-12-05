# ReelOut — Agent Guidelines

## Project

ReelOut turns Conventional Commits into monorepo releases: it plans
versions, writes changelogs, publishes packages to npm and crates.io, and
creates GitHub or GitLab releases. The repository is an ESM-only TypeScript
monorepo managed with pnpm workspaces: the root package exposes the public
API and the `reelout` CLI, and the workspace packages hold the
implementation. Node.js `>=24.15` is required.

| Package                                           | Responsibility                                      |
| ------------------------------------------------- | --------------------------------------------------- |
| `cli`                                             | Commander program behind the `reelout` binary       |
| `config`                                          | Configuration discovery, merging, and normalization |
| `context`                                         | Release execution context                           |
| `core`                                            | Release engine, hooks, and built-in release plugins |
| `cargo`, `git`, `github`, `gitlab`, `npm`, `yarn` | Git and registry-host integrations                  |

## Development

- Install workspace dependencies with `pnpm install`.
- Run a focused test with `pnpm test run <file-or-pattern>`; use `pnpm test` for Vitest watch mode. Do not run the full suite locally — CI runs it.
- Run `pnpm lint` for lint, formatting, and repository-specific checks. Run `pnpm build` to compile the workspace.
- Use `pnpm dev` to start the workspace and root build watchers.
- NEVER run `pnpm validate` locally. It installs dependencies, removes generated output, runs linting, generates the API reference, builds the workspace, and runs the tests with coverage — the full pipeline belongs to CI. Locally, rely on focused tests, `pnpm lint`, and `pnpm build`.

## Change Guidelines

- Keep package-specific code and tests in the workspace package they cover, and follow the existing TypeScript, ESM, naming, formatting, and error-handling conventions.
- Add or update tests for behavior changes, alongside the package they cover.
- Preserve public API compatibility. When a public API changes, update its documentation and the workspace packages it affects.
- Document every exported function with JSDoc; `pnpm lint` enforces this.
- Write Conventional Commit messages — `feat:`, `fix:`, `docs:`, `refactor:`.
- Keep changes focused; avoid unrelated edits.

## References

- [README.md](./README.md) — product overview and CLI quick start.
- [CONTRIBUTING.md](./CONTRIBUTING.md) — development, testing, and pull request workflow.
- [docs/](./docs/) — user guides and API documentation.
