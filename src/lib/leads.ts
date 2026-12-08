import { type AttemptBucketId, bucketForCount } from "./attempts";
import { sql, type PublicUser } from "./db";
import { ensureStoredPhonesNormalized, normalizePhone } from "./phone";
import { HIDDEN_OUTCOMES, normalizeStatus } from "./statuses";
import { activeSortValue, hasRealLeadInfo } from "./prospect";
import { groupByIdentity, identityTokens } from "./identity";
import { loadDncPhones, scrubPhoneKey } from "./scrub";
import { pacificYmd } from "./time";

export type LeadDb = {
  id: number;
  sheet_row_index: number | null;
  prospect_key: string;
  prospect_id: string | null;
  lead_id: string | null;
  phone: string | null;
  name: string | null;
  address: string | null;
  status: string | null;
  date_col: string | null;
  appointment_date: string | null;
  meeting_time: string | null;
  team: string | null;
  project: string | null;
  agent: string | null;
  source: string | null;
  language: string | null;
  notes: string | null;
  notes_followups: string | null;
  ownership: string | null;
  recovery_agent: string | null;
  challenge: string | null;
  sales_amount: string | null;
  meeting_id: string | null;
  calendar_event_id: string | null;
  welcome_call: string | null;
  confirmed: string | null;
  paid: string | null;
  is_dnc: number;
  synced_at: string;
};

export type AttemptRow = {
  id: number;
  lead_id: number;
  prospect_key: string;
  outcome: string;
  notes: string | null;
  agent_user_id: number;
  agent_display_name: string;
  created_at: string;
};

export type QueueLead = LeadDb & {
  latest_attempt: AttemptRow | null;
  /** Total submitted outcomes (each save counts, including same-day redials). */
  attempt_count: number;
  attempt_bucket: AttemptBucketId;
  /** True when an outcome was saved today (Pacific). */
  dialedToday: boolean;
};

export type RecoveryTodayCounts = {
  total: number;
  dialedToday: number;
  pendingToday: number;
};

type AttemptPersonStats = {
  latest: AttemptRow | null;
  total: number;
  /** Outcomes logged before today — drives attempt tabs until the next Pacific day. */
  beforeToday: number;
  dialedToday: boolean;
};

async function attemptStatsByProspect(): Promise<Map<string, AttemptRow[]>> {
  const rows = await sql<AttemptRow>(
    `SELECT * FROM call_attempts ORDER BY id DESC`,
  );
  const map = new Map<string, AttemptRow[]>();
  for (const row of rows) {
    const list = map.get(row.prospect_key) || [];
    list.push(row);
    map.set(row.prospect_key, list);
  }
  return map;
}

function summarizePersonAttempts(
  keys: string[],
  byKey: Map<string, AttemptRow[]>,
  today: string,
): AttemptPersonStats {
  const all: AttemptRow[] = [];
  for (const key of keys) {
    for (const row of byKey.get(key) || []) all.push(row);
  }
  all.sort((a, b) => b.id - a.id);
  let beforeToday = 0;
  let dialedToday = false;
  for (const row of all) {
    const day = pacificYmd(new Date(row.created_at));
    if (day === today) dialedToday = true;
    else if (day < today) beforeToday++;
  }
  return {
    latest: all[0] || null,
    total: all.length,
    beforeToday,
    dialedToday,
  };
}

/** Attempt-tab count: outcomes before today (Pacific). Today's dials do not move the tab yet. */
export async function attemptCountForKeys(prospectKeys: string[]): Promise<number> {
  if (prospectKeys.length === 0) return 0;
  const today = pacificYmd();
  const rows = await sql<{ created_at: string }>(
    `SELECT created_at FROM call_attempts WHERE prospect_key = ANY($1::text[])`,
    [prospectKeys],
  );
  let beforeToday = 0;
  for (const row of rows) {
    const day = pacificYmd(new Date(row.created_at));
    if (day < today) beforeToday++;
  }
  return beforeToday;
}

