# NextFlow roadmap: build a workflow once, use it on any website and in Chrome

Researched 30 December 2026. This replaces the earlier invoice and GST roadmap, which
focused on the wrong part of the product. Status of every item: **Proposed**.

## The product in one line

> Build a workflow, press Publish, and it works for your **visitors on your website** and
> for your **team in Chrome**, with a person approving the answers that matter.

## What works today (branch `fix/production-review`)

| Where a published workflow runs | Today |
| --- | --- |
| Inside NextFlow, signed in | Works |
| API and MCP, with a workspace key | Works |
| Chrome extension | Works, but only as a small popup with a form |
| **On a website, for visitors** | **Not possible.** Only the separate lead form can be embedded (`next.config.ts`, `/f/`) |

Putting the workspace API key in a web page is not a workaround: the key can run every
app with API access (`src/modules/apps/api-keys.ts`), and any visitor could copy it.

## First problem to solve: slow, uneven replies to enquiries

Enquiries arrive on a website, in Gmail and in WhatsApp Web. Small teams answer late, and
each person answers differently.

1. A visitor fills in the workflow form on the company's website.
2. The workflow sorts the enquiry and drafts an answer from the company's own rules.
3. Simple answers show at once. Risky ones wait for a person to approve.
4. When the same question arrives in Gmail or WhatsApp Web, staff select the text,
   right-click, and run **the same workflow** in Chrome.

Most pieces exist already: AI output, conditions, human review, create lead, save record.

## What others offer

| Product | Website | Chrome | Gap we can use |
| --- | --- | --- | --- |
| Pickaxe (from about $29 a month) | Five embed styles, client billing | None found | Built for selling AI chat tools |
| MindStudio | Embedding | Extension that reads the page and selection | Test its approval step before claiming a gap |
| n8n | Form pages and a chat widget | Small third-party add-ons | Technical to set up |

Embedding alone is not special. The difference to prove is **one workflow in both places,
with approval, versions and tests**. NextFlow already has the last three.

## Features, in build order

| ID | Feature | Size | Depends on |
| --- | --- | --- | --- |
| W0 | Merge `fix/production-review` into `development` | - | Owner |
| W1 | Public app page, with cost and abuse limits | M | W0 |
| W2 | Website embed code | M | W1 |
| W3 | Extension side panel that never loses a run | M | W0 |
| W4 | Right-click and page details in the extension | M | W3 |
| W5 | Keys limited to chosen apps | S | W0 |
| W6 | Send Email step, and answers after approval | M | W1 |
| W7 | "Enquiry desk" template | S | W2, W4, W6 |
| W8 | Saved secrets for HTTP steps | M | W0 |
| W9 | Results by channel | S | W1 |
| W10 | Chrome Web Store release | S | W3, W4, W5 |
| W11 | Homepage, pricing and plans for workflows | S | W2, W3 |

### W0. Merge the newer code first
`development` has no published apps and no extension. Nothing below can start there.

### W1. Public app page, with cost and abuse limits
- A **Website** switch on the app's Connect tab, off by default. Admins only.
- The page has an unguessable address and needs no sign-in or API key.
- A visitor sees only their own result. Step names, inputs of others, errors from outside
  services and workspace details are never returned.
- Limits per visitor and per app per day, plus a bot check. At the limit, visitors see a
  polite message and the owner is told.
- Website runs can use only a set share of the monthly AI allowance, so visitors cannot
  stop the team's own work.
- File fields are off for public pages in the first version.
- Turning the switch off stops the page at once.
- Builds on: `startAppRunAs` in `src/modules/apps/service.ts`, `src/lib/rate-limit.ts`,
  and the public lead form in `src/app/f`.

### W2. Website embed code
- Copy one snippet: inline, or a button that opens a popup.
- Works on plain HTML, WordPress and Shopify; each is tested on a real page.
- Runs in an iframe, so it cannot read or break the host page. Height adjusts itself.
- The owner lists allowed websites; other sites cannot frame it.
- Colour, logo, button text and thank-you message can be set. Keyboard and phone friendly.

### W3. Extension side panel that never loses a run
- Opens beside the page and stays open while the user works. Chrome 116 or later, which
  the extension already requires.
- Closing and reopening shows the run in progress and the last 20 results.
- A dropped connection resumes the same run. Starting sends an Idempotency-Key, so one
  click can never start two runs (**confirmed bug today**, `chrome-extension/popup.js`).
- Browser tests run in CI.

### W4. Right-click and page details in the extension
- Select text, right-click, choose an app: the panel opens with the text filled in.
- A form field can be set to fill from the selection, page title, page address or page text.
- The page is read only after a click, and the user sees what will be sent.
- **Copy** and **Insert** put the answer in the reply box. Nothing is ever sent by itself.
- Tested on Gmail and WhatsApp Web.

### W5. Keys limited to chosen apps
- A key can be limited to chosen apps and given an end date.
- Existing keys keep working. The extension shows only allowed apps.

### W6. Send Email step, and answers after approval
- A Send Email step using the existing email integration. Skipped in test runs.
- If a website run needs approval, the visitor leaves an email and gets the approved answer.
- Public workflows can email only the workspace's own addresses or the visitor who filled
  in the form, with limits, so the form cannot be used to send spam.

### W7. "Enquiry desk" template
- Ready in under 10 minutes: company facts, reply tone, and when to ask a person.
- The workflow answers only from the facts given, and says when it does not know.
- Comes with 10 test cases.

### W8. Saved secrets for HTTP steps
- Headers are typed into the workflow today, so a key is stored in the workflow and in
  every run's saved copy (`src/lib/execution/engine/nodes/http.ts`).
- Secrets are stored encrypted, chosen by name, and never shown again or saved in runs.

### W9. Results by channel
- Runs, failures, waiting time and AI cost by website, Chrome, API and schedule.

### W10. Chrome Web Store release
- Privacy policy covers page text; each permission is explained; screenshots are ready.
- Submitted only after the owner approves.

### W11. Homepage, pricing and plans for workflows
- Plans count invoices, leads and AI actions today. Add website runs and published apps.

## Prove it before building everything
Build W1 to W3, then put one real workflow on three businesses' websites for two weeks.
Continue if at least two keep it switched on and reply faster than before.

## Left out for now
- A chat widget: a form is quicker to finish and easier to check.
- Reselling and client billing: Pickaxe is well ahead; decide after the trial.
- Hundreds of integrations: HTTP steps cover the first customers.
- More invoice and lead features: they pull the product away from workflows.

## Sources
- pickaxe.co/ai/embeddable-chatbot and gappsy.com/tools/pickaxe
- university.mindstudio.ai/docs/deployment-of-ai-agents/ai-agents-for-chrome-extension
- docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.formtrigger, npmjs.com/package/@n8n/chat
- chromewebstore.google.com/detail/geekbgiepmeejeggiphblbjcodegedef (n8n Workflow Trigger)
- cirrusinsight.com/blog/response-time-statistics
- developer.chrome.com/docs/extensions/reference/api/sidePanel
