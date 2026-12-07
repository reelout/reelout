import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    pool: 'threads',
    coverage: { provider: 'istanbul', skipFull: true },
    unstubEnvs: true,
    // Inline snapshots embed consola's ANSI color codes, and consola gates
    // those codes behind CI/FORCE_COLOR. CI always runs with colors enabled
    // through its CI variable, so pin them on to make plain local runs (no
    // TTY, no CI env) record and compare the same output.
    env: { FORCE_COLOR: '1' },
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
