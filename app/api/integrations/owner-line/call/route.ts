import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { captureOwnerLineContact } from "@/lib/owner-line";

export const dynamic = "force-dynamic";

// Owner Line — calls (2026-11-30). A phone automation app on the owner's
// Android phone (MacroDroid: "Call incoming" / "Call missed" trigger →
// HTTP Request action) calls this with the caller's number, and the caller
// becomes a Client (source OWNER_CALL, tag "Lead"). Never sends anything.
//
//   GET  /api/integrations/owner-line/call?key=KEY&phone=[call_number]&name=[call_name]
//   POST same URL, or JSON body { key, phone, name, type }
//
// `key` = Organization.ownerLineCallKey, shown on Dashboard → Owner Line.
// type "outgoing" is ignored (only people who call IN are saved).

type Payload = { key?: string; phone?: string; name?: string; type?: string };

async function handle(p: Payload, req: NextRequest) {
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const key = (p.key || bearer || "").trim();
  if (key.length < 24) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const org = await prisma.organization.findUnique({ where: { ownerLineCallKey: key }, select: { id: true } });
  if (!org) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if ((p.type ?? "").toLowerCase().startsWith("out")) return NextResponse.json({ ok: true, status: "ignored-outgoing" });

  // MacroDroid sends an unknown caller's name as the number itself or blank.
  const name = p.name && /[a-zA-Zঀ-৿]/.test(p.name) ? p.name : undefined;
  const result = await captureOwnerLineContact({ organizationId: org.id, phone: p.phone, name, via: "CALL" });
  return NextResponse.json({ ok: true, ...result });
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  return handle(
    { key: q.get("key") ?? undefined, phone: q.get("phone") ?? undefined, name: q.get("name") ?? undefined, type: q.get("type") ?? undefined },
    req
  );
}

export async function POST(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  let body: Payload = {};
  try {
    const text = await req.text();
    if (text) body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  return handle(
    {
      key: body.key ?? q.get("key") ?? undefined,
      phone: body.phone ?? q.get("phone") ?? undefined,
      name: body.name ?? q.get("name") ?? undefined,
      type: body.type ?? q.get("type") ?? undefined,
    },
    req
  );
}
