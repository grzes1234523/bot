import test from 'node:test';
import assert from 'node:assert/strict';
import { Collection, ChannelType } from 'discord.js';
import {
  counterKindFromName,
  createChannelRenameGuard,
  discoverStatisticsChannels,
  formatCounterChannelName,
  isStatisticsPanelName,
} from '../src/statistics-channels.js';
import { collectServerStatistics } from '../src/server-statistics.js';
import { createFeatureHandlers } from '../src/features.js';

function membersFixture() {
  const cache = new Collection([
    ['human', { user: { bot: false }, presence: { status: 'online' } }],
    ['offline', { user: { bot: false } }],
    ['bot', { user: { bot: true }, presence: { status: 'idle' } }],
  ]);
  return { cache, fetch: async () => cache };
}

function channel(id, name, type, parentId = null) {
  return {
    id, name, type, parentId,
    isTextBased: () => type === ChannelType.GuildText,
    messages: {
      store: new Collection(),
      async fetch(idOrOptions) {
        if (idOrOptions && typeof idOrOptions === 'object') return this.store;
        return this.store.get(idOrOptions) ?? null;
      },
    },
    sent: [],
    edits: [],
    renames: [],
    async setName(name) { this.renames.push(name); this.name = name; return this; },
    async send(payload) {
      const message = {
        id: `${id}-msg-${this.sent.length + 1}`,
        author: { id: 'bot' },
        embeds: payload.embeds,
        async edit(next) { this.embeds = next.embeds; channelEdits.push(next); return this; },
      };
      this.sent.push(payload);
      this.messages.store.set(message.id, message);
      return message;
    },
  };
}

const channelEdits = [];

function guildWithStatsChannels({ saved = false } = {}) {
  const category = channel('cat', '📊 STATYSTYKI', ChannelType.GuildCategory);
  const online = channel('online', '🟢 · online 13', ChannelType.GuildVoice, 'cat');
  const members = channel('members', '👥 · wszyscy 23', ChannelType.GuildVoice, 'cat');
  const bots = channel('bots', '🤖 · boty 7', ChannelType.GuildVoice, 'cat');
  const panel = channel('panel', '📊 · statystyki', ChannelType.GuildText, 'cat');
  const cache = new Collection([
    [category.id, category], [online.id, online], [members.id, members], [bots.id, bots], [panel.id, panel],
  ]);
  const guild = {
    id: 'guild',
    name: 'Strefa Gry i Rozrywki',
    memberCount: 3,
    createdTimestamp: Date.now(),
    iconURL: () => null,
    members: membersFixture(),
    channels: {
      cache,
      fetch: async id => (id ? cache.get(id) ?? null : cache),
    },
  };
  const state = {
    autoChannels: { createdIds: [] },
    economy: {},
    economyConfig: { currencySymbol: 'StrefaCoins' },
    statisticsChannels: saved
      ? { categoryId: 'cat', onlineChannelId: 'online', membersChannelId: 'members', botsChannelId: 'bots', panelChannelId: 'panel', panelMessageId: null }
      : { categoryId: null, onlineChannelId: null, membersChannelId: null, botsChannelId: null, panelChannelId: null, panelMessageId: null },
  };
  return { guild, state, online, members, bots, panel, cache };
}

function handlersFor(state, extras = {}) {
  return createFeatureHandlers({
    client: { user: { id: 'bot' } },
    cfg: { guildId: 'guild' },
    featureStore: { snapshot: () => structuredClone(state), update: async fn => fn(state) },
    applicationStore: { list: () => [] },
    ...extras,
  });
}

test('rozpoznaje kanały statystyk po zapisanych ID i po nazwach z kropką oraz emoji', () => {
  const { guild } = guildWithStatsChannels();
  assert.equal(counterKindFromName('🟢 · online 13'), 'online');
  assert.equal(counterKindFromName('👥 · wszyscy 23'), 'members');
  assert.equal(counterKindFromName('🤖 · boty 7'), 'bots');
  assert.equal(counterKindFromName('🟢・online'), 'online');
  assert.equal(counterKindFromName('🟢｜online 4'), 'online');
  assert.equal(isStatisticsPanelName('📊 · statystyki'), true);
  assert.equal(isStatisticsPanelName('📊-statystyki'), true);
  assert.equal(isStatisticsPanelName('statystyki'), true);
  const byName = discoverStatisticsChannels(guild, {});
  assert.deepEqual(
    [byName.categoryId, byName.onlineChannelId, byName.membersChannelId, byName.botsChannelId, byName.panelChannelId],
    ['cat', 'online', 'members', 'bots', 'panel'],
  );
  const byId = discoverStatisticsChannels(guild, {
    categoryId: 'cat', onlineChannelId: 'online', membersChannelId: 'members', botsChannelId: 'bots', panelChannelId: 'panel',
  });
  assert.equal(byId.onlineChannelId, 'online');
  assert.equal(formatCounterChannelName('online', 14, '🟢 · online 13'), '🟢 · online 14');
  assert.equal(formatCounterChannelName('members', 24, '👥・wszyscy 23'), '👥・wszyscy 24');
  assert.equal(formatCounterChannelName('bots', 8, '🤖｜boty'), '🤖｜boty 8');
});

test('liczy online, wszystkich członków i boty z pełnej listy obecności', () => {
  const { guild } = guildWithStatsChannels();
  const result = collectServerStatistics(guild);
  assert.deepEqual([result.members, result.online, result.bots, result.humans], [3, 1, 1, 2]);
});

