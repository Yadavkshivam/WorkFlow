# Progress: Chrome extension v2 (phases 1-8)

Branch `feature/chrome-extension-v2`, started 31 December 2026. Goal: describe a repeated
problem once, then solve it on any web page without switching tabs. Everything stays generic:
no tool is built for one use only.

Status values: Not started / Built / QA passed. Evidence is listed in `docs/qa/`.
**Round 2: every criterion that failed in round 1 was fixed and checked again, and all bugs named below as open are fixed. See `docs/qa/round-2.md`.** QA results of round 1 (commit 3077a02) are under each criterion; details in `docs/qa/round-1.md`, defects in `BUGS.md`.

## Phase 1. Side panel that never loses a run — Built
- 1.1 Clicking the toolbar icon opens the side panel. It stays open while the user moves between tabs and pages.
  - QA round 1: Pass. Real click on the icon, pages, tabs and a second window (native).
- 1.2 Closing and reopening the panel, or restarting the browser, shows a run that is still going and then its result.
  - QA round 1: Pass. Panel closed with its X (native), browser restarted, both in the middle of a run.
- 1.3 The last 20 results are listed with tool, time and status, and can be reopened and cleared.
  - QA round 1: Pass. The limit of 20 and Clear only through the project's own tests.
- 1.4 One press of Run can never start two runs: double click, lost connection, retry and reopening all lead to one run on the server (Idempotency-Key). The run gets the id of the claim on that key, so a repeat after a server crash finds it too (`chrome.integration.test.ts`).
  - QA round 1: Pass. Double click, server down while pressing Run, 10 equal requests at once: always one run.
- 1.5 A lost connection while waiting keeps waiting and recovers. Clear messages for: no network, wrong address, key revoked, tool unpublished, limit reached, run failed, waiting for approval.
  - QA round 1: Pass. Also AI limit, 500 and bad answers, plan limit, server stopped and started in the middle of a run.
- 1.6 The panel works from 320 px wide, by keyboard, and in light and dark mode.
  - QA round 1: Pass. 320 px, light and dark, axe, keyboard only.

Covered by (`npm run test:extension`, `e2e-extension/panel.spec.ts`, real Chromium): 1.1 a real click on the icon opens the real side panel, which stays the same over navigation and other tabs. 1.2 close and reopen mid-run, before the start is confirmed, takeover by a second panel, and a browser restart mid-run. 1.3 21 runs, reopen, delete, clear. 1.4 double click, two clicks in one instant, start answer lost, panel closed mid-start, two panels, too old to repeat. 1.5 one test per message, server gone and back, offline and online. 1.6 axe on every screen at 320 px in light and dark, and a keyboard-only run.

## Phase 2. Right-click on selected text — Built
- 2.1 Selecting text and right-clicking shows "NextFlow" with the user's tools that take text. Choosing one opens the panel with that tool and the exact selected text, including line breaks, filled in.
  - QA round 1: Pass (native right-click). BUG-23 is open for a text cut in the middle of an emoji.
- 2.2 The menu follows the published tools: new, renamed and unpublished tools are right after the list loads. Many tools stay usable.
  - QA round 1: Pass. 25 tools natively, 60 in the panel, odd names, renamed, unpublished.
- 2.3 Works in normal pages, text boxes, editable areas and iframes. When not connected it leads to Connect. On pages Chrome protects there is a clear message.
  - QA round 1: Pass (native): page, text box, editable area, frames of the same and another website, protected page, not connected.
- 2.4 If the panel already shows another tool or a half-filled form, nothing the user typed is lost without warning.
  - QA round 1: Pass (native).
- 2.5 Pages are read only after a user action. No content script runs on all pages.
  - QA round 1: Pass. Checked in the manifest of the folder and of the zip.

