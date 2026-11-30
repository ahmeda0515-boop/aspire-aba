import type { ReactNode } from "react";
import { Link } from "wouter";
import { ArrowLeft, HeartHandshake, LogOut } from "lucide-react";
import { useAuth } from "@/lib/useAuth";

/** Minimal layout for the family portal. Shows no staff navigation. */
export function PortalLayout({ title, backHref, children }: { title?: string; backHref?: string; children: ReactNode }) {
  const { user, logout } = useAuth();
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(" ") || user?.email || "";

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-[#040B1B] text-white">
        <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <Link href="/portal" className="flex items-center gap-2 font-semibold">
            <HeartHandshake className="w-5 h-5 text-teal-300" />
            Family Portal
          </Link>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden sm:inline text-white/70 truncate max-w-[14rem]">{name}</span>
            <button type="button" onClick={logout} className="flex items-center gap-1.5 text-white/80 hover:text-white">
              <LogOut className="w-4 h-4" /> Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-4 py-6 space-y-5">
        {(title || backHref) && (
          <div className="flex items-center gap-2">
            {backHref && (
              <Link href={backHref} className="p-1.5 -ml-1.5 rounded-lg text-muted-foreground hover:bg-white" aria-label="Back">
                <ArrowLeft className="w-5 h-5" />
              </Link>
            )}
            {title && <h1 className="text-2xl font-bold text-foreground">{title}</h1>}
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
