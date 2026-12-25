import crypto from 'node:crypto';
import { AuditLogEvent, ChannelType, EmbedBuilder } from 'discord.js';
import { guildStore } from './guild-store.js';
import { logSettings } from './log-settings.js';

export const DEFAULT_BACKUP_CHANNEL_ID = '1586162826152779826';
export const DEFAULT_DM_ALERT_USER_ID = '972398414102953994';
export const RESTORE_MARKER = '♻️ Przywrócono usunięty log';
export const UNKNOWN_DELETER = 'Nieznany / sam autor / brak uprawnień Audit Log';
export const BACKUP_CHANNEL_NAMES = ['zapasz_logi', 'zapas_logi', 'zapasz-logi', 'zapas-logi'];

const ID_PATTERN = /^\d{17,20}$/;
const TEXT_TYPES = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread]);
const RESTORE_WINDOW_MS = 10 * 60 * 1000;
const MAX_RESTORES_PER_WINDOW = 8;
const DEDUPE_TTL_MS = 30_000;
const NAS_TIMEOUT_MS = 5000;

export function parseDiscordIds(value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/);
  return [...new Set(raw.map(item => String(item ?? '').trim()).filter(item => ID_PATTERN.test(item)))];
}

export function protectedLogSettings(state = {}, env = process.env) {
  const stored = state.protectedLogs ?? {};
  const envIds = parseDiscordIds(env.LOG_ALERT_DM_USER_IDS);
  const storedIds = stored.dmAlertUserIds == null ? null : parseDiscordIds(stored.dmAlertUserIds);
  const dmAlertUserIds = storedIds ?? (envIds.length ? envIds : [DEFAULT_DM_ALERT_USER_ID]);
  const backupChannelId = ID_PATTERN.test(String(stored.backupChannelId ?? '').trim())
    ? String(stored.backupChannelId).trim()
    : DEFAULT_BACKUP_CHANNEL_ID;
  return {
    autoRestore: stored.autoRestore !== false,
    backupChannelId,
    dmAlertUserIds,
    nasWebhookUrl: String(stored.nasWebhookUrl || env.NAS_LOG_BACKUP_WEBHOOK_URL || '').trim(),
  };
}

export function collectProtectedChannelIds(state = {}, cfg = {}, extraIds = []) {
  const ids = new Set();
  const add = value => { if (value) ids.add(String(value)); };
  const logging = logSettings(state);
  add(state.logChannelId);
  add(cfg.logChannelId);
  for (const id of Object.values(logging.eventChannels ?? {})) add(id);
  add(state.tickets?.logChannelId);
  for (const settings of Object.values(state.tickets?.guildSettings ?? {})) add(settings?.logChannelId);
  add(state.recruitment?.logChannelId);
  add(state.moderation?.logChannelId);
  for (const id of extraIds) add(id);
  return ids;
}

export function filterDmRecipients(candidateIds, allowedIds) {
  const allowed = new Set(parseDiscordIds(allowedIds));
  return parseDiscordIds(candidateIds).filter(id => allowed.has(id));
}

export function serializeDiscordMessage(message) {
  const attachments = [...(message.attachments?.values?.() ?? message.attachments ?? [])].map(item => ({
    id: item.id ?? null,
    name: item.name ?? null,
    url: item.url ?? null,
    proxyUrl: item.proxyURL ?? item.proxyUrl ?? null,
    contentType: item.contentType ?? null,
    size: item.size ?? null,
  }));
  const embeds = [...(message.embeds ?? [])].map(embed => (typeof embed?.toJSON === 'function' ? embed.toJSON() : embed)).filter(Boolean);
  return {
    guildId: String(message.guildId ?? message.guild?.id ?? ''),
    channelId: String(message.channelId ?? message.channel?.id ?? ''),
    messageId: String(message.id ?? ''),
    originalMessageId: String(message.id ?? ''),
    authorId: message.author?.id ? String(message.author.id) : null,
    authorTag: message.author?.tag || message.author?.username || null,
    authorBot: Boolean(message.author?.bot),
    content: String(message.content ?? ''),
    embeds,
    attachments,
    postedAt: message.createdAt instanceof Date ? message.createdAt.toISOString() : (message.createdTimestamp ? new Date(message.createdTimestamp).toISOString() : new Date().toISOString()),
  };
}

