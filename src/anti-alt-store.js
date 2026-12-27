import fs from 'node:fs/promises';
import path from 'node:path';
import { databaseEnabled, queryDatabase } from './database.js';
import { ANTI_ALT_DEFAULTS, normalizeAntiAltSettings } from './anti-alt-match.js';

export const ANTI_ALT_SCHEMA_SQL = `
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
`;

const emptyState = () => ({
  settings: {},
  punishments: [],
  joins: [],
  links: [],
  detections: [],
  nextPunishmentId: 1,
  nextJoinId: 1,
  nextLinkId: 1,
  nextDetectionId: 1,
});

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return []; }
  }
  return [];
}

function asObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return {}; }
  }
  return {};
}

function iso(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function mapSettings(row, guildId) {
  if (!row) return { guildId, ...normalizeAntiAltSettings(ANTI_ALT_DEFAULTS) };
  return {
    guildId: row.guild_id ?? row.guildId ?? guildId,
    ...normalizeAntiAltSettings({
      enabled: row.enabled ?? row.enabled,
      minAccountAgeHours: row.min_account_age_hours ?? row.minAccountAgeHours,
      watchWindowHours: row.watch_window_hours ?? row.watchWindowHours,
      actionMode: row.action_mode ?? row.actionMode,
      timeoutMinutes: row.timeout_minutes ?? row.timeoutMinutes,
      logChannelId: row.log_channel_id ?? row.logChannelId,
      whitelistUserIds: asArray(row.whitelist_user_ids ?? row.whitelistUserIds),
      whitelistRoleIds: asArray(row.whitelist_role_ids ?? row.whitelistRoleIds),
    }),
  };
}

function mapPunishment(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    guildId: row.guild_id ?? row.guildId,
    userId: row.user_id ?? row.userId,
    username: row.username ?? null,
    globalName: row.global_name ?? row.globalName ?? null,
    displayName: row.display_name ?? row.displayName ?? null,
    avatarHash: row.avatar_hash ?? row.avatarHash ?? null,
    punishmentType: row.punishment_type ?? row.punishmentType,
    reason: row.reason ?? null,
    moderatorId: row.moderator_id ?? row.moderatorId ?? null,
    punishedAt: iso(row.punished_at ?? row.punishedAt),
    expiresAt: iso(row.expires_at ?? row.expiresAt),
    active: row.active !== false,
    inviteCode: row.invite_code ?? row.inviteCode ?? null,
    details: asObject(row.details),
  };
}

function mapJoin(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    guildId: row.guild_id ?? row.guildId,
    userId: row.user_id ?? row.userId,
    username: row.username ?? null,
    globalName: row.global_name ?? row.globalName ?? null,
    displayName: row.display_name ?? row.displayName ?? null,
    avatarHash: row.avatar_hash ?? row.avatarHash ?? null,
    accountCreatedAt: iso(row.account_created_at ?? row.accountCreatedAt),
    joinedAt: iso(row.joined_at ?? row.joinedAt),
    inviteCode: row.invite_code ?? row.inviteCode ?? null,
    details: asObject(row.details),
  };
}

function mapLink(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    guildId: row.guild_id ?? row.guildId,
    userId: row.user_id ?? row.userId,
    linkedUserId: row.linked_user_id ?? row.linkedUserId,
    reason: row.reason ?? null,
    createdBy: row.created_by ?? row.createdBy ?? null,
    createdAt: iso(row.created_at ?? row.createdAt),
  };
}

function mapDetection(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    guildId: row.guild_id ?? row.guildId,
    userId: row.user_id ?? row.userId,
    matchedUserId: row.matched_user_id ?? row.matchedUserId ?? null,
    confidence: row.confidence,
    score: Number(row.score ?? 0),
    signals: asArray(row.signals),
    actionTaken: row.action_taken ?? row.actionTaken ?? null,
    status: row.status ?? 'open',
    createdAt: iso(row.created_at ?? row.createdAt),
    resolvedAt: iso(row.resolved_at ?? row.resolvedAt),
    resolvedBy: row.resolved_by ?? row.resolvedBy ?? null,
    details: asObject(row.details),
  };
}

export async function ensureAntiAltSchema() {
  if (!(await databaseEnabled())) return false;
  await queryDatabase(ANTI_ALT_SCHEMA_SQL);
  return true;
}

