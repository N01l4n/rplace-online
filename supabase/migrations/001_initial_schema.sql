-- ============================================================================
-- R/PLACE ONLINE · COMPLETE PRODUCTION POSTGRESQL / SUPABASE MIGRATION
-- Canvas: 3000 x 2000 = 6,000,000 pixels stored as 256x256 bytea chunks
-- Security: Strict RLS, Server-Side 60s Atomic Cooldown, 4 Roles, Audit Logs
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. ROLE ENUM
DO $$ BEGIN
  CREATE TYPE public.app_role AS ENUM ('player', 'moderator', 'admin', 'owner');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. GLOBAL SETTINGS (singleton row id = 1)
CREATE TABLE IF NOT EXISTS public.global_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  site_name TEXT NOT NULL DEFAULT 'PlaceCanvas',
  site_description TEXT NOT NULL DEFAULT 'Toile collaborative de pixel art en temps réel (3000 × 2000)',
  canvas_width INTEGER NOT NULL DEFAULT 3000 CHECK (canvas_width BETWEEN 100 AND 10000),
  canvas_height INTEGER NOT NULL DEFAULT 2000 CHECK (canvas_height BETWEEN 100 AND 10000),
  chunk_size INTEGER NOT NULL DEFAULT 256,
  background_color_idx SMALLINT NOT NULL DEFAULT 31,
  cooldown_seconds INTEGER NOT NULL DEFAULT 60 CHECK (cooldown_seconds BETWEEN 0 AND 3600),
  registrations_open BOOLEAN NOT NULL DEFAULT TRUE,
  require_email_verification BOOLEAN NOT NULL DEFAULT TRUE,
  maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE,
  placement_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  stats_public BOOLEAN NOT NULL DEFAULT TRUE,
  history_public BOOLEAN NOT NULL DEFAULT TRUE,
  max_template_size_kb INTEGER NOT NULL DEFAULT 2048,
  palette JSONB NOT NULL DEFAULT '[
    "#6D001A","#BE0039","#FF4500","#FFA800","#FFD635","#FFF8B8",
    "#00A368","#00CC78","#7EED56","#00756F","#009EAA","#00CCC0",
    "#2450A4","#3690EA","#51E9F4","#493AC1","#6A5CFF","#94B3FF",
    "#811E9F","#B44AC0","#E4ABFF","#DE107F","#FF3881","#FF99AA",
    "#6D482F","#9C6926","#FFB470","#000000","#515252","#898D90",
    "#D4D7D9","#FFFFFF"
  ]'::jsonb,
  disabled_colors SMALLINT[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.global_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 3. PROFILES & USER ROLES
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username TEXT UNIQUE NOT NULL CHECK (username ~ '^[a-zA-Z0-9_]{3,20}$'),
  pixels_placed BIGINT NOT NULL DEFAULT 0,
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  banned_until TIMESTAMPTZ,
  placement_disabled BOOLEAN NOT NULL DEFAULT FALSE,
  accepted_rules_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.user_roles (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL DEFAULT 'player',
  assigned_by UUID REFERENCES auth.users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.user_cooldowns (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  next_allowed_at TIMESTAMPTZ NOT NULL DEFAULT TO_TIMESTAMP(0),
  last_placed_at TIMESTAMPTZ
);

-- 4. CANVAS CHUNKS (256x256 pixels per chunk = 65,536 bytes; 12 x 8 = 96 rows for 3000x2000!)
CREATE TABLE IF NOT EXISTS public.canvas_chunks (
  cx INTEGER NOT NULL,
  cy INTEGER NOT NULL,
  data BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (cx, cy)
);

-- 5. PIXEL HISTORY (Differential stream + Realtime broadcast + Timelapse source)
CREATE TABLE IF NOT EXISTS public.pixel_history (
  id BIGSERIAL PRIMARY KEY,
  x INTEGER NOT NULL,
  y INTEGER NOT NULL,
  prev_color SMALLINT NOT NULL,
  new_color SMALLINT NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  username TEXT NOT NULL DEFAULT 'system',
  is_admin_action BOOLEAN NOT NULL DEFAULT FALSE,
  event_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pixel_history_xy ON public.pixel_history (x, y, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pixel_history_time ON public.pixel_history (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pixel_history_user ON public.pixel_history (user_id, created_at DESC);

-- 6. PROTECTED REGIONS (Server-enforced)
CREATE TABLE IF NOT EXISTS public.protected_regions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  shape TEXT NOT NULL CHECK (shape IN ('rect', 'circle', 'polygon', 'custom')),
  x INTEGER NOT NULL,
  y INTEGER NOT NULL,
  width INTEGER NOT NULL DEFAULT 1,
  height INTEGER NOT NULL DEFAULT 1,
  radius INTEGER,
  points JSONB,
  mode TEXT NOT NULL CHECK (mode IN ('total', 'admin_only', 'users', 'community', 'pixels')),
  allowed_users UUID[] DEFAULT '{}',
  allowed_community_id UUID,
  allowed_colors SMALLINT[],
  active BOOLEAN NOT NULL DEFAULT TRUE,
  expires_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. TEMPLATES (Personal & Public)
CREATE TABLE IF NOT EXISTS public.templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  x INTEGER NOT NULL DEFAULT 0,
  y INTEGER NOT NULL DEFAULT 0,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  opacity REAL NOT NULL DEFAULT 0.65,
  data_url TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.public_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  x INTEGER NOT NULL DEFAULT 0,
  y INTEGER NOT NULL DEFAULT 0,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  data_url TEXT NOT NULL,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. COMMUNITIES
CREATE TABLE IF NOT EXISTS public.communities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT UNIQUE NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#FF4500',
  logo_emoji TEXT NOT NULL DEFAULT '🛡️',
  ref_x INTEGER NOT NULL DEFAULT 1500,
  ref_y INTEGER NOT NULL DEFAULT 1000,
  owner_id UUID NOT NULL REFERENCES auth.users(id),
  shared_template_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.community_members (
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (community_id, user_id)
);

-- 9. EVENTS & VOID SESSIONS
CREATE TABLE IF NOT EXISTS public.events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL CHECK (event_type IN ('whiteout', 'blackout', 'rainbow', 'pixel_rush', 'freeze', 'expansion', 'community', 'void', 'limited_palette')),
  params JSONB NOT NULL DEFAULT '{}'::jsonb,
  active BOOLEAN NOT NULL DEFAULT FALSE,
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.void_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  origin_x INTEGER NOT NULL,
  origin_y INTEGER NOT NULL,
  color_idx SMALLINT NOT NULL DEFAULT 27,
  mode TEXT NOT NULL DEFAULT 'organic',
  max_pixels INTEGER NOT NULL DEFAULT 5000,
  pixels_per_sec INTEGER NOT NULL DEFAULT 80,
  respect_protected BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'stopped' CHECK (status IN ('running', 'paused', 'stopped')),
  pixels_affected INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. MODERATION, SNAPSHOTS & AUDIT LOGS
CREATE TABLE IF NOT EXISTS public.reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('pixel', 'zone', 'drawing', 'user', 'username')),
  target_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  x INTEGER,
  y INTEGER,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'resolved', 'dismissed')),
  moderator_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.moderation_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  moderator_id UUID NOT NULL REFERENCES auth.users(id),
  action_type TEXT NOT NULL CHECK (action_type IN ('warn', 'suspend', 'ban', 'unban', 'disable_placement', 'enable_placement')),
  reason TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.canvas_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label TEXT NOT NULL,
  canvas_width INTEGER NOT NULL,
  canvas_height INTEGER NOT NULL,
  storage_path TEXT,
  snapshot_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_role public.app_role,
  action TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- HELPER ROLE FUNCTIONS (SECURITY DEFINER)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_user_role(uid UUID)
RETURNS public.app_role
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT role FROM public.user_roles WHERE user_id = uid), 'player'::public.app_role);
$$;

