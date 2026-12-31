"use client";

import { useState, useTransition } from "react";
import { deleteWorkspaceAction } from "@/actions/workspace";
import { attempt } from "@/lib/requests";

export function DataControls({ slug, personal, retentionDays }: { slug: string; personal: boolean; retentionDays: number }) {
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function remove() {
    setError(null);
    startTransition(async () => {
      const result = await attempt(() => deleteWorkspaceAction(confirm));
      if (!result.ok) return setError(result.error);
      window.location.assign("/w");
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-sm font-semibold text-zinc-200">Export all data</h3>
        <p className="mt-1 text-sm text-zinc-400">One JSON file with invoices, purchase orders, leads, workflows, apps, usage and the activity log. Secrets are left out, also what HTTP steps send: their headers, bodies and full addresses are replaced by dots. To move a workflow with them, use Export JSON on its canvas. Invoice files are downloaded from each invoice.</p>
        <a href="/api/workspace/export" className="mt-3 inline-block rounded-md border border-zinc-700 px-4 py-2 text-sm text-zinc-200 hover:border-zinc-500">Download export</a>
      </div>

      <div className="rounded-xl border border-red-900/60 p-4">
        <h3 className="text-sm font-semibold text-red-300">Delete this workspace</h3>
        <p className="mt-1 text-sm text-zinc-400">
          {personal
            ? "Erases all of this workspace's data and files now. This cannot be undone. You get a new, empty workspace next time you open the app."
            : `Closes the workspace for every member now and erases its data and files after ${retentionDays} days. Delete the organization in Clerk too if you no longer need it.`}
        </p>
        <label className="mt-3 block text-sm text-zinc-400">
          Type <span className="font-mono text-zinc-200">{slug}</span> to confirm
          <input
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            className="mt-1 block w-full max-w-sm rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
            autoComplete="off"
          />
        </label>
        <button
          type="button"
          disabled={pending || confirm.trim() !== slug}
          onClick={remove}
          className="mt-3 rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50"
        >
          {pending ? "Deleting…" : "Delete workspace"}
        </button>
        {error ? <p role="alert" className="mt-2 text-sm text-red-400">{error}</p> : null}
      </div>
    </div>
  );
}
