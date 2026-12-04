import { NextResponse } from "next/server";
import { AuthError, requireUser } from "@/lib/auth";
import { ensureFixtureLeads, sql } from "@/lib/db";
import { callDetailsToCsv, listCallDetails } from "@/lib/reports";
import { resolveDateRange } from "@/lib/time";

/** Dial-by-dial detail behind any dashboard / report number. Admin only. */
export async function GET(req: Request) {
  try {
    await ensureFixtureLeads();
    await requireUser("admin");
    const url = new URL(req.url);
    const range = resolveDateRange({
      preset: url.searchParams.get("preset"),
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
      day: url.searchParams.get("day"),
    });
    const agentRaw = url.searchParams.get("agentId");
    const agentId = agentRaw ? Number(agentRaw) : null;
    const outcome = url.searchParams.get("outcome");
    const status = url.searchParams.get("status");

    const rows = await listCallDetails(range, {
      agentId: agentId && Number.isFinite(agentId) ? agentId : null,
      outcome,
      status,
    });

    if (url.searchParams.get("format") === "csv") {
      const parts = [range.fromYmd, range.toYmd, agentId ? `agent${agentId}` : "", outcome || "", status || ""]
        .filter(Boolean)
        .join("-")
        .replace(/[^A-Za-z0-9._-]+/g, "_");
      return new Response(callDetailsToCsv(rows), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="recovery-calls-${parts}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const agents = await sql<{
      id: number;
      username: string;
      display_name: string;
      deleted_at: string | null;
    }>(
      `SELECT id, username, display_name, deleted_at FROM users
       WHERE role = 'agent'
       ORDER BY CASE WHEN deleted_at IS NULL THEN 0 ELSE 1 END, display_name`,
    );

    return NextResponse.json({
      range: {
        label: range.label,
        preset: range.preset,
        fromYmd: range.fromYmd,
        toYmd: range.toYmd,
      },
      agents,
      rows,
    });
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