export function snippetFromArchive(archive) {
  const embedText = (archive?.embeds ?? []).map(embed => [embed.title, embed.description].filter(Boolean).join(' — ')).filter(Boolean).join(' | ');
  const text = [archive?.content, embedText].filter(Boolean).join(' · ').replace(/\s+/g, ' ').trim();
  return text.slice(0, 280) || '(brak treści)';
}

export function isRestoreMessage(messageOrArchive) {
  const content = String(messageOrArchive?.content ?? '');
  const embeds = messageOrArchive?.embeds ?? [];
  if (content.includes(RESTORE_MARKER)) return true;
  return embeds.some(embed => {
    const data = typeof embed?.toJSON === 'function' ? embed.toJSON() : embed;
    return String(data?.footer?.text ?? '').includes(RESTORE_MARKER) || String(data?.title ?? '').includes(RESTORE_MARKER);
  });
}

export function buildRestorePayload(archive) {
  const embeds = (archive.embeds ?? []).slice(0, 10).map((embed, index) => {
    const builder = EmbedBuilder.from(embed);
    if (index === 0) builder.setFooter({ text: RESTORE_MARKER });
    return builder;
  });
  const attachmentLinks = (archive.attachments ?? []).map(item => item.url).filter(Boolean);
  const missingLinks = attachmentLinks.filter(url => !String(archive.content ?? '').includes(url));
  const header = RESTORE_MARKER;
  const content = [header, archive.content, missingLinks.length ? `Załączniki: ${missingLinks.join(' ')}` : '']
    .filter(Boolean)
    .join('\n')
    .slice(0, 2000);
  return {
    content,
    embeds,
    allowedMentions: { parse: [] },
  };
}

export function matchAuditEntry(entries, { channelId, authorId, bulk = false, now = Date.now() } = {}) {
  const list = [...(entries ?? [])];
  return list.find(entry => {
    const created = entry.createdTimestamp ?? (entry.createdAt instanceof Date ? entry.createdAt.getTime() : 0);
    if (created && now - created > 20_000) return false;
    const extraChannel = entry.extra?.channel?.id ?? entry.extra?.channelId ?? entry.extra?.channel;
    if (channelId && extraChannel && String(extraChannel) !== String(channelId)) return false;
    if (!bulk && authorId && entry.target?.id && String(entry.target.id) !== String(authorId) && String(entry.targetId ?? '') !== String(authorId)) return false;
    return true;
  }) ?? null;
}

export async function resolveBackupChannel({ client, guild, settings }) {
  const tryFetch = async id => {
    if (!id) return null;
    const cached = client?.channels?.cache?.get?.(id);
    if (cached?.isTextBased?.() || TEXT_TYPES.has(cached?.type)) return cached;
    try {
      const fetched = await client.channels.fetch(id);
      if (fetched && (fetched.isTextBased?.() || TEXT_TYPES.has(fetched.type) || typeof fetched.send === 'function')) return fetched;
    } catch { /* kanał może być na innym serwerze albo niedostępny */ }
    return null;
  };
  const override = settings?.backupChannelId && settings.backupChannelId !== DEFAULT_BACKUP_CHANNEL_ID ? settings.backupChannelId : null;
  if (override) {
    const channel = await tryFetch(override);
    if (channel) return channel;
  }
  const fallback = await tryFetch(DEFAULT_BACKUP_CHANNEL_ID);
  if (fallback) return fallback;
  if (!guild?.channels?.fetch) return null;
  try {
    const channels = await guild.channels.fetch();
    const names = new Set(BACKUP_CHANNEL_NAMES);
    return [...(channels?.values?.() ?? [])].find(channel => channel && names.has(String(channel.name ?? '').toLowerCase()) && (channel.isTextBased?.() || typeof channel.send === 'function')) ?? null;
  } catch {
    return null;
  }
}

