import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType } from 'discord.js';
import { createMemoryProtectedLogStore } from '../src/protected-log-store.js';
import {
  DEFAULT_BACKUP_CHANNEL_ID,
  DEFAULT_DM_ALERT_USER_ID,
  RESTORE_MARKER,
  UNKNOWN_DELETER,
  authorizeBackupExport,
  backupExportToNdjson,
  buildBackupExport,
  collectProtectedChannelIds,
  createProtectedLogSystem,
  filterDmRecipients,
  postNasBackup,
  protectedLogSettings,
  resolveBackupChannel,
  validateProtectedLogSettings,
} from '../src/protected-logs.js';

const guildId = '111111111111111111';
const logChannelId = '222222222222222222';
const backupChannelId = DEFAULT_BACKUP_CHANNEL_ID;
const botId = '333333333333333333';
const deleterId = '444444444444444444';
const otherUserId = '555555555555555555';

function embed(title = 'Log moderacji') {
  return { title, description: 'Ban użytkownika', toJSON() { return { title, description: 'Ban użytkownika' }; } };
}

function message({ id, channelId = logChannelId, content = 'wpis logu', authorId = botId, bot = true } = {}) {
  return {
    id,
    guildId,
    channelId,
    content,
    author: { id: authorId, bot, tag: bot ? 'StrefaBot#0001' : 'User#0001', username: bot ? 'StrefaBot' : 'User' },
    embeds: [embed()],
    attachments: new Map([['a1', { id: 'a1', name: 'dowod.png', url: 'https://cdn.example/dowod.png' }]]),
    createdAt: new Date('2026-12-25T12:00:00Z'),
    guild: null,
    partial: false,
  };
}

function fixture({ audit = 'ok', dmFail = false, backupOnOtherGuild = false, backupName = null, env = {} } = {}) {
  const store = createMemoryProtectedLogStore();
  const sent = [];
  const dms = [];
  const fetches = [];
  const channels = new Map();
  const logChannel = {
    id: logChannelId,
    name: 'logi',
    type: ChannelType.GuildText,
    isTextBased: () => true,
    send: async payload => {
      const created = { id: `restored-${sent.length + 1}`, guildId, channelId: logChannelId, content: payload.content ?? '', embeds: payload.embeds ?? [], attachments: new Map(), author: { id: botId, bot: true, tag: 'StrefaBot#0001' }, createdAt: new Date() };
      sent.push({ channelId: logChannelId, payload, created });
      return created;
    },
  };
  const backupChannel = {
    id: backupName ? '666666666666666666' : backupChannelId,
    name: backupName || 'zapasz_logi',
    type: ChannelType.GuildText,
    isTextBased: () => true,
    send: async payload => {
      const created = { id: `backup-${sent.length + 1}`, channelId: backupName ? '666666666666666666' : backupChannelId, content: payload.content ?? '', embeds: payload.embeds ?? [] };
      sent.push({ channelId: created.channelId, payload, created });
      return created;
    },
  };
  channels.set(logChannelId, logChannel);
  if (!backupOnOtherGuild && !backupName) channels.set(backupChannelId, backupChannel);
  if (backupName) channels.set(backupChannel.id, backupChannel);

  const guild = {
    id: guildId,
    name: 'Strefa',
    channels: {
      fetch: async id => {
        if (!id) return channels;
        const channel = channels.get(id);
        if (!channel) throw new Error('missing channel');
        return channel;
      },
    },
    fetchAuditLogs: async () => {
      if (audit === 'missing') throw Object.assign(new Error('Missing Permissions'), { code: 50013 });
      if (audit === 'none') return { entries: new Map() };
      return {
        entries: new Map([['e1', {
          id: 'e1',
          createdTimestamp: Date.now(),
          executor: { id: audit === 'bot' ? botId : deleterId, tag: audit === 'bot' ? 'StrefaBot#0001' : 'Admin#0001' },
          target: { id: botId },
          extra: { channel: { id: logChannelId }, count: 1 },
        }]]),
      };
    },
  };
  for (const item of channels.values()) item; 
  const client = {
    user: { id: botId },
    guilds: { cache: new Map([[guildId, guild]]) },
    channels: {
      cache: new Map(backupOnOtherGuild ? [[backupChannelId, backupChannel]] : []),
      fetch: async id => {
        if (id === backupChannelId && (backupOnOtherGuild || channels.has(backupChannelId))) return backupChannel;
        if (channels.has(id)) return channels.get(id);
        throw new Error('Unknown Channel');
      },
    },
    users: {
      fetch: async id => ({
        id,
        send: async payload => {
          if (dmFail) throw new Error('Cannot send messages to this user');
          dms.push({ id, payload });
        },
      }),
    },
  };
  const state = { logChannelId, logging: { enabled: true, eventChannels: {} }, protectedLogs: { autoRestore: true, backupChannelId: null, dmAlertUserIds: [DEFAULT_DM_ALERT_USER_ID], nasWebhookUrl: null } };
  const featureStore = { snapshot: () => structuredClone(state), update: async fn => fn(state) };
  const nasCalls = [];
  const system = createProtectedLogSystem({
    client,
    featureStore,
    store,
    cfg: { guildId, logChannelId },
    env: { LOG_ALERT_DM_USER_IDS: '', NAS_LOG_BACKUP_WEBHOOK_URL: 'https://nas.example/backup', NAS_LOG_BACKUP_TOKEN: 'sekret', ...env },
    fetchImpl: async (url, options) => { nasCalls.push({ url, options }); fetches.push(url); return { ok: true }; },
  });
  const attach = msg => { msg.guild = guild; return msg; };
  return { store, system, guild, client, sent, dms, nasCalls, state, attach, logChannel, backupChannel, channels };
}

