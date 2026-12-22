import Link from "next/link";
import { redirect } from "next/navigation";
import { AdditionalListManager } from "@/components/AdditionalListManager";
import { AdditionalSearchHits } from "@/components/AdditionalSearchHits";
import { AdminLeadSearch } from "@/components/AdminLeadSearch";
import { AppShell } from "@/components/AppShell";
import { PhoneLink } from "@/components/PhoneLink";
import { ResultsCsvDownload } from "@/components/ResultsCsvDownload";
import { ATTEMPT_BUCKETS, parseAttemptBucket, bucketLabel } from "@/lib/attempts";
import { getSessionUser } from "@/lib/auth";
import { ensureFixtureLeads } from "@/lib/db";
import { adminUiEnabled, isAgentView } from "@/lib/view-mode-server";
import { getAllVisibleLeads } from "@/lib/leads";
import {
  getAssignedManualLists,
  getManualQueue,
  isOutcomeNotesColumn,
  isPhoneColumn,
  listManualLists,
  manualRowMatchesSearch,
  searchVisibleManualRows,
  todayCountsForQueue,
  type ManualQueueRow,
} from "@/lib/manual-lists";
import { filterQueueBySearch } from "@/lib/queue-filters";

function buildHref(opts: { list?: number; attempts?: string; q?: string; find?: string }) {
  const p = new URLSearchParams();
  if (opts.list) p.set("list", String(opts.list));
  if (opts.attempts) p.set("attempts", opts.attempts);
  if (opts.q) p.set("q", opts.q);
  if (opts.find) p.set("find", opts.find);
  const q = p.toString();
  return q ? `/additional-lists?${q}` : "/additional-lists";
}

function prospectHref(rowId: number, opts: { list?: number; attempts?: string; q?: string; find?: string }) {
  const q = buildHref(opts).split("?")[1];
  return q ? `/additional-lists/${rowId}?${q}` : `/additional-lists/${rowId}`;
}

function formatLastOutcome(row: ManualQueueRow): { outcome: string; notes: string } {
  const latest = row.latest_attempt;
  if (!latest) return { outcome: "", notes: "" };
  return {
    outcome: latest.outcome || "",
    notes: (latest.notes || "").trim(),
  };
}

