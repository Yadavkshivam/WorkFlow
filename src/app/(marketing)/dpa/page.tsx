import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { LegalPage } from "@/components/marketing/LegalPage";
import { SITE } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Data processing agreement",
  description: "How NextFlow processes personal data for its customers.",
  path: "/dpa",
});

export default function DpaPage() {
  return (
    <LegalPage title="Data processing agreement" updated="[date]">
      <p>This agreement applies when {SITE.legalEntity} (“Processor”) processes personal data on behalf of a customer (“Controller”) through {SITE.name}, and forms part of the Terms of service.</p>

      <h2>1. Subject and duration</h2>
      <p>Processing of personal data contained in invoices, purchase orders and leads that the Controller uploads or connects, for as long as the Controller uses the service and until deletion under section 8.</p>

      <h2>2. Nature and purpose</h2>
      <p>Storage, extraction of fields from documents, validation, de-duplication, lead scoring, drafting follow-up messages and producing exports, solely to provide the service.</p>

      <h2>3. Categories of data and data subjects</h2>
      <p>Names, business contact details (email, phone, company) and message content of supplier contacts and sales leads; invoice details; workspace members’ account details.</p>

      <h2>4. Processor obligations</h2>
      <ul>
        <li>Process only on documented instructions from the Controller (including these terms and the Controller’s use of the product).</li>
        <li>Ensure people with access are bound by confidentiality.</li>
        <li>Apply appropriate security: workspace isolation, encryption in transit, private file storage, role-based access, audit logging, and encryption of integration secrets at rest.</li>
        <li>Assist the Controller with data subject requests and security obligations where reasonable.</li>
        <li>Notify the Controller without undue delay, and within [72 hours], after becoming aware of a personal data breach.</li>
      </ul>

      <h2>5. Sub-processors</h2>
      <p>The Controller authorises the sub-processors listed in the privacy policy. We will give [30 days’] notice of new sub-processors, during which the Controller may object.</p>

      <h2>6. International transfers</h2>
      <p>[Describe transfer mechanisms, e.g. Standard Contractual Clauses, for providers outside the Controller’s region.]</p>

      <h2>7. Audits</h2>
      <p>On reasonable request, we will provide information needed to demonstrate compliance with this agreement. [Define audit scope and frequency.]</p>

      <h2>8. Deletion and return</h2>
      <p>The Controller can export its data at any time. On closure of the workspace, personal data is deleted within 30 days, except where retention is required by law.</p>

      <p className="pt-4">To sign a countersigned copy, email {SITE.contactEmail}.</p>
    </LegalPage>
  );
}
