# Bugs

QA adds entries. Severity: Critical / High / Medium / Low. Status: Open / Fixed (commit) / Verified / Not a bug (reason).

| ID | Severity | Phase | Title | Status |
| --- | --- | --- | --- | --- |
| BUG-1 | High | 0.9, 6.1, 7.5 (website) | On a phone the signed-in website is unusable: the menu takes 256 of 360 pixels | Verified (fixed in 1f38fbe) |
| BUG-2 | Medium | 7.5 (published apps) | One lost request while a tool runs: the page shows "Running" for ever | Verified (fixed in 3fcafb0) |
| BUG-3 | Low | 7.5 (published apps) | After a reload during a run, the history of the tool stays on "Running" | Verified (fixed in 3fcafb0) |
| BUG-4 | Low | 7.5 (published apps) | "Retry from the failed step" without a connection hangs for ever | Verified (fixed in 3fcafb0) |
| BUG-5 | Medium | 6.1 (website Create) | Undo on the website wipes out a newer change made in another tab, without a warning | Verified (fixed in 9d175ad) |
| BUG-6 | Low | 6.1 (website Create) | A draft that is opened again has lost its explanation, and is published without a description | Verified (fixed in 9d175ad) |
| BUG-7 | Medium | 4.1 and general (teams) | A team member above the plan's limit gets a crash page everywhere, without the reason | Verified (fixed in e535559) |
| BUG-8 | Low | 3.4, 7.4 | The fields of an answer are shown in the order of the length of their names, not as designed | Verified (fixed in 6c24af1) |
| BUG-9 | Low | 1.4, 6.1 (public addresses) | A NUL character in a text gives "500 Internal server error" instead of a clear refusal | Verified (fixed in 7c5f527) |
| BUG-10 | Medium | 7.5 (schedules of published apps) | Saving a schedule with a required value missing says nothing, turns it off and throws away what was typed | Verified (fixed in 0f7aca9) |
| BUG-11 | Medium | 7.5 (canvas), 6.1 | Two people (or tabs) on one canvas silently overwrite each other | Verified (fixed in 9d175ad) |
| BUG-12 | Low | 0.12 | A canvas change is still lost when the page is reloaded or the tab is closed right after it | Verified (fixed in 9d175ad) |
| BUG-13 | Low | 7.5 (canvas) | The canvas opens at 200% on the first step instead of showing the whole workflow | Verified (fixed in a2f1ab3) |
| BUG-14 | Low | 7.5 (canvas) | Times in the canvas history are in UTC without saying so | Verified (fixed in e50d2f8) |
| BUG-15 | Low | 7.5 (human review) | Approve or Reject without a connection does nothing and says nothing | Verified (fixed in 3fcafb0) |
| BUG-16 | Low | 4.3 (roles) | "Usage" opens as a crash page for everyone who is not an Admin | Verified (fixed in e535559) |
| BUG-17 | Medium | 4.3 (roles) | A Viewer gets the whole canvas editor; everything they change is lost without a word | Verified (fixed in a5642d1) |
| BUG-18 | Medium | 4.3, 6.3 (security) | A Viewer can read the keys of other services in HTTP steps | Verified (fixed in a5642d1) |
| BUG-19 | Medium | 0.12, 7.5 (canvas) | Canvas changes made without a connection are never saved, and nobody is told | Verified (fixed in 9d175ad) |
| BUG-20 | Low | 7.5 (canvas) | One lost request or a reload during a run on the canvas: it stays on "Running" for ever | Verified (fixed in 9d175ad) |
| BUG-21 | Low | General (data export) | The data export says "Secrets are left out" but holds the keys of HTTP steps | Verified (fixed in a5642d1) |
| BUG-22 | Low | 0.8 | `npm audit --omit=dev` finds 5 moderate problems again (one new advisory for `glob`) | Verified (fixed in f86209f) |
| BUG-23 | Low | 2.1, 6.1, 7.5 | A text that is cut in the middle of an emoji can't be run: "NextFlow is having a problem" | Verified (fixed in dacbd3c) |
| BUG-24 | Medium | 0.5 (website) | A filter in an address given twice, unknown or with a NUL gives a crash page (invoices, leads, create) | Verified (fixed in 96d1ca3) |
| BUG-25 | Low | 0.9 (invoices) | Invoice pages show UTC days, and an internal id instead of the name of who approved | Verified (fixed in 96d1ca3) |
| BUG-26 | Low | 0.9 (phone) | Number boxes of an invoice are 31 px wide on a phone; the leads board scrolls sideways with long names | Verified (fixed in 96d1ca3, 8a6e0df) |
| BUG-27 | Low | 0.9 (phone) | On a phone held sideways the Publish button of the canvas cannot be reached | Verified (fixed in 96d1ca3) |

