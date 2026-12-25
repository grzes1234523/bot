import fs from 'node:fs/promises';
import path from 'node:path';
import { databaseEnabled, queryDatabase } from './database.js';

const emptyState = () => ({ logs: [], deletions: [], nextLogId: 1, nextDeletionId: 1 });

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return []; }
  }
  return [];
}

function mapLog(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    guildId: row.guild_id ?? row.guildId,
    channelId: row.channel_id ?? row.channelId,
    messageId: row.message_id ?? row.messageId,
    originalMessageId: row.original_message_id ?? row.originalMessageId,
    authorId: row.author_id ?? row.authorId ?? null,
    authorTag: row.author_tag ?? row.authorTag ?? null,
    authorBot: Boolean(row.author_bot ?? row.authorBot),
    content: row.content ?? '',
    embeds: asArray(row.embeds),
    attachments: asArray(row.attachments),
    postedAt: row.posted_at ?? row.postedAt,
    archivedAt: row.archived_at ?? row.archivedAt,
    restoreCount: Number(row.restore_count ?? row.restoreCount ?? 0),
    lastRestoredAt: row.last_restored_at ?? row.lastRestoredAt ?? null,
  };
}

function mapDeletion(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    guildId: row.guild_id ?? row.guildId,
    channelId: row.channel_id ?? row.channelId,
    messageIds: asArray(row.message_ids ?? row.messageIds),
    executorId: row.executor_id ?? row.executorId ?? null,
    executorTag: row.executor_tag ?? row.executorTag ?? null,
    executorUnknownReason: row.executor_unknown_reason ?? row.executorUnknownReason ?? null,
    deletedAt: row.deleted_at ?? row.deletedAt,
    restored: Boolean(row.restored),
    restoreMessageIds: asArray(row.restore_message_ids ?? row.restoreMessageIds),
    snippet: row.snippet ?? '',
    bulk: Boolean(row.bulk),
    auditLogAvailable: Boolean(row.audit_log_available ?? row.auditLogAvailable),
    details: row.details && typeof row.details === 'object' ? row.details : {},
  };
}

