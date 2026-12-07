import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    pool: 'threads',
    coverage: { provider: 'istanbul', skipFull: true },
    // Runs `vi.restoreAllMocks()` before every test, ahead of `beforeEach`
    // hooks. Some suites (e.g. `analyzer.test.ts`) install `vi.spyOn`
    // mocks without explicit disposal and rely on this for spy isolation,
    // so removing this option would leak mocked state across tests.
    restoreMocks: true,
    unstubEnvs: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'typescript',
          typecheck: {
            enabled: true,
            only: true,
            checker: 'tsc6',
            include: ['**/*.{test,spec}.ts'],
          },
        },
      },
      {
        extends: true,
        test: {
          name: 'node',
          include: ['**/*.{test,spec}.ts'],
          environment: 'node',
        },
      },
    ],
  },
})
