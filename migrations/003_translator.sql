CREATE TABLE IF NOT EXISTS translator_channel_rules (
  guild_id text NOT NULL,
  channel_id text NOT NULL,
  target_lang text NOT NULL,
  mode text NOT NULL DEFAULT 'auto',
  bridge_channel_id text,
  reactions_enabled boolean NOT NULL DEFAULT true,
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, channel_id)
);

CREATE INDEX IF NOT EXISTS translator_channel_rules_guild_idx
  ON translator_channel_rules (guild_id, enabled);

CREATE TABLE IF NOT EXISTS translator_voice_defaults (
  guild_id text PRIMARY KEY,
  target_lang text NOT NULL DEFAULT 'pl',
  linked_text_channel_id text,
  speak_translations boolean NOT NULL DEFAULT true,
  live_stt boolean NOT NULL DEFAULT true,
  reactions_enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