export function todayCountsForRecoveryQueue(queue: QueueLead[]): RecoveryTodayCounts {
  let dialedToday = 0;
  for (const row of queue) {
    if (row.dialedToday) dialedToday++;
  }
  return {
    total: queue.length,
    dialedToday,
    pendingToday: queue.length - dialedToday,
  };
}

export async function attemptCountForProspect(prospectKey: string): Promise<number> {
  return attemptCountForKeys([prospectKey]);
}

/**
 * One queue entry per person (see identity.ts). The newest meeting — Appointment
 * Date (sheet column AB), else DATE — decides the list; every other row for that
 * person is history only.
 */
async function buildActiveQueue(leads: LeadDb[]): Promise<QueueLead[]> {
  const groups = groupByIdentity(leads);
  const byKey = await attemptStatsByProspect();
  const today = pacificYmd();
  // DNC on an additional list (or any past DNC dial) must hide the person on recovery too.
  const crossDnc = await loadDncPhones();
  const active: QueueLead[] = [];

  for (const group of groups) {
    const top = { ...group[0], phone: normalizePhone(group[0].phone) };
    // Skip status-formula shells with no real person (name + phone + address).
    if (!hasRealLeadInfo(top)) continue;
    const keys = [...new Set(group.map((r) => r.prospect_key))];
    const stats = summarizePersonAttempts(keys, byKey, today);
    if (isHiddenLead(top, stats.latest ?? undefined)) continue;
    const phoneKey = scrubPhoneKey(top.phone);
    if (phoneKey && crossDnc.has(phoneKey)) continue;
    active.push({
      ...top,
      latest_attempt: stats.latest,
      attempt_count: stats.total,
      // Tabs stay put until the next Pacific day; today's dials still show on the row.
      attempt_bucket: bucketForCount(stats.beforeToday),
      dialedToday: stats.dialedToday,
    });
  }

  // Pending today first, then fewest lifetime attempts.
  active.sort((a, b) => {
    if (a.dialedToday !== b.dialedToday) return a.dialedToday ? 1 : -1;
    if (a.attempt_count !== b.attempt_count) return a.attempt_count - b.attempt_count;
    return activeSortValue(b) - activeSortValue(a);
  });
  return active;
}

/**
 * True if lead should be hidden from queues.
 * Recovered / DNC attempt outcomes stay visible through the Pacific calendar day
 * they were logged, then drop off the next day. Sheet DNC still hides immediately.
 */
export function isHiddenLead(
  lead: LeadDb,
  latestAttempt: AttemptRow | undefined,
  todayYmd: string = pacificYmd(),
): boolean {
  if (lead.is_dnc) return true;
  if ((lead.status || "").toUpperCase() === "DNC") return true;
  if (latestAttempt && HIDDEN_OUTCOMES.has(latestAttempt.outcome)) {
    const attemptDay = pacificYmd(new Date(latestAttempt.created_at));
    if (attemptDay < todayYmd) return true;
    return false;
  }
  return false;
}

/** Cap row scans so public queue/report paths cannot pull unbounded tables. */
const LEADS_SCAN_LIMIT = 8000;

async function loadAllLeads(): Promise<LeadDb[]> {
  await ensureStoredPhonesNormalized();
  return sql<LeadDb>(`SELECT * FROM leads ORDER BY id DESC LIMIT $1`, [LEADS_SCAN_LIMIT]);
}

/**
 * One row per prospect: the meeting with the latest appointment date (else DATE).
 * List membership uses that row's status only — an older Cancelled meeting does
 * not keep the prospect on Cancelled after a later Sold meeting.
 */
async function latestMeetingQueue(): Promise<QueueLead[]> {
  return buildActiveQueue(await loadAllLeads());
}

