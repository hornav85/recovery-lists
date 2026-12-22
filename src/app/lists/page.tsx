import Link from "next/link";
import { redirect } from "next/navigation";
import { AdditionalSearchHits } from "@/components/AdditionalSearchHits";
import { AdminLeadSearch } from "@/components/AdminLeadSearch";
import { AppShell } from "@/components/AppShell";
import { ListDateControls } from "@/components/ListDateControls";
import { PhoneLink } from "@/components/PhoneLink";
import { ATTEMPT_BUCKETS, parseAttemptBucket, bucketLabel } from "@/lib/attempts";
import { getSessionUser } from "@/lib/auth";
import { ensureFixtureLeads } from "@/lib/db";
import { adminUiEnabled, isAgentView } from "@/lib/view-mode-server";
import {
  countByAttemptBucket,
  getAllVisibleLeads,
  getAssignedAttemptBuckets,
  getAssignedStatuses,
  getQueueForAttemptBucket,
  getQueueForStatus,
  todayCountsForRecoveryQueue,
  type QueueLead,
} from "@/lib/leads";
import { applyQueueView, filterQueueBySearch, listViewSearch, parseQueueSort, sortLabel } from "@/lib/queue-filters";
import { searchVisibleManualRows } from "@/lib/manual-lists";
import { normalizeStatus } from "@/lib/statuses";
import { ResultsCsvDownload } from "@/components/ResultsCsvDownload";

function buildHref(opts: {
  status?: string;
  attempts?: string;
  view?: string;
  sort?: string;
  from?: string;
  to?: string;
  q?: string;
  find?: string;
}) {
  const p = new URLSearchParams();
  if (opts.view === "attempts") p.set("view", "attempts");
  if (opts.status) p.set("status", opts.status);
  if (opts.attempts) p.set("attempts", opts.attempts);
  if (opts.sort && opts.sort !== "attempts") p.set("sort", opts.sort);
  if (opts.from) p.set("from", opts.from);
  if (opts.to) p.set("to", opts.to);
  if (opts.q) p.set("q", opts.q);
  if (opts.find) p.set("find", opts.find);
  const q = p.toString();
  return q ? `/lists?${q}` : "/lists";
}

