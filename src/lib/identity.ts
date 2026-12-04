import { activeSortValue } from "./prospect";

/**
 * Person identity across sheet rows.
 *
 * Two rows are the same person when they share a Prospect ID or the same phone
 * number (last 10 digits). Links are transitive: row A (ID 1, phone X) and row B
 * (ID 2, phone X) and row C (ID 2, no phone) are all one person.
 * Rows with neither a usable ID nor phone fall back to their normalized address,
 * and a row with nothing at all stands alone (it is never merged with strangers).
 */
export type IdentityRow = {
  id: number;
  prospect_key: string;
  prospect_id: string | null;
  phone: string | null;
  address?: string | null;
  appointment_date: string | null;
  date_col: string | null;
  sheet_row_index: number | null;
};

export function pidToken(prospectId: string | null | undefined): string | null {
  const pid = (prospectId || "").trim().toLowerCase();
  if (!pid || pid === "-" || pid === "—" || pid === "n/a" || pid === "null") return null;
  return `pid:${pid}`;
}

/** Last 10 digits of a US phone; null for blanks, short values and repeated-digit placeholders. */
export function phoneToken(phone: string | null | undefined): string | null {
  const digits = (phone || "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  const last10 = digits.slice(-10);
  if (/^(\d)\1{9}$/.test(last10)) return null;
  return `phone:${last10}`;
}

export function addressToken(address: string | null | undefined): string | null {
  const addr = (address || "").trim().toLowerCase().replace(/\s+/g, " ");
  return addr ? `addr:${addr}` : null;
}

export function identityTokens(
  row: Pick<IdentityRow, "prospect_id" | "phone" | "address">,
): string[] {
  const tokens: string[] = [];
  const pid = pidToken(row.prospect_id);
  if (pid) tokens.push(pid);
  const phone = phoneToken(row.phone);
  if (phone) tokens.push(phone);
  if (tokens.length === 0) {
    const addr = addressToken(row.address);
    if (addr) tokens.push(addr);
  }
  return tokens;
}

/** Newest meeting first: Appointment Date (column AB), else DATE; later sheet row, then id, break ties. */
export function compareNewestFirst(a: IdentityRow, b: IdentityRow): number {
  const byDate = activeSortValue(b) - activeSortValue(a);
  if (byDate !== 0) return byDate;
  const byRow = (b.sheet_row_index ?? 0) - (a.sheet_row_index ?? 0);
  if (byRow !== 0) return byRow;
  return b.id - a.id;
}

/** Partition rows into people. Each group is sorted newest meeting first. */
export function groupByIdentity<T extends IdentityRow>(rows: T[]): T[][] {
  const parent = rows.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const firstByToken = new Map<string, number>();
  rows.forEach((row, i) => {
    for (const token of identityTokens(row)) {
      const seen = firstByToken.get(token);
      if (seen === undefined) firstByToken.set(token, i);
      else union(seen, i);
    }
  });

  const groups = new Map<number, T[]>();
  rows.forEach((row, i) => {
    const root = find(i);
    const list = groups.get(root);
    if (list) list.push(row);
    else groups.set(root, [row]);
  });

  const out = [...groups.values()];
  for (const g of out) g.sort(compareNewestFirst);
  return out;
}