test('ustawienia domyślne wskazują kanał zapasowy i odbiorcę PV Grzegorza', () => {
  const settings = protectedLogSettings({}, {});
  assert.equal(settings.autoRestore, true);
  assert.equal(settings.backupChannelId, DEFAULT_BACKUP_CHANNEL_ID);
  assert.deepEqual(settings.dmAlertUserIds, [DEFAULT_DM_ALERT_USER_ID]);
  assert.deepEqual(protectedLogSettings({}, { LOG_ALERT_DM_USER_IDS: `${DEFAULT_DM_ALERT_USER_ID}, ${otherUserId}` }).dmAlertUserIds, [DEFAULT_DM_ALERT_USER_ID, otherUserId]);
});

test('archiwizuje pełną treść logu z embedem, załącznikiem i autorem', async () => {
  const f = fixture();
  const archived = await f.system.archiveMessage(f.attach(message({ id: 'msg-1' })));
  assert.equal(archived.guildId, guildId);
  assert.equal(archived.channelId, logChannelId);
  assert.equal(archived.messageId, 'msg-1');
  assert.equal(archived.content, 'wpis logu');
  assert.equal(archived.embeds[0].title, 'Log moderacji');
  assert.equal(archived.attachments[0].url, 'https://cdn.example/dowod.png');
  assert.equal(archived.authorId, botId);
  assert.equal((await f.store.listLogs({ guildId })).length, 1);
});

test('wiadomość spoza kanałów logów nie jest archiwizowana', async () => {
  const f = fixture();
  const archived = await f.system.archiveMessage(f.attach(message({ id: 'msg-x', channelId: '999999999999999999' })));
  assert.equal(archived, null);
  assert.equal((await f.store.listLogs()).length, 0);
});

test('usunięcie logu przywraca embed, zapisuje sprawcę i wysyła PV tylko do odbiorców', async () => {
  const f = fixture();
  await f.system.archiveMessage(f.attach(message({ id: 'msg-2' })));
  const incidents = await f.system.messageDeleted(f.attach(message({ id: 'msg-2' })));
  assert.equal(incidents.length, 1);
  assert.equal(incidents[0].executorId, deleterId);
  assert.equal(incidents[0].executorTag, 'Admin#0001');
  assert.equal(incidents[0].restored, true);
  const restore = f.sent.find(item => item.channelId === logChannelId && String(item.payload.content).includes(RESTORE_MARKER));
  assert.ok(restore);
  assert.match(restore.payload.content, /wpis logu/);
  assert.match(restore.payload.content, /cdn.example\/dowod.png/);
  const footer = restore.payload.embeds[0].data?.footer?.text ?? restore.payload.embeds[0].footer?.text;
  assert.equal(footer, RESTORE_MARKER);
  const updated = await f.store.findByMessage(guildId, restore.created.id);
  assert.equal(updated.originalMessageId, 'msg-2');
  assert.deepEqual(f.dms.map(item => item.id), [DEFAULT_DM_ALERT_USER_ID]);
  assert.equal(f.dms.some(item => item.id === otherUserId), false);
});