## BUG-1. On a phone the signed-in website is unusable: the menu takes 256 of 360 pixels

Severity: High. Phase: 0.9, 6.1, 7.5 (website). Found: QA round 1, commit 3077a02.

Steps:
1. Sign in and open Create, a published tool or Settings in a window of 360x740 (or any phone).
2. Look at the page and try to describe a problem or fill in a form.

Expected: the content uses the width of the phone, and the menu can be closed or is on top.
Actual: the menu is always 256 px wide, so the content gets 104 px. Headings are cut off, the box to describe a problem is about 20 px wide, forms and buttons are cut off, and there is no way to hide the menu. The product tells people to take a photo of their notes, which they do on a phone. At 768 px the content still has only 512 px; Purchase orders and Activity then scroll sideways.

Evidence: `docs/qa/evidence/bug-1-phone-360.jpg`; `main` is 104 px wide on all 14 signed-in pages. Cause: `w-64 shrink-0` in `WorkspaceSidebar.tsx`, with nothing for small screens. Suite: `60-regress.mjs` BUG-1.

## BUG-2. One lost request while a tool runs: the page shows "Running" for ever

Severity: Medium. Phase: 7.5 (published apps). Found: QA round 1, commit 3077a02.

Steps:
1. Open a published tool on the website, fill it in and press Run (a run of about 15 s: `TRIGGER_SLOW`).
2. While it runs, lose the connection for 2 seconds (phone in a lift, Wi-Fi switch), then get it back.
3. Wait.

Expected: the page keeps asking and shows the result, as the Create screen and the extension do.
Actual: after one failed request the page never asks again. Result and history say "Running" for ever, while the run is `success` in the database. There is no message. Only reloading, or pressing the row in the history, shows the result.

Evidence: suite `60-regress.mjs` BUG-2, 2 of 2 runs. Cause: `catch { setPollId(null) }` in `AppRunner.tsx`.

## BUG-3. After a reload during a run, the history of the tool stays on "Running"

Severity: Low. Phase: 7.5 (published apps). Found: QA round 1, commit 3077a02.

Steps:
1. Start a run of about 15 s on a published tool and reload the page after 1 second.
2. Wait 20 seconds.

Expected: the history changes to "Done", or the page goes on showing the run.
Actual: the Result box is empty and the history says "Running" with a spinning icon until the row is pressed or the page is loaded again.

Evidence: suite `60-regress.mjs` BUG-3, 2 of 2 runs. Runs that were going when the page opened are never followed (`initialRuns` in `AppRunner.tsx`).

## BUG-4. "Retry from the failed step" without a connection hangs for ever

Severity: Low. Phase: 7.5 (published apps). Found: QA round 1, commit 3077a02.

Steps:
1. Let a run of a published tool fail (`TRIGGER_500`).
2. Go offline and press "Retry from the failed step". Go online again.

Expected: a message that there is no connection, and the button can be pressed again.
Actual: the button stays disabled with a spinner, also after the connection is back, and nothing is said. The console shows the uncaught error `Failed to fetch`.

Evidence: suite `60-regress.mjs` BUG-4, 2 of 2 runs. The `fetch` in `RunDetail` (`AppRunner.tsx`) has no `catch`.

## BUG-5. Undo on the website wipes out a newer change made in another tab, without a warning

Severity: Medium. Phase: 6.1 (website Create). Found: QA round 1, commit 3077a02.

