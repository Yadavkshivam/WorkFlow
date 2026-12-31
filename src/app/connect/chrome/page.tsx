import type { Metadata } from 'next';
import { OrganizationSwitcher } from '@clerk/nextjs';
import { pageAccess } from '@/lib/auth/page-access';
import { hasRole } from '@/lib/auth/roles';
import { fetchUserContact } from '@/lib/members';
import { answerUrl, hearsAboutLeavers, parseConnectRequest, type ConnectProblem } from '@/modules/apps/chrome';
import { ConnectForm } from './ConnectForm';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Connect Chrome', robots: { index: false } };

const OTHER_WAY = 'Until then you can connect with an API key: in the extension, open Settings, then Other ways to connect.';
const PROBLEMS: Record<ConnectProblem, string> = {
  invalid: 'This page is opened by the NextFlow extension. Click its icon in Chrome and press Connect.',
  'not-set-up': `Connecting with one click is not set up on this server yet. Whoever runs it has to set CHROME_EXTENSION_IDS. ${OTHER_WAY}`,
  'unknown-extension': `This extension is not one this server knows. If you trust it, whoever runs the server can add its id to CHROME_EXTENSION_IDS. ${OTHER_WAY}`,
};

function Page({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-950 p-4 text-white">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 sm:p-8">
        <h1 className="text-2xl font-bold">Connect Chrome to NextFlow</h1>
        {children}
      </div>
    </main>
  );
}

// Opened by the Chrome extension in a small window (see src/modules/apps/chrome.ts).
export default async function ConnectChromePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const request = parseConnectRequest(params);
  if (typeof request === 'string') return <Page><p className="mt-4 text-zinc-300">{PROBLEMS[request]}</p></Page>;

  const { ctx, problem } = await pageAccess();
  const fields = { client_id: request.clientId, redirect_uri: request.redirectUri, state: request.state, code_challenge: request.challenge };
  const here = `/connect/chrome?${new URLSearchParams(fields)}`;
  const switcher = <OrganizationSwitcher afterSelectOrganizationUrl={here} afterSelectPersonalUrl={here} appearance={{ elements: { organizationSwitcherTrigger: 'text-white' } }} />;
  if (problem) {
    return (
      <Page>
        <p role="alert" className="mt-5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">{problem.text}</p>
        <div className="mt-4 text-sm text-zinc-400">You can connect your personal workspace or another team:{switcher}</div>
      </Page>
    );
  }
  const { userId, workspace, role } = ctx;
  const contact = await fetchUserContact(userId).catch(() => null);
  const canConnect = hasRole(role, 'OPERATOR') && hearsAboutLeavers(workspace);

  return (
    <Page>
      <dl className="mt-5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-zinc-400">Workspace</dt>
        <dd className="font-semibold">{workspace.name}</dd>
        <dt className="text-zinc-400">Account</dt>
        <dd className="break-all font-semibold">{contact?.email ?? contact?.name ?? userId}</dd>
      </dl>
      {process.env.NEXT_PUBLIC_CLERK_ORGANIZATIONS_ENABLED === 'true' && (
        <div className="mt-4 text-sm text-zinc-400">
          Another workspace?
          {switcher}
        </div>
      )}
      {canConnect ? (
        <>
          <p className="mt-5 text-sm text-zinc-300">The extension in this browser can then run every tool of this workspace, and create and change tools, as you. Disconnect any time in the extension or in NextFlow under Settings.</p>
          <p className="mt-3 text-xs text-zinc-400">The text, pictures and files you put in a tool are sent to NextFlow and, for AI steps, to its AI provider. <a href="/privacy#chrome" target="_blank" className="underline hover:text-white">What the extension reads, sends and keeps</a></p>
          <ConnectForm fields={{ ...fields, workspace_id: workspace.id }} cancelUrl={answerUrl(request, { error: 'access_denied' })} />
        </>
      ) : (
        <p role="alert" className="mt-5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
          {hasRole(role, 'OPERATOR')
            ? `Connecting is not set up for teams on this server yet. Whoever runs it has to set CLERK_WEBHOOK_SIGNING_SECRET, so that people who leave lose access. ${OTHER_WAY}`
            : 'Your role in this workspace can look at tools but not run them. Ask an Admin for access.'}
        </p>
      )}
    </Page>
  );
}