export function createMemoryAntiAltStore(initial = emptyState()) {
  const state = {
    ...emptyState(),
    ...initial,
    settings: { ...(initial.settings ?? {}) },
    punishments: [...(initial.punishments ?? [])],
    joins: [...(initial.joins ?? [])],
    links: [...(initial.links ?? [])],
    detections: [...(initial.detections ?? [])],
  };
  return {
    kind: 'memory',
    snapshot: () => structuredClone(state),
    async getSettings(guildId) {
      return mapSettings(state.settings[guildId], guildId);
    },
    async saveSettings(guildId, patch) {
      const next = mapSettings({ ...await this.getSettings(guildId), ...patch, guildId }, guildId);
      state.settings[guildId] = next;
      return structuredClone(next);
    },
    async recordJoin(entry) {
      const record = { id: state.nextJoinId++, joinedAt: entry.joinedAt ?? new Date().toISOString(), details: entry.details ?? {}, ...entry };
      state.joins.push(record);
      return structuredClone(record);
    },
    async lastJoin(guildId, userId) {
      return structuredClone([...state.joins].reverse().find(item => item.guildId === guildId && item.userId === userId) ?? null);
    },
    async recordPunishment(entry) {
      const existing = [...state.punishments].reverse().find(item => item.guildId === entry.guildId && item.userId === entry.userId && item.punishmentType === entry.punishmentType && item.active);
      if (existing && entry.punishmentType !== 'kick') {
        Object.assign(existing, entry, { id: existing.id, active: true });
        return structuredClone(existing);
      }
      const record = {
        id: state.nextPunishmentId++,
        punishedAt: entry.punishedAt ?? new Date().toISOString(),
        active: entry.active !== false,
        details: entry.details ?? {},
        ...entry,
      };
      state.punishments.push(record);
      return structuredClone(record);
    },
    async deactivatePunishments(guildId, userId, types) {
      const wanted = types ? new Set(types) : null;
      for (const item of state.punishments) {
        if (item.guildId === guildId && item.userId === userId && item.active && (!wanted || wanted.has(item.punishmentType))) item.active = false;
      }
    },
    async listActivePunishments(guildId, { since } = {}) {
      return state.punishments
        .filter(item => item.guildId === guildId && item.active && (!since || new Date(item.punishedAt) >= new Date(since)))
        .map(item => structuredClone(item));
    },
    async addLink(entry) {
      const existing = state.links.find(item => item.guildId === entry.guildId && (
        (item.userId === entry.userId && item.linkedUserId === entry.linkedUserId)
        || (item.userId === entry.linkedUserId && item.linkedUserId === entry.userId)
      ));
      if (existing) return structuredClone(existing);
      const record = { id: state.nextLinkId++, createdAt: entry.createdAt ?? new Date().toISOString(), ...entry };
      state.links.push(record);
      return structuredClone(record);
    },
    async listLinks(guildId, userId) {
      return state.links
        .filter(item => item.guildId === guildId && (!userId || item.userId === userId || item.linkedUserId === userId))
        .map(item => structuredClone(item));
    },
    async recordDetection(entry) {
      const record = {
        id: state.nextDetectionId++,
        createdAt: entry.createdAt ?? new Date().toISOString(),
        status: entry.status ?? 'open',
        signals: entry.signals ?? [],
        details: entry.details ?? {},
        ...entry,
      };
      state.detections.push(record);
      return structuredClone(record);
    },
    async getDetection(guildId, id) {
      return structuredClone(state.detections.find(item => item.guildId === guildId && Number(item.id) === Number(id)) ?? null);
    },
    async resolveDetection(guildId, id, { status, resolvedBy, actionTaken } = {}) {
      const record = state.detections.find(item => item.guildId === guildId && Number(item.id) === Number(id));
      if (!record) return null;
      record.status = status ?? record.status;
      record.resolvedBy = resolvedBy ?? record.resolvedBy;
      record.actionTaken = actionTaken ?? record.actionTaken;
      record.resolvedAt = new Date().toISOString();
      return structuredClone(record);
    },
    async listDetections(guildId, { limit = 20 } = {}) {
      return state.detections
        .filter(item => item.guildId === guildId)
        .slice(-limit)
        .reverse()
        .map(item => structuredClone(item));
    },
  };
}

