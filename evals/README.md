# AI evals

`invoices/`: 8 synthetic documents (6 invoices in US, EU, UK, Indian and
Canadian formats, one memo and one quote that must be rejected), labelled in
`labels.json`. Regenerate with `python3 -I evals/invoices/generate.py`.

```bash
RUN_AI_EVAL=1 ANTHROPIC_API_KEY=... npm run eval:extraction
```

Prints a per-document line and accuracy per field; fails if any document is
misclassified or overall accuracy is under `EVAL_MIN_ACCURACY` (0.9). Scoring
lives in `src/modules/invoices/eval-score.ts` and normalises values the same
way the app stores them. In GitHub: Actions → *AI extraction eval* → Run.

Add a real (anonymised) invoice that the model got wrong as a new sample
before fixing the prompt, so the fix is measured.