Steps:
1. Describe a problem on Create and open the same draft (same address) in a second tab.
2. Tab 1: change it ("make it shorter").
3. Tab 2: change it ("profit photo"). The draft is now the photo tool.
4. Tab 1: press "Undo the last change".

Expected: a message that the draft was changed somewhere else, as in the extension (decision 32: "Undo never overwrites work done elsewhere").
Actual: the draft goes back to the text tool. The work of tab 2 is gone, also in the database, and it can't be brought back. Nothing is said in either tab. The same happens with a change made on the canvas or in the extension in between.

Evidence: suite `60-regress.mjs` BUG-5, 2 of 2 runs. Cause: `restoreDraft` in `src/modules/apps/builder.ts` saves whatever the browser sends without comparing versions.

## BUG-6. A draft that is opened again has lost its explanation, and is published without a description

Severity: Low. Phase: 6.1 (website Create). Found: QA round 1, commit 3077a02.

Steps:
1. Describe a problem on Create. Step 1 shows an explanation ("Give it a paragraph and choose a style. You get it back rewritten.").
2. Reload the page, or come back later through Create with the same address.
3. Publish.

Expected: the explanation is still there and becomes the description of the tool.
Actual: the explanation is gone and only the list of steps is left. The published tool has no description in Apps, on its own page or in the extension.

Evidence: suite `60-regress.mjs` BUG-6, 2 of 2 runs (`WorkflowApp.description` is null). The extension keeps the summary; the website saves it nowhere.

## BUG-7. A team member above the plan's limit gets a crash page everywhere, without the reason

Severity: Medium. Phase: 4.1 and general (teams). Found: QA round 1, commit 3077a02.

Steps:
1. A team on the Free plan has 2 members (the limit).
2. A third person accepts the invitation and opens NextFlow (`/w`, `/create`), or presses Connect in the extension.

Expected: the message that the server has ready: "This workspace has reached its limit of 2 members. An owner can upgrade the plan or remove a member.", and a way to their personal workspace.
Actual: HTTP 500 and "This page couldn't load. A server error occurred. Reload to try again." on every signed-in page and on `/connect/chrome`. Reloading never helps, there is no menu to switch workspace, and the owner doesn't hear about it. The console shows a React error. In the log it is an unhandled exception.

Evidence: `docs/qa/evidence/bug-7-seat-limit.png`; server log `⨯ g [Error]: This workspace has reached its limit of 2 members … status: 402, digest: '2875085345'`. There is no `error.tsx` in `src/app`. Every person tried (4 of 4). A closed workspace throws in the same place (`Workspace has been deleted`).

## BUG-8. The fields of an answer are shown in the order of the length of their names, not as designed

Severity: Low. Phase: 3.4, 7.4. Found: QA round 1, commit 3077a02.

Steps:
1. Make a workflow from the template DocFlow, publish it and run it. The step asks for vendor, document number, date, currency, total.
2. Look at the review and the result, on the website or in the extension.

Expected: the order the tool was designed with.
Actual: date, total, vendor, currency, document number. A Calculate step that works out `numbers` and then `total` shows the total first. "Copy all" and "Insert all" put the fields in this order too.

Evidence: suite `60-regress.mjs` BUG-8; the answer of the server for the fields `numbers`, `total` is `{"total":-20,"numbers":["+40","-60"]}`. Results are stored as `jsonb`, which sorts keys by length.

## BUG-9. A NUL character in a text gives "500 Internal server error" instead of a clear refusal

Severity: Low. Phase: 1.4, 6.1 (public addresses). Found: QA round 1, commit 3077a02.

Steps:
1. `POST /api/public/apps/<tool>/runs` with `{"inputs":{"v":"\u0000"}}` and a valid key, or
2. `POST /api/public/builder/<id>/publish` with `{"name":"a\u0000b"}`.

Expected: 422 with a message, or the character is left out.
Actual: 500. Postgres can't store the character (`invalid byte sequence for encoding "UTF8": 0x00`). Callers are told to try again, which never works, and every such request is logged as a server error.

