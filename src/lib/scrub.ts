import { sql } from "./db";
import { phoneToken } from "./identity";

/** Last 10 digits used for cross-list matching. Null if unusable. */
export function scrubPhoneKey(phone: string | null | undefined): string | null {
  const token = phoneToken(phone);
  return token ? token.slice("phone:".length) : null;
}

export type ScrubSets = {
  /** Phones that must never be dialed again (DNC anywhere). */
  dnc: Set<string>;
  /** Phones currently visible on a recovery-list queue. */
  activeRecovery: Set<string>;
  /** Phones already stored on additional lists (optionally excluding one list). */
  otherAdditional: Set<string>;
  /**
   * Lowest additional-list id that already owns each phone.
   * Used so a duplicate across two additional lists stays dialable on only the oldest list.
   */
  additionalOwner: Map<string, number>;
};

async function dncPhonesFromSheet(): Promise<Set<string>> {
  const rows = await sql<{ phone: string | null }>(
    `SELECT phone FROM leads
     WHERE is_dnc = 1
        OR UPPER(TRIM(COALESCE(status, ''))) = 'DNC'`,
  );
  const out = new Set<string>();
  for (const row of rows) {
    const key = scrubPhoneKey(row.phone);
    if (key) out.add(key);
  }
  return out;
}

async function dncPhonesFromRecoveryAttempts(): Promise<Set<string>> {
  const rows = await sql<{ phone: string | null }>(
    `SELECT DISTINCT l.phone
     FROM call_attempts a
     JOIN leads l ON l.id = a.lead_id
     WHERE a.outcome = 'DNC'`,
  );
  // Also catch attempts whose lead_id drifted but prospect_key still matches a phone row.
  const byKey = await sql<{ phone: string | null }>(
    `SELECT DISTINCT l.phone
     FROM call_attempts a
     JOIN leads l ON l.prospect_key = a.prospect_key
     WHERE a.outcome = 'DNC'`,
  );
  const out = new Set<string>();
  for (const row of [...rows, ...byKey]) {
    const key = scrubPhoneKey(row.phone);
    if (key) out.add(key);
  }
  return out;
}

async function dncPhonesFromManualAttempts(): Promise<Set<string>> {
  const rows = await sql<{ prospect_key: string; phone: string | null }>(
    `SELECT DISTINCT a.prospect_key, r.phone
     FROM manual_attempts a
     LEFT JOIN manual_list_rows r ON r.id = a.row_id
     WHERE a.outcome = 'DNC'`,
  );
  const out = new Set<string>();
  for (const row of rows) {
    const fromPhone = scrubPhoneKey(row.phone);
    if (fromPhone) out.add(fromPhone);
    // Additional-list prospect_key is stored as digits; accept 10-digit keys directly.
    const keyDigits = (row.prospect_key || "").replace(/\D/g, "");
    if (keyDigits.length >= 10) {
      const last10 = keyDigits.slice(-10);
      if (!/^(\d)\1{9}$/.test(last10)) out.add(last10);
    }
  }
  return out;
}

/** Every phone that has been marked DNC on the sheet, a recovery dial, or an additional-list dial. */
export async function loadDncPhones(): Promise<Set<string>> {
  const [sheet, recovery, manual] = await Promise.all([
    dncPhonesFromSheet(),
    dncPhonesFromRecoveryAttempts(),
    dncPhonesFromManualAttempts(),
  ]);
  return new Set([...sheet, ...recovery, ...manual]);
}

/** Phones for people currently dialable on recovery lists (one per person, newest meeting). */
export async function loadActiveRecoveryPhones(): Promise<Set<string>> {
  // Dynamic import avoids a cycle with leads.ts (which also reads DNC phones).
  const { getAllVisibleLeads } = await import("./leads");
  const leads = await getAllVisibleLeads();
  const out = new Set<string>();
  for (const lead of leads) {
    const key = scrubPhoneKey(lead.phone);
    if (key) out.add(key);
  }
  return out;
}

function rememberAdditionalPhone(
  out: Set<string>,
  owners: Map<string, number>,
  phoneKey: string,
  listId: number,
) {
  out.add(phoneKey);
  const prev = owners.get(phoneKey);
  if (prev === undefined || listId < prev) owners.set(phoneKey, listId);
}

/** Phones already on additional lists, optionally excluding one list (the one being replaced). */
export async function loadAdditionalPhones(excludeListId?: number | null): Promise<{
  phones: Set<string>;
  owners: Map<string, number>;
}> {
  const rows =
    excludeListId != null
      ? await sql<{ list_id: number; phone: string | null; prospect_key: string }>(
          `SELECT list_id, phone, prospect_key FROM manual_list_rows WHERE list_id <> $1`,
          [excludeListId],
        )
      : await sql<{ list_id: number; phone: string | null; prospect_key: string }>(
          `SELECT list_id, phone, prospect_key FROM manual_list_rows`,
        );
  const phones = new Set<string>();
  const owners = new Map<string, number>();
  for (const row of rows) {
    const fromPhone = scrubPhoneKey(row.phone);
    if (fromPhone) rememberAdditionalPhone(phones, owners, fromPhone, row.list_id);
    const keyDigits = (row.prospect_key || "").replace(/\D/g, "");
    if (keyDigits.length >= 10) {
      const last10 = keyDigits.slice(-10);
      if (!/^(\d)\1{9}$/.test(last10)) {
        rememberAdditionalPhone(phones, owners, last10, row.list_id);
      }
    }
  }
  return { phones, owners };
}

export async function loadScrubSets(excludeListId?: number | null): Promise<ScrubSets> {
  const [dnc, activeRecovery, additional] = await Promise.all([
    loadDncPhones(),
    loadActiveRecoveryPhones(),
    loadAdditionalPhones(excludeListId),
  ]);
  return {
    dnc,
    activeRecovery,
    otherAdditional: additional.phones,
    additionalOwner: additional.owners,
  };
}

export type ScrubReason = "dnc" | "on_recovery" | "on_other_additional";

export function scrubReasonForPhone(
  phoneKey: string,
  sets: Pick<ScrubSets, "dnc" | "activeRecovery" | "otherAdditional">,
): ScrubReason | null {
  if (sets.dnc.has(phoneKey)) return "dnc";
  if (sets.activeRecovery.has(phoneKey)) return "on_recovery";
  if (sets.otherAdditional.has(phoneKey)) return "on_other_additional";
  return null;
}

/**
 * Live additional-list visibility: DNC and active recovery always hide.
 * A phone that also sits on another additional list stays only on the oldest list.
 */
export function shouldHideOnAdditionalList(
  phoneKey: string,
  listId: number,
  sets: ScrubSets,
): boolean {
  if (sets.dnc.has(phoneKey)) return true;
  if (sets.activeRecovery.has(phoneKey)) return true;
  const owner = sets.additionalOwner.get(phoneKey);
  if (owner !== undefined && owner < listId) return true;
  return false;
}

/** True when this phone must stay off every dial queue. */
export async function phoneIsDnc(phone: string | null | undefined): Promise<boolean> {
  const key = scrubPhoneKey(phone);
  if (!key) return false;
  const dnc = await loadDncPhones();
  return dnc.has(key);
}
