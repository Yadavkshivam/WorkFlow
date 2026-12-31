"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { OrganizationSwitcher, UserButton } from "@clerk/nextjs";
import { AppIcon } from "@/components/apps/AppIcon";
import {
  Activity,
  Gauge,
  FileText,
  LayoutDashboard,
  LayoutGrid,
  ListChecks,
  Settings,
  ShoppingCart,
  Sparkles,
  Users,
  Workflow,
} from "lucide-react";

const NAV = [
  { href: "/create", label: "Create", icon: Sparkles, editorOnly: true },
  { href: "", label: "Overview", icon: LayoutDashboard },
  { href: "/invoices", label: "Invoices", icon: FileText },
  { href: "/purchase-orders", label: "Purchase orders", icon: ShoppingCart },
  { href: "/leads", label: "Leads", icon: Users },
  { href: "/approvals", label: "Approvals", icon: ListChecks },
  { href: "/workflows", label: "Workflows", icon: Workflow },
  { href: "/activity", label: "Activity", icon: Activity },
  { href: "/usage", label: "Usage", icon: Gauge, adminOnly: true },
  { href: "/settings", label: "Settings", icon: Settings },
];

export type WorkspaceSidebarProps = {
  slug: string;
  workspaceName: string;
  role: string;
  organizationsEnabled: boolean;
  apps?: { slug: string; name: string; icon: string }[];
};

/** What is in the menu. WorkspaceShell puts it beside the page, or in a drawer on small screens. */
export function WorkspaceSidebar({
  slug,
  workspaceName,
  role,
  organizationsEnabled,
  apps = [],
}: WorkspaceSidebarProps) {
  const pathname = usePathname();
  const base = `/w/${slug}`;

  return (
    <>
      <div className="p-6 flex items-center gap-2">
        <div className="w-8 h-8 bg-white rounded-md flex items-center justify-center">
          <LayoutGrid className="w-5 h-5 text-black" />
        </div>
        <p className="text-xl font-bold text-white tracking-tight">NextFlow</p>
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

      <nav className="flex-1 overflow-y-auto px-4 pb-4 space-y-1">
        {NAV.filter((item) => (!("adminOnly" in item) || role === "OWNER" || role === "ADMIN") && (!("editorOnly" in item) || role !== "VIEWER")).map(({ href, label, icon: Icon }) => {
          const target = `${base}${href}`;
          const active = href === "" ? pathname === base : pathname.startsWith(target);
          return (
            <Link
              key={label}
              href={target}
              aria-current={active ? "page" : undefined}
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

        <div className="pt-5">
          <Link
            href={`${base}/apps`}
            className={`block px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider transition-colors ${
              pathname === `${base}/apps` ? "text-white" : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            Apps
          </Link>
          {apps.length === 0 ? (
            <p className="px-3 py-1 text-xs text-zinc-600">Create one and publish it to see it here.</p>
          ) : (
            apps.map((app) => {
              const target = `${base}/apps/${app.slug}`;
              const active = pathname === target;
              return (
                <Link
                  key={app.slug}
                  href={target}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                    active ? "bg-pink-500/15 text-pink-200" : "text-zinc-400 hover:text-white hover:bg-zinc-800/60"
                  }`}
                >
                  <AppIcon icon={app.icon} className="w-4 h-4 shrink-0" />
                  <span className="truncate">{app.name}</span>
                </Link>
              );
            })
          )}
        </div>
      </nav>

      <div className="p-4 border-t border-zinc-800 flex items-center gap-3">
        <UserButton />
        <span className="text-sm font-medium text-zinc-300">My Account</span>
      </div>
    </>
  );
}
