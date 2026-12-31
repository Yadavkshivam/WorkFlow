# Morning report, 31 December 2026

## Status: READY TO DEPLOY, then smoke test before inviting users

The code is finished and no known bug is open. A last round of browser checks was still running when this was written (see Tests).

- **Pull request:** https://github.com/Yadavkshivam/WorkFlow/pull/17 into `development`. It replaces #16.
- **Video:** `docs/video/nextflow-phases.mp4` (3:42). Recorded with a test sign-in and simulated AI answers, shortly before the last small fixes.

## What is not proven yet

All tests used a **test sign-in and simulated AI answers**. Real Clerk, Groq, Vercel, Neon, Upstash, R2 and Stripe were never reached from here. So deploy, then do the smoke test (step 6) **before you invite anyone**.

## Phases

| Phase | Status | Times in the video |
| --- | --- | --- |
| 1 Side panel that never loses a result | Done | 0:48 |
| 2 Right-click on selected text | Done | 1:18 |
| 3 Insert the answer, undo | Done | 1:41 |
| 4 One-click Connect | Done | 0:29 |
| 5 Photos | Done. Whether real Groq reads handwriting well: not tested | 2:29 |
| 6 Create and improve in the panel | Done | 1:55 |
| 7 Exact calculation | Done | 2:48 |
| 8 Chrome Web Store package | Package ready. Uploading needs your account | 3:37 |

## Tests on the final code

On commit 8c7cb40, from a clean install:

| Check | Result |
| --- | --- |
| Build, types, lint, `npm audit` (production) | Pass, 0 vulnerabilities |
| Automated tests | 774 passed, 1 skipped (needs a real AI key) |
| Chrome extension tests | 117 passed |
| GitHub: build and tests, extension, Docker image, secret scan | All green, including `prisma migrate deploy` on an empty database |
| Real browser: website, server, attacks, calculation, extension, outages | 243 passed, 0 failed (one outdated check was corrected and its file run again) |
| One check per old bug | 22 passed, 0 failed |
| Real Chrome with side panel and right-click, folder and store zip | 46 passed, 0 failed |

**Not finished on this commit when this was written:** canvas, roles, phone, times, old data, invoices. On builds from earlier the same day they passed: canvas 25, roles 14, phone 12, times and texts 15, invoices 9. Old data: 13 of 14; the last one was a mistake in the check and had not been run again.

## Bugs

- 27 found by QA, 27 fixed and checked again, 0 known open (`BUGS.md`).
- Two code reviews: 15 findings, all fixed or written in the deployment guide (`docs/qa/round-2.md`).
- The last QA runs were done by the coordinator, because a usage limit stopped the separate QA agent.

## Needs you

1. **Groq key**, then `npm run check:ai`. The free plan allows only a few requests per minute: fine for trying, too small for many users.
2. **Clerk production keys**, and a webhook with its secret.
3. **Neon, Upstash and Cloudflare R2** (free plans exist).
4. **Chrome Web Store account** (a small one-time fee) to publish the extension. Until then it can be loaded from a file.
5. **Legal pages:** company name and address are placeholders, and a lawyer should read them.
6. **Stripe** only if you want to charge. New accounts in India are by invitation.

## Deployment steps

1. Merge PR #17 into `development`, then `development` into the branch you deploy.
2. **Back up the database** (Neon: create a branch).
3. Set the variables below in Vercel (Production). Then `vercel env pull .env.production.local && npm run check:env`.
4. **Migrations before the new code:** `DATABASE_URL="<direct neon url>" npx prisma migrate deploy`.
   - An old database made with `db push`: once before that, `npx prisma migrate resolve --applied 0_init`.
   - `20261231040000_answers_keep_their_order` locks three tables while it runs: do it at a quiet hour.
5. Deploy. Then set the GitHub variable `APP_URL` and the secret `CRON_SECRET` for schedules, and redeploy the Trigger.dev tasks if you use them.
6. **Smoke test:** open `/api/health?deep=1`; sign up; press Create, make a tool that adds up a photo, try a photo with +40 and -60 (the answer is -20); publish it; connect Chrome and run it.
7. Extension: `npm run extension:zip -- https://<your domain>`, then `docs/CHROME_WEB_STORE.md`. Put its id in `CHROME_EXTENSION_IDS` and deploy again **before** you submit it. Don't use an older zip: it can't publish.

Details: `docs/DEPLOYMENT.md`.

## Environment variables

**Required:** `DATABASE_URL`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `APP_URL`, `APP_ENCRYPTION_KEY` (`openssl rand -base64 32`, never change it), `CRON_SECRET`, `GROQ_API_KEY`, `AI_PROVIDER=groq`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`

**For the extension and teams:** `CHROME_EXTENSION_IDS`, `CLERK_WEBHOOK_SIGNING_SECRET`, `NEXT_PUBLIC_CLERK_ORGANIZATIONS_ENABLED`

**Optional:** Stripe, `RESEND_API_KEY` and `EMAIL_FROM`, `TRIGGER_PROJECT_REF` and `TRIGGER_SECRET_KEY`, Sentry, `NEXT_PUBLIC_LEGAL_*`, `NEXT_PUBLIC_CHROME_STORE_URL`

## Decisions

82 are in `DECISIONS.md`. The ones to know: Groq is the default AI; a file can be 3 MB; people connect Chrome with one click instead of a key; calculations are done by code, never by the AI.
