import { pageAccess } from "@/lib/auth/page-access";
import { AccessNotice } from "@/components/workspace/AccessNotice";
import { PageHeader } from "@/components/workspace/ComingSoon";
import { usageReport } from "@/modules/observability/usage-report";

export const dynamic = "force-dynamic";

const number = (value: number) => value.toLocaleString("en-US");
const money = (value: number | null) => (value === null ? "—" : `$${value.toFixed(2)}`);

export default async function UsagePage() {
  const { ctx, problem } = await pageAccess("ADMIN");
  if (problem) return <AccessNotice problem={problem} />;
  const { workspace } = ctx;
  const { usage, jobs, pricesConfigured, costIsUpperBound } = await usageReport(workspace.id);
  const cell = "px-3 py-2 text-right tabular-nums";

  return (
    <div className="min-h-full bg-zinc-950 text-white">
      <PageHeader title="Usage" description="Monthly work, AI tokens and estimated AI cost for this workspace, plus background job health." />
      <div className="px-4 sm:px-8 py-8 max-w-5xl space-y-10">
        <section>
          <h2 className="text-sm font-semibold text-zinc-200 mb-3">By month</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-zinc-400">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left font-medium">Month</th>
                  <th scope="col" className={cell}>Invoices</th>
                  <th scope="col" className={cell}>Leads</th>
                  <th scope="col" className={cell}>AI calls</th>
                  <th scope="col" className={cell}>Input tokens</th>
                  <th scope="col" className={cell}>Output tokens</th>
                  <th scope="col" className={cell}>Est. AI cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-900">
                {usage.map((row) => (
                  <tr key={row.period}>
                    <td className="whitespace-nowrap px-3 py-2 text-zinc-200">{row.period}</td>
                    <td className={cell}>{number(row.invoices)}</td>
                    <td className={cell}>{number(row.leads)}</td>
                    <td className={cell}>{number(row.aiCalls)}</td>
                    <td className={cell}>{number(row.inputTokens)}</td>
                    <td className={cell}>{number(row.outputTokens)}</td>
                    <td className={cell}>{money(row.estimatedCostUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!pricesConfigured && (
            <p className="mt-3 text-xs text-zinc-400">Cost is shown once AI_PRICES_JSON is set (US dollars per million tokens per model). Token counts are always recorded.</p>
          )}
          {costIsUpperBound && (
            <p className="mt-3 text-xs text-zinc-400">Several model prices are set and monthly tokens are not split by model, so cost uses the highest price: an upper bound.</p>
          )}
        </section>

        <section>
          <h2 className="text-sm font-semibold text-zinc-200 mb-3">Background jobs (last 7 days)</h2>
          {jobs.length === 0 ? (
            <p className="text-sm text-zinc-400">No background job has failed in the last 7 days.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-zinc-400">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-left font-medium">Job</th>
                    <th scope="col" className={cell}>Failures (7 days)</th>
                    <th scope="col" className={cell}>Still unresolved</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900">
                  {jobs.map((job) => (
                    <tr key={job.job}>
                      <td className="px-3 py-2 text-zinc-200">{job.job}</td>
                      <td className={cell}>{number(job.failures)}</td>
                      <td className={`${cell} ${job.unresolved > 0 ? "text-amber-300" : ""}`}>{number(job.unresolved)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-xs text-zinc-400">Details and links for unresolved failures are on the Activity page.</p>
        </section>
      </div>
    </div>
  );
}
