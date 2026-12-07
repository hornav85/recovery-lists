import { NextResponse } from "next/server";
import { AuthError, requireUser } from "@/lib/auth";
import { ensureFixtureLeads } from "@/lib/db";
import {
  deleteManualList,
  listManualLists,
  uploadManualList,
  type UploadScrubReport,
} from "@/lib/manual-lists";

function scrubMessage(scrub: UploadScrubReport): string {
  const parts: string[] = [];
  if (scrub.removedDnc > 0) {
    parts.push(
      `${scrub.removedDnc} DNC`,
    );
  }
  if (scrub.removedOnRecovery > 0) {
    parts.push(
      `${scrub.removedOnRecovery} already on a recovery list`,
    );
  }
  if (scrub.removedOnOtherAdditional > 0) {
    parts.push(
      `${scrub.removedOnOtherAdditional} already on another additional list`,
    );
  }
  if (scrub.skippedInFileDup > 0) {
    parts.push(
      `${scrub.skippedInFileDup} duplicate phone${scrub.skippedInFileDup === 1 ? "" : "s"} in the file`,
    );
  }
  if (scrub.skippedBad > 0) {
    parts.push(
      `${scrub.skippedBad} without a name and usable phone`,
    );
  }
  if (parts.length === 0) return "";
  return ` Removed ${parts.join("; ")}.`;
}

export async function GET() {
  try {
    await ensureFixtureLeads();
    await requireUser("admin");
    return NextResponse.json({ lists: await listManualLists() });
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}

export async function POST(req: Request) {
  try {
    await ensureFixtureLeads();
    await requireUser("admin");
    const form = await req.formData();
    const name = String(form.get("name") || "");
    const replaceRaw = String(form.get("replaceId") || "");
    const replaceId = replaceRaw ? Number(replaceRaw) : null;
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Choose a CSV file to upload." }, { status: 400 });
    }
    if (file.size > 5_000_000) {
      return NextResponse.json({ error: "File is too large (5 MB max)." }, { status: 400 });
    }
    const csv = await file.text();
    const result = await uploadManualList({
      name,
      csv,
      replaceId: replaceId && Number.isFinite(replaceId) ? replaceId : null,
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({
      ...result,
      message: `${result.replaced ? "Replaced" : "Created"} “${result.name}” with ${result.imported} clean prospect${result.imported === 1 ? "" : "s"} ready to dial.${scrubMessage(result.scrub)}`,
    });
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}

export async function DELETE(req: Request) {
  try {
    await ensureFixtureLeads();
    await requireUser("admin");
    const body = await req.json().catch(() => ({}));
    const id = Number(body.id);
    if (!Number.isFinite(id)) {
      return NextResponse.json({ error: "id required" }, { status: 400 });
    }
    const removed = await deleteManualList(id);
    if (!removed) return NextResponse.json({ error: "List not found" }, { status: 404 });
    return NextResponse.json({
      ok: true,
      message: "List removed. Past dials stay in Reports.",
    });
  } catch (e) {
    if (e instanceof AuthError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
