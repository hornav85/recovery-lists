"use client";

import Link from "next/link";
import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { PublicUser } from "@/lib/db";
import { AGENT_VIEW_COOKIE, showsAdminUi } from "@/lib/view-mode";

function writeAgentViewCookie(on: boolean) {
  if (on) {
    document.cookie = `${AGENT_VIEW_COOKIE}=1; path=/; SameSite=Lax`;
  } else {
    document.cookie = `${AGENT_VIEW_COOKIE}=; path=/; SameSite=Lax; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  }
}

export function AppShell({
  user,
  agentView = false,
  children,
}: {
  user: PublicUser;
  agentView?: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const adminUi = showsAdminUi(user.role, agentView);

  useEffect(() => {
    if (user.mustChangePassword) {
      router.replace("/change-password");
    }
  }, [user.mustChangePassword, router]);

  async function logout() {
    writeAgentViewCookie(false);
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  function toggleAgentView() {
    const next = !agentView;
    writeAgentViewCookie(next);
    if (next && pathname.startsWith("/admin")) {
      router.push("/lists");
    }
    router.refresh();
  }

  return (
    <>
      <header className="topbar">
        <Link href="/" className="brand">
          Recovery <span>Lists</span>
        </Link>
        <nav className="nav">
          {user.role === "admin" ? (
            <button type="button" className="btn secondary view-toggle" onClick={toggleAgentView}>
              {agentView ? "Switch to admin view" : "Switch to agent view"}
            </button>
          ) : null}
          <Link href="/lists">Recovery list</Link>
          <Link href="/additional-lists">Additional list</Link>
          {adminUi && (
            <>
              <Link href="/admin/dashboard">Dashboard</Link>
              <Link href="/admin/reports">Reports</Link>
              <Link href="/admin/calls">Call log</Link>
              <Link href="/admin/users">Users</Link>
              <Link href="/admin/statuses">Statuses</Link>
              <Link href="/admin/sync">Sync</Link>
            </>
          )}
          <span className="muted" style={{ fontSize: "0.85rem" }}>
            {user.displayName} ({user.role}
            {agentView ? " · agent view" : ""})
          </span>
          <button type="button" className="linkish" onClick={logout}>
            Log out
          </button>
        </nav>
      </header>
      <main className="container">{children}</main>
    </>
  );
}
