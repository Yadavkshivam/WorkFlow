# Days 4–5: Approvals, CSV export and Lead Follow-up

## Day 4 — Approve, reject and export invoices

- **Approve** (Operator+): only invoices in review. Checks re-run first. Any open *error* blocks approval, unless an **Admin** approves with an override note. The decision is a conditional update on the version the approver saw, so two people approving at the same time produce one approval. Every decision is audited.
- **Reject** (Operator+): needs a reason. **Reopen** (Admin): sends an approved or rejected invoice that hasn't been exported back to review.
- **Export** (Operator+): **Invoices → Export N approved**, as one row per invoice or one row per line.
  - Only approved invoices go in, and they become `EXPORTED` in the same transaction.
  - Each click carries an idempotency key, so a double-click or retry returns the same export.
  - Re-exporting already exported invoices needs `includeExported: true` with explicit `invoiceIds` (API only).
  - Text cells that start with `= + - @` are prefixed with `'`, so they can't run as spreadsheet formulas.
- **Download** (`/api/invoices/exports/[id]`, Operator+): every download is audited. History is at **Invoices → Export history**.
- **Approvals inbox** (`/w/[slug]/approvals`): invoices waiting for review (one-click approve when there are no errors) and follow-up drafts waiting for approval.
- **Workflow engine**: node types are now registered with `registerNodeExecutor()` instead of an if/else chain. The existing four nodes behave the same.

## Day 5 — Leads

| Piece | Where |
| --- | --- |
| Pipeline board (drag between New → Contacted → Qualified → Proposal → Won/Lost, or use the dropdown on each card) | `/w/[slug]/leads` |
| Lead page: details, owner, qualification, drafts, reminders, notes, timeline | `/w/[slug]/leads/[id]` |
| Sources (hosted form, signed webhook), ideal-customer profile, tone | `/w/[slug]/leads/settings` (Admin to change) |
| Public hosted form | `/f/[publicId]` |
| Webhook intake | `POST /api/public/leads/[publicId]` |
| Reminder runner | `GET /api/cron/reminders` |

**Intake.** Manual entry, the hosted form and the webhook all go through `createLead()`:
- Leads are de-duplicated by email within the workspace. A repeat submission adds a timeline event instead of a second lead.
- Leads are de-duplicated by the sender's `external_id`, so webhook retries are no-ops.
- The form has a honeypot field and is rate-limited to 10 submissions a minute per IP and 300 an hour per form.
- The webhook needs `X-NextFlow-Timestamp` and `X-NextFlow-Signature: v1=hex(HMAC-SHA256(secret, "<timestamp>.<body>"))` within 5 minutes. The secret is shown once and stored encrypted.

**AI.**
- Qualification scores each new lead 0–100 with a HOT/WARM/COLD label and a reason, against the workspace's ideal-customer profile.
- Drafts are short follow-up emails written in the workspace's tone.
- Lead-submitted text is passed as data, never as instructions, and the AI only fills those fields.

**No email is ever sent to a lead by the app.** A draft must be approved. Only then do *Copy* and *Open in mail app* appear. *I sent it* records the contact and moves a New lead to Contacted.

**Reminders.**
- You pick a time in your local time zone; it is stored in UTC.
- The cron endpoint fires due reminders exactly once. It emails the owner when Resend is configured, and they always show under "Your follow-ups due" on the Leads page.
- After first contact the reminder form suggests 3 days ahead.

## Configuration

| Variable | Needed for |
| --- | --- |
| `ANTHROPIC_API_KEY` or `AI_PROVIDER=mock` | Lead scoring and drafts (mock: fake but consistent, development only) |
| `APP_ENCRYPTION_KEY` | Required in production (`openssl rand -base64 32`); encrypts webhook secrets |
| `CRON_SECRET` | Required in production; protects the reminder runner |
| `APP_URL` | Links in reminder emails and on the sources page |
| `RESEND_API_KEY`, `EMAIL_FROM` | Optional reminder emails |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Optional; rate limits shared across server instances |

**Schedule the reminder runner** every 5 minutes with any scheduler:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://<your-app>/api/cron/reminders
```

On Vercel, add a cron entry for `/api/cron/reminders` (minute-level schedules need a paid plan). `vercel.json` in this repo is currently invalid JSON and is fixed with the Day 7 deployment work.

Apply the migration (already applied to local `nextflow_dev`):

```bash
npx prisma migrate deploy
```

Migration `20261030000000_approvals_leads_billing` also adds five nullable billing columns to `Workspace` for Day 6. They are unused until then.

## Check it by hand

With `AI_PROVIDER=mock` in `.env`, restart `npm run dev`.

**Day 4**
1. Open an invoice in *Needs review* with no errors → **Approve**. The status becomes Approved and the panel shows who approved it and when.
2. Open one with errors. **Approve** is replaced by the explanation. As workspace owner (Admin-level) you see **Approve with override…**, which requires a note.
3. **Reject…** another invoice with a reason.
4. **Invoices → Export N approved** → **Download CSV**. Open it: only approved invoices, which now show as *Exported*. **Export history** lists the file.
5. **Approvals** shows what's still waiting.

**Day 5**
1. **Leads → New lead**: add one with an email and a message. The card spins briefly, then shows a label and score.
2. Add the same email again. You're told it already exists, and the lead's timeline shows *Submitted again*.
3. **Sources and settings → Add source → Hosted form**. Open the link in a private window and submit. The lead appears on the board.
4. **Add source → Signed webhook**. Copy the secret and run the example `curl` shown under it. Run it again (same `external_id`): no duplicate.
5. Open a lead → **Draft a follow-up** → edit → **Approve** → **Copy** / **Open in mail app** → **I sent it**. The lead moves to Contacted.
6. Schedule a reminder 2 minutes ahead. After it's due, run:

   ```bash
   curl http://localhost:3000/api/cron/reminders
   ```

   It appears under "Your follow-ups due" with `sent: 1` in the response. Locally there is no `CRON_SECRET`, so none is needed.
7. Drag cards between columns. **Activity** shows source changes; each lead's timeline shows its history.

## Automated tests

```bash
TEST_DATABASE_URL=postgresql://postgres:devpass@localhost:55432/nextflow_test?sslmode=disable npx jest --runInBand
```

- `src/__tests__/approvals-export.integration.test.ts` covers:
  - the approve, reject and reopen rules
  - simultaneous approvals
  - override permissions
  - export idempotency, re-export, download, audit
  - viewer and cross-workspace denial
- `src/__tests__/leads.integration.test.ts` covers:
  - manual intake, mock qualification and email dedupe
  - form honeypot, validation, rate limit and disabled source
  - webhook signatures (tampered, wrong secret, stale, rotated) and `external_id` retries
  - the draft approval gate and mark-sent stage change
  - reminders firing once under concurrent runs
  - the cron secret
  - isolation and roles
- `src/modules/__tests__/day4-5-units.test.ts` covers CSV formatting and formula escaping, signature verification and lead input validation.

## Not built (deferred)

- Workflow canvas nodes for invoices and leads, and workflow templates (P1).
- Lead CSV import (P1); in-app notification bell (P1); plan usage caps (Day 6).
