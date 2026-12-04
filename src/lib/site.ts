// Public-facing details. Set the NEXT_PUBLIC_* values before launch; the
// placeholders are deliberately obvious so they can't ship unnoticed.
export const SITE = {
  name: 'NextFlow',
  tagline: 'Invoices checked. Leads followed up. You approve every step.',
  legalEntity: process.env.NEXT_PUBLIC_LEGAL_ENTITY || '[Your company legal name]',
  address: process.env.NEXT_PUBLIC_LEGAL_ADDRESS || '[Registered address]',
  contactEmail: process.env.NEXT_PUBLIC_CONTACT_EMAIL || 'support@example.com',
  jurisdiction: process.env.NEXT_PUBLIC_LEGAL_JURISDICTION || '[Governing law and courts]',
};