CREATE OR REPLACE FUNCTION public.is_staff(uid UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.get_user_role(uid) IN ('moderator', 'admin', 'owner');
$$;

CREATE OR REPLACE FUNCTION public.is_admin(uid UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.get_user_role(uid) IN ('admin', 'owner');
$$;

-- Auto-create profile, role ('player'), and cooldown row on new auth.users signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_username TEXT;
BEGIN
  v_username := COALESCE(
    NULLIF(regexp_replace(NEW.raw_user_meta_data->>'username', '[^a-zA-Z0-9_]', '', 'g'), ''),
    'user_' || substr(NEW.id::text, 1, 8)
  );
  INSERT INTO public.profiles (id, username) VALUES (NEW.id, v_username) ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, 'player') ON CONFLICT (user_id) DO NOTHING;
  INSERT INTO public.user_cooldowns (user_id) VALUES (NEW.id) ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================================================
-- ATOMIC SERVER-SIDE PIXEL PLACEMENT RPC (60s COOLDOWN + PROTECTED ZONES)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.place_pixel(p_x INTEGER, p_y INTEGER, p_color SMALLINT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role public.app_role;
  v_settings public.global_settings%ROWTYPE;
  v_prof public.profiles%ROWTYPE;
  v_next TIMESTAMPTZ;
  v_cooldown INTEGER;
  v_cx INTEGER;
  v_cy INTEGER;
  v_off INTEGER;
  v_chunk BYTEA;
  v_prev SMALLINT;
  v_blocked BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'AUTH_REQUIRED');
  END IF;

  SELECT * INTO v_settings FROM public.global_settings WHERE id = 1;
  SELECT * INTO v_prof FROM public.profiles WHERE id = v_uid;
  v_role := public.get_user_role(v_uid);

  IF v_prof.is_banned AND (v_prof.banned_until IS NULL OR v_prof.banned_until > NOW()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'USER_BANNED');
  END IF;
  IF v_prof.placement_disabled AND v_role = 'player' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PLACEMENT_DISABLED');
  END IF;
  IF (v_settings.maintenance_mode OR NOT v_settings.placement_enabled) AND v_role NOT IN ('admin', 'owner') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'CANVAS_FROZEN');
  END IF;

  IF p_x < 0 OR p_x >= v_settings.canvas_width OR p_y < 0 OR p_y >= v_settings.canvas_height THEN
    RETURN jsonb_build_object('ok', false, 'error', 'OUT_OF_BOUNDS');
  END IF;
  IF p_color < 0 OR p_color >= jsonb_array_length(v_settings.palette) OR p_color = ANY(v_settings.disabled_colors) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_COLOR');
  END IF;

  -- Check server-enforced protected regions (unless admin/owner)
  IF v_role NOT IN ('admin', 'owner') THEN
    SELECT EXISTS (
      SELECT 1 FROM public.protected_regions pr
      WHERE pr.active = TRUE
        AND (pr.expires_at IS NULL OR pr.expires_at > NOW())
        AND (
          (pr.shape = 'rect' AND p_x >= pr.x AND p_x < pr.x + pr.width AND p_y >= pr.y AND p_y < pr.y + pr.height)
          OR (pr.shape = 'circle' AND ((p_x - pr.x)^2 + (p_y - pr.y)^2) <= (COALESCE(pr.radius, 0)^2))
        )
        AND NOT (pr.mode = 'users' AND v_uid = ANY(pr.allowed_users))
    ) INTO v_blocked;
    IF v_blocked THEN
      RETURN jsonb_build_object('ok', false, 'error', 'PROTECTED_REGION');
    END IF;
  END IF;

  -- Atomic row-locked cooldown check for non-admin users (prevents multi-tab / concurrent bypass!)
  v_cooldown := v_settings.cooldown_seconds;
  IF v_role NOT IN ('admin', 'owner') THEN
    SELECT next_allowed_at INTO v_next FROM public.user_cooldowns WHERE user_id = v_uid FOR UPDATE;
    IF v_next IS NOT NULL AND v_next > NOW() THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'COOLDOWN_ACTIVE',
        'remaining_ms', CEIL(EXTRACT(EPOCH FROM (v_next - NOW())) * 1000)
      );
    END IF;
    UPDATE public.user_cooldowns
      SET last_placed_at = NOW(), next_allowed_at = NOW() + make_interval(secs => v_cooldown)
      WHERE user_id = v_uid;
  END IF;

  -- Update 256x256 binary chunk atomically
  v_cx := p_x / v_settings.chunk_size;
  v_cy := p_y / v_settings.chunk_size;
  v_off := (p_y % v_settings.chunk_size) * v_settings.chunk_size + (p_x % v_settings.chunk_size);

  SELECT data INTO v_chunk FROM public.canvas_chunks WHERE cx = v_cx AND cy = v_cy FOR UPDATE;
  IF v_chunk IS NULL THEN
    v_chunk := decode(repeat(lpad(to_hex(v_settings.background_color_idx), 2, '0'), v_settings.chunk_size * v_settings.chunk_size), 'hex');
    INSERT INTO public.canvas_chunks (cx, cy, data) VALUES (v_cx, v_cy, v_chunk);
  END IF;

  v_prev := get_byte(v_chunk, v_off);
  v_chunk := set_byte(v_chunk, v_off, p_color);
  UPDATE public.canvas_chunks SET data = v_chunk, updated_at = NOW() WHERE cx = v_cx AND cy = v_cy;

  INSERT INTO public.pixel_history (x, y, prev_color, new_color, user_id, username, is_admin_action)
  VALUES (p_x, p_y, v_prev, p_color, v_uid, COALESCE(v_prof.username, 'player'), v_role IN ('admin', 'owner'));

  IF v_role NOT IN ('admin', 'owner') THEN
    UPDATE public.profiles SET pixels_placed = pixels_placed + 1 WHERE id = v_uid;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'x', p_x,
    'y', p_y,
    'color', p_color,
    'next_allowed_at', CASE WHEN v_role IN ('admin', 'owner') THEN NOW() ELSE NOW() + make_interval(secs => v_cooldown) END
  );
