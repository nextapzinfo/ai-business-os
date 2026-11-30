import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/getCurrentUser";
import { can } from "@/lib/rbac";
import { newOwnerLineCallKey, OWNER_LINE_LEAD_TAG, parsePhoneList } from "@/lib/owner-line";

export const dynamic = "force-dynamic";

async function saveOwnerLine(formData: FormData) {
  "use server";
  const user = await getCurrentUser();
  if (!user || !can(user.role, "organization:settings")) return;
  const phoneNumberId = String(formData.get("ownerLinePhoneNumberId") || "").replace(/[^0-9]/g, "");
  await prisma.organization.update({
    where: { id: user.organizationId },
    data: {
      ownerLinePhoneNumberId: phoneNumberId || null,
      ownerLineCaptureWhatsApp: formData.get("ownerLineCaptureWhatsApp") === "on",
      ownerLineCaptureCalls: formData.get("ownerLineCaptureCalls") === "on",
      ownerLineExcludePhones: parsePhoneList(String(formData.get("ownerLineExcludePhones") || "")),
    },
  });
  revalidatePath("/dashboard/owner-line");
}

async function makeCallKey() {
  "use server";
  const user = await getCurrentUser();
  if (!user || !can(user.role, "organization:settings")) return;
  await prisma.organization.update({ where: { id: user.organizationId }, data: { ownerLineCallKey: newOwnerLineCallKey() } });
  revalidatePath("/dashboard/owner-line");
}

// Owner Line (2026-11-30): people who WhatsApp or phone the owner's own
// number are saved as Clients automatically. See lib/owner-line.ts.
export default async function OwnerLinePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const isOwner = can(user.role, "organization:settings");
  const [org, recent] = await Promise.all([
    prisma.organization.findUnique({ where: { id: user.organizationId } }),
    prisma.client.findMany({
      where: { organizationId: user.organizationId, source: { in: ["OWNER_WHATSAPP", "OWNER_CALL"] } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, name: true, phone: true, source: true, createdAt: true },
    }),
  ]);
  if (!org) redirect("/login");

  const h = headers();
  const base = process.env.NEXTAUTH_URL?.replace(/\/$/, "") || `https://${h.get("host")}`;
  const callUrl = org.ownerLineCallKey
    ? `${base}/api/integrations/owner-line/call?key=${org.ownerLineCallKey}&phone=[call_number]&name=[call_name]`
    : "";
  const card = "rounded-xl border border-gray-200 bg-white p-4 shadow-sm";
  const input = "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <h1 className="text-xl font-semibold text-gray-900">📞 Owner Line</h1>
      <p className="text-sm text-gray-600">
        আপনার নিজের নম্বরে যে WhatsApp করবে বা ফোন করবে, সে নিজে থেকেই Clients-এ যোগ হবে (ট্যাগ <b>{OWNER_LINE_LEAD_TAG}</b>)।
        এই নম্বরে AI কখনো কোনো উত্তর দেবে না — শুধু নম্বর সেভ হবে।
      </p>

      <form action={saveOwnerLine} className="space-y-4">
        <section className={card}>
          <h2 className="text-base font-semibold text-gray-900">১) WhatsApp মেসেজ</h2>
          <p className="mt-1 text-sm text-gray-600">
            আগে নম্বরটাকে WhatsApp Business app-এ রেখে Meta-তে <b>Coexistence</b> দিয়ে এই অ্যাপের সঙ্গে জুড়ুন।
            তারপর Meta থেকে ঐ নম্বরের <b>Phone number ID</b> এখানে দিন।
          </p>
          <label className="mt-3 block text-sm font-medium text-gray-700">
            Phone number ID (আপনার নিজের নম্বরের)
            <input name="ownerLinePhoneNumberId" defaultValue={org.ownerLinePhoneNumberId ?? ""} placeholder="যেমন 123456789012345" className={input} disabled={!isOwner} />
          </label>
          <label className="mt-3 flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" name="ownerLineCaptureWhatsApp" defaultChecked={org.ownerLineCaptureWhatsApp} disabled={!isOwner} />
            WhatsApp মেসেজ থেকে নম্বর সেভ করো
          </label>
        </section>

        <section className={card}>
          <h2 className="text-base font-semibold text-gray-900">২) ফোন কল</h2>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" name="ownerLineCaptureCalls" defaultChecked={org.ownerLineCaptureCalls} disabled={!isOwner} />
            ফোন কল থেকে নম্বর সেভ করো
          </label>
          {callUrl ? (
            <div className="mt-3 space-y-2 text-sm text-gray-700">
              <p>Android ফোনে <b>MacroDroid</b> অ্যাপে একটা Macro বানান:</p>
              <ol className="list-decimal space-y-1 pl-5">
                <li>Trigger: <b>Call Incoming</b> (আর চাইলে <b>Call Missed</b>)</li>
                <li>Action: <b>HTTP Request</b> → Method <b>GET</b> → নিচের লিংকটা পুরো কপি করে বসান</li>
                <li>Save করুন। এবার কেউ ফোন করলেই নম্বর Clients-এ চলে আসবে।</li>
              </ol>
              <code className="block break-all rounded-lg bg-gray-50 p-3 text-xs text-gray-800">{callUrl}</code>
              <p className="text-xs text-gray-500">লিংকটা গোপন রাখুন। ফাঁস হলে নিচের বোতামে নতুন লিংক বানান — পুরোনোটা আর কাজ করবে না।</p>
            </div>
          ) : (
            <p className="mt-3 text-sm text-gray-600">কলের লিংক এখনো বানানো হয়নি।</p>
          )}
        </section>

        <section className={card}>
          <h2 className="text-base font-semibold text-gray-900">৩) যাদের কখনো সেভ করবে না</h2>
          <p className="mt-1 text-sm text-gray-600">
            পরিবার, স্টাফ, সাপ্লায়ার — এক লাইনে একটা নম্বর। AI-এর নিজের নম্বর আর আপনার Owner Assistant নম্বর এমনিতেই বাদ যায়।
          </p>
          <textarea
            name="ownerLineExcludePhones"
            rows={5}
            defaultValue={org.ownerLineExcludePhones.map((p) => p.slice(-10)).join("\n")}
            className={input}
            disabled={!isOwner}
          />
        </section>

        {isOwner ? (
          <button className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700">Save</button>
        ) : (
          <p className="text-sm text-amber-700">শুধু Owner এই সেটিং বদলাতে পারবেন।</p>
        )}
      </form>

      {isOwner && (
        <form action={makeCallKey}>
          <button className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
            {org.ownerLineCallKey ? "নতুন কলের লিংক বানাও" : "কলের লিংক বানাও"}
          </button>
        </form>
      )}

      <section className={card}>
        <h2 className="text-base font-semibold text-gray-900">সম্প্রতি যোগ হয়েছে</h2>
        {recent.length === 0 ? (
          <p className="mt-1 text-sm text-gray-600">এখনো কেউ যোগ হয়নি।</p>
        ) : (
          <ul className="mt-2 divide-y divide-gray-100 text-sm">
            {recent.map((c) => (
              <li key={c.id} className="flex items-center justify-between py-2">
                <Link href={`/dashboard/clients/${c.id}`} className="text-emerald-700 hover:underline">
                  {c.name} <span className="text-gray-500">({c.phone.slice(-10)})</span>
                </Link>
                <span className="text-xs text-gray-500">
                  {c.source === "OWNER_CALL" ? "📞 Call" : "💬 WhatsApp"} · {c.createdAt.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
