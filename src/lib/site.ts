// Public-facing details. Set the NEXT_PUBLIC_* values before launch; the
// placeholders are deliberately obvious so they can't ship unnoticed.
export const SITE = {
  name: 'NextFlow',
  title: 'NextFlow: build your own AI tools and use them on any web page',
  tagline: 'Describe the task you keep repeating. Get your own tool for it.',
  description:
    'Say in plain words what you do again and again. NextFlow builds a small AI tool for it that you try, correct and use on the website or inside Chrome.',
  legalEntity: process.env.NEXT_PUBLIC_LEGAL_ENTITY || '[Your company legal name]',
  address: process.env.NEXT_PUBLIC_LEGAL_ADDRESS || '[Registered address]',
  contactEmail: process.env.NEXT_PUBLIC_CONTACT_EMAIL || 'support@example.com',
  jurisdiction: process.env.NEXT_PUBLIC_LEGAL_JURISDICTION || '[Governing law and courts]',
};

// Where the Chrome extension can be installed. Empty until it is in the Chrome
// Web Store: the website then explains how to add it by hand.
export const CHROME_STORE_URL = /^https:\/\/(chromewebstore|chrome)\.google\.com\//.test(process.env.NEXT_PUBLIC_CHROME_STORE_URL ?? '') ? process.env.NEXT_PUBLIC_CHROME_STORE_URL! : '';
