import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { LegalPage } from "@/components/marketing/LegalPage";
import { SITE } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Privacy policy",
  description: "What NextFlow and its Chrome extension collect, why, who processes it, and how to delete it.",
  path: "/privacy",
});

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy" updated="[date]">
      <p>This policy explains what {SITE.legalEntity} (“we”) collects when you use {SITE.name}, why, and the choices you have.</p>

      <h2>What we collect</h2>
      <ul>
        <li><strong>Account details</strong> — name, email and sign-in data, handled by our authentication provider.</li>
        <li><strong>Workspace content</strong> — the tools you make, what you put in them and what they answer, invoices and other files you upload, purchase orders, leads and notes you or your integrations add, and the records created from them.</li>
        <li><strong>Usage and security records</strong> — an activity log of sensitive actions, monthly usage counts, and technical logs (IP address, browser) used to keep the service secure.</li>
        <li><strong>Billing details</strong> — handled by our payment provider; we never see full card numbers.</li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To provide the service: building and running your tools, extracting invoice fields, running checks, scoring leads and drafting follow-ups you ask for.</li>
        <li>To secure the service, prevent abuse and enforce plan limits.</li>
        <li>To bill paid plans and to contact you about your account.</li>
      </ul>
      <p>We do not sell personal data and do not use your workspace content to train AI models.</p>

      <h2 id="chrome">The Chrome extension</h2>
      <p>The {SITE.name} extension has one purpose: running your {SITE.name} tools on the page you are on. It handles only what that needs.</p>
      <ul>
        <li><strong>What it reads, and when</strong> — the text you selected, or the picture you clicked, at the moment you choose {SITE.name} in the right-click menu or press a button in the panel. When you press <em>Insert</em>, it looks for the box your cursor is in. It runs nothing on pages by itself and does not record which pages you visit.</li>
        <li><strong>What it sends</strong> — what you put in a tool’s form, including that text or picture, when you press <em>Run</em>, <em>Try it</em> or <em>Build it for me</em>; over https, only to this website. AI steps pass it on to the AI provider named below. It goes to other services only when the tool has a step for that. Pictures are made smaller first, and the place and other data a camera stored are removed.</li>
        <li><strong>What it keeps in your browser</strong> — the key of your connection with your account and workspace name, the list of tools, unfinished drafts, and your last 20 results with the title and website of the page a text came from. A request that is not confirmed yet is kept until it is.</li>
        <li><strong>How to delete it</strong> — <em>Disconnect</em> in the extension’s settings, or removing the extension, deletes everything above from the browser. <em>Disconnect</em> also ends the connection here and gives back access to other websites. Results can be deleted one by one or all at once. What a tool answered is also in its history on this website, and is deleted with the tool or the workspace.</li>
        <li><strong>Access to other websites</strong> — some pages keep their pictures and embedded parts to themselves. Chrome then asks you once, for that one website. You can say no and still paste a screenshot.</li>
      </ul>
      <p>The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements. We don’t sell it, use it for advertising or credit decisions, or let people read it, except when you ask us to for support, when security needs it, or when the law requires it. If this changes, we tell you before it does.</p>

      <h2>Who processes it for us</h2>
      <p>We use these sub-processors: Clerk (authentication), Neon (database), Cloudflare R2 (file storage), Groq or Anthropic (AI workflows, extraction, scoring and drafting), Trigger.dev (background jobs), Stripe (payments), Resend (notification email), Vercel (hosting), Upstash (rate limiting) and Sentry (error monitoring), where enabled. [Confirm this list and add each provider’s region before launch.]</p>

      <h2>Retention</h2>
      <p>Workspace content is kept until you delete it or close your workspace, then removed within 30 days, except where the law requires us to keep records longer. Backups expire on their normal schedule. [Confirm periods.]</p>

      <h2>Cookies</h2>
      <p>We only use cookies that are strictly necessary to sign you in and keep your session secure. We don’t use advertising or analytics cookies.</p>

      <h2>Your rights</h2>
      <p>Depending on where you live (for example under the GDPR or India’s Digital Personal Data Protection Act), you can ask to access, correct, export or delete your personal data, or object to some processing. Email {SITE.contactEmail}. If a lead’s data was added to {SITE.name} by one of our customers, that customer is responsible for it and we will forward your request to them.</p>

      <h2>Contact</h2>
      <p>{SITE.legalEntity}, {SITE.address} · {SITE.contactEmail}. [Add a grievance officer / data protection contact if required in your jurisdiction.]</p>
    </LegalPage>
  );
}
