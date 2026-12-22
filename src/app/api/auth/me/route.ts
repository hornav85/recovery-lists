import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { ensureFixtureLeads } from "@/lib/db";
import { isAgentView } from "@/lib/view-mode-server";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ user: null }, { status: 401 });
  await ensureFixtureLeads();
  const agentView = user.role === "admin" && (await isAgentView());
  return NextResponse.json({ user, agentView });
}