Covered by `e2e-extension/menu.spec.ts`: 2.1 exact text from a page, text box and editable area. 2.2 menu contents for new, renamed, unpublished, 45 tools, odd names, 12 changes at once with no duplicate-id error, key refused, not connected. 2.3 frames of the same and of another website, protected pages, Connect. 2.4 asks before replacing typed text; other half-filled forms are kept and that is said. 2.5 the shipped manifest has no host permissions and no content scripts; the real activeTab limits are tested in the real side panel. The menu itself is drawn by the operating system: see the native run under phase 3.

## Phase 3. Insert the answer back — Built
- 3.1 Insert replaces the selected text, or puts the answer at the cursor, in the box the user was in: input, textarea, contenteditable, and React-controlled fields. The page's own undo works where the browser allows it.
  - QA round 1: Pass (native, Ctrl+Z included). React and rich editors only through the project's own tests.
- 3.2 It never submits, sends or presses Enter. HTML in an answer is inserted as text.
  - QA round 1: Pass.
- 3.3 When there is no box, the box is read-only, the page changed or access is missing, the user is told and can still Copy.
  - QA round 1: Pass.
- 3.4 For answers with several fields, the user can copy or insert each one.
  - QA round 1: Pass. BUG-8 is open: the order of the fields is wrong.

Covered by `e2e-extension/insert.spec.ts`: 3.1 input, textarea, editable area, a real React 19 page, frames of the same and of another website, at the cursor, box that lost the focus, undo with Ctrl+Z. 3.2 no submit and no key events, HTML stays text. 3.3 no box, read-only, too long, password, date and number boxes, a page that puts the old value back or blocks pasting, text changed, box removed, page reloaded, other tab, protected page, access taken away. 3.4 Copy and Insert for each field.

Native run (31 December 2026; the shipped extension in headed Chrome 159, production build of the app, simulated Groq, real mouse clicks): build and publish a tool, create a key, press Allow in Chrome's own question, right-click the selected text > NextFlow > tool, Run, Insert, Ctrl+Z; then the same in a frame of another website, allowing access when asked. Everything worked.

## Phase 4. One-click Connect — Built
- 4.1 Connect opens the website; a signed-in user sees which workspace and account will be connected and presses once. Signed-out users sign in first and come back. No key is copied by hand.
  - QA round 1: Pass. BUG-7 is open: someone above the member limit gets a crash page.
- 4.2 Secure: one-time code, short expiry, PKCE, state check, only allowed extension ids, only the hash stored, code never usable twice, no open redirect, cannot be framed.
  - QA round 1: Pass. Eleven tampered requests, ten swaps at once, old, used and wrong codes, framing, guessing.
- 4.3 The connection belongs to that person. It stops working when they leave the workspace or lose the right to run tools, and it can run every published tool they could run on the website.
  - QA round 1: Pass for connections. For roles on the website BUG-16, BUG-17 and BUG-18 are open. A real Clerk webhook could not be tested.
- 4.4 Disconnect in the extension and revoke in the workspace settings both work. Connections are listed by person and can be told apart from API keys.
  - QA round 1: Pass.
- 4.5 The old way (address and pasted key) still works for existing users.
  - QA round 1: Pass.

