"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { OrganizationSwitcher, UserButton } from "@clerk/nextjs";
import {
  Activity,
  FileText,
  LayoutDashboard,
  LayoutGrid,
  ListChecks,
  Settings,
  ShoppingCart,
  Users,
  Workflow,
} from "lucide-react";

const NAV = [
  { href: "", label: "Overview", icon: LayoutDashboard },
  { href: "/invoices", label: "Invoices", icon: FileText },
  { href: "/purchase-orders", label: "Purchase orders", icon: ShoppingCart },
  { href: "/leads", label: "Leads", icon: Users },
  { href: "/approvals", label: "Approvals", icon: ListChecks },
  { href: "/workflows", label: "Workflows", icon: Workflow },
  { href: "/activity", label: "Activity", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function WorkspaceSidebar({
  slug,
  workspaceName,
  role,
  organizationsEnabled,
}: {
  slug: string;
  workspaceName: string;
  role: string;
  organizationsEnabled: boolean;
}) {
  const pathname = usePathname();
  const base = `/w/${slug}`;

  return (
    <aside className="w-64 shrink-0 flex flex-col border-r border-zinc-800 bg-zinc-900">
      <div className="p-6 flex items-center gap-2">
        <div className="w-8 h-8 bg-white rounded-md flex items-center justify-center">
          <LayoutGrid className="w-5 h-5 text-black" />
        </div>
        <h1 className="text-xl font-bold text-white tracking-tight">NextFlow</h1>
      </div>

      <div className="px-4 pb-4">
        {organizationsEnabled ? (
          // Switching sets the active Clerk org; /w then redirects to that workspace.
          <OrganizationSwitcher
            afterSelectOrganizationUrl="/w"
            afterSelectPersonalUrl="/w"
            afterCreateOrganizationUrl="/w"
            appearance={{ elements: { rootBox: "w-full", organizationSwitcherTrigger: "w-full text-white" } }}
          />
        ) : (
          <div className="px-3 py-2 rounded-md bg-zinc-800 text-sm text-white truncate">{workspaceName}</div>
        )}
        <div className="px-3 mt-2 text-xs text-zinc-500">Role: {role.toLowerCase()}</div>
      </div>

      <nav className="flex-1 px-4 space-y-1">
        {NAV.map(({ href, label, icon: Icon }) => {
          const target = `${base}${href}`;
          const active = href === "" ? pathname === base : pathname.startsWith(target);
          return (
            <Link
              key={label}
              href={target}
              className={`flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                active
                  ? "bg-zinc-800 text-white"
                  : "text-zinc-400 hover:text-white hover:bg-zinc-800/60"
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </Link>
          );
        })}
      </nav>

      <div className="p-4 border-t border-zinc-800 flex items-center gap-3">
        <UserButton />
        <span className="text-sm font-medium text-zinc-300">My Account</span>
      </div>
    </aside>
  );
}
