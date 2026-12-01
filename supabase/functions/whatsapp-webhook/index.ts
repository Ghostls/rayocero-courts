// Edge Function: webhook de WhatsApp (verificación + estados de entrega). Secretos: WHATSAPP_VERIFY_TOKEN,
// WHATSAPP_APP_SECRET (valida X-Hub-Signature-256), SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
import { createClient } from 'npm:@supabase/supabase-js@2';

const RANK: Record<string, number> = { QUEUED: 0, SENDING: 1, SENT: 2, DELIVERED: 3, READ: 4 };
const MAP: Record<string, string> = { sent: 'SENT', delivered: 'DELIVERED', read: 'READ', failed: 'FAILED' };

async function validSig(body: string, sig: string | null, secret: string): Promise<boolean> {
  if (!sig?.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
  const given = sig.slice(7);
  if (hex.length !== given.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ given.charCodeAt(i); // tiempo constante
  return diff === 0;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === 'GET') {
    const ok = url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === Deno.env.get('WHATSAPP_VERIFY_TOKEN');
    return ok ? new Response(url.searchParams.get('hub.challenge') ?? '') : new Response('forbidden', { status: 403 });
  }
  const raw = await req.text();
  const secret = Deno.env.get('WHATSAPP_APP_SECRET');
  if (!secret || !(await validSig(raw, req.headers.get('x-hub-signature-256'), secret))) return new Response('bad signature', { status: 401 });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const payload = JSON.parse(raw);
  for (const entry of payload.entry ?? []) for (const ch of entry.changes ?? []) for (const st of ch.value?.statuses ?? []) {
    const next = MAP[st.status as string];
    if (!next) continue;
    const { data: cur } = await db.from('notification_outbox').select('id,status').eq('provider_message_id', st.id).maybeSingle();
    if (!cur) continue;
    // Idempotente y monótono: un estado atrasado (p. ej. "sent" tras "read") no retrocede
    if (next === 'FAILED' || (RANK[next] ?? 0) > (RANK[cur.status] ?? 0)) {
      await db.from('notification_outbox').update({ status: next, last_error: next === 'FAILED' ? (st.errors?.[0]?.title ?? 'fallo del proveedor') : null }).eq('id', cur.id);
    }
  }
  return new Response('ok');
});