async function readJsonFile(file) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return emptyState();
    throw error;
  }
}

export function createJsonAntiAltStore(file) {
  let queue = Promise.resolve();
  const withState = change => {
    const run = queue.then(async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      const memory = createMemoryAntiAltStore({ ...emptyState(), ...await readJsonFile(file) });
      const result = await change(memory);
      await fs.writeFile(file, JSON.stringify(memory.snapshot()));
      return result;
    });
    queue = run.catch(() => {});
    return run;
  };
  const methods = ['getSettings', 'saveSettings', 'recordJoin', 'lastJoin', 'recordPunishment', 'deactivatePunishments', 'listActivePunishments', 'addLink', 'listLinks', 'recordDetection', 'getDetection', 'resolveDetection', 'listDetections'];
  return Object.fromEntries([['kind', 'json'], ...methods.map(name => [name, (...args) => withState(store => store[name](...args))])]);
}

export function createPostgresAntiAltStore() {
  return {
    kind: 'postgres',
    async getSettings(guildId) {
      const { rows } = await queryDatabase('SELECT * FROM anti_alt_guild_settings WHERE guild_id = $1', [guildId]);
      return mapSettings(rows[0], guildId);
    },
    async saveSettings(guildId, patch) {
      const current = await this.getSettings(guildId);
      const next = normalizeAntiAltSettings({ ...current, ...patch });
      const { rows } = await queryDatabase(
        `INSERT INTO anti_alt_guild_settings
          (guild_id, enabled, min_account_age_hours, watch_window_hours, action_mode, timeout_minutes, log_channel_id, whitelist_user_ids, whitelist_role_ids, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb, now())
         ON CONFLICT (guild_id) DO UPDATE SET
           enabled = EXCLUDED.enabled,
           min_account_age_hours = EXCLUDED.min_account_age_hours,
           watch_window_hours = EXCLUDED.watch_window_hours,
           action_mode = EXCLUDED.action_mode,
           timeout_minutes = EXCLUDED.timeout_minutes,
           log_channel_id = EXCLUDED.log_channel_id,
           whitelist_user_ids = EXCLUDED.whitelist_user_ids,
           whitelist_role_ids = EXCLUDED.whitelist_role_ids,
           updated_at = now()
         RETURNING *`,
        [guildId, next.enabled, next.minAccountAgeHours, next.watchWindowHours, next.actionMode, next.timeoutMinutes, next.logChannelId, JSON.stringify(next.whitelistUserIds), JSON.stringify(next.whitelistRoleIds)],
      );
      return mapSettings(rows[0], guildId);
    },
    async recordJoin(entry) {
      const { rows } = await queryDatabase(
        `INSERT INTO anti_alt_joins
          (guild_id, user_id, username, global_name, display_name, avatar_hash, account_created_at, joined_at, invite_code, details)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
         RETURNING *`,
        [entry.guildId, entry.userId, entry.username ?? null, entry.globalName ?? null, entry.displayName ?? null, entry.avatarHash ?? null, entry.accountCreatedAt ?? null, entry.joinedAt ?? new Date().toISOString(), entry.inviteCode ?? null, JSON.stringify(entry.details ?? {})],
      );
      return mapJoin(rows[0]);
    },
    async lastJoin(guildId, userId) {
      const { rows } = await queryDatabase(
        'SELECT * FROM anti_alt_joins WHERE guild_id = $1 AND user_id = $2 ORDER BY joined_at DESC LIMIT 1',
        [guildId, userId],
      );
      return mapJoin(rows[0]);
    },
    async recordPunishment(entry) {
      if (entry.punishmentType !== 'kick') {
        await queryDatabase(
          'UPDATE anti_alt_punishments SET active = false WHERE guild_id = $1 AND user_id = $2 AND punishment_type = $3 AND active = true',
          [entry.guildId, entry.userId, entry.punishmentType],
        );
      }
      const { rows } = await queryDatabase(
        `INSERT INTO anti_alt_punishments
          (guild_id, user_id, username, global_name, display_name, avatar_hash, punishment_type, reason, moderator_id, punished_at, expires_at, active, invite_code, details)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
         RETURNING *`,
        [entry.guildId, entry.userId, entry.username ?? null, entry.globalName ?? null, entry.displayName ?? null, entry.avatarHash ?? null, entry.punishmentType, entry.reason ?? null, entry.moderatorId ?? null, entry.punishedAt ?? new Date().toISOString(), entry.expiresAt ?? null, entry.active !== false, entry.inviteCode ?? null, JSON.stringify(entry.details ?? {})],
      );
      return mapPunishment(rows[0]);
    },
    async deactivatePunishments(guildId, userId, types) {
      if (types?.length) {
        await queryDatabase(
          'UPDATE anti_alt_punishments SET active = false WHERE guild_id = $1 AND user_id = $2 AND active = true AND punishment_type = ANY($3::text[])',
          [guildId, userId, types],
        );
        return;
      }
      await queryDatabase(
        'UPDATE anti_alt_punishments SET active = false WHERE guild_id = $1 AND user_id = $2 AND active = true',
        [guildId, userId],
      );
    },
    async listActivePunishments(guildId, { since } = {}) {
      const { rows } = await queryDatabase(
        `SELECT * FROM anti_alt_punishments
         WHERE guild_id = $1 AND active = true
           AND ($2::timestamptz IS NULL OR punished_at >= $2)
         ORDER BY punished_at DESC`,
        [guildId, since ?? null],
      );
      return rows.map(mapPunishment);
    },
    async addLink(entry) {
      const { rows } = await queryDatabase(
        `INSERT INTO anti_alt_links (guild_id, user_id, linked_user_id, reason, created_by)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (guild_id, user_id, linked_user_id) DO UPDATE SET reason = COALESCE(EXCLUDED.reason, anti_alt_links.reason)
         RETURNING *`,
        [entry.guildId, entry.userId, entry.linkedUserId, entry.reason ?? null, entry.createdBy ?? null],
      );
      return mapLink(rows[0]);
    },
    async listLinks(guildId, userId) {
      const { rows } = await queryDatabase(
        `SELECT * FROM anti_alt_links
         WHERE guild_id = $1 AND ($2::text IS NULL OR user_id = $2 OR linked_user_id = $2)
         ORDER BY created_at DESC`,
        [guildId, userId ?? null],
      );
      return rows.map(mapLink);
    },
    async recordDetection(entry) {
      const { rows } = await queryDatabase(
        `INSERT INTO anti_alt_detections
          (guild_id, user_id, matched_user_id, confidence, score, signals, action_taken, status, details)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9::jsonb)
         RETURNING *`,
        [entry.guildId, entry.userId, entry.matchedUserId ?? null, entry.confidence, entry.score ?? 0, JSON.stringify(entry.signals ?? []), entry.actionTaken ?? null, entry.status ?? 'open', JSON.stringify(entry.details ?? {})],
      );
      return mapDetection(rows[0]);
    },
    async getDetection(guildId, id) {
      const { rows } = await queryDatabase(
        'SELECT * FROM anti_alt_detections WHERE guild_id = $1 AND id = $2',
        [guildId, id],
      );
      return mapDetection(rows[0]);
    },
    async resolveDetection(guildId, id, { status, resolvedBy, actionTaken } = {}) {
      const { rows } = await queryDatabase(
        `UPDATE anti_alt_detections
         SET status = COALESCE($3, status),
             resolved_by = COALESCE($4, resolved_by),
             action_taken = COALESCE($5, action_taken),
             resolved_at = now()
         WHERE guild_id = $1 AND id = $2
         RETURNING *`,
        [guildId, id, status ?? null, resolvedBy ?? null, actionTaken ?? null],
      );
      return mapDetection(rows[0]);
    },
    async listDetections(guildId, { limit = 20 } = {}) {
      const { rows } = await queryDatabase(
        'SELECT * FROM anti_alt_detections WHERE guild_id = $1 ORDER BY created_at DESC LIMIT $2',
        [guildId, limit],
      );
      return rows.map(mapDetection);
    },
  };
}

export async function createAntiAltStore({ dataDirectory, memory } = {}) {
  if (memory) return createMemoryAntiAltStore();
  if (await databaseEnabled()) {
    await ensureAntiAltSchema();
    return createPostgresAntiAltStore();
  }
  const directory = dataDirectory || process.env.STREFA_BOT_DATA_DIR?.trim() || path.join(process.cwd(), 'data');
  return createJsonAntiAltStore(path.join(directory, 'anti-alt.json'));
}
