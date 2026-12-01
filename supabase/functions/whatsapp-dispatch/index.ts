// Edge Function: despacha la cola notification_outbox hacia WhatsApp Business Cloud API.
// Requiere secretos: WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DISPATCH_SECRET.
// PENDIENTE DE CREDENCIALES: sin WHATSAPP_TOKEN la función NO envía y deja los mensajes en FAILED con motivo explícito.
// Las plantillas deben estar aprobadas por Meta para mensajes fuera de la ventana de 24 h.
import { createClient } from 'npm:@supabase/supabase-js@2';

const MAX_ATTEMPTS = 5;

Deno.serve(async (req) => {
  if (req.headers.get('x-dispatch-secret') !== Deno.env.get('DISPATCH_SECRET')) return new Response('forbidden', { status: 403 });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const token = Deno.env.get('WHATSAPP_TOKEN');
  const phoneId = Deno.env.get('WHATSAPP_PHONE_ID');

  const { data: batch, error } = await db.rpc('rpc_claim_outbox', { p_limit: 20 }); // SKIP LOCKED: sin envíos duplicados entre workers
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });

  let sent = 0, failed = 0, skipped = 0;
  for (const m of batch ?? []) {
    const { data: p } = await db.from('players').select('phone, whatsapp_consent').eq('id', m.player_id).single();
    if (!p?.whatsapp_consent || !p.phone) {
      await db.from('notification_outbox').update({ status: 'SKIPPED_NO_CONSENT' }).eq('id', m.id);
      skipped++; continue;
    }
    if (!token || !phoneId) {
      await db.from('notification_outbox').update({ status: 'FAILED', last_error: 'WHATSAPP_TOKEN/PHONE_ID no configurados', next_attempt_at: new Date(Date.now() + 3600e3).toISOString() }).eq('id', m.id);
      failed++; continue;
    }
    try {
      const res = await fetch(`https://graph.facebook.com/v20.0/${phoneId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: String(p.phone).replace(/\D/g, ''), type: 'text', text: { body: m.body } }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error?.message ?? `HTTP ${res.status}`);
      await db.from('notification_outbox').update({ status: 'SENT', provider_message_id: j.messages?.[0]?.id ?? null, last_error: null }).eq('id', m.id);
      sent++;
    } catch (e) {
      const backoffMin = Math.min(60, 2 ** m.attempts); // backoff exponencial acotado
      await db.from('notification_outbox').update({
        status: 'FAILED', last_error: String(e instanceof Error ? e.message : e),
        next_attempt_at: new Date(Date.now() + (m.attempts >= MAX_ATTEMPTS ? 24 * 3600e3 : backoffMin * 60e3)).toISOString(),
      }).eq('id', m.id);
      failed++;
    }
  }
  return new Response(JSON.stringify({ claimed: batch?.length ?? 0, sent, failed, skipped }), { headers: { 'Content-Type': 'application/json' } });
});
