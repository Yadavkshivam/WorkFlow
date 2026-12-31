# QA round 1

Verdict: **not approved**. 23 defects: 0 Critical, 1 High, 8 Medium, 14 Low, all in [BUGS.md](../../BUGS.md).

- Date: 31 December 2026. Commit tested: `3077a02` (`feature/chrome-extension-v2`).
- Environment: Linux, Node 22.24, Postgres 16, Chrome 159 (headed on a virtual 1280x800 screen, and headless). Production build of the app on localhost:3300; the dev server only for uploading invoices.
- Simulated: Clerk (a test sign-in with roles in a cookie) and Groq (`/home/claude/qa/fake-groq.mjs`, extended with an answer for invoices). Everything else is the real code.

## Commands, clean clone with a real `npm ci`

| Command | Result |
| --- | --- |
| `npm ci --legacy-peer-deps` | ok, 19 s |
| `npx tsc --noEmit` | ok, 0 errors |
| `npm run lint` | ok, 0 problems |
| `npx jest --coverage --runInBand` with Postgres | run 1: 684 passed, **1 failed**, 1 skipped. Run 2: 685 passed, 0 failed, 1 skipped (55 of 56 suites). Lines 60.9 %, branches 81.84 %, functions 81.25 % |
| `npm run build` | ok, 77 s |
| `npm run test:extension` | 115 passed, 2.1 min |
| `npm run extension:zip -- https://app.nextflow-tools.in` | ok, 24 files. Placeholder, http and incomplete addresses are refused |
| `npm audit --omit=dev` | **exit 1**, 5 moderate, one advisory (BUG-22) |
| gitleaks 8.30.1, whole history | 58 commits, no leaks |

The failure in run 1 was `BillingPanel.test.tsx`, "offers an upgrade button": the button was still disabled right after the error text. A browser run was using the processor at the time. It could not be repeated in 35 runs of that file, 27 of them under load, so it is not in BUGS.md. The test checks the button without waiting for it, and may fail in CI now and then.

## Browser suite

`/home/claude/qa/suite/run.sh`: one line per check with its criterion, exit code 1 on any failure, 13 minutes. `SETUP=1` builds a clean copy first, `INVOICES=1` adds the invoice checks on a dev server. All lines: [logs/suite-round-1.txt](logs/suite-round-1.txt).

| File | What | Result |
| --- | --- | --- |
| 10-website | Create, forms, canvas with Calculate, review, records, tests, schedule, sizes, 404s | 18 of 18 |
| 20-server | connecting, roles, keys, runs, public pages, by direct request | 48 of 49; the failure became BUG-23, 49 of 49 after it moved to 60 |
| 25-attack | website actions sent again as Viewer, other team, Operator and signed out; private addresses in HTTP steps; script in results; forged files | 26 of 26 |
| 30-calculate | 98 formulas and ways to write a number, through the server | 98 of 98 |
| 40-, 45-extension | the extension against the real server, failures of AI and network, 320 px, dark, keyboard, 60 tools, huge text, the zip as built | 49 of 49 |
| 46-outage | the server stops and comes back | 3 of 3 |
| 50-, 55-native | real mouse, right-click menu, side panel, Chrome's questions; the folder and the zip | 22 + 22 + 2, all passed |
| 60-regress | one check for each browser defect | fail, as they should while the bugs are open |
| 70-invoices | upload, duplicates, purchase order, two approvals at once, export | 9 of 9, four times in a row |

The result for each criterion is in [PROGRESS.md](../../PROGRESS.md): 47 pass (some with an open bug next to them), 3 fail (0.8, 0.12, 7.5), 8.5 is not testable here. Criteria 0.6 and 0.10 pass only through the project's own integration tests.

Looked at by hand as well: all signed-in pages at 360x740, 768x1024, 1366x768 and 1920x1080, console errors and the server log. Unhandled errors in the log belong to BUG-7, BUG-9, BUG-16, BUG-17 and BUG-23; the others came from the hostile requests, which were refused.

## Not tested

- The real Groq models, real Clerk sign-in, organizations and the webhook that reports leavers (tested by removing the member in the database), Stripe, e-mail, Trigger.dev, R2 storage, Sentry.
- CI on GitHub (8.5), and submitting to the Chrome Web Store (8.6).
- The zip without the repository's key can't connect to the test server, which knows only that id; it was refused with a clear page. For the native run the key was put back into the unpacked zip.
- Windows, macOS and other browsers; a real phone (only its screen size).
- Google Docs, Gmail and other real websites. Slate, Lexical, Draft.js, ProseMirror and Quill were not tried again.
- Two known limits, not logged: inserting an answer of thousands of lines is slow in Chrome itself (17 s for 4,000 lines on an empty page), and the legal pages still have placeholders that the owner has to fill in before launch.