/** Active lead rows for a status list, one per prospect (newest meeting). */
export async function getQueueForStatus(
  statusName: string,
  attemptBucket?: AttemptBucketId | null
): Promise<QueueLead[]> {
  const target = normalizeStatus(statusName);
  let queue = (await latestMeetingQueue()).filter(
    (lead) => normalizeStatus(lead.status) === target,
  );
  if (attemptBucket) {
    queue = queue.filter((l) => l.attempt_bucket === attemptBucket);
  }
  return queue;
}

/** Every visible lead, one per prospect, across all status lists. */
export async function getAllVisibleLeads(): Promise<QueueLead[]> {
  return latestMeetingQueue();
}

/** Cross-status queue for an attempt bucket (e.g. burned out / 1 attempt). */
export async function getQueueForAttemptBucket(
  attemptBucket: AttemptBucketId,
  allowedStatuses?: string[] | null
): Promise<QueueLead[]> {
  let queue = await latestMeetingQueue();
  if (allowedStatuses && allowedStatuses.length > 0) {
    const allowed = new Set(allowedStatuses.map((s) => normalizeStatus(s)));
    queue = queue.filter((lead) => allowed.has(normalizeStatus(lead.status)));
  }
  return queue.filter((l) => l.attempt_bucket === attemptBucket);
}

export function countByAttemptBucket(
  queue: QueueLead[]
): Record<AttemptBucketId, number> {
  const out: Record<string, number> = {
    "0": 0,
    "1": 0,
    "2": 0,
    "3": 0,
    "4": 0,
    "5": 0,
    burned: 0,
  };
  for (const lead of queue) {
    out[lead.attempt_bucket] = (out[lead.attempt_bucket] || 0) + 1;
  }
  return out as Record<AttemptBucketId, number>;
}

export async function getAssignedAttemptBuckets(
  userId: number,
  role: string
): Promise<AttemptBucketId[]> {
  if (role === "admin") {
    return ["0", "1", "2", "3", "4", "5", "burned"];
  }
  const rows = await sql<{ bucket: string }>(
    `SELECT bucket FROM agent_attempt_assignments WHERE user_id = $1`,
    [userId],
  );
  return rows
    .map((r) => r.bucket)
    .filter((b): b is AttemptBucketId =>
      ["0", "1", "2", "3", "4", "5", "burned"].includes(b)
    );
}

/**
 * Every sheet row for the same person as `lead` (shared Prospect ID or phone,
 * followed transitively), newest meeting first.
 */
export async function loadIdentityGroup(lead: LeadDb): Promise<LeadDb[]> {
  const rowsById = new Map<number, LeadDb>([[lead.id, lead]]);
  const seen = new Set<string>();
  let frontier: LeadDb[] = [lead];

  for (let round = 0; round < 6 && frontier.length > 0; round++) {
    const keys = new Set<string>();
    const pids = new Set<string>();
    const phones = new Set<string>();
    const addrs = new Set<string>();
    for (const row of frontier) {
      for (const token of identityTokens(row)) {
        if (seen.has(token)) continue;
        seen.add(token);
        const value = token.slice(token.indexOf(":") + 1);
        if (token.startsWith("pid:")) pids.add(value);
        else if (token.startsWith("phone:")) phones.add(value);
        else addrs.add(value);
      }
      keys.add(row.prospect_key);
    }
    if (pids.size === 0 && phones.size === 0 && addrs.size === 0) break;

    const found = await sql<LeadDb>(
      `SELECT * FROM leads
       WHERE LOWER(TRIM(COALESCE(prospect_id, ''))) = ANY($1::text[])
          OR RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 10) = ANY($2::text[])
          OR (
            TRIM(COALESCE(prospect_id, '')) = ''
            AND LENGTH(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g')) < 10
            AND LOWER(REGEXP_REPLACE(TRIM(COALESCE(address, '')), '\\s+', ' ', 'g')) = ANY($3::text[])
          )`,
      [[...pids], [...phones], [...addrs]],
    );
    frontier = [];
    for (const row of found) {
      if (rowsById.has(row.id)) continue;
      rowsById.set(row.id, row);
      frontier.push(row);
    }
  }

  return groupByIdentity([...rowsById.values()]).find((g) => g.some((r) => r.id === lead.id)) ?? [lead];
}

