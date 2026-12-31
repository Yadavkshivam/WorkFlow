import Link from "next/link";
import { OrganizationSwitcher, UserButton } from "@clerk/nextjs";
import type { AccessProblem } from "@/lib/auth/page-access";

/** Says why somebody can't use a page or a workspace, and where they can go instead. */
export function AccessNotice({ problem }: { problem: AccessProblem }) {
  if (problem.reason === "role") {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-8">
        <h1 className="text-2xl font-bold text-white">Not for your role</h1>
        <p className="mt-3 text-zinc-300">{problem.text}</p>
      </div>
    );
  }
  return (
    <main className="flex min-h-dvh items-center justify-center bg-zinc-950 p-4 text-white">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 sm:p-8">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">You can&apos;t open this workspace</h1>
          <UserButton />
        </div>
        <p role="alert" className="mt-4 text-zinc-200">{problem.text}</p>
        <p className="mt-6 text-sm text-zinc-400">You can go on in your personal workspace or another team. Choose it here:</p>
        <div className="mt-2">
          <OrganizationSwitcher
            afterSelectOrganizationUrl="/w"
            afterSelectPersonalUrl="/w"
            afterCreateOrganizationUrl="/w"
            appearance={{ elements: { rootBox: "w-full", organizationSwitcherTrigger: "w-full text-white" } }}
          />
        </div>
        <Link href="/w" className="mt-6 inline-block text-sm text-purple-300 underline underline-offset-2">Try again</Link>
      </div>
    </main>
  );
}