Evidence: suite `60-regress.mjs` BUG-9, 2 of 2 runs.

## BUG-10. Saving a schedule with a required value missing says nothing, turns it off and throws away what was typed

Severity: Medium. Phase: 7.5 (schedules of published apps). Found: QA round 1, commit 3077a02.

Steps:
1. Publish the tool "Rewriter" (fields paragraph and style, both required). Open it > Connect.
2. Schedule: choose "Every day", type a paragraph, leave Style empty. Press "Save schedule".

Expected: "This field is required." at Style, everything else as it was.
Actual: the schedule jumps back to "Off", the form disappears, there is no message, and the typed text is gone. People think it is saved, but nothing will ever run.

Evidence: `docs/qa/evidence/bug-10-schedule-gone.png`; suite `60-regress.mjs` BUG-10, 3 of 3 runs. Cause: `saveTriggerSettings` refreshes the page also when it refused, the new `fields` make `ConnectTab` load the saved settings again.

## BUG-11. Two people (or tabs) on one canvas silently overwrite each other

Severity: Medium. Phase: 7.5 (canvas), 6.1. Found: QA round 1, commit 3077a02.

Steps:
1. Open the same workflow on the canvas in two tabs.
2. Tab 1: change the first formula to `sum(numbers) + 1` and wait for "saved".
3. Tab 2, still showing the old formula: change the second formula.

Expected: both changes stay, or tab 2 is told that the workflow was changed somewhere else, as Create in the extension does.
Actual: tab 2 saves its whole old picture of the canvas. The change of tab 1 is gone, without a message in either tab. The same happens to a change made on Create or in the extension while the canvas is open in another tab.

Evidence: suite `60-regress.mjs` BUG-11, 2 of 2 runs. `updateWorkflow` in `src/actions/workflow.ts` doesn't compare `updatedAt`.

## BUG-12. A canvas change is still lost when the page is reloaded or the tab is closed right after it

Severity: Low. Phase: 0.12. Found: QA round 1, commit 3077a02.

Steps:
1. Change a formula on the canvas.
2. Within a second reload the page, close the tab or follow a link to another website.

Expected (0.12: "or before leaving it … they are saved at once"): the change is saved, or the browser asks before leaving.
Actual: the change is lost without a question. It works only for Run and for links inside the app.

Evidence: suite `60-regress.mjs` BUG-12, 2 of 2 runs.

## BUG-13. The canvas opens at 200% on the first step instead of showing the whole workflow

Severity: Low. Phase: 7.5 (canvas). Found: QA round 1, commit 3077a02.

Steps: open any workflow, for example the template "Add up a photo", at 1366x850.

Expected: the whole workflow is in view (`fitView` is set on the canvas).
Actual: `scale(2)` on the form step; the Calculate step and the result are outside the window. One has to find the small "fit view" button first. The steps are not there yet when the view is fitted.

Evidence: `docs/qa/evidence/bug-13-canvas-zoom.png`; the transform is `translate(83px, -246px) scale(2)` after opening and after reloading (3 of 3).

## BUG-14. Times in the canvas history are in UTC without saying so

Severity: Low. Phase: 7.5 (canvas). Found: QA round 1, commit 3077a02.

Steps: run a workflow on the canvas on a computer in India at 4:53 AM on 31 December, and look at Workflow History. Open the same tool under Apps.

Expected: the same time everywhere.
Actual: the canvas says "Dec 30, 2026, 11:23 PM", the page of the tool says "Dec 31, 04:53 AM". `HistoryPanel.tsx` has `timeZone: "UTC"` and the screen doesn't mention it.

Evidence: suite `60-regress.mjs` BUG-14.

## BUG-15. Approve or Reject without a connection does nothing and says nothing

Severity: Low. Phase: 7.5 (human review). Found: QA round 1, commit 3077a02.

Steps:
1. Run a tool with a Human review step until it waits.
2. Go offline and press Approve.

Expected: a message that it could not be saved.
Actual: the button blinks and nothing is said; the console shows the uncaught error `Failed to fetch`. The person thinks it is approved. (Pressing again when online works.)

