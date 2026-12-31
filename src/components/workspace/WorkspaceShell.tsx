"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { WorkspaceSidebar, type WorkspaceSidebarProps } from "./WorkspaceSidebar";

// The menu needs 256 px. Below this width (Tailwind's lg) it is a drawer over
// the page, opened with a button.
const WIDE = "(min-width: 64rem)";

/** The frame of every signed-in page: menu and content. */
export function WorkspaceShell({ children, ...menu }: WorkspaceSidebarProps & { children: ReactNode }) {
  const pathname = usePathname();
  // Open for one address: following a link in the menu closes it.
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === pathname;
  const openButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const opener = openButton.current;
    closeButton.current?.focus();
    const close = () => setOpenAt(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    const wide = window.matchMedia(WIDE);
    window.addEventListener("keydown", onKey);
    wide.addEventListener("change", close); // the phone was turned
    return () => {
      window.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", close);
      opener?.focus();
    };
  }, [open]);

  return (
    <div className="flex h-dvh w-full flex-col bg-zinc-950 lg:flex-row">
      <header inert={open} className="flex shrink-0 items-center gap-3 border-b border-zinc-800 bg-zinc-900 px-2 py-1.5 lg:hidden">
        <button
          ref={openButton}
          type="button"
          onClick={() => setOpenAt(pathname)}
          aria-label="Open menu"
          aria-expanded={open}
          aria-controls="workspace-menu"
          className="flex h-11 w-11 items-center justify-center rounded-md text-zinc-300 hover:bg-zinc-800 hover:text-white"
        >
          <Menu className="h-6 w-6" />
        </button>
        <p className="min-w-0 truncate font-semibold text-white">{menu.workspaceName}</p>
      </header>

      {open && <div data-testid="menu-backdrop" className="fixed inset-0 z-40 bg-black/60 lg:hidden" onClick={() => setOpenAt(null)} />}
      <aside
        id="workspace-menu"
        role={open ? "dialog" : undefined}
        aria-modal={open || undefined}
        aria-label="Menu"
        className={`flex w-64 shrink-0 flex-col border-r border-zinc-800 bg-zinc-900 max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-50 max-lg:w-72 max-lg:max-w-[85vw] max-lg:transition-transform motion-reduce:transition-none ${
          open ? "" : "max-lg:invisible max-lg:-translate-x-full"
        }`}
      >
        {open && (
          <button
            ref={closeButton}
            type="button"
            onClick={() => setOpenAt(null)}
            aria-label="Close menu"
            className="absolute right-2 top-4 flex h-11 w-11 items-center justify-center rounded-md text-zinc-300 hover:bg-zinc-800 hover:text-white lg:hidden"
          >
            <X className="h-6 w-6" />
          </button>
        )}
        <WorkspaceSidebar {...menu} />
      </aside>

      <main inert={open} className="min-h-0 min-w-0 flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
