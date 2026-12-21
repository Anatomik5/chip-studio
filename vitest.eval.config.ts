import { defineConfig } from 'vitest/config'

export default defineConfig({ test: { include: ['tests/live/*.eval.ts'], environment: 'node', bail: 0 } })
