# QA round 2

The fixes of round 1, two code reviews and QA's new checks. Tested on a production build with a test sign-in and simulated Groq answers.

**Who tested.** A separate QA agent wrote the new checks (`80` to `90`) and started this round. It was stopped by a usage limit, so the last runs, and the correction of outdated checks, were done by the coordinator and not by the QA agent.

## What was found

- BUG-1 to BUG-23: checked again, all gone.
- New: BUG-24 to BUG-27 (`BUGS.md`), fixed and checked again.
- First review: R-1 to R-12 (2 high, 4 medium, 6 low). All fixed, each with a test where a test can show it. Decisions 70 to 79.
  - R-1 lists of a formula could use up the memory of the server; R-2 files over 3.4 MB failed on Vercel with a wrong message; R-3 an old session token brought back a removed member; R-4 the extension could publish a version nobody saw; R-5 a migration that blocks tables; R-6 a repeat after an error did an AI change twice; R-7 to R-12 smaller ones.
- Second review, of those fixes: 1 medium, 2 low. Fixed (Decision 82), except that a schedule saved with a file of 3 to 4 MB is refused from now on; that is in the deployment guide.

## Checks that were changed, and why

The app changed on purpose, so these checks were outdated. None was removed.

- Publishing and Undo from the extension must name the version (R-4): the scripts now do what the panel does.
- A picture over 4.3 MB is refused with 413 instead of 422 (R-2).
- The day on an invoice is written in the person's language and time zone (BUG-25).
- A removal is remembered for 30 days instead of one.
- Mistakes in QA's new scripts: the export is a link and not a button; the simulated AI answers "Simple: Input: hello"; old answers were put into the test database in a form the app never stores; "signed out" on the canvas shows as "no connection" on this test server only, because the production build asks browsers for https.

## Results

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

## Not tested

Real Clerk, Groq, Stripe, Resend, Trigger.dev, R2, Upstash and Vercel; Chrome on Windows and macOS; a real phone; the Chrome Web Store. The signed-in browser journeys in GitHub's CI are skipped, because they need a Clerk test user (`E2E_CLERK_USER_EMAIL`).
