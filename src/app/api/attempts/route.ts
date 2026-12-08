import { NextResponse } from "next/server";
import { AuthError, requireUser } from "@/lib/auth";
import { ensureFixtureLeads, sql } from "@/lib/db";
import { agentCanAccessLead, loadIdentityGroup, type LeadDb } from "@/lib/leads";
import { ATTEMPT_OUTCOMES } from "@/lib/statuses";

export async function POST(req: Request) {
  try {
    await ensureFixtureLeads();
    const user = await requireUser();
    const body = await req.json().catch(() => ({}));
    const leadId = Number(body.leadId);
    const outcome = String(body.outcome || "").trim();
    const notes = body.notes != null ? String(body.notes) : "";

    if (!Number.isFinite(leadId)) {
      return NextResponse.json({ error: "leadId required" }, { status: 400 });
    }
    if (!outcome) {
      return NextResponse.json({ error: "Choose an outcome before saving" }, { status: 400 });
    }
    if (!ATTEMPT_OUTCOMES.includes(outcome as (typeof ATTEMPT_OUTCOMES)[number])) {
      return NextResponse.json({ error: "Invalid outcome" }, { status: 400 });
    }

    const clicked = (await sql<LeadDb>("SELECT * FROM leads WHERE id = $1", [leadId]))[0];
    if (!clicked) return NextResponse.json({ error: "Lead not found" }, { status: 404 });

    // Attempts belong to the person, logged on their newest meeting row.
    const group = await loadIdentityGroup(clicked);
    const lead = group[0] ?? clicked;

    if (!(await agentCanAccessLead(user, lead.id))) {
      return NextResponse.json({ error: "Prospect not available" }, { status: 403 });
    }

    // Every submitted outcome is a new attempt (same-day redials count separately).
    const now = new Date().toISOString();
    const attempts = await sql(
      `INSERT INTO call_attempts
        (lead_id, prospect_key, outcome, notes, agent_user_id, agent_display_name, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [lead.id, lead.prospect_key, outcome, notes, user.id, user.displayName, now],
    );

    return NextResponse.json({ attempt: attempts[0], replaced: false });
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