Covered by `src/__tests__/chrome.integration.test.ts` (real Postgres) and `e2e-extension/connect.spec.ts` (Chrome's real sign-in window against the stand-in server). 4.1 connect from the panel and the settings, address typed once or never, going on after the panel is closed. 4.2 code used by three requests at once, wrong secret, expiry, only the latest code, foreign ids and nine wrong requests, forged state, hash only, rate limit; no framing and same-origin Referer in `next.config.ts`. 4.3 runs as the person, lost and regained role, leaving the team (also in the middle of connecting), deleted account and workspace, other workspace, more than 10 browsers. 4.4 Disconnect online and offline, own list and Admin list, apart from API keys. 4.5 the earlier tests with a pasted key are unchanged and pass.

## Phase 5. Photos — Built
- 5.1 Right-clicking a picture shows the tools that take a picture and opens the panel with it attached and previewed.
  - QA round 1: Pass (native).
- 5.2 Pasting a screenshot and dropping a picture into the panel fill the picture field.
  - QA round 1: Pass (native: Ctrl+V and dragging a picture from the page).
- 5.3 Big photos are made smaller in the browser, turned upright, and stay under the server limit.
  - QA round 1: Pass. Extension and website.
- 5.4 Pictures the page may not share lead to one permission request for that site, or a clear message. Unsupported types are refused with a clear message.
  - QA round 1: Pass (native: the question answered with No and with Yes).

Covered by `e2e-extension/picture.spec.ts` and `menu.spec.ts`. 5.1 pictures of the same and another website, in frames, `data:` and `blob:` addresses (also thrown away by the page), choosing the tool later, never replacing a picture the person added without asking. 5.2 a real Ctrl+V, dropping on a field, elsewhere and as an address only, several files. 5.3 a 12-megapixel photo lying on its side with GPS data, a 27 MB noise picture, transparent PNG, WebP, GIF, AVIF, wrong names; the website's forms use the same code (`AppForm.test.tsx`). 5.4 the shipped extension asks for the one website only when needed; refused permission, missing picture, SVG, HEIC, broken files; a refused file is never left out silently.

## Phase 6. Create and improve inside the panel — Built
- 6.1 In the panel a user can describe a problem, see what the tool does, try it, change it in words, undo, name it and publish, and then use it at once in the list and right-click menu.
  - QA round 1: Pass in the panel. For Create on the website BUG-1, BUG-5 and BUG-6 are open.
- 6.2 Improve works on an existing tool. The question about forms people already use is asked here too.
  - QA round 1: Pass.
- 6.3 Same permissions as the website: no viewer access, no access to other workspaces. Old API keys cannot create or change tools.
  - QA round 1: Pass. BUG-18 is open: a Viewer sees the same keys on the website.
- 6.4 Closing the panel in the middle keeps the draft. Slow and failed AI answers are handled.
  - QA round 1: Pass.

Covered by `e2e-extension/create.spec.ts` (the panel) and `src/__tests__/chrome-builder.integration.test.ts` (the server, real Postgres). 6.1 the whole way from words to using the published tool in the list and the right-click menu; text and pictures from a page in the practice form. 6.2 Improve from the form and from a result, the question about changed forms, icon, layout and description kept. 6.3 API key, no key, other workspace, Viewer and someone who left are refused for every action; secrets of HTTP steps never leave the server. 6.4 the panel closed or the browser restarted while the AI works, a lost answer, a crashed server, two panels, double clicks (always one AI request and one draft), AI errors, plan limit, server errors, typed words, name and last try kept.

Native run of phases 4-6 (31 December 2026; the shipped extension in headed Chrome 159, production build of the app, simulated Groq and test sign-in, real mouse clicks): Connect from the right-click menu, Allow in Chrome's own question, sign in, Connect on the website; describe a tool, paste a picture with a real Ctrl+V, try, change, undo, publish; right-click a picture of the page, Run, Insert; a picture of another website with Chrome's question for it; Improve; Disconnect. Everything worked. On the website, a 7.8 MB photo went through the form as 1600 pixels.

## Phase 7. Exact calculation step — Built
- 7.1 A general Calculate step does arithmetic in code with exact decimals: + - * / %, brackets, comparisons, sum, count, average, min, max, round, abs, if, and only the positive or negative values of a list.
  - QA round 1: Pass.
- 7.2 It reads values as people write them ("+40", "-60", "₹1,200.50", "(500)") and never guesses: something that isn't a number gives an error that names it. Division by zero and unknown names give clear errors.
  - QA round 1: Pass.
- 7.3 No code can be run through a formula, and very long or deep formulas are refused.
  - QA round 1: Pass.
- 7.4 The AI builder uses it whenever numbers are added or compared; the AI only reads the numbers. The result shows the numbers read and the total. "+40 -60" gives exactly -20, and 0.1 + 0.2 gives 0.3.
  - QA round 1: Pass with the simulated AI (+40 -60 gives -20). Not testable here: whether the real Groq models follow the rules (no key).
- 7.5 It can be added, edited and run on the canvas, is described in plain words on the Create screen, and works in published apps.
  - QA round 1: Fail (BUG-1, BUG-2, BUG-3, BUG-4, BUG-10, BUG-11, BUG-13, BUG-14, BUG-15, BUG-19, BUG-20): the step itself can be added, connected, run and published; canvas and published tools have these problems around it.

Covered by `src/lib/calculate/__tests__/calculate.test.ts` (200 tests): 7.1 every operator and function, 3,000 random formulas and 500 random lists against decimal.js. 7.2 45 ways to write a number, 45 texts that are refused, currencies that don't mix, division by zero, unknown names. 7.3 prototype and code attacks, very long, deep, large and slow inputs. `calculate-node.test.ts` (the engine): photo to -20, conditions on a total, review, retry, export and import, what stops publishing. 7.4 `builder.integration.test.ts` (describe, practise, publish, run: -20), `assistant.test.ts` (the AI's plan there and back), `groq.test.ts` (the request still leaves room for a full answer within 8,000 tokens: about 3,100 used, 2,600 before). 7.5 `CalculateNode.test.tsx`. Whether the real Groq models follow the new rules is not tested: no key here. `npm run check:ai` shows it for a photo.

