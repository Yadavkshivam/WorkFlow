import type { Metadata } from "next";
import { PLANS } from "@/modules/billing/plans";
import { PO_CSV_COLUMNS } from "@/modules/purchases/csv";

export const metadata: Metadata = { title: "Docs" };

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 space-y-3">
      <h2 className="text-2xl font-bold text-white">{title}</h2>
      <div className="space-y-3 text-sm text-zinc-300 leading-relaxed">{children}</div>
    </section>
  );
}

const code = "block whitespace-pre-wrap break-all rounded-lg bg-zinc-900 border border-zinc-800 p-3 text-xs text-zinc-200";

const TOC = [
  ["getting-started", "Getting started"],
  ["roles", "Workspaces and roles"],
  ["invoices", "Invoices"],
  ["purchase-orders", "Purchase order CSV"],
  ["export", "Invoice CSV export"],
  ["leads", "Leads"],
  ["webhook", "Lead webhook"],
  ["limits", "Plan limits"],
];

export default function DocsPage() {
  return (
    <div className="mx-auto max-w-6xl px-6 py-16 grid grid-cols-1 md:grid-cols-[200px_1fr] gap-10">
      <nav className="text-sm space-y-1.5 md:sticky md:top-6 self-start">
        {TOC.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="block text-zinc-400 hover:text-white">{label}</a>
        ))}
      </nav>

      <div className="space-y-14 max-w-3xl">
        <Section id="getting-started" title="Getting started">
          <ol className="list-decimal pl-5 space-y-1">
            <li>Sign up. You get a personal workspace straight away.</li>
            <li>For a team, create an organization from the workspace switcher and invite teammates from <em>Settings</em>.</li>
            <li>Upload a few invoices under <em>Invoices</em>, or add a lead under <em>Leads</em>.</li>
            <li>Review, fix anything flagged, and approve. Approved invoices can be exported to CSV.</li>
          </ol>
        </Section>

        <Section id="roles" title="Workspaces and roles">
          <p>Everything belongs to a workspace and is never visible to another workspace.</p>
          <ul className="list-disc pl-5 space-y-1">
            <li><strong>Owner / Admin</strong> — everything, including lead sources, billing and approving invoices that still have errors (with a note).</li>
            <li><strong>Operator</strong> — upload and edit invoices, manage purchase orders and leads, approve clean invoices and drafts, export.</li>
            <li><strong>Viewer</strong> — read only.</li>
          </ul>
        </Section>

        <Section id="invoices" title="Invoices">
          <p>Upload PDF, PNG or JPEG files up to 10 MB and 10 pages, 20 at a time. The file type is checked from the content, and an exact re-upload of the same file is refused.</p>
          <p>After extraction, these checks run automatically and again after every edit:</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>Required fields: vendor, invoice number, invoice date, currency, total.</li>
            <li>Line items add up to the subtotal, and subtotal + tax equals the total (to the cent).</li>
            <li>Due date is not before the invoice date.</li>
            <li>Possible duplicates: same vendor and invoice number, or same vendor and total within 7 days.</li>
            <li>Purchase order match by PO number (or vendor and amount): quantity above the PO, and unit price different by more than 2% or 1.00 (whichever is smaller).</li>
          </ul>
          <p><em>Errors</em> block approval; an Admin can override with a note, which is recorded. <em>Warnings</em> are advisory.</p>
        </Section>

        <Section id="purchase-orders" title="Purchase order CSV">
          <p>One row per PO line with this header. Rows sharing a <code>po_number</code> form one purchase order; <code>order_date</code> (YYYY-MM-DD) is optional. Problems are reported by line number and the rest still import.</p>
          <code className={code}>{`${PO_CSV_COLUMNS.join(",")}
PO-101,Acme Pvt Ltd,INR,2026-10-05,Widgets,10,100
PO-101,Acme Pvt Ltd,INR,2026-10-05,Steel bolts M8,50,2.50`}</code>
        </Section>

        <Section id="export" title="Invoice CSV export">
          <p>Only approved invoices are exported, and they are marked <em>Exported</em> so they aren’t exported twice by accident. Choose one row per invoice, or one row per line item (invoice columns repeated, plus <code>line_no, description, quantity, unit_price, tax_rate, line_amount</code>).</p>
          <code className={code}>invoice_id,vendor,invoice_number,po_number,invoice_date,due_date,currency,subtotal,tax_total,total,approved_at,approved_by,approval_override</code>
          <p>Files are UTF-8 with a byte-order mark (for Excel), dates are YYYY-MM-DD, amounts have two decimals. Text that a spreadsheet could treat as a formula is prefixed with an apostrophe.</p>
        </Section>

        <Section id="leads" title="Leads">
          <p>Leads arrive from three places, all de-duplicated by email within the workspace:</p>
          <ul className="list-disc pl-5 space-y-1">
            <li><strong>By hand</strong> on the Leads board.</li>
            <li><strong>Hosted form</strong> — create one under <em>Leads → Sources and settings</em>; share the link or embed it with the iframe snippet shown there.</li>
            <li><strong>Signed webhook</strong> from your CRM, site or automation tool (below).</li>
          </ul>
          <p>Each new lead is scored 0–100 (Hot, Warm, Cold) against the ideal-customer profile you write in settings. Follow-up drafts use your tone setting. Drafts are never sent by {`NextFlow`}: after you approve one, copy it or open it in your own mail app.</p>
        </Section>

        <Section id="webhook" title="Lead webhook">
          <p>POST JSON to the URL shown for your webhook source, signed with its secret:</p>
          <code className={code}>{`X-NextFlow-Timestamp: <unix seconds>
X-NextFlow-Signature: v1=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>`}</code>
          <p>Requests older than 5 minutes are rejected. Fields: <code>name</code> (required), <code>email</code>, <code>company</code>, <code>phone</code>, <code>message</code>, and <code>external_id</code> — your own id, so retries never create duplicates.</p>
          <code className={code}>{`BODY='{"external_id":"crm-123","name":"Asha Rao","email":"asha@example.com"}'
TS=$(date +%s)
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/^.* //')
curl -X POST "$WEBHOOK_URL" -H 'Content-Type: application/json' \\
  -H "X-NextFlow-Timestamp: $TS" -H "X-NextFlow-Signature: v1=$SIG" -d "$BODY"`}</code>
          <p>Responses: <code>201</code> created · <code>200</code> already received (same external_id or email) · <code>401</code> bad or stale signature · <code>402</code> monthly lead limit reached · <code>404</code> unknown or disabled source · <code>422</code> invalid fields · <code>429</code> more than 120 requests a minute.</p>
        </Section>

        <Section id="limits" title="Plan limits">
          <table className="w-full text-sm">
            <thead className="text-left text-zinc-400">
              <tr>
                <th className="py-1 pr-4 font-medium">Plan</th>
                <th className="py-1 pr-4 font-medium">Invoices / month</th>
                <th className="py-1 pr-4 font-medium">Leads / month</th>
                <th className="py-1 pr-4 font-medium">AI actions / month</th>
                <th className="py-1 font-medium">Members</th>
              </tr>
            </thead>
            <tbody>
              {Object.values(PLANS).map((plan) => (
                <tr key={plan.id} className="border-t border-zinc-800">
                  <td className="py-1 pr-4">{plan.name}</td>
                  <td className="py-1 pr-4">{plan.limits.invoices}</td>
                  <td className="py-1 pr-4">{plan.limits.leads}</td>
                  <td className="py-1 pr-4">{plan.limits.aiCalls}</td>
                  <td className="py-1">{plan.limits.seats}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>Usage resets on the first of each month (UTC) and is shown in <em>Settings</em>.</p>
        </Section>
      </div>
    </div>
  );
}
