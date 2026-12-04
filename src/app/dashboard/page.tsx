import { redirect } from "next/navigation";

// Workflows moved to /w/[slug]/workflows; keep old links working.
export default function DashboardPage() {
  redirect("/w");
}