Evidence: suite `60-regress.mjs` BUG-15, 3 of 3 runs. `ReviewPanel.tsx` has `try … finally` without `catch`.

## BUG-16. "Usage" opens as a crash page for everyone who is not an Admin

Severity: Low. Phase: 4.3 (roles). Found: QA round 1, commit 3077a02.

Steps: sign in as Operator or Viewer of a team and open `/w/<team>/usage` (a link sent by an Admin, a bookmark from before the role changed).

Expected: a sentence that only Admins can see this, as on Create for Viewers.
Actual: HTTP 500, "This page couldn't load. A server error occurred. Reload to try again.", without the menu. The console shows a React error, the server logs an unhandled exception.

Evidence: suite `60-regress.mjs` BUG-16; seen for both roles.

## BUG-17. A Viewer gets the whole canvas editor; everything they change is lost without a word

Severity: Medium. Phase: 4.3 (roles). Found: QA round 1, commit 3077a02.

Steps:
1. Sign in as Viewer of a team. Open Workflows and a workflow.
2. Change a formula or a text. Press Save, Run or Publish.

Expected: a Viewer can look, and the page says that their role can't change it. (0.4 and the other pages show only usable buttons.)
Actual: all fields can be changed and AI Assistant, Save, Import, Run, Publish and + are offered. Every change gives a hidden 500 (`Autosave failed` in the console only); after reloading the work is gone. Save shows "Failed to save workflow.", Run shows an alert "Execution failed: Requires OPERATOR role or higher".

Evidence: `docs/qa/evidence/bug-17-viewer-canvas.png`; suite `60-regress.mjs` BUG-17. `src/app/workflow/[id]/page.tsx` doesn't pass the role on.

## BUG-18. A Viewer can read the keys of other services in HTTP steps

Severity: Medium. Phase: 4.3, 6.3 (security). Found: QA round 1, commit 3077a02.

Steps:
1. As Admin, make a workflow with an HTTP request step and the header `Authorization: Bearer SUPERSECRET`.
2. As Viewer of the same team, open the workflow. Or request `GET /api/execute?runId=<run>` with the Viewer's session.

Expected: a role that may only look at results doesn't get passwords of other services. Threat I4 keeps the same keys away even from Operators in the extension, and decision 32 calls them keys.
Actual: the page shows the full header, and the answer of `/api/execute` holds it too. With it a Viewer can use the other service outside NextFlow.

Evidence: suite `60-regress.mjs` BUG-18 (page and request), seen in every try. It isn't mentioned in `docs/THREAT_MODEL.md`.

## BUG-19. Canvas changes made without a connection are never saved, and nobody is told

Severity: Medium. Phase: 0.12, 7.5 (canvas). Found: QA round 1, commit 3077a02.

Steps:
1. Open a workflow on the canvas, lose the connection and change the instruction of a step. Wait 3 seconds.
2. Get the connection back and wait. Reload.

Expected: a message that saving failed, and another try when the connection is back.
Actual: nothing is shown; the only trace is `Autosave failed` in the console. It is not tried again when the connection is back. After reloading the work is gone. The same happens when the session has ended.

Evidence: suite `60-regress.mjs` BUG-19, 3 of 3 runs. `useAutosave.ts` catches the error and only logs it.

## BUG-20. One lost request or a reload during a run on the canvas: it stays on "Running" for ever

Severity: Low. Phase: 7.5 (canvas). Found: QA round 1, commit 3077a02.

Steps:
1. Run a workflow that takes 15 s (`TRIGGER_SLOW`) on the canvas.
2. Lose the connection for 2 seconds, or reload the page, and wait until it must be finished.

Expected: the canvas goes on asking and shows the result.
Actual: the history says RUNNING and the steps stay marked as running, while the run is `success` in the database. Only another reload shows the result.