function QueueTable({
  columns,
  queue,
  listId,
  attempts,
  q,
  find,
  empty = "No visible prospects in this list.",
}: {
  columns: string[];
  queue: ManualQueueRow[];
  listId: number;
  attempts?: string;
  q?: string;
  find?: string;
  empty?: string;
}) {
  if (queue.length === 0) {
    return <p className="muted">{empty}</p>;
  }

  const nameColumn =
    columns.find((column) => {
      const key = column.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      return (
        key === "name" ||
        key === "full name" ||
        key === "client" ||
        key === "client name" ||
        key === "prospect" ||
        key === "prospect name" ||
        key === "customer" ||
        key === "customer name" ||
        key === "contact" ||
        key === "contact name"
      );
    }) || columns.find((column) => !isPhoneColumn(column) && !isOutcomeNotesColumn(column));

  const phoneColumn = columns.find((column) => isPhoneColumn(column));
  const extraColumns = columns.filter(
    (column) =>
      column !== nameColumn &&
      column !== phoneColumn &&
      !isOutcomeNotesColumn(column),
  );

  return (
    <div style={{ overflowX: "auto" }}>
      <table className="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Phone</th>
            <th>Outcome</th>
            <th>Notes</th>
            <th>Today</th>
            <th>Attempts</th>
            {extraColumns.map((column) => (
              <th key={column}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {queue.map((row) => {
            const { outcome, notes } = formatLastOutcome(row);
            const nameValue = nameColumn
              ? row.fields[nameColumn] || row.name || "—"
              : row.name || "—";
            const phoneValue = phoneColumn
              ? row.fields[phoneColumn] || row.phone
              : row.phone;
            return (
              <tr key={row.id}>
                <td>
                  <Link href={prospectHref(row.id, { list: listId, attempts, q, find })}>
                    {nameValue}
                  </Link>
                </td>
                <td>
                  <PhoneLink phone={phoneValue} />
                </td>
                <td>
                  {outcome ? (
                    <span className="badge">{outcome}</span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td style={{ whiteSpace: "pre-wrap", maxWidth: "18rem" }}>
                  {notes || <span className="muted">—</span>}
                </td>
                <td>
                  {row.dialedToday ? (
                    <span className="badge">Dialed</span>
                  ) : (
                    <span className="badge warn">Pending</span>
                  )}
                </td>
                <td>
                  {row.attempt_count >= 6 ? (
                    <span className="badge warn">{row.attempt_count} · burned</span>
                  ) : (
                    <span className="badge">{row.attempt_count}</span>
                  )}
                </td>
                {extraColumns.map((column) => (
                  <td key={column}>
                    {isPhoneColumn(column) ? (
                      <PhoneLink phone={row.fields[column] || row.phone} />
                    ) : (
                      row.fields[column] || "—"
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default async function AdditionalListsPage({
  searchParams,
}: {
  searchParams: Promise<{ list?: string; attempts?: string; q?: string; find?: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  await ensureFixtureLeads();
  const adminUi = await adminUiEnabled(user);
  const agentView = user.role === "admin" && (await isAgentView());

  const lists = await getAssignedManualLists(user.id, user.role);
  // Admins can hand off any uploaded list even before it is assigned to an agent.
  const allUploaded = adminUi ? await listManualLists() : [];
  const exportChoices = adminUi
    ? allUploaded.map((list) => ({ value: String(list.id), label: list.name }))
    : lists.map((list) => ({ value: String(list.id), label: list.name }));
  const sp = await searchParams;
  const requested = Number(sp.list);
  const active = lists.find((list) => list.id === requested) || lists[0] || null;
  const attemptFilter = parseAttemptBucket(sp.attempts);
  const searchQuery = adminUi ? (sp.q || "").trim() : "";
  // Everyone can search all lists (find) for inbound calls off their assignment.
  const findQuery = (sp.find || "").trim();
  const full = active ? await getManualQueue(active.id) : { columns: [], queue: [] };
  const recoveryMatches = findQuery
    ? filterQueueBySearch(await getAllVisibleLeads(), findQuery)
    : [];
  const additionalMatches = findQuery ? await searchVisibleManualRows(findQuery) : [];
  const counts: Record<string, number> = {};
  for (const bucket of ATTEMPT_BUCKETS) counts[bucket.id] = 0;
  for (const row of full.queue) {
    counts[row.attempt_bucket] = (counts[row.attempt_bucket] || 0) + 1;
  }
  const inBucket = attemptFilter
    ? full.queue.filter((row) => row.attempt_bucket === attemptFilter)
    : full.queue;
  const filtered = searchQuery
    ? inBucket.filter((row) => manualRowMatchesSearch(row, searchQuery))
    : inBucket;
  const todayAll = todayCountsForQueue(full.queue);
  const todayView = todayCountsForQueue(filtered);

  return (
    <AppShell user={user} agentView={agentView}>
      <h1>Additional lists</h1>
      <p className="muted">
        Separate from the Database sync. Each uploaded file is its own list. Every saved outcome
        counts as a new attempt (same-day redials add another). The live outcome stays on the row;
        attempt tabs move up the next Pacific day.
      </p>

      {adminUi && exportChoices.length > 0 ? (
        <div className="card" style={{ marginBottom: "0.85rem" }}>
          <h2 style={{ marginTop: 0, marginBottom: "0.35rem" }}>Hand off results</h2>
          <p className="muted" style={{ marginTop: 0, marginBottom: "0.65rem" }}>
            Download one additional list or all of them in a single CSV with last outcome, notes,
            and attempts — ready to send back if another group takes over.
          </p>
          <ResultsCsvDownload
            kind="additional"
            defaultValue={
              active
                ? String(active.id)
                : exportChoices[0]?.value
            }
            options={exportChoices}
          />
        </div>
      ) : null}

      <AdminLeadSearch
        hrefBase="/additional-lists"
        query={findQuery}
        paramName="find"
        label="Find a person (all lists)"
        placeholder="Name, phone, or any lead field — for inbound calls too"
        baseParams={{
          list: active ? String(active.id) : undefined,
          attempts: attemptFilter || undefined,
          q: searchQuery || undefined,
        }}
      />
      {findQuery ? (
        <div className="card">
          <h2>
            All lists{" "}
            <span className="muted" style={{ fontWeight: 400 }}>
              ({recoveryMatches.length + additionalMatches.length})
            </span>
          </h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Matches for “{findQuery}” in every recovery list and additional list. Open the person
            and log the outcome under your name, even if the list is not assigned to you.
          </p>
          {recoveryMatches.length === 0 && additionalMatches.length === 0 ? (
            <p className="muted">No leads match in any list.</p>
          ) : (
            <>
              {recoveryMatches.length > 0 ? (
                <div style={{ overflowX: "auto" }}>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>List</th>
                        <th>Name</th>
                        <th>Phone</th>
                        <th>Attempts</th>
                        <th>Last attempt</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recoveryMatches.map((lead) => (
                        <tr key={`r-${lead.id}`}>
                          <td>
                            <span className="badge">{lead.status || "—"}</span>
                          </td>
                          <td>
                            <Link
                              href={`/leads/${lead.id}?${new URLSearchParams({
                                ...(lead.status ? { status: lead.status } : {}),
                                find: findQuery,
                              }).toString()}`}
                            >
                              {lead.name || "—"}
                            </Link>
                          </td>
                          <td>
                            <PhoneLink phone={lead.phone} />
                          </td>
                          <td>{lead.attempt_count}</td>
                          <td>
                            {lead.latest_attempt ? (
                              <span className="badge">{lead.latest_attempt.outcome}</span>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              <AdditionalSearchHits hits={additionalMatches} find={findQuery} q={searchQuery} />
            </>
          )}
        </div>
      ) : null}
      {adminUi ? <AdditionalListManager lists={allUploaded} /> : null}

      {lists.length === 0 ? (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>
            {adminUi
              ? "Upload a list above, then assign agents on Users."
              : "No additional lists assigned. Ask an admin to assign you."}
          </p>
        </div>
      ) : (
        active && (
          <>
            <div className="tabs">
              {lists.map((list) => (
                <Link
                  key={list.id}
                  href={buildHref({
                    list: list.id,
                    attempts: attemptFilter || undefined,
                    q: searchQuery || undefined,
                    find: findQuery || undefined,
                  })}
                  className={`tab ${list.id === active.id ? "active" : ""}`}
                >
                  {list.name}
                </Link>
              ))}
            </div>

            <div className="card" style={{ marginBottom: "0.85rem" }}>
              <h2 style={{ marginTop: 0, marginBottom: "0.35rem" }}>Today on {active.name}</h2>
              <p className="muted" style={{ marginTop: 0, marginBottom: "0.75rem" }}>
                Resets each Pacific midnight. Pending = no outcome saved today. Dialed = at least
                one outcome logged today. Attempts = how many outcomes have been saved (including
                redials today). Attempt tabs move up the next day.
              </p>
              <div className="row" style={{ flexWrap: "wrap", gap: "0.65rem" }}>
                <span className="badge warn">Pending today · {todayAll.pendingToday}</span>
                <span className="badge">Dialed today · {todayAll.dialedToday}</span>
                <span className="badge">On this list · {todayAll.total}</span>
                {attemptFilter ? (
                  <span className="muted" style={{ fontSize: "0.9rem" }}>
                    This tab: {todayView.pendingToday} pending · {todayView.dialedToday} dialed ·{" "}
                    {todayView.total} shown
                  </span>
                ) : null}
              </div>
            </div>

            <div className="tabs">
              <Link
                href={buildHref({
                  list: active.id,
                  q: searchQuery || undefined,
                  find: findQuery || undefined,
                })}
                className={`tab ${!attemptFilter ? "active" : ""}`}
              >
                All attempts ({full.queue.length})
              </Link>
              {ATTEMPT_BUCKETS.map((bucket) => (
                <Link
                  key={bucket.id}
                  href={buildHref({
                    list: active.id,
                    attempts: bucket.id,
                    q: searchQuery || undefined,
                    find: findQuery || undefined,
                  })}
                  className={`tab ${attemptFilter === bucket.id ? "active" : ""} ${
                    bucket.id === "burned" ? "warn-tab" : ""
                  }`}
                >
                  {bucket.label} ({counts[bucket.id] || 0})
                </Link>
              ))}
            </div>
            <div className="card">
              <h2>
                {active.name}
                {attemptFilter ? ` · ${bucketLabel(attemptFilter)}` : ""}{" "}
                <span className="muted" style={{ fontWeight: 400 }}>
                  ({filtered.length})
                </span>
              </h2>
              {adminUi ? (
                <AdminLeadSearch
                  hrefBase="/additional-lists"
                  query={searchQuery}
                  label="Search this list"
                  placeholder="Filter the open list"
                  baseParams={{
                    list: String(active.id),
                    attempts: attemptFilter || undefined,
                    find: findQuery || undefined,
                  }}
                />
              ) : null}
              <QueueTable
                columns={full.columns}
                queue={filtered}
                listId={active.id}
                attempts={attemptFilter || undefined}
                q={searchQuery || undefined}
                find={findQuery || undefined}
                empty={searchQuery ? "No prospects match this search." : undefined}
              />
            </div>
          </>
        )
      )}
    </AppShell>
  );
}
