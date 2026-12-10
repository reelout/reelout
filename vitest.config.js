import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    pool: 'threads',
    coverage: { provider: 'istanbul', skipFull: true },
    unstubEnvs: true,
    env: { FORCE_COLOR: '1' },
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: ['**/*.{test,spec}.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          name: 'typecheck',
          typecheck: {
            enabled: true,
            only: true,
            include: !process.env.VITEST_VSCODE ? ['**/*.{test,spec}.ts'] : [],
          },
        },
      },
    ],
  },
})