export async function getLeadDetail(leadId: number) {
  await ensureStoredPhonesNormalized();
  const leads = await sql<LeadDb>("SELECT * FROM leads WHERE id = $1", [leadId]);
  const lead = leads[0];
  if (!lead) return null;

  const siblings = await loadIdentityGroup(lead);

  const active = { ...siblings[0], phone: normalizePhone(siblings[0].phone) };
  const history = siblings.slice(1).map((row) => ({ ...row, phone: normalizePhone(row.phone) }));
  // History anchor: older rows display-only; active is newest

  const attempts = await sql<AttemptRow>(
    `SELECT * FROM call_attempts WHERE prospect_key = ANY($1::text[]) ORDER BY created_at DESC, id DESC`,
    [[...new Set(siblings.map((r) => r.prospect_key))]],
  );

  const latestAttempt = attempts[0];
  const phoneKey = scrubPhoneKey(active.phone);
  const crossDnc = phoneKey ? (await loadDncPhones()).has(phoneKey) : false;
  const hidden = isHiddenLead(active, latestAttempt) || crossDnc;

  return {
    requestedId: leadId,
    active,
    history,
    attempts,
    hidden,
    isActiveRow: active.id === leadId,
  };
}

export async function getAssignedStatuses(userId: number, role: string) {
  if (role === "admin") {
    return sql<{ id: number; name: string }>(
      `SELECT id, name FROM list_statuses WHERE active = 1 ORDER BY name`,
    );
  }
  return sql<{ id: number; name: string }>(
    `SELECT s.id, s.name FROM list_statuses s
     JOIN agent_assignments a ON a.status_id = s.id
     WHERE a.user_id = $1 AND s.active = 1
     ORDER BY s.name`,
    [userId],
  );
}

/**
 * True when this user may open the prospect page and log an outcome.
 *
 * Any signed-in agent can open/log any existing recovery lead (inbound calls
 * to a person on someone else's list). Assigned status/attempt queues still
 * control which lists appear in the Recovery list tabs — this does not grant
 * browsing of unassigned queues.
 */
export async function agentCanAccessLead(
  user: PublicUser,
  leadId: number,
): Promise<boolean> {
  if (user.role === "admin") return true;
  if (user.role !== "agent") return false;
  const leads = await sql<{ id: number }>("SELECT id FROM leads WHERE id = $1", [leadId]);
  return Boolean(leads[0]);
}

/**
 * Whether the lead sits on one of this agent's assigned recovery queues.
 * Used for UI hints only — logging is allowed via {@link agentCanAccessLead}.
 */
export async function agentIsAssignedLead(
  user: PublicUser,
  leadId: number,
): Promise<boolean> {
  if (user.role === "admin") return true;

  const leads = await sql<LeadDb>("SELECT * FROM leads WHERE id = $1", [leadId]);
  const lead = leads[0];
  if (!lead) return false;

  const siblings = await loadIdentityGroup(lead);
  const active = siblings[0] || lead;

  const assignedStatuses = await getAssignedStatuses(user.id, user.role);
  const statusNames = assignedStatuses.map((s) => normalizeStatus(s.name));
  if (statusNames.includes(normalizeStatus(active.status))) return true;

  const buckets = await getAssignedAttemptBuckets(user.id, user.role);
  if (statusNames.length === 0 && buckets.length > 0) {
    const attemptCount = await attemptCountForKeys([
      ...new Set(siblings.map((r) => r.prospect_key)),
    ]);
    return buckets.includes(bucketForCount(attemptCount));
  }

  return false;
}
