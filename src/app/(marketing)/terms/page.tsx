import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { LegalPage } from "@/components/marketing/LegalPage";
import { SITE } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Terms of service",
  description: "The terms for using NextFlow.",
  path: "/terms",
});

export default function TermsPage() {
  return (
    <LegalPage title="Terms of service" updated="[date]">
      <p>These terms are an agreement between you (or the organisation you represent) and {SITE.legalEntity} for use of {SITE.name}.</p>

      <h2>The service</h2>
      <p>{SITE.name} helps you process supplier invoices and follow up sales leads. It uses AI to read documents, score leads and draft emails. You stay in control: invoices are only approved, exported or acted on, and emails are only sent, when a person on your team decides to.</p>

      <h2>Your account and workspace</h2>
      <ul>
        <li>You’re responsible for who you invite and the roles you give them.</li>
        <li>Keep your sign-in secure and tell us promptly about unauthorised use.</li>
      </ul>

      <h2>Your data</h2>
      <p>You own the content you put into {SITE.name}. You give us permission to process it only to provide the service. You confirm you have the right to upload it, including any personal data about your suppliers’ or leads’ contacts. Our <a className="underline" href="/dpa">Data Processing Agreement</a> applies to that personal data.</p>

      <h2>AI output</h2>
      <p>Extracted fields, scores and drafts can be wrong. Review them before relying on them. {SITE.name} does not give financial, tax or legal advice and does not make payments.</p>

      <h2>Acceptable use</h2>
      <ul>
        <li>No unlawful content, spam or bulk unsolicited email.</li>
        <li>No attempts to access other workspaces, break security, or overload the service.</li>
      </ul>

      <h2>Plans and payment</h2>
      <p>Paid plans renew monthly until cancelled from Settings → Billing. Fees are non-refundable except where the law requires. We may change prices with at least 30 days’ notice. Plan limits apply as shown on the pricing page.</p>

      <h2>Termination</h2>
      <p>You can stop using the service at any time. We may suspend accounts that breach these terms. After closure you can export your data for 30 days before it is deleted.</p>

      <h2>Liability</h2>
      <p>The service is provided “as is”. To the extent the law allows, our total liability is limited to the fees you paid in the 12 months before the claim, and we aren’t liable for indirect or consequential losses. [Review with counsel.]</p>

      <h2>Governing law</h2>
      <p>{SITE.jurisdiction}.</p>

      <h2>Contact</h2>
      <p>{SITE.contactEmail}</p>
    </LegalPage>
  );
}
