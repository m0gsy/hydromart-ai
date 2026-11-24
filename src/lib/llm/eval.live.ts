import { it } from 'vitest';
import { formatScores, GOLDEN_SET, runEval } from './eval';

// The owner's run of the golden set against real vendors (README, "LLM (AI-8)"): only through
// `npm run llm:eval` (vitest.eval.config.ts), never by `npm test` or CI. It spends real money,
// within LLM_EVAL_BUDGET_RUPIAH, and prints aggregate numbers only.
it('scores every model in LLM_EVAL_MODELS on the golden set', async () => {
  const targets = (process.env.LLM_EVAL_MODELS ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const budget = process.env.LLM_EVAL_BUDGET_RUPIAH ?? '';
  if (targets.length === 0) throw new Error('set LLM_EVAL_MODELS to vendor:model, comma separated');
  if (!/^[1-9]\d{0,6}$/.test(budget)) throw new Error('set LLM_EVAL_BUDGET_RUPIAH to the most this run may spend, in whole rupiah');
  const scores = await runEval(GOLDEN_SET, targets, { budgetMicroIdr: BigInt(budget) * 1_000_000n });
  // Straight to stdout: vitest keeps a passing test's console output to itself.
  process.stdout.write(`\n${formatScores(scores)}\n\n`);
}, 30 * 60_000);