export function nasBackupHeaders(env = process.env) {
  const token = String(env.NAS_LOG_BACKUP_TOKEN ?? '').trim();
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export function postNasBackup(payload, { env = process.env, fetchImpl = globalThis.fetch, timeoutMs = NAS_TIMEOUT_MS } = {}) {
  const url = String(env.NAS_LOG_BACKUP_WEBHOOK_URL ?? payload?.webhookUrl ?? '').trim();
  if (!url || typeof fetchImpl !== 'function') return Promise.resolve(false);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  return Promise.resolve()
    .then(() => fetchImpl(url, { method: 'POST', headers: nasBackupHeaders(env), body: JSON.stringify(payload), signal: controller.signal }))
    .then(response => Boolean(response?.ok ?? true))
    .catch(() => false)
    .finally(() => clearTimeout(timer));
}

export function authorizeBackupExport(req, { session, env = process.env } = {}) {
  const expected = String(env.NAS_LOG_BACKUP_TOKEN ?? '').trim();
  const header = String(req?.headers?.authorization ?? '');
  const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  if (expected && bearer) {
    const left = crypto.createHash('sha256').update(bearer).digest();
    const right = crypto.createHash('sha256').update(expected).digest();
    if (crypto.timingSafeEqual(left, right)) return { ok: true, via: 'token' };
  }
  if (session?.value?.user && session.value.canManage) return { ok: true, via: 'panel' };
  return { ok: false };
}

export function buildBackupExport({ logs, deletions, since = null }) {
  return {
    exportedAt: new Date().toISOString(),
    since,
    logs: logs ?? [],
    deletions: deletions ?? [],
  };
}

export function backupExportToNdjson(payload) {
  const lines = [
    JSON.stringify({ type: 'meta', exportedAt: payload.exportedAt, since: payload.since }),
    ...(payload.logs ?? []).map(item => JSON.stringify({ type: 'log', ...item })),
    ...(payload.deletions ?? []).map(item => JSON.stringify({ type: 'deletion', ...item })),
  ];
  return `${lines.join('\n')}\n`;
}

export function validateProtectedLogSettings(body = {}) {
  if (typeof body.autoRestore !== 'boolean') throw new Error('Włącz albo wyłącz automatyczne przywracanie logów.');
  const backupChannelId = String(body.backupChannelId ?? '').trim();
  if (backupChannelId && !ID_PATTERN.test(backupChannelId)) throw new Error('ID kanału zapasowego musi być identyfikatorem Discord.');
  const dmAlertUserIds = parseDiscordIds(body.dmAlertUserIds);
  if (Array.isArray(body.dmAlertUserIds) || String(body.dmAlertUserIds ?? '').trim()) {
    const raw = Array.isArray(body.dmAlertUserIds) ? body.dmAlertUserIds : String(body.dmAlertUserIds).split(/[\s,;]+/);
    const invalid = raw.map(item => String(item ?? '').trim()).filter(Boolean).filter(item => !ID_PATTERN.test(item));
    if (invalid.length) throw new Error('Każdy odbiorca alertu PV musi mieć poprawne ID Discord.');
  }
  if (dmAlertUserIds.length > 10) throw new Error('Można wskazać maksymalnie 10 odbiorców alertów PV.');
  const nasWebhookUrl = String(body.nasWebhookUrl ?? '').trim();
  if (nasWebhookUrl && !/^https?:\/\//i.test(nasWebhookUrl)) throw new Error('Adres webhooka NAS musi zaczynać się od http:// albo https://.');
  return {
    autoRestore: body.autoRestore,
    backupChannelId: backupChannelId || null,
    dmAlertUserIds,
    nasWebhookUrl: nasWebhookUrl || null,
  };
}

function deletionEmbed({ guild, channelId, executorLabel, snippet, restored, deletedAt, bulk }) {
  return new EmbedBuilder()
    .setColor(0xed4245)
    .setTitle(bulk ? '🗑️ Usunięto logi zbiorczo' : '🗑️ Usunięto chroniony log')
    .setDescription([
      `Serwer: **${guild?.name ?? guild?.id ?? 'nieznany'}**`,
      `Kanał: <#${channelId}> (\`${channelId}\`)`,
      `Kto usunął: **${executorLabel}**`,
      `Kiedy: ${deletedAt}`,
      `Przywrócono: **${restored ? 'tak' : 'nie'}**`,
      `Fragment: ${snippet}`,
    ].join('\n'))
    .setTimestamp(new Date(deletedAt));
}

export function createProtectedLogSystem({
  client,
  featureStore,
  store,
  cfg = {},
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
} = {}) {
  const handledDeletes = new Map();
  const restoreHistory = new Map();
  const restoring = new Set();
  const selfDeleted = new Set();

  const primaryGuildId = cfg.guildId;
  const scopedState = guildId => {
    if (!guildId) return featureStore?.snapshot?.() ?? {};
    if (!primaryGuildId || guildId === primaryGuildId) return featureStore?.snapshot?.() ?? {};
    try { return guildStore(featureStore, guildId, primaryGuildId).snapshot(); }
    catch { return featureStore?.snapshot?.() ?? {}; }
  };

  function rememberDelete(key) {
    handledDeletes.set(key, now());
    for (const [item, at] of handledDeletes) if (now() - at > DEDUPE_TTL_MS) handledDeletes.delete(item);
  }

  function alreadyHandled(key) {
    const at = handledDeletes.get(key);
    return Boolean(at && now() - at <= DEDUPE_TTL_MS);
  }

  function restoreAllowed(archiveId) {
    const stamps = (restoreHistory.get(archiveId) ?? []).filter(at => now() - at < RESTORE_WINDOW_MS);
    restoreHistory.set(archiveId, stamps);
    return stamps.length < MAX_RESTORES_PER_WINDOW;
  }

  function markRestored(archiveId) {
    const stamps = restoreHistory.get(archiveId) ?? [];
    stamps.push(now());
    restoreHistory.set(archiveId, stamps);
  }

  async function settingsFor(guildId) {
    return protectedLogSettings(scopedState(guildId), env);
  }

  async function protectedIdsFor(guild, extra = []) {
    const state = scopedState(guild?.id);
    const settings = protectedLogSettings(state, env);
    const backup = await resolveBackupChannel({ client, guild, settings });
    return collectProtectedChannelIds(state, guild?.id === primaryGuildId ? cfg : {}, [...extra, backup?.id, DEFAULT_BACKUP_CHANNEL_ID, settings.backupChannelId]);
  }

  async function hydrate(message) {
    if (!message) return null;
    if (message.partial && typeof message.fetch === 'function') {
      try { return await message.fetch(); } catch { return message; }
    }
    return message;
  }

  async function archiveMessage(message, { mirror = true } = {}) {
    const hydrated = await hydrate(message);
    if (!hydrated?.id || !(hydrated.guildId || hydrated.guild?.id)) return null;
    const guild = hydrated.guild ?? client.guilds?.cache?.get?.(hydrated.guildId);
    const channelId = hydrated.channelId ?? hydrated.channel?.id;
    const ids = await protectedIdsFor(guild);
    const settings = await settingsFor(guild?.id ?? hydrated.guildId);
    const backup = await resolveBackupChannel({ client, guild, settings });
    const isBackupChannel = backup && String(channelId) === String(backup.id);
    if (!ids.has(String(channelId)) && !isBackupChannel) return null;
    const existing = await store.findByMessage(String(hydrated.guildId ?? guild.id), String(hydrated.id));
    if (existing) return existing;
    if (isRestoreMessage(hydrated)) return null;
    const serialized = serializeDiscordMessage(hydrated);
    const archived = await store.archiveLog(serialized);
    if (mirror && !isBackupChannel && !isRestoreMessage(hydrated)) {
      await mirrorLogEntry({ guild, archive: archived, settings, backup });
    }
    if (!isBackupChannel && !isRestoreMessage(hydrated)) {
      void postNasBackup({ type: 'log', webhookUrl: settings.nasWebhookUrl, ...archived }, { env: { ...env, NAS_LOG_BACKUP_WEBHOOK_URL: settings.nasWebhookUrl || env.NAS_LOG_BACKUP_WEBHOOK_URL }, fetchImpl });
    }
    return archived;
  }

  async function mirrorLogEntry({ guild, archive, settings, backup, incident = null }) {
    const channel = backup ?? await resolveBackupChannel({ client, guild, settings });
    if (!channel || typeof channel.send !== 'function') return null;
    if (String(channel.id) === String(archive?.channelId) && !incident) return null;
    try {
      if (incident) {
        return await channel.send({
          embeds: [deletionEmbed({
            guild,
            channelId: incident.channelId,
            executorLabel: incident.executorTag || incident.executorId || incident.executorUnknownReason || UNKNOWN_DELETER,
            snippet: incident.snippet,
            restored: incident.restored,
            deletedAt: incident.deletedAt,
            bulk: incident.bulk,
          })],
          allowedMentions: { parse: [] },
        });
      }
      const payload = {
        content: [`📦 Kopia zapasowa logu`, archive.content, ...(archive.attachments ?? []).map(item => item.url).filter(Boolean)].filter(Boolean).join('\n').slice(0, 2000),
        embeds: (archive.embeds ?? []).slice(0, 10).map(embed => EmbedBuilder.from(embed)),
        allowedMentions: { parse: [] },
      };
      return await channel.send(payload);
    } catch (error) {
      console.warn('Nie udało się wysłać kopii logu na kanał zapasowy:', error.message);
      return null;
    }
  }

  async function inspectAuditLog(guild, { channelId, authorId, bulk }) {
    if (!guild?.fetchAuditLogs) return { available: false, executorId: null, executorTag: null, reason: UNKNOWN_DELETER };
    try {
      const type = bulk ? AuditLogEvent.MessageBulkDelete : AuditLogEvent.MessageDelete;
      const fetched = await guild.fetchAuditLogs({ type, limit: 6 });
      const entries = [...(fetched?.entries?.values?.() ?? fetched?.entries ?? [])];
      const match = matchAuditEntry(entries, { channelId, authorId, bulk, now: now() });
      if (!match) return { available: true, executorId: null, executorTag: null, reason: UNKNOWN_DELETER };
      const executor = match.executor;
      return {
        available: true,
        executorId: executor?.id ? String(executor.id) : (match.executorId ? String(match.executorId) : null),
        executorTag: executor?.tag || executor?.username || null,
        reason: null,
        entryId: match.id ?? null,
      };
    } catch {
      return { available: false, executorId: null, executorTag: null, reason: UNKNOWN_DELETER };
    }
  }

  async function sendDmAlerts({ settings, embed, extraIds = [] }) {
    const recipients = filterDmRecipients(settings.dmAlertUserIds, settings.dmAlertUserIds);
    void extraIds;
    const sent = [];
    for (const userId of recipients) {
      try {
        const user = await client.users.fetch(userId);
        await user.send({ embeds: [embed], allowedMentions: { parse: [] } });
        sent.push(userId);
      } catch (error) {
        console.warn(`Nie udało się wysłać alertu PV do ${userId}:`, error.message);
      }
    }
    return sent;
  }

  async function restoreArchive(archive, guild) {
    if (!archive || !guild) return null;
    if (!restoreAllowed(archive.id ?? archive.messageId)) return null;
    const lockKey = `${archive.guildId}:${archive.originalMessageId ?? archive.messageId}`;
    if (restoring.has(lockKey)) return null;
    restoring.add(lockKey);
    try {
      const channel = await guild.channels.fetch(archive.channelId).catch(() => null)
        ?? await client.channels.fetch(archive.channelId).catch(() => null);
      if (!channel || typeof channel.send !== 'function') return null;
      const sent = await channel.send(buildRestorePayload(archive));
      if (!sent?.id) return null;
      markRestored(archive.id ?? archive.messageId);
      await store.updateMessageId(archive.guildId, archive.messageId, sent.id);
      await store.archiveLog({ ...serializeDiscordMessage(sent), originalMessageId: archive.originalMessageId ?? archive.messageId, guildId: archive.guildId, channelId: archive.channelId });
      return sent;
    } catch (error) {
      console.warn('Nie udało się przywrócić usuniętego logu:', error.message);
      return null;
    } finally {
      restoring.delete(lockKey);
    }
  }

  async function handleDeletedMessages(messages, { bulk = false } = {}) {
    const list = [...(messages ?? [])].filter(Boolean);
    if (!list.length) return [];
    const results = [];
    const grouped = new Map();
    for (const raw of list) {
      const message = await hydrate(raw);
      const guildId = message.guildId ?? message.guild?.id;
      const channelId = message.channelId ?? message.channel?.id;
      const messageId = message.id;
      if (!guildId || !channelId || !messageId) continue;
      const key = `${guildId}:${messageId}`;
      if (alreadyHandled(key) || selfDeleted.has(key)) continue;
      rememberDelete(key);
      const guild = message.guild ?? client.guilds?.cache?.get?.(guildId);
      const ids = await protectedIdsFor(guild);
      const archive = await store.findByMessage(String(guildId), String(messageId));
      if (!archive && !ids.has(String(channelId))) continue;
      const bucket = grouped.get(`${guildId}:${channelId}`) ?? { guild, guildId, channelId, items: [] };
      bucket.items.push({ message, archive });
      grouped.set(`${guildId}:${channelId}`, bucket);
    }

    for (const bucket of grouped.values()) {
      const settings = await settingsFor(bucket.guildId);
      const audit = await inspectAuditLog(bucket.guild, {
        channelId: bucket.channelId,
        authorId: bucket.items[0]?.archive?.authorId ?? bucket.items[0]?.message?.author?.id,
        bulk: bulk || bucket.items.length > 1,
      });
      const botId = client.user?.id;
      if (botId && audit.executorId && String(audit.executorId) === String(botId)) continue;

      const restoreIds = [];
      let restoredAny = false;
      if (settings.autoRestore) {
        for (const item of bucket.items) {
          const archive = item.archive ?? (item.message && !item.message.partial ? await store.archiveLog(serializeDiscordMessage(item.message)) : null);
          if (!archive) continue;
          const sent = await restoreArchive(archive, bucket.guild);
          if (sent?.id) { restoreIds.push(sent.id); restoredAny = true; }
        }
      }

      const snippet = snippetFromArchive(bucket.items[0]?.archive ?? serializeDiscordMessage(bucket.items[0]?.message ?? {}));
      const deletedAt = new Date(now()).toISOString();
      const incident = await store.recordDeletion({
        guildId: String(bucket.guildId),
        channelId: String(bucket.channelId),
        messageIds: bucket.items.map(item => item.message.id),
        executorId: audit.executorId,
        executorTag: audit.executorTag,
        executorUnknownReason: audit.executorId ? null : (audit.reason || UNKNOWN_DELETER),
        deletedAt,
        restored: restoredAny,
        restoreMessageIds: restoreIds,
        snippet,
        bulk: bulk || bucket.items.length > 1,
        auditLogAvailable: audit.available,
        details: { auditEntryId: audit.entryId ?? null },
      });
      const executorLabel = audit.executorTag || audit.executorId || UNKNOWN_DELETER;
      const embed = deletionEmbed({
        guild: bucket.guild,
        channelId: bucket.channelId,
        executorLabel,
        snippet,
        restored: restoredAny,
        deletedAt,
        bulk: incident.bulk,
      });
      await sendDmAlerts({ settings, embed });
      await mirrorLogEntry({ guild: bucket.guild, settings, incident });
      void postNasBackup({ type: 'deletion', webhookUrl: settings.nasWebhookUrl, ...incident }, { env: { ...env, NAS_LOG_BACKUP_WEBHOOK_URL: settings.nasWebhookUrl || env.NAS_LOG_BACKUP_WEBHOOK_URL }, fetchImpl });
      results.push(incident);
    }
    return results;
  }

  return {
    archiveMessage,
    messageCreated: message => archiveMessage(message).catch(error => console.warn('Nie udało się zarchiwizować logu:', error.message)),
    messageDeleted: message => handleDeletedMessages([message], { bulk: false }),
    messageBulkDeleted: messages => handleDeletedMessages(messages?.values?.() ?? messages, { bulk: true }),
    resolveBackupChannel: (guild, settings) => resolveBackupChannel({ client, guild, settings }),
    settingsFor,
    markSelfDeleted(guildId, messageId) { selfDeleted.add(`${guildId}:${messageId}`); },
    handleDeletedMessages,
    sendDmAlerts,
  };
}
