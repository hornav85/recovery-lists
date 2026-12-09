import type { QueueLead } from "./leads";
import {
  isOutcomeNotesColumn,
  type ManualQueueRow,
} from "./manual-lists";
import { normalizePhone } from "./phone";
import { formatPacific } from "./reports";

function esc(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function whenPacific(iso: string | null | undefined): string {
  if (!iso) return "";
  return formatPacific(iso) || iso;
}

/** CSV for the currently filtered queue (what Lists is showing). */
export function queueToCsv(
  queue: QueueLead[],
  meta: {
    title: string;
    view: string;
    status?: string | null;
    attempts?: string | null;
    sort?: string | null;
    from?: string | null;
    to?: string | null;
    search?: string | null;
  },
): string {
  const lines: string[] = [];
  lines.push("Recovery Lists — list export");
  lines.push(`Title,${esc(meta.title)}`);
  lines.push(`View,${esc(meta.view)}`);
  if (meta.status) lines.push(`Status,${esc(meta.status)}`);
  if (meta.attempts) lines.push(`Attempt filter,${esc(meta.attempts)}`);
  if (meta.sort) lines.push(`Sort,${esc(meta.sort)}`);
  if (meta.from || meta.to) {
    lines.push(`Appointment from,${esc(meta.from || "")}`);
    lines.push(`Appointment to,${esc(meta.to || "")}`);
  }
  if (meta.search) lines.push(`Search,${esc(meta.search)}`);
  lines.push(`Rows,${queue.length}`);
  lines.push(`Generated,${esc(new Date().toISOString())}`);
  lines.push("");
  lines.push(
    [
      "List",
      "Name",
      "Phone",
      "Status",
      "Appointment",
      "Meeting time",
      "Attempts",
      "Attempt bucket",
      "Dialed today",
      "Last outcome",
      "Last notes",
      "Last dialed at",
      "Last agent",
      "Project",
      "Address",
      "Prospect key",
      "Prospect ID",
      "Lead ID",
      "Sheet row",
      "App lead id",
    ].join(","),
  );
  for (const lead of queue) {
    lines.push(recoveryResultRow(lead, lead.status || meta.status || "").join(","));
  }
  return lines.join("\n");
}

function recoveryResultRow(lead: QueueLead, listName: string): string[] {
  const latest = lead.latest_attempt;
  return [
    listName,
    lead.name || "",
    normalizePhone(lead.phone) || "",
    lead.status || "",
    lead.appointment_date || lead.date_col || "",
    lead.meeting_time || "",
    lead.attempt_count,
    lead.attempt_bucket,
    lead.dialedToday ? "Yes" : "No",
    latest?.outcome || "",
    (latest?.notes || "").trim(),
    whenPacific(latest?.created_at),
    latest?.agent_display_name || "",
    lead.project || "",
    lead.address || "",
    lead.prospect_key,
    lead.prospect_id || "",
    lead.lead_id || "",
    lead.sheet_row_index == null ? "" : String(lead.sheet_row_index),
    lead.id,
  ].map(esc);
}

/**
 * Recovery results CSV for one status list or several lists combined.
 * Includes live outcome, notes, attempts, and dialed-today for handing back work done.
 */
export function recoveryResultsToCsv(
  sections: Array<{ listName: string; queue: QueueLead[] }>,
  meta?: { title?: string },
): string {
  const total = sections.reduce((n, s) => n + s.queue.length, 0);
  const lines: string[] = [];
  lines.push("Recovery Lists — results export");
  lines.push(`Title,${esc(meta?.title || "Recovery results")}`);
  lines.push(`Lists,${esc(sections.map((s) => s.listName).join(" · ") || "—")}`);
  lines.push(`Rows,${total}`);
  lines.push(`Generated,${esc(new Date().toISOString())}`);
  lines.push("");
  lines.push(
    [
      "List",
      "Name",
      "Phone",
      "Status",
      "Appointment",
      "Meeting time",
      "Attempts",
      "Attempt bucket",
      "Dialed today",
      "Last outcome",
      "Last notes",
      "Last dialed at",
      "Last agent",
      "Project",
      "Address",
      "Prospect key",
      "Prospect ID",
      "Lead ID",
      "Sheet row",
      "App lead id",
    ].join(","),
  );
  for (const section of sections) {
    for (const lead of section.queue) {
      lines.push(recoveryResultRow(lead, section.listName).join(","));
    }
  }
  return lines.join("\n");
}

export type ManualExportSection = {
  listName: string;
  columns: string[];
  queue: ManualQueueRow[];
};

/**
 * Additional-list results CSV: original list columns plus live dial results.
 * When exporting multiple lists, shared upload columns are kept in order; result
 * columns are always appended the same way so the boss can reassign work done.
 */
export function additionalResultsToCsv(
  sections: ManualExportSection[],
  meta?: { title?: string },
): string {
  const fieldColumns: string[] = [];
  const seen = new Set<string>();
  for (const section of sections) {
    for (const col of section.columns) {
      if (isOutcomeNotesColumn(col)) continue;
      if (seen.has(col)) continue;
      seen.add(col);
      fieldColumns.push(col);
    }
  }

  const resultHeaders = [
    "List",
    ...fieldColumns,
    "Attempts",
    "Attempt bucket",
    "Dialed today",
    "Last outcome",
    "Last notes",
    "Last dialed at",
    "Last agent",
    "Prospect key",
    "App row id",
  ];

  const total = sections.reduce((n, s) => n + s.queue.length, 0);
  const lines: string[] = [];
  lines.push("Additional Lists — results export");
  lines.push(`Title,${esc(meta?.title || "Additional list results")}`);
  lines.push(`Lists,${esc(sections.map((s) => s.listName).join(" · ") || "—")}`);
  lines.push(`Rows,${total}`);
  lines.push(`Generated,${esc(new Date().toISOString())}`);
  lines.push("");
  lines.push(resultHeaders.map(esc).join(","));

  for (const section of sections) {
    for (const row of section.queue) {
      const latest = row.latest_attempt;
      const cells = [
        section.listName,
        ...fieldColumns.map((col) => row.fields[col] ?? ""),
        row.attempt_count,
        row.attempt_bucket,
        row.dialedToday ? "Yes" : "No",
        latest?.outcome || "",
        (latest?.notes || "").trim(),
        whenPacific(latest?.created_at),
        latest?.agent_display_name || "",
        row.prospect_key,
        row.id,
      ];
      lines.push(cells.map(esc).join(","));
    }
  }
  return lines.join("\n");
}
