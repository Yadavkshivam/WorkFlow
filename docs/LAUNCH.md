# Launch checklist

## Product status

| Area | Status |
| --- | --- |
| Workspaces, roles, audit log, tenant isolation | Done (Day 1) |
| Invoice upload, AI extraction, review, checks, duplicates, PO matching | Done (Days 2–3) |
| Approvals inbox, approve/reject/override, CSV export | Done (Day 4) |
| Leads: board, form, webhook, AI scoring, drafts, reminders | Done (Day 5) |
| Plans, usage limits, Stripe billing | Done (Day 6) |
| Landing, pricing, docs, privacy/terms/DPA templates, security headers, deploy config | Done (Day 7) |
| Workflow-canvas nodes for invoices/leads, lead CSV import, notification bell, workspace data export/deletion, seat enforcement | Not built (P1 follow-ups) |

## Before going live

- [ ] Every step in `docs/DEPLOYMENT.md` done; `npm run check:env` passes on production variables
- [ ] Smoke test (DEPLOYMENT.md §11) passes on the production domain
- [ ] Legal: company details set; privacy policy, terms and DPA reviewed by a lawyer; `NEXT_PUBLIC_LEGAL_REVIEWED=true`
- [ ] Sub-processor list in the privacy policy matches the services you actually enabled
- [ ] Support inbox at `NEXT_PUBLIC_CONTACT_EMAIL` is monitored
- [ ] Stripe in live mode; one real purchase and refund tested
- [ ] Clerk production instance with your domain; Google sign-in configured if offered
- [ ] Neon point-in-time restore tested once
- [ ] Reminder runner scheduled (GitHub Actions variable + secret, or Vercel Cron)
- [ ] Uptime monitor on `/api/health?deep=1`
- [ ] Error alerts: Vercel log drains or an error tracker (not built in — see below)

## Known limits to tell pilot customers

- Extraction quality depends on scan quality; every invoice is reviewed before approval by design.
- Matching is 2-way (invoice vs PO); goods-receipt (3-way) matching is not included.
- The app never sends email to leads or makes payments.
- Plan limits are soft by a few units under heavy concurrency.

## Launch copy (drafts)

**One-liner:** NextFlow checks your supplier invoices and follows up your leads — AI does the typing, you approve every step.

**Product Hunt tagline (60 chars):** Invoice checks and lead follow-up, approved by you

**Short description:** Upload invoices and NextFlow reads them, flags totals that don't add up, duplicates and prices above the purchase order, then exports approved records to CSV. Inbound leads from your site or CRM are scored against your ideal customer and get a personal follow-up draft you approve and send from your own inbox, with reminders so nothing goes cold.

**First outreach email to a pilot (accounting firm / agency):**

> Subject: 20 minutes to cut invoice checking time?
>
> Hi {name}, I've built NextFlow for small finance teams: drop in supplier invoices and it reads them, flags duplicates and mismatches with the PO, and exports approved invoices to CSV for your accounting tool. Nothing is approved or paid without a person. I'm looking for five firms to use it free for a month and tell me what's missing. Would a 20-minute walkthrough this week work?

## After launch (suggested order)

1. Error tracking (e.g. Sentry) and product analytics, privacy-reviewed.
2. Email-in invoice inbox; GST fields; lead CSV import.
3. Accounting exports (Tally, Zoho Books, QuickBooks, Xero) and HubSpot sync.
4. Approval rules by amount; 3-way matching; workspace data export/deletion in-app.
