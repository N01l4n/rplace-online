# Supabase Backend Setup Guide

This guide explains how to connect **r/place Online** to a free Supabase project in under 3 minutes.

## 1. Create a Free Supabase Project

1. Go to [supabase.com](https://supabase.com) and create a free project.
2. Open **SQL Editor** -> **New Query**.
3. Copy and paste the full contents of `supabase/migrations/001_initial_schema.sql` and click **Run**.

This creates all 17 tables, strict Row Level Security (RLS) policies, the `handle_new_user()` profile trigger, the atomic `place_pixel(p_x, p_y, p_color)` RPC with server-side 60s cooldown row locking (`FOR UPDATE`), and Supabase Realtime publication on `pixel_history`.

## 2. Configure Authentication

1. In Supabase Dashboard -> **Authentication** -> **Providers** -> **Email**:
   * Enable **Email** provider.
   * Enable **Confirm email** so accounts must verify their email before placing pixels.
2. Under **Authentication** -> **URL Configuration**:
   * Set **Site URL** to `https://n01l4n.github.io/rplace-online/`
   * Add it to **Redirect URLs**.
3. Optional anti-bot protection: enable **Cloudflare Turnstile** in **Authentication** -> **Attack Protection**.

## 3. Initialize Your Exclusive Owner / Super Admin Account

Never store your password or `SUPABASE_SERVICE_ROLE_KEY` in the frontend or GitHub. Run the bootstrap script locally on your machine:

```bash
SUPABASE_URL="https://YOUR_PROJECT.supabase.co" \
SUPABASE_SERVICE_ROLE_KEY="YOUR_SERVICE_ROLE_KEY" \
OWNER_EMAIL="your-admin-email@domain.com" \
OWNER_USERNAME="OwnerHandle" \
node scripts/init-owner.mjs
```

If you omit `OWNER_PASSWORD`, the script generates a cryptographically strong 24-character random password and displays it once in your terminal. Save it in your password manager and enable 2FA in your account settings.

## 4. Connect the Frontend

Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (the public anon key only, NEVER the service role key) to `.env` or GitHub Actions repository secrets, then rebuild and deploy.
