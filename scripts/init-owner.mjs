#!/usr/bin/env node
/**
 * Secure Owner / Super Admin Bootstrap Script (LOCAL SERVER-SIDE ONLY)
 * NEVER expose SUPABASE_SERVICE_ROLE_KEY in frontend code or GitHub.
 *
 * Usage:
 *   set VITE_SUPABASE_URL=https://xxx.supabase.co
 *   set SUPABASE_SERVICE_ROLE_KEY=eyJ...
 *   set OWNER_EMAIL=your-private-email@domain.com
 *   set OWNER_USERNAME=N01l4n
 *   npm run init:owner
 */
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const url = process.env.VITE_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = process.env.OWNER_EMAIL;
const username = process.env.OWNER_USERNAME || 'Owner';

if (!url || !serviceKey || !email) {
  console.error('Missing required env vars: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OWNER_EMAIL');
  process.exit(1);
}

const supabase = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const generatedPassword = process.env.OWNER_PASSWORD || crypto.randomBytes(18).toString('base64url') + '!9A';

async function main() {
  const { data: listData, error: listErr } = await supabase.auth.admin.listUsers();
  if (listErr) throw listErr;

  let user = listData.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (!user) {
    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email,
      password: generatedPassword,
      email_confirm: true,
      user_metadata: { username }
    });
    if (createErr) throw createErr;
    user = created.user;
    console.log('Owner account created.');
    if (!process.env.OWNER_PASSWORD) {
      console.log('Initial strong password (save immediately in your password manager and change after login):');
      console.log('  ' + generatedPassword);
    }
  } else {
    console.log('Existing user found:', user.id);
  }

  await supabase.from('profiles').upsert({ id: user.id, username }, { onConflict: 'id' });
  const { error: roleErr } = await supabase
    .from('user_roles')
    .upsert({ user_id: user.id, role: 'owner', assigned_by: user.id }, { onConflict: 'user_id' });
  if (roleErr) throw roleErr;

  await supabase.from('admin_audit_logs').insert({
    actor_id: user.id,
    actor_role: 'owner',
    action: 'INIT_OWNER_ACCOUNT',
    details: { username }
  });

  console.log('SUCCESS: User', user.id, '(' + username + ') is now exclusively assigned role = owner.');
  console.log('Next step: Sign in on /admin and enable TOTP 2FA in Supabase Auth MFA.');
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
