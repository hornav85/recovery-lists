import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { PhoneLink } from "@/components/PhoneLink";
import { AttemptForm } from "@/components/AttemptForm";
import { getSessionUser } from "@/lib/auth";
import { ensureFixtureLeads } from "@/lib/db";
import {
  agentCanAccessLead,
  agentIsAssignedLead,
  getLeadDetail,
  type AttemptRow,
  type LeadDb,
} from "@/lib/leads";
import { listsPath } from "@/lib/queue-filters";
import { formatPacific } from "@/lib/reports";

function noteWhen(iso: string | null | undefined, fallback = "—"): string {
  if (!iso) return fallback;
  const formatted = formatPacific(iso);
  return formatted || fallback;
}

function LeadFields({
  lead,
}: {
  lead: {
    name: string | null;
    phone: string | null;
    address: string | null;
    status: string | null;
    appointment_date: string | null;
    date_col: string | null;
    meeting_time: string | null;
    project: string | null;
    agent: string | null;
    team: string | null;
    source: string | null;
    language: string | null;
    prospect_id: string | null;
    lead_id: string | null;
  };
}) {
  return (
    <dl className="dl">
      <dt>Name</dt>
      <dd>{lead.name || "—"}</dd>
      <dt>Phone</dt>
      <dd>
        <PhoneLink phone={lead.phone} />
      </dd>
      <dt>Address</dt>
      <dd>{lead.address || "—"}</dd>
      <dt>Status</dt>
      <dd>
        <span className="badge">{lead.status || "—"}</span>
      </dd>
      <dt>Appointment</dt>
      <dd>{lead.appointment_date || lead.date_col || "—"}</dd>
      <dt>Meeting time</dt>
      <dd>{lead.meeting_time || "—"}</dd>
      <dt>Project</dt>
      <dd>{lead.project || "—"}</dd>
      <dt>Sheet agent</dt>
      <dd>{lead.agent || "—"}</dd>
      <dt>Team</dt>
      <dd>{lead.team || "—"}</dd>
      <dt>Source</dt>
      <dd>{lead.source || "—"}</dd>
      <dt>Language</dt>
      <dd>{lead.language || "—"}</dd>
      <dt>Prospect ID</dt>
      <dd>{lead.prospect_id || "—"}</dd>
      <dt>Lead ID</dt>
      <dd>{lead.lead_id || "—"}</dd>
    </dl>
  );
}

type DisplayNote = {
  key: string;
  sourceLabel: string;
  who: string;
  when: string;
  detail?: string;
  body: string;
};

