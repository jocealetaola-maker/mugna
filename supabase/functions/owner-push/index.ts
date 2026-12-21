// Supabase Edge Function: owner-push
// Sends the owners' phone reminders (lock-screen notifications from the POS app on the Home Screen).
// Woken every 5 minutes by public.buhat_nag_tick() when a reminder is due. The database decides
// what is due and marks it sent (buhat_push_due); this function only signs and sends the pushes.
// Keep "Verify JWT" OFF: the database checks the x-nag-secret header instead.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const secret = req.headers.get("x-nag-secret") ?? "";
  const { data, error } = await sb.rpc("buhat_push_due", { p_secret: secret });
  if (error) return new Response("forbidden", { status: 403 });
  const nags = data?.nags ?? [], subs = data?.subs ?? [], v = data?.vapid ?? {};
  if (!nags.length || !subs.length || !v.public || !v.private) return Response.json({ sent: 0 });
  webpush.setVapidDetails(v.subject || "https://cafe.buhat.co", v.public, v.private);
  let sent = 0;
  for (const s of subs) {
    for (const n of nags) {
      const payload = JSON.stringify({
        title: n.title, body: n.body, tag: "nag-" + n.kind, url: `./#nag=${n.id}.${n.key}`, again: n.sends > 1,
      });
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
          { TTL: 1800, urgency: "high" });
        sent++;
        await sb.rpc("buhat_push_result", { p_secret: secret, p_endpoint: s.endpoint, p_ok: true, p_status: 201 });
      } catch (e) {
        const status = (e as { statusCode?: number })?.statusCode ?? 0;
        await sb.rpc("buhat_push_result", { p_secret: secret, p_endpoint: s.endpoint, p_ok: false, p_status: status });
        if (status === 404 || status === 410) break;   // that phone turned reminders off: skip its other ones
      }
    }
  }
  return Response.json({ sent });
});
