/**
 * @jest-environment node
 *
 * Invoice extraction eval: runs the configured AI extractor over the labelled
 * samples in evals/invoices and reports accuracy per field. Calls the real
 * model, so it only runs when asked:
 *   RUN_AI_EVAL=1 ANTHROPIC_API_KEY=... npm run eval:extraction
 * Fails when overall field accuracy drops below EVAL_MIN_ACCURACY (default 0.9)
 * or any document is misclassified. Re-run after changing the prompt, schema
 * or model (INVOICE_AI_MODEL) and compare the table.
 */
jest.mock('server-only', () => ({}));

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getInvoiceExtractor } from '@/integrations/ai/invoice-extractor';
import { SCORED_FIELDS, scoreSample, summarise, type InvoiceLabel, type SampleScore } from '@/modules/invoices/eval-score';

const run = process.env.RUN_AI_EVAL === '1' ? describe : describe.skip;
const dir = path.join(__dirname);
const labels = JSON.parse(readFileSync(path.join(dir, 'labels.json'), 'utf8')) as Record<string, InvoiceLabel>;

run('invoice extraction eval', () => {
  jest.setTimeout(10 * 60_000);

  it('meets the accuracy bar on the labelled samples', async () => {
    const extractor = getInvoiceExtractor();
    const scores: SampleScore[] = [];
    const rows: string[] = [];
    for (const [file, label] of Object.entries(labels)) {
      const bytes = new Uint8Array(readFileSync(path.join(dir, 'samples', file)));
      const { data, model } = await extractor.extract({ bytes, mimeType: 'application/pdf' });
      const score = scoreSample(data, label);
      scores.push(score);
      const misses = Object.entries(score.fields).filter(([, ok]) => !ok).map(([name]) => name);
      rows.push(`${file.padEnd(30)} ${model.padEnd(20)} ${score.isInvoiceCorrect ? 'class ok ' : 'CLASS WRONG'} ${misses.length ? `missed: ${misses.join(', ')}` : 'all fields ok'}`);
    }
    const summary = summarise(scores);
    const table = SCORED_FIELDS.map((f) => `  ${f.padEnd(14)} ${(summary.fieldAccuracy[f] * 100).toFixed(0)}%`).join('\n');
    console.log(`\n${rows.join('\n')}\n\nField accuracy:\n${table}\n  overall        ${(summary.overall * 100).toFixed(1)}%\n  classification ${(summary.classification * 100).toFixed(0)}%\n`);

    expect(summary.classification).toBe(1);
    expect(summary.overall).toBeGreaterThanOrEqual(Number(process.env.EVAL_MIN_ACCURACY ?? 0.9));
  });
});