END;
$$;

-- ============================================================================
-- ROW LEVEL SECURITY (STRICT SERVER-SIDE AUTHORIZATION)
-- ============================================================================
ALTER TABLE public.global_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_cooldowns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.canvas_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pixel_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.protected_regions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.public_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.communities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.void_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.moderation_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.canvas_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

-- Public read policies for shared canvas & metadata
CREATE POLICY "Public read global_settings" ON public.global_settings FOR SELECT USING (true);
CREATE POLICY "Owner update global_settings" ON public.global_settings FOR UPDATE USING (public.get_user_role(auth.uid()) = 'owner');

CREATE POLICY "Public read profiles" ON public.profiles FOR SELECT USING (true);
CREATE POLICY "Public read canvas_chunks" ON public.canvas_chunks FOR SELECT USING (true);
CREATE POLICY "Public read pixel_history" ON public.pixel_history FOR SELECT USING (true);
CREATE POLICY "Public read protected_regions" ON public.protected_regions FOR SELECT USING (true);
CREATE POLICY "Admin manage protected_regions" ON public.protected_regions FOR ALL USING (public.is_admin(auth.uid()));

CREATE POLICY "Own read cooldown" ON public.user_cooldowns FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Own read role" ON public.user_roles FOR SELECT USING (auth.uid() = user_id OR public.is_staff(auth.uid()));
CREATE POLICY "Owner manage roles" ON public.user_roles FOR ALL USING (public.get_user_role(auth.uid()) = 'owner');

