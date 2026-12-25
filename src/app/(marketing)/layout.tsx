import Link from "next/link";
import { LayoutGrid } from "lucide-react";
import { SITE } from "@/lib/site";

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      <header className="border-b border-zinc-800/60">
        <div className="mx-auto max-w-6xl px-6 py-4 flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2 font-bold text-white">
            <span className="w-7 h-7 bg-white rounded-md flex items-center justify-center">
              <LayoutGrid className="w-4 h-4 text-black" />
            </span>
            {SITE.name}
          </Link>
          <nav className="hidden sm:flex items-center gap-5 text-sm text-zinc-400">
            <Link href="/pricing" className="hover:text-white">Pricing</Link>
            <Link href="/docs" className="hover:text-white">Docs</Link>
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <Link href="/sign-in" className="text-zinc-300 hover:text-white">Sign in</Link>
            <Link href="/sign-up" className="rounded-md bg-white px-3 py-1.5 font-semibold text-black hover:bg-zinc-200">Start free</Link>
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-zinc-800/60 text-sm text-zinc-400">
        <div className="mx-auto max-w-6xl px-6 py-8 flex flex-wrap gap-x-6 gap-y-2">
          <span>© {new Date().getFullYear()} {SITE.legalEntity}</span>
          <Link href="/pricing" className="hover:text-zinc-300">Pricing</Link>
          <Link href="/docs" className="hover:text-zinc-300">Docs</Link>
          <Link href="/privacy" className="hover:text-zinc-300">Privacy</Link>
          <Link href="/terms" className="hover:text-zinc-300">Terms</Link>
          <Link href="/dpa" className="hover:text-zinc-300">DPA</Link>
          <a href={`mailto:${SITE.contactEmail}`} className="hover:text-zinc-300">{SITE.contactEmail}</a>
          <span className="w-full text-xs">We only use cookies needed to keep you signed in. No advertising or analytics cookies.</span>
        </div>
      </footer>
    </div>
  );
}