test('odświeża liczniki znalezione po nazwie i pomija zbędną zmianę nazwy', async () => {
  const fixture = guildWithStatsChannels();
  fixture.online.name = '🟢 · online 1';
  fixture.members.name = '👥 · wszyscy 3';
  fixture.bots.name = '🤖 · boty 1';
  const handlers = handlersFor(fixture.state);
  await handlers.refreshStatisticsChannels(fixture.guild);
  assert.equal(fixture.online.renames.length, 0);
  assert.equal(fixture.members.renames.length, 0);
  assert.equal(fixture.bots.renames.length, 0);
  assert.equal(fixture.state.statisticsChannels.onlineChannelId, 'online');
  fixture.guild.members.cache.get('offline').presence = { status: 'online' };
  await handlers.refreshStatisticsChannels(fixture.guild);
  assert.deepEqual(fixture.online.renames, ['🟢 · online 2']);
  handlers.stopStatisticsUpdates();
});

test('nie zmienia nazwy kanału głosowego przed końcem cooldownu i dopina trailing retry', async () => {
  let clock = 1_000_000;
  const timers = [];
  const fixture = guildWithStatsChannels({ saved: true });
  fixture.online.name = '🟢 · online 0';
  const handlers = handlersFor(fixture.state, {
    now: () => clock,
    setTimeoutFn: (fn, ms) => {
      const timer = { fn, at: clock + ms, cleared: false, unref() {} };
      timers.push(timer);
      return timer;
    },
    clearTimeoutFn: timer => { if (timer) timer.cleared = true; },
  });
  await handlers.refreshStatisticsChannels(fixture.guild);
  assert.deepEqual(fixture.online.renames, ['🟢 · online 1']);
  fixture.guild.members.cache.get('offline').presence = { status: 'dnd' };
  await handlers.refreshStatisticsChannels(fixture.guild);
  assert.deepEqual(fixture.online.renames, ['🟢 · online 1']);
  const pending = timers.filter(timer => !timer.cleared);
  assert.ok(pending.length >= 1);
  clock += 5.5 * 60 * 1000;
  for (const timer of pending) if (!timer.cleared && timer.at <= clock) timer.fn();
  await new Promise(resolve => setImmediate(resolve));
  await handlers.refreshStatisticsChannels(fixture.guild);
  assert.deepEqual(fixture.online.renames, ['🟢 · online 1', '🟢 · online 2']);
  handlers.stopStatisticsUpdates();
});

test('aktualizuje istniejącą wiadomość panelu #statystyki zamiast wysyłać nową', async () => {
  const fixture = guildWithStatsChannels();
  const handlers = handlersFor(fixture.state);
  await handlers.refreshStatisticsChannels(fixture.guild);
  assert.equal(fixture.panel.sent.length, 1);
  const firstId = fixture.state.statisticsChannels.panelMessageId;
  assert.ok(firstId);
  fixture.guild.members.cache.get('human').presence.status = 'offline';
  await handlers.refreshStatisticsChannels(fixture.guild);
  assert.equal(fixture.panel.sent.length, 1);
  assert.equal(fixture.state.statisticsChannels.panelMessageId, firstId);
  const edited = fixture.panel.messages.store.get(firstId);
  assert.match(edited.embeds[0].data.title, /Statystyki/);
  assert.ok(edited.embeds[0].data.fields.some(field => field.name === 'Ostatnia aktualizacja' && /<t:\d+:T>/.test(field.value) && /<t:\d+:R>/.test(field.value)));
  handlers.stopStatisticsUpdates();
});

test('publikuje nowy embed na #statystyki, gdy bot nie ma jeszcze zapisanej wiadomości', async () => {
  const fixture = guildWithStatsChannels();
  fixture.panel.name = '📊-statystyki';
  const handlers = handlersFor(fixture.state);
  await handlers.refreshStatisticsChannels(fixture.guild);
  assert.equal(fixture.panel.sent.length, 1);
  assert.equal(fixture.state.statisticsChannels.panelChannelId, 'panel');
  assert.ok(fixture.state.statisticsChannels.panelMessageId);
  handlers.stopStatisticsUpdates();
});

test('rozpoznaje licznik na kanale scenicznym i nie wymaga wcześniejszego zapisu ID', () => {
  const fixture = guildWithStatsChannels();
  fixture.online.type = ChannelType.GuildStageVoice;
  const found = discoverStatisticsChannels(fixture.guild, {});
  assert.equal(found.onlineChannelId, 'online');
});

test('strażnik rename pomija identyczną nazwę i odkłada kolejną zmianę', async () => {
  let clock = 0;
  const timers = [];
  const guard = createChannelRenameGuard({
    now: () => clock,
    cooldownMs: 1000,
    setTimeoutFn: (fn, ms) => {
      const timer = { fn, at: clock + ms, unref() {} };
      timers.push(timer);
      return timer;
    },
    clearTimeoutFn: () => {},
  });
  const voice = { id: 'c1', name: '🟢 · online 1', async setName(name) { this.name = name; this.changed = (this.changed ?? 0) + 1; } };
  assert.equal((await guard.rename(voice, '🟢 · online 1')).status, 'unchanged');
  assert.equal((await guard.rename(voice, '🟢 · online 2')).status, 'renamed');
  let retried = 0;
  assert.equal((await guard.rename(voice, '🟢 · online 3', () => { retried += 1; })).status, 'deferred');
  clock = 1000;
  timers[0].fn();
  assert.equal(retried, 1);
  guard.stop();
});
