/**
 * Public API of the published package (`@<owner>/aqf`): what a project's `qa.config.ts` may import.
 * The `qa` command itself is `main.ts`.
 */
export { defineQaConfig, qaConfigSchema } from '@aqf/core'
export type { QaConfig, QaConfigInput } from '@aqf/core'
