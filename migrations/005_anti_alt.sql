CREATE TABLE IF NOT EXISTS anti_alt_guild_settings (
  guild_id text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT true,
  min_account_age_hours integer NOT NULL DEFAULT 72,
  watch_window_hours integer NOT NULL DEFAULT 48,
  action_mode text NOT NULL DEFAULT 'alert',
  timeout_minutes integer NOT NULL DEFAULT 60,
  log_channel_id text,
  whitelist_user_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  whitelist_role_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS anti_alt_punishments (
  id bigserial PRIMARY KEY,
  guild_id text NOT NULL,
  user_id text NOT NULL,
  username text,
  global_name text,
  display_name text,
  avatar_hash text,
  punishment_type text NOT NULL,
  reason text,
  moderator_id text,
  punished_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  invite_code text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS anti_alt_punishments_guild_active_idx
  ON anti_alt_punishments (guild_id, active, punished_at DESC);

CREATE INDEX IF NOT EXISTS anti_alt_punishments_user_idx
  ON anti_alt_punishments (guild_id, user_id, punished_at DESC);

CREATE TABLE IF NOT EXISTS anti_alt_joins (
  id bigserial PRIMARY KEY,
  guild_id text NOT NULL,
  user_id text NOT NULL,
  username text,
  global_name text,
  display_name text,
  avatar_hash text,
  account_created_at timestamptz,
  joined_at timestamptz NOT NULL DEFAULT now(),
  invite_code text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS anti_alt_joins_guild_user_idx
  ON anti_alt_joins (guild_id, user_id, joined_at DESC);

CREATE TABLE IF NOT EXISTS anti_alt_links (
  id bigserial PRIMARY KEY,
  guild_id text NOT NULL,
  user_id text NOT NULL,
  linked_user_id text NOT NULL,
  reason text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, user_id, linked_user_id)
);

CREATE INDEX IF NOT EXISTS anti_alt_links_guild_idx
  ON anti_alt_links (guild_id, user_id);

CREATE TABLE IF NOT EXISTS anti_alt_detections (
  id bigserial PRIMARY KEY,
  guild_id text NOT NULL,
  user_id text NOT NULL,
  matched_user_id text,
  confidence text NOT NULL,
  score integer NOT NULL DEFAULT 0,
  signals jsonb NOT NULL DEFAULT '[]'::jsonb,
  action_taken text,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS anti_alt_detections_guild_idx
  ON anti_alt_detections (guild_id, created_at DESC);