export function createMemoryProtectedLogStore(initial = emptyState()) {
  const state = {
    logs: [...(initial.logs ?? [])],
    deletions: [...(initial.deletions ?? [])],
    nextLogId: initial.nextLogId ?? 1,
    nextDeletionId: initial.nextDeletionId ?? 1,
  };
  return {
    kind: 'memory',
    snapshot: () => structuredClone(state),
    async archiveLog(entry) {
      const existing = state.logs.find(item => item.guildId === entry.guildId && item.messageId === entry.messageId);
      if (existing) return existing;
      const record = {
        id: state.nextLogId++,
        restoreCount: 0,
        lastRestoredAt: null,
        archivedAt: new Date().toISOString(),
        originalMessageId: entry.originalMessageId ?? entry.messageId,
        ...entry,
      };
      state.logs.push(record);
      return structuredClone(record);
    },
    async findByMessage(guildId, messageId) {
      return structuredClone(state.logs.find(item => item.guildId === guildId && item.messageId === messageId) ?? null);
    },
    async updateMessageId(guildId, previousMessageId, nextMessageId, extra = {}) {
      const record = state.logs.find(item => item.guildId === guildId && item.messageId === previousMessageId);
      if (!record) return null;
      record.messageId = nextMessageId;
      record.restoreCount = extra.restoreCount ?? record.restoreCount + 1;
      record.lastRestoredAt = extra.lastRestoredAt ?? new Date().toISOString();
      return structuredClone(record);
    },
    async recordDeletion(event) {
      const record = {
        id: state.nextDeletionId++,
        deletedAt: event.deletedAt ?? new Date().toISOString(),
        restored: Boolean(event.restored),
        restoreMessageIds: event.restoreMessageIds ?? [],
        details: event.details ?? {},
        ...event,
      };
      state.deletions.push(record);
      return structuredClone(record);
    },
    async listLogs({ guildId, since, limit = 1000 } = {}) {
      return state.logs
        .filter(item => (!guildId || item.guildId === guildId) && (!since || new Date(item.archivedAt) >= new Date(since)))
        .slice(-limit)
        .map(item => structuredClone(item));
    },
    async listDeletions({ guildId, since, limit = 200 } = {}) {
      return state.deletions
        .filter(item => (!guildId || item.guildId === guildId) && (!since || new Date(item.deletedAt) >= new Date(since)))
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

export function createJsonProtectedLogStore(file) {
  let queue = Promise.resolve();
  const withState = change => {
    const run = queue.then(async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      const state = { ...emptyState(), ...await readJsonFile(file) };
      const memory = createMemoryProtectedLogStore(state);
      const result = await change(memory);
      await fs.writeFile(file, JSON.stringify(memory.snapshot()));
      return result;
    });
    queue = run.catch(() => {});
    return run;
  };
  return {
    kind: 'json',
    archiveLog: entry => withState(store => store.archiveLog(entry)),
    findByMessage: (guildId, messageId) => withState(store => store.findByMessage(guildId, messageId)),
    updateMessageId: (guildId, previousMessageId, nextMessageId, extra) => withState(store => store.updateMessageId(guildId, previousMessageId, nextMessageId, extra)),
    recordDeletion: event => withState(store => store.recordDeletion(event)),
    listLogs: options => withState(store => store.listLogs(options)),
    listDeletions: options => withState(store => store.listDeletions(options)),
  };
}

export function createPostgresProtectedLogStore() {
  return {
    kind: 'postgres',
    async archiveLog(entry) {
      const { rows } = await queryDatabase(
        `INSERT INTO protected_log_messages
          (guild_id, channel_id, message_id, original_message_id, author_id, author_tag, author_bot, content, embeds, attachments, posted_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11)
         ON CONFLICT (guild_id, message_id) DO UPDATE SET
           content = EXCLUDED.content,
           embeds = EXCLUDED.embeds,
           attachments = EXCLUDED.attachments
         RETURNING *`,
        [
          entry.guildId, entry.channelId, entry.messageId, entry.originalMessageId ?? entry.messageId,
          entry.authorId ?? null, entry.authorTag ?? null, Boolean(entry.authorBot),
          entry.content ?? '', JSON.stringify(entry.embeds ?? []), JSON.stringify(entry.attachments ?? []),
          entry.postedAt ?? new Date().toISOString(),
        ],
      );
      return mapLog(rows[0]);
    },
    async findByMessage(guildId, messageId) {
      const { rows } = await queryDatabase(
        'SELECT * FROM protected_log_messages WHERE guild_id = $1 AND message_id = $2',
        [guildId, messageId],
      );
      return mapLog(rows[0]);
    },
    async updateMessageId(guildId, previousMessageId, nextMessageId, extra = {}) {
      const { rows } = await queryDatabase(
        `UPDATE protected_log_messages
         SET message_id = $3,
             restore_count = COALESCE($4, restore_count + 1),
             last_restored_at = COALESCE($5::timestamptz, now())
         WHERE guild_id = $1 AND message_id = $2
         RETURNING *`,
        [guildId, previousMessageId, nextMessageId, extra.restoreCount ?? null, extra.lastRestoredAt ?? null],
      );
      return mapLog(rows[0]);
    },
    async recordDeletion(event) {
      const { rows } = await queryDatabase(
        `INSERT INTO log_deletion_events
          (guild_id, channel_id, message_ids, executor_id, executor_tag, executor_unknown_reason, deleted_at, restored, restore_message_ids, snippet, bulk, audit_log_available, details)
         VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13::jsonb)
         RETURNING *`,
        [
          event.guildId, event.channelId, JSON.stringify(event.messageIds ?? []),
          event.executorId ?? null, event.executorTag ?? null, event.executorUnknownReason ?? null,
          event.deletedAt ?? new Date().toISOString(), Boolean(event.restored),
          JSON.stringify(event.restoreMessageIds ?? []), event.snippet ?? '', Boolean(event.bulk),
          Boolean(event.auditLogAvailable), JSON.stringify(event.details ?? {}),
        ],
      );
      return mapDeletion(rows[0]);
    },
    async listLogs({ guildId, since, limit = 1000 } = {}) {
      const { rows } = await queryDatabase(
        `SELECT * FROM protected_log_messages
         WHERE ($1::text IS NULL OR guild_id = $1)
           AND ($2::timestamptz IS NULL OR archived_at >= $2)
         ORDER BY archived_at ASC
         LIMIT $3`,
        [guildId ?? null, since ?? null, limit],
      );
      return rows.map(mapLog);
    },
    async listDeletions({ guildId, since, limit = 200 } = {}) {
      const { rows } = await queryDatabase(
        `SELECT * FROM log_deletion_events
         WHERE ($1::text IS NULL OR guild_id = $1)
           AND ($2::timestamptz IS NULL OR deleted_at >= $2)
         ORDER BY deleted_at DESC
         LIMIT $3`,
        [guildId ?? null, since ?? null, limit],
      );
      return rows.map(mapDeletion);
    },
  };
}

export async function createProtectedLogStore({ dataDirectory, memory } = {}) {
  if (memory) return createMemoryProtectedLogStore();
  if (await databaseEnabled()) return createPostgresProtectedLogStore();
  const directory = dataDirectory || process.env.STREFA_BOT_DATA_DIR?.trim() || path.join(process.cwd(), 'data');
  return createJsonProtectedLogStore(path.join(directory, 'protected-logs.json'));
}