/** Column S + sheet Q notes + prior sheet-row notes + app attempt notes. */
function NotesPanel({
  active,
  history,
  attempts,
}: {
  active: LeadDb;
  history: LeadDb[];
  attempts: AttemptRow[];
}) {
  const sheetWho = (active.agent || "").trim() || "Database";
  const sheetWhen = noteWhen(active.synced_at, "from Database");

  const entries: DisplayNote[] = [];

  const followups = (active.notes_followups || "").trim();
  if (followups) {
    entries.push({
      key: `db-followups-${active.id}`,
      sourceLabel: "Database note",
      who: sheetWho,
      when: sheetWhen,
      body: followups,
    });
  }

  const sheetNotes = (active.notes || "").trim();
  if (sheetNotes) {
    entries.push({
      key: `db-notes-${active.id}`,
      sourceLabel: "Database note",
      who: sheetWho,
      when: sheetWhen,
      body: sheetNotes,
    });
  }

  for (const a of attempts) {
    const body = (a.notes || "").trim();
    if (!body) continue;
    entries.push({
      key: `attempt-${a.id}`,
      sourceLabel: "Agent note",
      who: a.agent_display_name || "Agent",
      when: noteWhen(a.created_at),
      detail: a.outcome,
      body,
    });
  }

  for (const h of history) {
    const follow = (h.notes_followups || "").trim();
    const plain = (h.notes || "").trim();
    const who = (h.agent || "").trim() || "Database";
    const when =
      h.appointment_date || h.date_col || noteWhen(h.synced_at, "older Database row");
    if (follow) {
      entries.push({
        key: `hist-follow-${h.id}`,
        sourceLabel: "Database note",
        who,
        when,
        detail: `older row #${h.id}`,
        body: follow,
      });
    }
    if (plain) {
      entries.push({
        key: `hist-notes-${h.id}`,
        sourceLabel: "Database note",
        who,
        when,
        detail: `older row #${h.id}`,
        body: plain,
      });
    }
  }

  return (
    <div style={{ marginTop: "1.1rem", paddingTop: "0.85rem", borderTop: "1px solid var(--border)" }}>
      <h2 style={{ margin: "0 0 0.65rem", fontSize: "1rem" }}>Notes</h2>
      {entries.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          No notes yet.
        </p>
      ) : (
        <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
          {entries.map((n) => (
            <li key={n.key} style={{ marginBottom: "0.65rem" }}>
              <div style={{ marginBottom: "0.2rem" }}>
                <span className="badge">{n.sourceLabel}</span>{" "}
                <span className="muted" style={{ fontSize: "0.85rem" }}>
                  {n.who} · {n.when}
                  {n.detail ? ` · ${n.detail}` : ""}
                </span>
              </div>
              <div style={{ whiteSpace: "pre-wrap" }}>{n.body}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default async function LeadPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    status?: string;
    attempts?: string;
    view?: string;
    sort?: string;
    from?: string;
    to?: string;
    q?: string;
    find?: string;
  }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  await ensureFixtureLeads();

  const { id } = await params;
  const sp = await searchParams;
  const backHref = listsPath({
    view: sp.view,
    status: sp.status,
    attempts: sp.attempts,
    sort: sp.sort,
    from: sp.from,
    to: sp.to,
    q: sp.q,
    find: sp.find,
  });
  const here = new URLSearchParams();
  const q = backHref.split("?")[1];
  if (q) {
    for (const [key, value] of new URLSearchParams(q)) here.set(key, value);
  }
  const leadId = Number(id);
  if (!Number.isFinite(leadId)) notFound();

  if (!(await agentCanAccessLead(user, leadId))) notFound();

  const detail = await getLeadDetail(leadId);
  if (!detail) notFound();

  const { active, history, attempts, hidden, isActiveRow } = detail;
  const assignedToMe = await agentIsAssignedLead(user, active.id);

  return (
    <AppShell user={user}>
      <p>
        <Link href={backHref}>← Back to lists</Link>
      </p>
      <h1>{active.name || "Lead"}</h1>
      <p className="muted">
        Active row is newest by Appointment Date (else DATE). Older sheet rows are display-only
        history for this prospect.
      </p>

      {!assignedToMe && user.role === "agent" ? (
        <div className="card" style={{ marginBottom: "1rem" }}>
          <span className="badge">Inbound / search</span>
          <p className="muted" style={{ marginBottom: 0 }}>
            This person is not on your assigned lists. You can still log today’s outcome and notes —
            they save under your name ({user.displayName}).
          </p>
        </div>
      ) : null}

      {hidden && (
        <div className="error" style={{ marginBottom: "1rem" }}>
          This prospect is hidden from queues (sheet DNC, or Recovered/DNC from a prior day).
          Same-day Recovered/DNC stay on All attempts until the Pacific day ends.
        </div>
      )}

      {!isActiveRow && (
        <div className="card" style={{ marginBottom: "1rem" }}>
          <span className="badge warn">Viewing a history row</span>
          <p className="muted" style={{ marginBottom: 0 }}>
            Attempts attach to the prospect; the active card is{" "}
            <Link href={here.size ? `/leads/${active.id}?${here}` : `/leads/${active.id}`}>
              lead #{active.id}
            </Link>
            .
          </p>
        </div>
      )}

      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.75rem" }}>
          <h2 style={{ margin: 0 }}>Active lead</h2>
          <span className="badge ok">#{active.id}</span>
        </div>
        <LeadFields lead={active} />
        <NotesPanel active={active} history={history} attempts={attempts} />
      </div>

      <div className="card">
        <h2>Log call attempt</h2>
        <AttemptForm leadId={active.id} returnTo={backHref} />
      </div>

      <div className="card">
        <h2>Attempt history</h2>
        {attempts.length === 0 ? (
          <p className="muted">No attempts yet.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>Agent</th>
                <th>Outcome</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {attempts.map((a) => (
                <tr key={a.id}>
                  <td>{a.created_at}</td>
                  <td>{a.agent_display_name}</td>
                  <td>
                    <span className="badge">{a.outcome}</span>
                  </td>
                  <td style={{ whiteSpace: "pre-wrap" }}>{a.notes || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {history.length > 0 && (
        <div className="card">
          <h2>Older sheet rows (display-only)</h2>
          {history.map((h) => (
            <div key={h.id} className="history-block">
              <div className="row" style={{ marginBottom: "0.5rem" }}>
                <span className="badge">#{h.id}</span>
                <span className="muted">
                  {h.appointment_date || h.date_col || "no date"} · {h.status}
                </span>
              </div>
              <LeadFields lead={h} />
              {(h.notes_followups || "").trim() && (
                <div style={{ marginTop: "0.5rem", whiteSpace: "pre-wrap" }}>
                  {(h.notes_followups || "").trim()}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </AppShell>
  );
}
