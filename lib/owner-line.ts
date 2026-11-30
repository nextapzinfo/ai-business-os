import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { normalizeIndianPhone } from "@/lib/bms-integration";

// Owner Line (2026-11-30) — anyone who WhatsApps or phones the owner's own
// number becomes a Client automatically. See the Organization.ownerLine*
// fields in schema.prisma for the full "why".
//
// Golden rule: this file only ever SAVES contacts. It never sends a message,
// never creates a Conversation, never calls the AI.

export type OwnerLineVia = "WHATSAPP" | "CALL";

export const OWNER_LINE_SOURCES: Record<OwnerLineVia, string> = {
  WHATSAPP: "OWNER_WHATSAPP",
  CALL: "OWNER_CALL",
};

// New contacts get this staff tag so the owner can filter them on the
// Clients page / Broadcasts and decide who is a real customer.
export const OWNER_LINE_LEAD_TAG = "Lead";

export function newOwnerLineCallKey(): string {
  return randomBytes(24).toString("hex");
}

// "8017011018, +91 98300 00000\n9830011111" → ["918017011018", ...]
export function parsePhoneList(raw: string): string[] {
  const out = new Set<string>();
  for (const part of raw.split(/[\n,;]+/)) {
    const p = normalizeIndianPhone(part);
    if (p) out.add(p);
  }
  return Array.from(out);
}

export type CaptureResult =
  | { status: "created" | "existing"; clientId: string }
  | { status: "invalid" | "excluded" | "disabled" };

export async function captureOwnerLineContact(opts: {
  organizationId: string;
  phone: unknown;
  name?: string | null;
  via: OwnerLineVia;
}): Promise<CaptureResult> {
  // Indian mobiles only — skips landlines, short codes, international spam.
  const phone = normalizeIndianPhone(opts.phone);
  if (!phone) return { status: "invalid" };

  const [org, profile] = await Promise.all([
    prisma.organization.findUnique({ where: { id: opts.organizationId } }),
    prisma.agentProfile.findUnique({ where: { organizationId: opts.organizationId } }),
  ]);
  if (!org) return { status: "invalid" };
  if (opts.via === "WHATSAPP" && !org.ownerLineCaptureWhatsApp) return { status: "disabled" };
  if (opts.via === "CALL" && !org.ownerLineCaptureCalls) return { status: "disabled" };

  const never = new Set<string>(org.ownerLineExcludePhones);
  const own = [org.whatsappDisplayPhone, profile?.ownerAssistantPhone].map((p) => normalizeIndianPhone(p));
  for (const p of own) if (p) never.add(p);
  if (never.has(phone)) return { status: "excluded" };

  const name = opts.name?.replace(/\s+/g, " ").trim().slice(0, 80) || null;
  // Webhook-created clients store WhatsApp's "91XXXXXXXXXX" form — same as ours.
  const existing = await prisma.client.findFirst({ where: { organizationId: org.id, phone } });
  if (existing) {
    // Already a customer: keep everything (source, tags) — only fill a missing name.
    if (name && existing.name === existing.phone) {
      await prisma.client.update({ where: { id: existing.id }, data: { name } });
    }
    return { status: "existing", clientId: existing.id };
  }

  const client = await prisma.client.create({
    data: {
      organizationId: org.id,
      name: name || phone,
      phone,
      source: OWNER_LINE_SOURCES[opts.via],
      sourceDetail: opts.via === "CALL" ? "Called the owner's number" : "WhatsApped the owner's number",
      tags: [OWNER_LINE_LEAD_TAG],
    },
  });
  return { status: "created", clientId: client.id };
}