Evidence: suite `60-regress.mjs` BUG-20, 2 of 2 runs. Same mistake as BUG-2 in other code (`useWorkflowRun.ts` gives up after one error and doesn't pick up a run after loading).

## BUG-21. The data export says "Secrets are left out" but holds the keys of HTTP steps

Severity: Low. Phase: General (data export). Found: QA round 1, commit 3077a02.

Steps:
1. As Owner, make a workflow with an HTTP request step and the header `Authorization: Bearer SUPERSECRET`.
2. Settings > Your data > Download export. The text next to it says "Secrets are left out".

Expected: the header is left out or replaced, or the text says that such keys are inside.
Actual: the JSON file has the full key in `workflows[].nodes` (and in published versions). Someone who trusts the text may pass the file on.

Evidence: suite `60-regress.mjs` BUG-21, 2 of 2 runs (`GET /api/workspace/export` contains `SUPERSECRET`).

## BUG-22. `npm audit --omit=dev` finds 5 moderate problems again (one new advisory for `glob`)

Severity: Low. Phase: 0.8. Found: QA round 1, commit 3077a02.

Steps: clean clone, `npm ci --legacy-peer-deps`, `npm audit --omit=dev`.

Expected (0.8): "finds nothing".
Actual: exit code 1, "5 moderate severity vulnerabilities", all from one advisory, GHSA-ph72-6qx5-m2gq, in `glob` 14.0.9: `@sentry/nextjs` 11.29.0 > `@sentry/bundler-plugins` > `glob`. The `minimatch` advisory of 0.8 is gone. The package is used while building, and CI only stops at "high", so the deployment is not blocked. `npm audit fix` offers only a downgrade of Sentry with breaking changes.

Evidence: `docs/qa/logs/npm-audit.txt`; seen at 04:30 and at 06:08 on 31 December 2026. Whether a fixed `glob` fits Sentry was not tried.

## BUG-23. A text that is cut in the middle of an emoji can't be run: "NextFlow is having a problem"

Severity: Low. Phase: 2.1, 6.1, 7.5. Found: QA round 1, commit 3077a02.

Steps, in the extension:
1. Select 1,999 letters followed by an emoji and more text on a page. Choose a tool with a one-line text field (limit 2,000).
2. The panel says that the end was left out. Press Run.

Steps, on the website: give a file field a text file whose 2,000th character is an emoji. Run.

Expected: the tool runs; the emoji is kept or left out whole.
Actual: the panel tries for 14 seconds ("NextFlow is having a problem right now. Still trying…") and gives up: "Not started. NextFlow is having a problem and could not start it. Try again later." Trying later never helps, because the text itself is the cause. On the website the answer is 500. With the emoji one place earlier it works.

Evidence: `docs/qa/evidence/bug-23-emoji-cut.png`; suite `60-regress.mjs` BUG-23; website 2 of 2 tries, and the plain request `{"inputs":{"v":"\ud800"}}` gives 500 too. Cause: `slice()` leaves half of the emoji, which Postgres refuses (`fillText` in `chrome-extension/form.js`, `inputsForHistory` in `src/modules/apps/fields.ts`; there are more `slice` calls like these). Related to BUG-9, but it happens without anyone doing something odd.

## BUG-24 to BUG-27 (round 2)

Found by QA's new checks in `82-phone.mjs`, `83-times-text-order.mjs` and `81-roles-secrets.mjs`, fixed and checked again with the same scripts.

- **BUG-24** `/w/<slug>/invoices?status=nonsense`, `?q=a&q=b`, `?q=%00`, `/leads?q=%00`, `/create?workflow=%00` answered 500. Expected: the page. Test: `page-access.integration.test.tsx`.
- **BUG-25** In Los Angeles in the evening the invoice list showed the next day, and "Approved by user_e146…". Expected: the person's own day and a name. Test: `ApprovalPanel.test.tsx`.
- **BUG-26** At 360 to 390 px a number of an invoice line had 31 to 53 px; the leads page was 376 px wide on a 360 px screen. Browser check only.
- **BUG-27** At 740x360 the publish window was taller than the screen and could not be scrolled. Browser check only.

The findings of the two code reviews (R-1 to R-12, then three smaller ones) are listed in `docs/qa/round-2.md`.
