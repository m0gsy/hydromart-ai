import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The golden set against real LLM vendors (npm run llm:eval; README, "LLM (AI-8)"). Its own
// config so that `npm test` and CI can never reach a vendor or spend money.
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'node',
    include: ['src/lib/llm/eval.live.ts'],
  },
});
