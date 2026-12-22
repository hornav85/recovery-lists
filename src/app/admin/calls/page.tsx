"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import type { PublicUser } from "@/lib/db";
import { ATTEMPT_OUTCOMES } from "@/lib/statuses";
import { adminSessionAllowed } from "@/lib/view-mode";

type CallRow = {
  attemptId: number;
  dialedAt: string;
  agentDisplayName: string;
  outcome: string;
  notes: string;
  leadName: string;
  phone: string;
  address: string;
  project: string;
  listStatus: string;
  appointmentDate: string;
  sheetNotes: string;
  leadRowId: number | null;
  source: "sheet" | "additional";
};

type AgentOpt = { id: number; username: string; display_name: string; deleted_at?: string | null };

function pacific(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    timeZone: "America/Los_Angeles",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function CallLog() {
  const router = useRouter();
  const params = useSearchParams();
  const [me, setMe] = useState<PublicUser | null>(null);
  const [agents, setAgents] = useState<AgentOpt[]>([]);
  const [rows, setRows] = useState<CallRow[]>([]);
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");

  const preset = params.get("preset") || (params.get("day") ? "day" : "today");
  const day = params.get("day") || "";
  const from = params.get("from") || "";
  const to = params.get("to") || "";
  const agentId = params.get("agentId") || "";
  const outcome = params.get("outcome") || "";
  const status = params.get("status") || "";

  const query = useMemo(() => {
    const p = new URLSearchParams();
    if (preset === "day" && day) p.set("day", day);
    else {
      p.set("preset", preset);
      if (preset === "custom") {
        if (from) p.set("from", from);
        if (to) p.set("to", to);
      }
    }
    if (agentId) p.set("agentId", agentId);
    if (outcome) p.set("outcome", outcome);
    if (status) p.set("status", status);
    return p.toString();
  }, [preset, day, from, to, agentId, outcome, status]);

  const setFilter = useCallback(
    (key: string, value: string) => {
      const p = new URLSearchParams(params.toString());
      if (value) p.set(key, value);
      else p.delete(key);
      if (key === "preset") {
        if (value !== "day") p.delete("day");
        if (value !== "custom") {
          p.delete("from");
          p.delete("to");
        }
      }
      router.replace(`/admin/calls?${p.toString()}`);
    },
    [params, router],
  );

  useEffect(() => {
    (async () => {
      const meRes = await fetch("/api/auth/me");
      if (!meRes.ok) {
        router.push("/login");
        return;
      }
      const meData = await meRes.json();
      if (!adminSessionAllowed(meData)) {
        router.push("/lists");
        return;
      }
      setMe(meData.user);
    })();
  }, [router]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/reports/calls?${query}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not load calls");
        return;
      }
      setRows(data.rows || []);
      setAgents(data.agents || []);
      setLabel(data.range?.label || "");
    } catch {
      setError("Network error");
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    if (me) load();
  }, [me, load]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.leadName, r.phone, r.address, r.notes, r.agentDisplayName, r.listStatus]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [rows, search]);

  if (!me) return <div className="container muted">Loading…</div>;

  const agentName = agents.find((a) => String(a.id) === agentId)?.display_name;
  const outcomeOptions = [...ATTEMPT_OUTCOMES, "Other"];

  return (
    <AppShell user={me}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "end", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ marginBottom: "0.25rem" }}>Call log</h1>
          <p className="muted" style={{ margin: 0 }}>
            {label}
            {agentName ? ` · ${agentName}` : ""}
            {outcome ? ` · ${outcome}` : ""}
            {status ? ` · ${status}` : ""} — {rows.length} dial{rows.length === 1 ? "" : "s"}
          </p>
        </div>
        <div className="row" style={{ gap: "0.5rem" }}>
          <Link className="btn secondary" href="/admin/dashboard">
            Back to dashboard
          </Link>
          <a className="btn" href={`/api/admin/reports/calls?${query}&format=csv`}>
            Download this list (CSV)
          </a>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ flexWrap: "wrap", gap: "0.75rem", alignItems: "end" }}>
          <label className="field">
            Range
            <select value={preset} onChange={(e) => setFilter("preset", e.target.value)}>
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
              <option value="week">This week</option>
              <option value="month">This month</option>
              <option value="day">One day</option>
              <option value="custom">Custom range</option>
            </select>
          </label>
          {preset === "day" && (
            <label className="field">
              Day
              <input type="date" value={day} onChange={(e) => setFilter("day", e.target.value)} />
            </label>
          )}
          {preset === "custom" && (
            <>
              <label className="field">
                From
                <input type="date" value={from} onChange={(e) => setFilter("from", e.target.value)} />
              </label>
              <label className="field">
                To
                <input type="date" value={to} onChange={(e) => setFilter("to", e.target.value)} />
              </label>
            </>
          )}
          <label className="field">
            Agent
            <select value={agentId} onChange={(e) => setFilter("agentId", e.target.value)}>
              <option value="">All agents</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.display_name}
                  {a.deleted_at ? " — deleted" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Outcome
            <select value={outcome} onChange={(e) => setFilter("outcome", e.target.value)}>
              <option value="">All outcomes</option>
              {outcomeOptions.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Find
            <input
              type="search"
              placeholder="Name, phone, notes…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          {status && (
            <button className="btn secondary" type="button" onClick={() => setFilter("status", "")}>
              Clear list filter ({status})
            </button>
          )}
        </div>
      </div>

      {error && <div className="error">{error}</div>}

      <div className="card" style={{ overflowX: "auto" }}>
        {loading ? (
          <p className="muted">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="muted">No dials match these filters.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Dialed (PT)</th>
                <th>Agent</th>
                <th>Outcome</th>
                <th>Agent notes</th>
                <th>Client</th>
                <th>Phone</th>
                <th>Address</th>
                <th>List</th>
                <th>Appt</th>
                <th>Project</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={`${r.source}-${r.attemptId}`}>
                  <td style={{ whiteSpace: "nowrap" }}>{pacific(r.dialedAt)}</td>
                  <td>{r.agentDisplayName}</td>
                  <td>
                    <span className={`badge ${r.outcome === "Recovered" ? "ok" : ""}`}>
                      {r.outcome}
                    </span>
                  </td>
                  <td style={{ minWidth: 220, whiteSpace: "pre-wrap" }}>{r.notes || "—"}</td>
                  <td>
                    {r.leadRowId ? (
                      <Link href={`/leads/${r.leadRowId}`}>{r.leadName || "(no name)"}</Link>
                    ) : (
                      r.leadName || "—"
                    )}
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {r.phone ? <a href={`tel:${r.phone}`}>{r.phone}</a> : "—"}
                  </td>
                  <td>{r.address || "—"}</td>
                  <td>{r.listStatus || "—"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{r.appointmentDate || "—"}</td>
                  <td>{r.project || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </AppShell>
  );
}

export default function AdminCallsPage() {
  return (
    <Suspense fallback={<div className="container muted">Loading…</div>}>
      <CallLog />
    </Suspense>
  );
}
