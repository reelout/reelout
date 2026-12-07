import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    pool: 'threads',
    coverage: { provider: 'istanbul', skipFull: true },
    // Runs `vi.restoreAllMocks()` before every test, ahead of `beforeEach`
    // hooks. Suites rely on this for spy isolation: `vi.spyOn` mocks are
    // installed without explicit disposal, so removing this option would
    // leak mocked state across tests.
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
