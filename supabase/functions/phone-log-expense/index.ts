// Supabase Edge Function: phone-log-expense (Dec 28, 2026)
// The iPhone "Log expense" shortcut calls this. It asks the questions on the phone, then sends:
//   op=setup  -> who the key belongs to, the expense categories and the ways to pay
//   op=save   -> what, amount, category, paid, supplier, photo (a file, optional)
// The person's private key comes in the header "x-log-key" (or a form field "key").
// The database (phone_log_setup / phone_log_save, migration phone_log.sql) checks the key and saves.
// Keep "Verify JWT" OFF: the shortcut has no Supabase login, the key is checked instead.
import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BUCKET = "files";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } });
const fail = (reply: string) => json({ ok: false, reply });

Deno.serve(async (req) => {
  if (req.method !== "POST" && req.method !== "GET") return fail("Use the Log expense shortcut.");
  const url = new URL(req.url);
  let form: FormData | null = null;
  let body: Record<string, unknown> = {};
  const type = req.headers.get("content-type") || "";
  try {
    if (req.method === "POST" && /multipart\/form-data|application\/x-www-form-urlencoded/.test(type)) form = await req.formData();
    else if (req.method === "POST" && /json/.test(type)) body = await req.json();
  } catch (_) {
    return fail("The shortcut sent something I couldn't read. Try again.");
  }
  const get = (k: string): string => {
    const f = form?.get(k);
    if (typeof f === "string") return f;
    const b = body[k];
    if (b != null && typeof b !== "object") return String(b);
    return url.searchParams.get(k) ?? "";
  };
  const key = (req.headers.get("x-log-key") || get("key")).trim();
  if (!key) return fail("This shortcut has no key. Ask the owner for one in Settings, iPhone expense widget.");
  const op = (get("op") || "save").toLowerCase();

  if (op === "setup") {
    const { data, error } = await sb.rpc("phone_log_setup", { p_key: key });
    if (error) return fail("The café app didn't answer. Try again in a minute.");
    return json(data);
  }

  const args = {
    p_key: key, p_what: get("what"), p_amount: get("amount"), p_category: get("category"),
    p_paid: get("paid"), p_supplier: get("supplier"),
  };
  const photo = form?.get("photo");
  const hasPhoto = photo instanceof File && photo.size > 0;

  // check everything first, so a bad answer doesn't leave a stray photo behind
  const check = await sb.rpc("phone_log_save", { ...args, p_has_photo: hasPhoto, p_dry: true });
  if (check.error) return fail("The café app didn't answer. Try again in a minute.");
  if (!check.data?.ok) return json(check.data);

  let receiptUrl: string | null = null;
  if (hasPhoto) {
    try {
      if ((photo as File).size > 12 * 1024 * 1024) throw new Error("too big");
      const ext = /png/i.test((photo as File).type) ? "png" : /heic|heif/i.test((photo as File).type) ? "heic" : "jpg";
      const cafe = "6d756e61-0000-4000-8000-000000000001";
      const path = `${cafe}/receipts/${Date.now()}-phone-${crypto.randomUUID().slice(0, 8)}.${ext}`;
      const up = await sb.storage.from(BUCKET).upload(path, await (photo as File).arrayBuffer(),
        { contentType: (photo as File).type || "image/jpeg", upsert: false });
      if (!up.error) receiptUrl = sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    } catch (_) { receiptUrl = null; }
  }

  const { data, error } = await sb.rpc("phone_log_save", { ...args, p_receipt_url: receiptUrl, p_has_photo: hasPhoto, p_dry: false });
  if (error) return fail("It didn't save. Nothing was logged, so run the shortcut again.");
  return json(data);
});
