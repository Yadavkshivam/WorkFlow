import { appOrigin } from '@/lib/app-url';
import { SITE } from '@/lib/site';

export const dynamic = 'force-dynamic'; // the address is only known while running

// A short description for AI assistants (llmstxt.org).
export function GET(req: Request) {
  const origin = appOrigin(req.headers, req.url);
  const text = `# ${SITE.name}

> ${SITE.description}

- People describe a task in their own words, in any language. NextFlow builds a form and the steps behind it, which they try on a real example, correct in words and publish.
- Tools read text, photos and files with AI, work out numbers exactly in code, can wait for a person's approval, save records and call other services.
- Published tools run on the website, in a Chrome side panel (right-click text or a picture, insert the answer into the page), through an API, on a schedule and for AI assistants over MCP.
- Two ready-made modules are included: invoice checks against purchase orders, and lead follow-up.

## Pages

- [Home](${origin}/)
- [Documentation](${origin}/docs)
- [Pricing](${origin}/pricing)
- [Privacy](${origin}/privacy)
`;
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
