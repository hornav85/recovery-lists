import { AuthError, requireUser } from "@/lib/auth";
import { ensureFixtureLeads } from "@/lib/db";
import { getAssignedStatuses, getQueueForStatus } from "@/lib/leads";
import { recoveryResultsToCsv } from "@/lib/list-export";

export async function GET(req: Request) {
  try {
    await ensureFixtureLeads();
    const user = await requireUser();
    const url = new URL(req.url);
    const scope = (url.searchParams.get("scope") || "").trim(); // "all" or status name
    const statusParam = (url.searchParams.get("status") || "").trim();
    const assigned = await getAssignedStatuses(user.id, user.role);

    if (assigned.length === 0) {
      return Response.json({ error: "No recovery lists assigned" }, { status: 404 });
    }

    const wantAll = scope === "all" || statusParam === "all";
    let targets = assigned.map((s) => s.name);
    if (!wantAll) {
      const name = statusParam || scope;
      if (!name) {
        return Response.json({ error: "status or scope=all required" }, { status: 400 });
      }
      const allowed =
        user.role === "admin" ||
        assigned.some((s) => s.name.toLowerCase() === name.toLowerCase());
      if (!allowed) {
        return Response.json({ error: "Not assigned to this list" }, { status: 403 });
      }
      const match =
        assigned.find((s) => s.name.toLowerCase() === name.toLowerCase())?.name || name;
      targets = [match];
    }

    const sections: Array<{ listName: string; queue: Awaited<ReturnType<typeof getQueueForStatus>> }> =
      [];
    for (const statusName of targets) {
      const queue = await getQueueForStatus(statusName);
      sections.push({ listName: statusName, queue });
    }

    const title = wantAll
      ? `All recovery lists (${targets.length})`
      : targets[0] || "Recovery list";
    const csv = recoveryResultsToCsv(sections, { title });
    const safe = title.replace(/[^\w.-]+/g, "_").slice(0, 60) || "recovery";
    const filename = `recovery-results-${safe}.csv`;

    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof AuthError) {
      return Response.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