test('ponowne usunięcie przywróconego logu przywraca go jeszcze raz', async () => {
  const f = fixture();
  await f.system.archiveMessage(f.attach(message({ id: 'msg-3' })));
  await f.system.messageDeleted(f.attach(message({ id: 'msg-3' })));
  const firstRestore = await f.store.listLogs({ guildId });
  const restoredId = firstRestore[0].messageId;
  assert.notEqual(restoredId, 'msg-3');
  const second = await f.system.messageDeleted(f.attach(message({ id: restoredId, content: `${RESTORE_MARKER}\nwpis logu` })));
  assert.equal(second[0].restored, true);
  const after = await f.store.findByMessage(guildId, (await f.store.listLogs({ guildId }))[0].messageId);
  assert.equal(after.originalMessageId, 'msg-3');
  assert.ok(after.restoreCount >= 2);
});

test('własne usunięcie bota nie jest traktowane jako sabotaż', async () => {
  const f = fixture({ audit: 'bot' });
  await f.system.archiveMessage(f.attach(message({ id: 'msg-bot' })));
  const incidents = await f.system.messageDeleted(f.attach(message({ id: 'msg-bot' })));
  assert.equal(incidents.length, 0);
  assert.equal((await f.store.listDeletions()).length, 0);
  assert.equal(f.sent.filter(item => String(item.payload.content ?? '').includes(RESTORE_MARKER)).length, 0);
});

test('brak ViewAuditLog nie wywala obsługi i oznacza nieznanego sprawcę', async () => {
  const f = fixture({ audit: 'missing' });
  await f.system.archiveMessage(f.attach(message({ id: 'msg-audit' })));
  const [incident] = await f.system.messageDeleted(f.attach(message({ id: 'msg-audit' })));
  assert.equal(incident.auditLogAvailable, false);
  assert.equal(incident.executorUnknownReason, UNKNOWN_DELETER);
  assert.equal(incident.executorId, null);
});

test('filtr PV odrzuca identyfikatory spoza listy i zamknięte DM nie przerywa pracy', async () => {
  assert.deepEqual(filterDmRecipients([DEFAULT_DM_ALERT_USER_ID, otherUserId, 'zle'], [DEFAULT_DM_ALERT_USER_ID]), [DEFAULT_DM_ALERT_USER_ID]);
  const f = fixture({ dmFail: true });
  await f.system.archiveMessage(f.attach(message({ id: 'msg-dm' })));
  const [incident] = await f.system.messageDeleted(f.attach(message({ id: 'msg-dm' })));
  assert.equal(incident.restored, true);
  assert.equal(f.dms.length, 0);
});

test('kopia logu trafia na kanał 1586162826152779826 także z innego serwera', async () => {
  const f = fixture({ backupOnOtherGuild: true });
  await f.system.archiveMessage(f.attach(message({ id: 'msg-backup' })));
  assert.ok(f.sent.some(item => item.channelId === backupChannelId && String(item.payload.content).includes('Kopia zapasowa logu')));
});

test('gdy domyślnego kanału nie ma, zapas znajduje się po nazwie zapas-logi', async () => {
  const f = fixture({ backupName: 'Zapas-Logi' });
  const resolved = await resolveBackupChannel({ client: f.client, guild: f.guild, settings: protectedLogSettings({}) });
  assert.equal(resolved.name, 'Zapas-Logi');
  await f.system.archiveMessage(f.attach(message({ id: 'msg-name' })));
  assert.ok(f.sent.some(item => item.channelId === '666666666666666666'));
});

test('webhook NAS dostaje JSON logu i usunięcia bez blokowania', async () => {
  const f = fixture();
  await f.system.archiveMessage(f.attach(message({ id: 'msg-nas' })));
  await f.system.messageDeleted(f.attach(message({ id: 'msg-nas' })));
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(f.nasCalls.length >= 2);
  const bodies = f.nasCalls.map(call => JSON.parse(call.options.body));
  assert.ok(bodies.some(item => item.type === 'log' && item.messageId === 'msg-nas'));
  assert.ok(bodies.some(item => item.type === 'deletion'));
  assert.equal(f.nasCalls[0].options.headers.Authorization, 'Bearer sekret');
});