## Phase 8. Ready for the Chrome Web Store — Built
- 8.1 `npm run extension:zip` makes a store-ready zip for the chosen website address, with only the needed files, and fails on a wrong address.
  - QA round 1: Pass. The zip passed the same 22 native checks as the folder.
- 8.2 Only needed permissions, each explained. No remote code. No key or test address in the zip.
  - QA round 1: Pass.
- 8.3 `docs/CHROME_WEB_STORE.md`: listing text, single purpose, permission reasons, data-use answers, exact upload steps. Screenshots (1280x800) and icons are in the repo.
  - QA round 1: Pass. Texts are there, four pictures of 1280x800.
- 8.4 The privacy page covers what the extension reads, sends and stores.
  - QA round 1: Pass for the extension part. The company name, address and date on the page are still placeholders for the owner.
- 8.5 Extension tests run in CI in a real browser.
  - QA round 1: Not testable here: CI has not run on GitHub. The same command passed here, 115 of 115.
- 8.6 Submitting needs the owner's developer account ($5): documented, not done.
  - QA round 1: Pass (documented). Submitting itself: not testable here.

Covered by: 8.1 and 8.2 `extension-package.test.ts` (addresses, exact file list, permissions, ten ways to spoil a package) and `e2e-extension/package.spec.ts` (the package in Chromium: connects and runs a tool without asking for an address or access). 8.3 texts, permissions and picture sizes are compared with the manifest in the same test; pictures come from the packaged extension in headed Chrome 159. 8.4 `/privacy#chrome`, plus a short notice on the connect screens. 8.5 job `chrome-extension` in `ci.yml`; it has not run on GitHub yet, and its Chromium (158) could not be downloaded here, so the tests ran on 159. 8.6 `docs/CHROME_WEB_STORE.md`.

Native run of phases 7 and 8 (31 December 2026; headed Chrome 159, production build, simulated Groq and test sign-in, real right-clicks): the packaged extension connects, makes two tools, rewrites selected text and inserts it, and turns a photo with +40 and -60 into -20. The scripted run of phases 4-6 was repeated and passed; after Disconnect Chrome reported no access to any website. On the canvas: the template "Add up a photo" gives -20; a second Calculate added, connected by dragging, corrected after its hint, and run; an error shown on the step.

