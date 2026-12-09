import { AuthError, requireUser } from "@/lib/auth";
import { ensureFixtureLeads } from "@/lib/db";
import {
  additionalResultsToCsv,
  type ManualExportSection,
} from "@/lib/list-export";
import {
  getAssignedManualLists,
  getManualQueue,
  listManualLists,
} from "@/lib/manual-lists";

export async function GET(req: Request) {
  try {
    await ensureFixtureLeads();
    const user = await requireUser();
    const url = new URL(req.url);
    const scope = (url.searchParams.get("scope") || "").trim(); // "all" or list id
    const listIdRaw = url.searchParams.get("list");
    // Admins can export any uploaded list; agents only their assignments.
    const available =
      user.role === "admin"
        ? (await listManualLists()).map((l) => ({ id: l.id, name: l.name }))
        : await getAssignedManualLists(user.id, user.role);

    if (available.length === 0) {
      return Response.json({ error: "No additional lists available" }, { status: 404 });
    }

    const wantAll = scope === "all" || listIdRaw === "all";
    let targets = available;
    if (!wantAll) {
      const id = Number(listIdRaw || scope);
      if (!Number.isFinite(id)) {
        return Response.json({ error: "list or scope=all required" }, { status: 400 });
      }
      const one = available.find((l) => l.id === id);
      if (!one) {
        return Response.json({ error: "Not assigned to this list" }, { status: 403 });
      }
      targets = [one];
    }

    const sections: ManualExportSection[] = [];
    for (const list of targets) {
      const { columns, queue } = await getManualQueue(list.id);
      sections.push({ listName: list.name, columns, queue });
    }

    const title = wantAll
      ? `All additional lists (${targets.length})`
      : targets[0]?.name || "Additional list";
    const csv = additionalResultsToCsv(sections, { title });
    const safe = title.replace(/[^\w.-]+/g, "_").slice(0, 60) || "additional";
    const filename = `additional-results-${safe}.csv`;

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