function QueueTable({
  queue,
  returnQuery,
  showList = false,
  empty = "No visible leads in this list.",
}: {
  queue: QueueLead[];
  returnQuery: string;
  showList?: boolean;
  empty?: string;
}) {
  if (queue.length === 0) {
    return <p className="muted">{empty}</p>;
  }
  return (
    <div style={{ overflowX: "auto" }}>
      <table className="table">
        <thead>
          <tr>
            {showList ? <th>List</th> : null}
            <th>Name</th>
            <th>Phone</th>
            <th>Outcome</th>
            <th>Notes</th>
            <th>Today</th>
            <th>Attempts</th>
            <th>Status</th>
            <th>Appt</th>
          </tr>
        </thead>
        <tbody>
          {queue.map((lead) => {
            const notes = (lead.latest_attempt?.notes || "").trim();
            return (
              <tr key={lead.id}>
                {showList ? (
                  <td>
                    <span className="badge">{normalizeStatus(lead.status) || "—"}</span>
                  </td>
                ) : null}
                <td>
                  <Link href={returnQuery ? `/leads/${lead.id}?${returnQuery}` : `/leads/${lead.id}`}>
                    {lead.name || "—"}
                  </Link>
                </td>
                <td>
                  <PhoneLink phone={lead.phone} />
                </td>
                <td>
                  {lead.latest_attempt ? (
                    <span className="badge">{lead.latest_attempt.outcome}</span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td style={{ whiteSpace: "pre-wrap", maxWidth: "18rem" }}>
                  {notes || <span className="muted">—</span>}
                </td>
                <td>
                  {lead.dialedToday ? (
                    <span className="badge">Dialed</span>
                  ) : (
                    <span className="badge warn">Pending</span>
                  )}
                </td>
                <td>
                  {lead.attempt_count >= 6 ? (
                    <span className="badge warn">{lead.attempt_count} · burned</span>
                  ) : (
                    <span className="badge">{lead.attempt_count}</span>
                  )}
                </td>
                <td>
                  <span className="badge">{lead.status || "—"}</span>
                </td>
                <td>{lead.appointment_date || lead.date_col || "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default async function ListsPage({
  searchParams,
}: {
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
  const adminUi = await adminUiEnabled(user);
  const agentView = user.role === "admin" && (await isAgentView());

  const statuses = await getAssignedStatuses(user.id, user.role);
  const attemptBuckets = await getAssignedAttemptBuckets(user.id, user.role);
  const sp = await searchParams;
  const view = sp.view === "attempts" ? "attempts" : "status";
  const attemptFilter = parseAttemptBucket(sp.attempts);
  const sort = parseQueueSort(sp.sort);
  const fromYmd = sp.from && /^\d{4}-\d{2}-\d{2}$/.test(sp.from) ? sp.from : "";
  const toYmd = sp.to && /^\d{4}-\d{2}-\d{2}$/.test(sp.to) ? sp.to : "";
  // Admins can filter the open list (q). Everyone can search all lists (find)
  // so agents can log inbound calls for people not on their assigned queues.
  const searchQuery = adminUi ? (sp.q || "").trim() : "";
  const findQuery = (sp.find || "").trim();
  const allMatches = findQuery
    ? filterQueueBySearch(await getAllVisibleLeads(), findQuery)
    : [];
  const additionalMatches = findQuery ? await searchVisibleManualRows(findQuery) : [];

  const activeStatus =
    view === "status" ? sp.status || statuses[0]?.name || "" : "";
  const activeAttemptBucket =
    view === "attempts"
      ? attemptFilter || attemptBuckets[0] || null
      : attemptFilter;

  let rawQueue: QueueLead[] = [];
  let listForToday: QueueLead[] = [];
  let bucketCounts: Record<string, number> = {};
  let title = "";

  if (view === "attempts" && activeAttemptBucket) {
    const allowed = user.role === "admin" ? null : statuses.map((s) => s.name);
    rawQueue = await getQueueForAttemptBucket(activeAttemptBucket, allowed);
    listForToday = rawQueue;
    title = `${bucketLabel(activeAttemptBucket)} (all assigned statuses)`;
  } else if (activeStatus) {
    const full = await getQueueForStatus(activeStatus);
    listForToday = full;
    bucketCounts = countByAttemptBucket(full);
    rawQueue = activeAttemptBucket
      ? full.filter((lead) => lead.attempt_bucket === activeAttemptBucket)
      : full;
    title = activeAttemptBucket
      ? `${activeStatus} · ${bucketLabel(activeAttemptBucket)}`
      : activeStatus;
  }

  const viewed = applyQueueView(rawQueue, { sort, fromYmd, toYmd });
  const queue = searchQuery ? filterQueueBySearch(viewed, searchQuery) : viewed;
  const todayAll = todayCountsForRecoveryQueue(listForToday);
  const todayView = todayCountsForRecoveryQueue(queue);

  const persist = {
    view: view === "attempts" ? "attempts" : undefined,
    status: view === "status" ? activeStatus || undefined : undefined,
    attempts: activeAttemptBucket || undefined,
    sort: sort !== "attempts" ? sort : undefined,
    from: fromYmd || undefined,
    to: toYmd || undefined,
    q: searchQuery || undefined,
    find: findQuery || undefined,
  };

  return (
    <AppShell user={user} agentView={agentView}>
      <h1>Recovery lists</h1>
      <AdminLeadSearch
        query={findQuery}
        paramName="find"
        label="Find a person (all lists)"
        placeholder="Name, phone, or any lead field — for inbound calls too"
        baseParams={{
          view: view === "attempts" ? "attempts" : undefined,
          status: view === "status" ? activeStatus || undefined : undefined,
          attempts: activeAttemptBucket || undefined,
          sort: sort !== "attempts" ? sort : undefined,
          from: fromYmd || undefined,
          to: toYmd || undefined,
          q: searchQuery || undefined,
        }}
      />
      {findQuery ? (
        <div className="card">
          <h2>
            All lists{" "}
            <span className="muted" style={{ fontWeight: 400 }}>
              ({allMatches.length + additionalMatches.length})
            </span>
          </h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Matches for “{findQuery}” in every recovery list and additional list. Open the person
            and log the outcome under your name, even if the list is not assigned to you.
          </p>
          {allMatches.length === 0 && additionalMatches.length === 0 ? (
            <p className="muted">No leads match in any list.</p>
          ) : (
            <>
              {allMatches.length > 0 ? (
                <QueueTable
                  queue={allMatches}
                  showList
                  returnQuery={listViewSearch({
                    view: view === "attempts" ? "attempts" : undefined,
                    status: view === "status" ? activeStatus || undefined : undefined,
                    attempts: activeAttemptBucket || undefined,
                    sort,
                    from: fromYmd || undefined,
                    to: toYmd || undefined,
                    q: searchQuery || undefined,
                    find: findQuery || undefined,
                  })}
                />
              ) : null}
              <AdditionalSearchHits hits={additionalMatches} find={findQuery} />
            </>
          )}
        </div>
      ) : null}
      <p className="muted">
        Status lists use each prospect&apos;s <strong>latest appointment</strong> only. Every saved
        outcome counts as its own attempt (same-day redials add another). The live outcome stays on
        the row; attempt tabs (0, 1, 2…) move up the next Pacific day. Recovered/DNC stay visible
        through the end of today, then drop off. Sheet DNC hides immediately.{" "}
        <strong>Burned out</strong> = 6+ attempts before today.
      </p>

      {adminUi && statuses.length > 0 ? (
        <div className="card" style={{ marginBottom: "0.85rem" }}>
          <h2 style={{ marginTop: 0, marginBottom: "0.35rem" }}>Hand off results</h2>
          <p className="muted" style={{ marginTop: 0, marginBottom: "0.65rem" }}>
            Download a full recovery list (or all of them) with last outcome, notes, and attempts —
            ready to send back if another group takes over.
          </p>
          <ResultsCsvDownload
            kind="recovery"
            defaultValue={view === "status" && activeStatus ? activeStatus : undefined}
            options={statuses.map((s) => ({ value: s.name, label: s.name }))}
          />
        </div>
      ) : null}

      <div className="tabs" style={{ marginBottom: "0.5rem" }}>
        <Link
          href={buildHref({
            status: statuses[0]?.name,
            sort: persist.sort,
            from: persist.from,
            to: persist.to,
            q: persist.q,
            find: persist.find,
          })}
          className={`tab ${view === "status" ? "active" : ""}`}
        >
          By status
        </Link>
        <Link
          href={buildHref({
            view: "attempts",
            attempts: attemptBuckets[0] || "0",
            sort: persist.sort,
            from: persist.from,
            to: persist.to,
            q: persist.q,
            find: persist.find,
          })}
          className={`tab ${view === "attempts" ? "active" : ""}`}
        >
          By attempts
        </Link>
      </div>

      {view === "status" && statuses.length === 0 ? (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>
            No status lists assigned. Ask an admin to assign status lists, or open{" "}
            <strong>By attempts</strong> if attempt buckets were assigned.
          </p>
        </div>
      ) : null}

      {view === "status" && statuses.length > 0 && (
        <>
          <div className="tabs">
            {statuses.map((s) => (
              <Link
                key={s.id}
                href={buildHref({
                  status: s.name,
                  attempts: activeAttemptBucket || undefined,
                  sort: persist.sort,
                  from: persist.from,
                  to: persist.to,
                  q: persist.q,
            find: persist.find,
                })}
                className={`tab ${s.name === activeStatus ? "active" : ""}`}
              >
                {s.name}
              </Link>
            ))}
          </div>

          <div className="tabs">
            <Link
              href={buildHref({
                status: activeStatus,
                sort: persist.sort,
                from: persist.from,
                to: persist.to,
                q: persist.q,
            find: persist.find,
              })}
              className={`tab ${!activeAttemptBucket ? "active" : ""}`}
            >
              All attempts
              {activeStatus
                ? ` (${Object.values(bucketCounts).reduce((a, b) => a + b, 0) || rawQueue.length})`
                : ""}
            </Link>
            {ATTEMPT_BUCKETS.map((b) => {
              const count = bucketCounts[b.id] ?? 0;
              return (
                <Link
                  key={b.id}
                  href={buildHref({
                    status: activeStatus,
                    attempts: b.id,
                    sort: persist.sort,
                    from: persist.from,
                    to: persist.to,
                    q: persist.q,
            find: persist.find,
                  })}
                  className={`tab ${activeAttemptBucket === b.id ? "active" : ""} ${
                    b.id === "burned" ? "warn-tab" : ""
                  }`}
                >
                  {b.label}
                  {activeStatus ? ` (${count})` : ""}
                </Link>
              );
            })}
          </div>
        </>
      )}

      {view === "attempts" && (
        <>
          {attemptBuckets.length === 0 ? (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>
                No attempt lists assigned. Ask an admin to assign attempt buckets (e.g. 1 attempt,
                Burned out).
              </p>
            </div>
          ) : (
            <div className="tabs">
              {attemptBuckets.map((id) => (
                <Link
                  key={id}
                  href={buildHref({
                    view: "attempts",
                    attempts: id,
                    sort: persist.sort,
                    from: persist.from,
                    to: persist.to,
                    q: persist.q,
            find: persist.find,
                  })}
                  className={`tab ${activeAttemptBucket === id ? "active" : ""} ${
                    id === "burned" ? "warn-tab" : ""
                  }`}
                >
                  {bucketLabel(id)}
                </Link>
              ))}
            </div>
          )}
        </>
      )}

      {(view === "status" ? Boolean(activeStatus) : Boolean(activeAttemptBucket)) && (
        <>
        <div className="card" style={{ marginBottom: "0.85rem" }}>
          <h2 style={{ marginTop: 0, marginBottom: "0.35rem" }}>
            Today{view === "status" && activeStatus ? ` on ${activeStatus}` : ""}
          </h2>
          <p className="muted" style={{ marginTop: 0, marginBottom: "0.75rem" }}>
            Resets each Pacific midnight. Pending = no outcome saved today. Dialed = at least one
            outcome logged today. Attempts = how many outcomes have been saved (including redials
            today). Attempt tabs move up the next day.
          </p>
          <div className="row" style={{ flexWrap: "wrap", gap: "0.65rem" }}>
            <span className="badge warn">Pending today · {todayAll.pendingToday}</span>
            <span className="badge">Dialed today · {todayAll.dialedToday}</span>
            <span className="badge">On this list · {todayAll.total}</span>
            {activeAttemptBucket || searchQuery || fromYmd || toYmd ? (
              <span className="muted" style={{ fontSize: "0.9rem" }}>
                This view: {todayView.pendingToday} pending · {todayView.dialedToday} dialed ·{" "}
                {todayView.total} shown
              </span>
            ) : null}
          </div>
        </div>
        <div className="card">
          <h2>
            {title}{" "}
            <span className="muted" style={{ fontWeight: 400 }}>
              ({queue.length}
              {queue.length !== viewed.length
                ? ` of ${viewed.length}`
                : queue.length !== rawQueue.length
                  ? ` of ${rawQueue.length}`
                  : ""})
            </span>
          </h2>

          {adminUi ? (
            <AdminLeadSearch
              query={searchQuery}
              label="Search this list"
              placeholder="Filter the open list"
              baseParams={{
                view: view === "attempts" ? "attempts" : undefined,
                status: view === "status" ? activeStatus || undefined : undefined,
                attempts: activeAttemptBucket || undefined,
                sort: sort !== "attempts" ? sort : undefined,
                from: fromYmd || undefined,
                to: toYmd || undefined,
                find: findQuery || undefined,
              }}
            />
          ) : null}

          <ListDateControls
            baseParams={{
              view: view === "attempts" ? "attempts" : undefined,
              status: view === "status" ? activeStatus || undefined : undefined,
              attempts: activeAttemptBucket || undefined,
              q: searchQuery || undefined,
              find: findQuery || undefined,
            }}
            sort={sort}
            fromYmd={fromYmd}
            toYmd={toYmd}
          />

          <div
            className="row"
            style={{ marginTop: 0, marginBottom: "0.75rem", justifyContent: "space-between" }}
          >
            <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
              {sortLabel(sort)}
              {fromYmd || toYmd
                ? ` · appointment filter ${fromYmd || "…"} → ${toYmd || "…"}`
                : ""}
              {searchQuery ? ` · this list “${searchQuery}”` : ""}.
            </p>
            {adminUi ? (
              <a
                className="btn secondary"
                href={`/api/lists/export?${new URLSearchParams({
                  ...(view === "attempts" ? { view: "attempts" } : {}),
                  ...(view === "status" && activeStatus ? { status: activeStatus } : {}),
                  ...(activeAttemptBucket ? { attempts: activeAttemptBucket } : {}),
                  ...(sort !== "attempts" ? { sort } : {}),
                  ...(fromYmd ? { from: fromYmd } : {}),
                  ...(toYmd ? { to: toYmd } : {}),
                  ...(searchQuery ? { q: searchQuery } : {}),
                }).toString()}`}
              >
                Download CSV
              </a>
            ) : null}
          </div>
          <QueueTable
            queue={queue}
            returnQuery={listViewSearch({
              view: view === "attempts" ? "attempts" : undefined,
              status: view === "status" ? activeStatus || undefined : undefined,
              attempts: activeAttemptBucket || undefined,
              sort,
              from: fromYmd || undefined,
              to: toYmd || undefined,
              q: searchQuery || undefined,
              find: findQuery || undefined,
            })}
          />
        </div>
        </>
      )}
    </AppShell>
  );
}