## Phase 0. Problems known before this work — Built
The result must be deployable with no known open bugs, so these are fixed too:
- 0.1 Secret scan fails on the placeholder keys in `.github/workflows/ci.yml`. **Fixed**: `.gitleaks.toml` allows four exact values (two placeholders in CI, one made-up value in a test, the public key in `manifest.json`). Checked with gitleaks 8.30.1 (CI has 8.24.3, which could not be downloaded here): 4 findings before, none after, on the commits of the pull request and on the whole history; a made-up Stripe key is still found.
  - QA round 1: Pass. gitleaks 8.30.1: 58 commits, no leaks.
- 0.2 `next start --hostname 127.0.0.1` hangs; used by CI and the Playwright config. **Fixed**: they use `localhost`. Next.js writes 127.0.0.1 in a request as localhost, so the middleware's answer looked like another website and the server called itself in a circle. Seen here with the real build: no answer in 6 s before, 200 at once after. `project-config.test.ts` keeps it out; a warning is in the deployment guide.
  - QA round 1: Pass.
- 0.3 The run API returns a `statusUrl` with the server's bind address instead of `APP_URL`. **Fixed**: `src/lib/app-url.ts` (APP_URL, else the forwarded host), also used for the lead form links. `app-url.test.ts`, `apps.integration.test.ts`.
  - QA round 1: Pass, also with a forged forwarded host.
- 0.4 Operators see a "Not a duplicate" button that only Admins can use. **Fixed**: they see "Confirm duplicate" and who can clear it. `DuplicateDecision.test.tsx`.
  - QA round 1: Pass. Operator and Admin in the browser.
- 0.5 Two invoices approved at the same moment can together exceed a purchase order. **Fixed**: the checks run inside the approval with the order locked. `approvals-export.integration.test.ts` approves four at once, three times; on the old code more went through than fit.
  - QA round 1: Pass. Two people approved 600 + 600 of a 1,000 order at the same moment; one went through.
- 0.6 A single step that takes more than 15 minutes is marked as failed while it is running. **Fixed**: a running step says every minute that it is alive; when the process dies or a step hangs for 2 hours, the run is failed as before. `reliability.integration.test.ts`.
  - QA round 1: Pass, only through `reliability.integration.test.ts` (no step of 15 minutes was waited for).
- 0.7 The workflow keeps its first name after the tool is published under another name. **Fixed**: see decision 45. `builder.integration.test.ts`.
  - QA round 1: Pass.
- 0.8 `minimatch` advisory (moderate) in production dependencies. **Fixed** within the allowed versions; `npm audit --omit=dev` finds nothing.
  - QA round 1: Fail (BUG-22). The `minimatch` advisory is gone; a new one for `glob` came.
- 0.9 The homepage and page titles describe only invoices and leads, not building your own tools. **Fixed**: homepage, docs, pricing and README lead with building your own tools and using them in Chrome; invoices and leads are the included modules. Titles, descriptions, link preview picture, canonical addresses, `sitemap.xml`, `robots.txt`, `llms.txt`, structured data without ratings; signed-in areas are marked noindex. `seo.test.ts`, `security-config.test.ts`.
  - QA round 1: Pass.
- 0.10 When the server died after saving an AI change to a draft, repeating the request from the extension applied it again. **Fixed**: the request is kept with the draft (`Workflow.lastChange`, new migration). `chrome-builder.integration.test.ts`.
  - QA round 1: Pass, only through `chrome-builder.integration.test.ts`.
- 0.11 Access to websites that was allowed for a picture or a frame stayed after Disconnect. **Fixed**: Disconnect gives it back. `connect.spec.ts`.
  - QA round 1: Pass (native).
- 0.12 Changes made on the canvas in the last second before Run, or before leaving it, were never saved. Found while running Calculate there. **Fixed**: they are saved at once. `useAutosave.test.ts`.
  - QA round 1: Fail (BUG-12, BUG-19). Run and links inside the app save; reload, closing the tab and a lost connection do not.
