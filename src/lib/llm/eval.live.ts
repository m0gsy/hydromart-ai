import { it } from 'vitest';
import { prisma } from '@/lib/db';
import { askLlm, budgetLedger } from './call';
import { formatScores, GOLDEN_SET, runEval } from './eval';

// The owner's run of the golden set against real vendors (README, "LLM (AI-8)"): only through
// `npm run llm:eval` (vitest.eval.config.ts), never by `npm test` or CI. It spends real money,
// within LLM_EVAL_BUDGET_RUPIAH and, like every call, the database's monthly cap under the purpose
// `eval` (DATABASE_URL, a spend cap and no engaged kill switch), and prints aggregate numbers only.
it('scores every model in LLM_EVAL_MODELS on the golden set', async () => {
  const targets = (process.env.LLM_EVAL_MODELS ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const budget = process.env.LLM_EVAL_BUDGET_RUPIAH ?? '';
  if (targets.length === 0) throw new Error('set LLM_EVAL_MODELS to vendor:model, comma separated');
  if (!/^[1-9]\d{0,6}$/.test(budget)) throw new Error('set LLM_EVAL_BUDGET_RUPIAH to the most this run may spend, in whole rupiah');
  const run = budgetLedger(BigInt(budget) * 1_000_000n);
  const scores = await runEval(GOLDEN_SET, targets, (request, route) =>
    askLlm(prisma, request, { routes: async () => route, budget: run }),
  );
  // Straight to stdout: vitest keeps a passing test's console output to itself.
  process.stdout.write(`\n${formatScores(scores)}\n\n`);
}, 30 * 60_000);
