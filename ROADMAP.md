# NextFlow roadmap: solving a practical problem

Researched 30 December 2026. Assumes the first customers are small and mid-sized
**Indian businesses that buy from other businesses, and their accountants**. If that
is wrong, items 2, 3, 4 and 7 change. Status of every item: **Proposed**.

## The problem to solve

> "Is this supplier bill correct, is it safe to pay, and what is the last date to pay it
> before it costs us tax?"

NextFlow already reads a bill, checks its arithmetic, finds duplicates, matches the
purchase order and records who approved it. It then stops: there is no supplier record,
no GST number, no record of payment, and the only way out is a CSV file.

## Why this problem

| Fact | What it means for a buyer |
| --- | --- |
| Micro and small suppliers must be paid within 15 days, or up to 45 with a written agreement. Late amounts unpaid at year-end are not deductible that year (s.43B(h), now s.37(2)(g) of the Income-tax Act, 2025) | A missed date raises this year's tax |
| Suppliers unpaid after 180 days: the GST credit is reversed, with interest (CGST Rule 37) | A second, separate deadline on the same bill |
| In the GST portal's Invoice Management System, a bill nobody acts on counts as accepted | Wrong or duplicate bills reach the credit claim unless someone checks them |
| Vyapar TaxOne (formerly Suvit) does bill-to-Tally entry for Rs 7,000 a year | Data entry alone is already cheap. Compete on control and deadlines |

Many sites say the Invoice Management System became mandatory on 1 April 2026. Others
found no rule that says so. Do not repeat "mandatory" in the product or marketing.

## Features, in build order

| ID | Feature | Size | Depends on |
| --- | --- | --- | --- |
| R0 | Merge `fix/production-review` into `development` | - | Owner |
| R1 | Suppliers and payment status | M | R0 |
| R2 | GST details and checks | M | R1 |
| R3 | Pay-by dates and alerts | M | R1 |
| R4 | Tally export file | M | R1, R2 |
| R5 | Send to Tally from the Chrome extension | M | R4 |
| R6 | Bank-detail change warning | S | R1 |
| R7 | Match bills against GSTR-2B | M (2 PRs) | R2 |
| R8 | Bills by email | M | R0 |
| R9 | Approval rules by amount | M | R0 |
| R10 | Indian billing (Razorpay, rupee prices) | M | Owner |

### R0. Merge the newer code first
`development` is 29 commits behind and has no `chrome-extension/`. Building there would
repeat finished work and cause conflicts.

### R1. Suppliers and payment status
- A supplier has a name, GSTIN, Udyam number and class (micro, small, medium, none),
  whether it is a trader, written payment terms, and bank details.
- Existing invoices link to a supplier through `vendorKey`; no invoice is lost.
- An approved invoice can be marked paid or part-paid with date, amount and reference.
- Only Operators and above can record a payment; each change is in the activity log.
- Builds on: `prisma/schema.prisma` (Invoice), `src/modules/invoices/normalize.ts`.

### R2. GST details and checks
- Extract supplier GSTIN, buyer GSTIN, CGST, SGST, IGST and HSN/SAC.
- Flag: malformed GSTIN or wrong check digit, a buyer GSTIN that is not yours, tax parts
  that do not add up, and CGST/SGST used together with IGST.
- Non-Indian invoices are not flagged for missing GST fields.
- Accuracy is measured on real sample bills before release.
- Builds on: `extraction-schema.ts`, `checks.ts`, and `evals/invoices` (arrives with R0).

### R3. Pay-by dates and alerts
- Each unpaid bill shows its earliest deadline and the reason for it.
- MSME date: 15 days, or the agreed term up to 45, from **acceptance of goods** (a new
  field; the invoice date is only a labelled fallback).
- Medium enterprises and traders are excluded; an unknown class shows "check supplier".
- GST date: 180 days from the invoice date, based on the unpaid part.
- Alerts 7 days and 1 day before, sent once each. A "due this week" list with totals.
- Wording is reviewed by a chartered accountant and says it is a reminder, not advice.
- Builds on: reminders cron, notifications by email.

### R4. Tally export file
- Export approved bills as TallyPrime purchase-voucher XML.
- Map suppliers, expense heads and taxes to Tally ledgers once per workspace.
- Debits equal credits; an unmapped bill is listed, not guessed.
- Exporting twice does not create a second voucher (verify in TallyPrime).
- Tested by importing into a real TallyPrime test company.
- Builds on: `src/modules/invoices/export.ts`.

### R5. Send to Tally from the Chrome extension
TallyPrime accepts XML over HTTP on the user's own computer (port 9000 by default). A
cloud server cannot reach that; an extension on that computer may. This gives the
extension a job the website cannot do.
- One click sends approved bills and shows Tally's result for each.
- Asks for permission to reach only the local Tally address.
- A lost connection never sends a bill twice.
- **Do a one-day proof first**: Chrome tightened local-network access in 2025 and
  developers report mixed results. If it fails, R4 still works.

### R6. Bank-detail change warning
- If a bill shows a different bank account or UPI ID from the supplier's saved one,
  approval is blocked until an Admin confirms it with a note.
- Account numbers are masked on screen and never written to logs.

### R7. Match bills against GSTR-2B
- PR 1: upload the GSTR-2B file and parse it. PR 2: show matched, missing from the
  portal, missing from books, and amount differences.
- Suggest Accept, Reject or Pending; the user acts on the GST portal themselves.

### R8. Bills by email
- Each workspace has a private address; PDF and image attachments become invoices.
- Unknown senders are held for review. Existing size, type and duplicate checks apply.

### R9. Approval rules by amount
- Example: above Rs 50,000 needs two different approvers. The uploader cannot approve
  their own bill when the rule is on.

### R10. Indian billing
Stripe is invite-only for Indian businesses. If you have no Stripe India account, paid
plans cannot launch as built. Prices are also in dollars only.

## Test demand before building R4 onwards
1. Show R1-R3 mock-ups to 5 businesses and 3 accountants.
2. Ask for last month's bills: how many were late, duplicated or wrong?
3. Continue if at least 3 of the 8 will pay or run a one-month pilot.

## Left out for now
- Making payments from the app: regulated and high risk.
- Filing GST returns: established products already do it.
- More lead features: a separate buyer, so it splits the effort.
- WhatsApp intake: useful, but email proves the same need with less setup.

## Sources
- MSME rule: taxtmi.com/article/detailed?id=17880, taxguru.in/?p=1060588, taxguru.in/?p=956147
- 180 days: tallysolutions.com/gst/cgst-itc-rules-rule-36-37-42-86a-86b-and-key-provisions/
- IMS: audcrix.com/blog/is-ims-mandatory-gst-invoice-management-system
- Tally: help.tallysolutions.com/pre-requisites-for-integrations/
- Chrome: developer.chrome.com/blog/local-network-access
- Competitor price (written by a rival): aiaccountant.com/blog/vyapar-taxone-pricing
- Stripe: support.stripe.com/questions/stripe-accounts-are-invite-only-in-india