test('timeout webhooka NAS kończy się niepowodzeniem bez wyjątku', async () => {
  const ok = await postNasBackup({ type: 'log' }, {
    env: { NAS_LOG_BACKUP_WEBHOOK_URL: 'https://nas.example/backup' },
    timeoutMs: 20,
    fetchImpl: (_url, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }),
  });
  assert.equal(ok, false);
});

test('eksport NAS wymaga tokenu albo sesji panelu i zwraca NDJSON', async () => {
  const store = createMemoryProtectedLogStore();
  await store.archiveLog({ guildId, channelId: logChannelId, messageId: 'm1', content: 'a', embeds: [], attachments: [], postedAt: new Date().toISOString() });
  await store.recordDeletion({ guildId, channelId: logChannelId, messageIds: ['m1'], snippet: 'a', restored: true });
  assert.equal(authorizeBackupExport({ headers: {} }, { env: { NAS_LOG_BACKUP_TOKEN: 'sekret' } }).ok, false);
  assert.equal(authorizeBackupExport({ headers: { authorization: 'Bearer sekret' } }, { env: { NAS_LOG_BACKUP_TOKEN: 'sekret' } }).via, 'token');
  assert.equal(authorizeBackupExport({ headers: {} }, { session: { value: { user: { id: '1' }, canManage: true } } }).via, 'panel');
  const payload = buildBackupExport({ logs: await store.listLogs(), deletions: await store.listDeletions(), since: null });
  const ndjson = backupExportToNdjson(payload);
  assert.match(ndjson, /"type":"log"/);
  assert.match(ndjson, /"type":"deletion"/);
});

test('zbiorcze usunięcie zapisuje jeden incydent i przywraca każdy zarchiwizowany log', async () => {
  const f = fixture();
  await f.system.archiveMessage(f.attach(message({ id: 'bulk-1', content: 'pierwszy' })));
  await f.system.archiveMessage(f.attach(message({ id: 'bulk-2', content: 'drugi' })));
  const incidents = await f.system.messageBulkDeleted([f.attach(message({ id: 'bulk-1', content: 'pierwszy' })), f.attach(message({ id: 'bulk-2', content: 'drugi' }))]);
  assert.equal(incidents.length, 1);
  assert.equal(incidents[0].bulk, true);
  assert.deepEqual(incidents[0].messageIds, ['bulk-1', 'bulk-2']);
  assert.equal(incidents[0].restoreMessageIds.length, 2);
});

test('walidacja panelu przyjmuje drugie ID PV i odrzuca zły webhook', () => {
  const saved = validateProtectedLogSettings({ autoRestore: true, backupChannelId: DEFAULT_BACKUP_CHANNEL_ID, dmAlertUserIds: `${DEFAULT_DM_ALERT_USER_ID}, ${otherUserId}`, nasWebhookUrl: 'https://nas.example/hook' });
  assert.deepEqual(saved.dmAlertUserIds, [DEFAULT_DM_ALERT_USER_ID, otherUserId]);
  assert.throws(() => validateProtectedLogSettings({ autoRestore: true, backupChannelId: 'abc', dmAlertUserIds: [], nasWebhookUrl: '' }), /kanału/);
  assert.throws(() => validateProtectedLogSettings({ autoRestore: true, backupChannelId: '', dmAlertUserIds: [], nasWebhookUrl: 'ftp://x' }), /webhooka/);
});

test('chronione kanały obejmują logi modułów, ticketów i kanał zapasowy', () => {
  const ids = collectProtectedChannelIds({
    logChannelId,
    logging: { eventChannels: { messages: '777777777777777777' } },
    tickets: { logChannelId: '888888888888888888' },
    recruitment: { logChannelId: '999999999999999991' },
  }, {}, [DEFAULT_BACKUP_CHANNEL_ID]);
  assert.equal(ids.has(logChannelId), true);
  assert.equal(ids.has('777777777777777777'), true);
  assert.equal(ids.has(DEFAULT_BACKUP_CHANNEL_ID), true);
});
