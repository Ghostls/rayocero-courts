import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const [url, email] = process.argv.slice(2);
const key = process.env.COURTS_SERVICE_ROLE_KEY;
if (!url || !/^[^@\s+]+@[^@\s]+\.[^@\s]+$/.test(email ?? '') || !key) {
  console.error('Uso: node rayocero_crear_cuentas_auth.mjs <URL de Courts> <correo base sin alias>. Define COURTS_SERVICE_ROLE_KEY en esta terminal.');
  process.exit(1);
}

const supabase = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const aliases = ['superadmin', 'director', 'arbitro-principal', 'arbitro-padel',
  'arbitro-bt', 'mesa', 'cajero', 'kits', 'resultados', 'jugador'];
const [local, domain] = email.toLowerCase().split('@');
const existing = new Map();

try {
  for (let page = 1; ; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 100 });
    if (error) throw new Error(error.message);
    for (const user of data.users) {
      if (user.email) existing.set(user.email.toLowerCase(), user);
    }
    if (data.users.length < 100) break;
  }

  for (const alias of aliases) {
    const account = `${local}+courts-${alias}@${domain}`;
    const user = existing.get(account);
    if (user) {
      const status = user.email_confirmed_at ? 'Ya existe' : 'Ya existe, pendiente de confirmar';
      console.log(`${account}  ${status}`);
      continue;
    }

    const password = `Rc!7-${randomBytes(18).toString('base64url')}`;
    const { error } = await supabase.auth.admin.createUser({
      email: account, password, email_confirm: true,
    });
    if (error) throw new Error(`${account}: ${error.message}`);
    console.log(`${account}  ${password}`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
