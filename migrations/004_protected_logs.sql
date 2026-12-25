CREATE TABLE IF NOT EXISTS protected_log_messages (
  id bigserial PRIMARY KEY,
  guild_id text NOT NULL,
  channel_id text NOT NULL,
  message_id text NOT NULL,
  original_message_id text NOT NULL,
  author_id text,
  author_tag text,
  author_bot boolean NOT NULL DEFAULT false,
  content text NOT NULL DEFAULT '',
  embeds jsonb NOT NULL DEFAULT '[]'::jsonb,
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  posted_at timestamptz NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now(),
  restore_count integer NOT NULL DEFAULT 0,
  last_restored_at timestamptz,
  UNIQUE (guild_id, message_id)
);

CREATE INDEX IF NOT EXISTS protected_log_messages_channel_idx
  ON protected_log_messages (guild_id, channel_id, archived_at DESC);

CREATE INDEX IF NOT EXISTS protected_log_messages_original_idx
  ON protected_log_messages (guild_id, original_message_id);

CREATE INDEX IF NOT EXISTS protected_log_messages_archived_idx
  ON protected_log_messages (archived_at);

CREATE TABLE IF NOT EXISTS log_deletion_events (
  id bigserial PRIMARY KEY,
  guild_id text NOT NULL,
  channel_id text NOT NULL,
  message_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  executor_id text,
  executor_tag text,
  executor_unknown_reason text,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  restored boolean NOT NULL DEFAULT false,
  restore_message_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  snippet text,
  bulk boolean NOT NULL DEFAULT false,
  audit_log_available boolean NOT NULL DEFAULT false,
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS log_deletion_events_guild_idx
  ON log_deletion_events (guild_id, deleted_at DESC);

CREATE INDEX IF NOT EXISTS log_deletion_events_deleted_idx
  ON log_deletion_events (deleted_at);