CREATE POLICY "Own manage templates" ON public.templates FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "Public read public_templates" ON public.public_templates FOR SELECT USING (true);
CREATE POLICY "Admin manage public_templates" ON public.public_templates FOR ALL USING (public.is_admin(auth.uid()));

CREATE POLICY "Public read communities" ON public.communities FOR SELECT USING (true);
CREATE POLICY "Auth create community" ON public.communities FOR INSERT WITH CHECK (auth.uid() = owner_id);
CREATE POLICY "Public read community_members" ON public.community_members FOR SELECT USING (true);
CREATE POLICY "Own manage community_members" ON public.community_members FOR ALL USING (auth.uid() = user_id);

CREATE POLICY "Public read events" ON public.events FOR SELECT USING (true);
CREATE POLICY "Admin manage events" ON public.events FOR ALL USING (public.is_admin(auth.uid()));
CREATE POLICY "Admin manage void_sessions" ON public.void_sessions FOR ALL USING (public.is_admin(auth.uid()));

CREATE POLICY "Auth create reports" ON public.reports FOR INSERT WITH CHECK (auth.uid() = reporter_id);
CREATE POLICY "Staff manage reports" ON public.reports FOR ALL USING (public.is_staff(auth.uid()));
CREATE POLICY "Staff manage moderation" ON public.moderation_actions FOR ALL USING (public.is_staff(auth.uid()));
CREATE POLICY "Admin manage snapshots" ON public.canvas_snapshots FOR ALL USING (public.is_admin(auth.uid()));
CREATE POLICY "Staff read audit_logs" ON public.admin_audit_logs FOR SELECT USING (public.is_staff(auth.uid()));

-- Enable Supabase Realtime on pixel_history, events, protected_regions, global_settings
ALTER PUBLICATION supabase_realtime ADD TABLE public.pixel_history;
ALTER PUBLICATION supabase_realtime ADD TABLE public.events;
ALTER PUBLICATION supabase_realtime ADD TABLE public.protected_regions;
ALTER PUBLICATION supabase_realtime ADD TABLE public.global_settings;
