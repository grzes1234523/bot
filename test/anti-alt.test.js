import test from 'node:test';
import assert from 'node:assert/strict';
import { Collection, PermissionFlagsBits } from 'discord.js';
import {
  ANTI_ALT_BAN_REASON,
  bestNameSimilarity,
  decideEnforcement,
  isAntiAltExempt,
  isOwnerRoleName,
  nameSimilarity,
  normalizeIdentity,
  pickBestMatch,
  scoreAltMatch,
} from '../src/anti-alt-match.js';
import { createMemoryAntiAltStore } from '../src/anti-alt-store.js';
import { antiAltCommands, createAntiAltSystem, isAntiAltCommand } from '../src/anti-alt.js';
import { guildRegistrationCommands } from '../src/commands.js';

const ownerRole = { id: 'role-ws', name: 'WS_Właściciel', permissions: { has: () => false } };
const guildOwnerRole = { id: 'role-owner', name: 'Właściciel', permissions: { has: () => false } };
const playerRole = { id: 'player', name: 'Gracz', permissions: { has: () => false } };
const SAFE_USER_ID = '123456789012345678';
const SAFE_ROLE_ID = '123456789012345679';

function member({ id, bot = false, roles = [], permissions = [], owner = false } = {}) {
  return {
    id,
    bot,
    user: { id, bot, username: 'konto', globalName: 'Konto', avatar: 'abc123', createdAt: new Date(Date.now() - 2 * 3600_000), createdTimestamp: Date.now() - 2 * 3600_000 },
    displayName: 'Konto',
    permissions: { has: flag => Array.isArray(flag) ? flag.every(bit => permissions.includes(bit)) : permissions.includes(flag) },
    roles: { cache: new Collection(roles.map(role => [role.id, role])) },
    guild: { id: 'guild', ownerId: owner ? id : 'owner', roles: { cache: new Collection([[ownerRole.id, ownerRole], [guildOwnerRole.id, guildOwnerRole], [playerRole.id, playerRole]]) } },
  };
}

test('normalizacja nazw scala polskie znaki, cyfry i ozdobniki', () => {
  assert.equal(normalizeIdentity('Żółć_12'), 'zolc12');
  assert.equal(nameSimilarity('StrefaGracz', 'strefagracz'), 1);
  assert.equal(nameSimilarity('StrefaGracz', 'StrefaGracz2') >= 0.95, true);
  assert.equal(bestNameSimilarity(
    { username: 'abc', globalName: 'NowyGracz', displayName: 'Nowy' },
    { username: 'stary', globalName: 'NowyGracz', displayName: 'Inny' },
  ), 1);
});

test('nazwy ról Właściciel i WS_Właściciel są rozpoznawane bez względu na zapis', () => {
  for (const name of ['Właściciel', 'właściciel', 'Wlasciciel', '  Właściciel  ', '👑 Właściciel', '👑・Właściciel', 'Owner']) {
    assert.equal(isOwnerRoleName(name), true, name);
  }
  for (const name of ['WS_Właściciel', 'WS_Wlasciciel', '👑・WS_Właściciel', 'Gracz', 'Administrator', '']) {
    assert.equal(isOwnerRoleName(name), false, name);
  }
});

test('Właściciel, WS_Właściciel, właściciel Discord, administrator, bot i whitelist są zwolnieni z kontroli', () => {
  const guild = { id: 'guild', ownerId: 'owner', roles: { cache: new Collection([[ownerRole.id, ownerRole], [guildOwnerRole.id, guildOwnerRole]]) } };
  const settings = { whitelistUserIds: [SAFE_USER_ID], whitelistRoleIds: [SAFE_ROLE_ID] };
  assert.equal(isAntiAltExempt(member({ id: 'bot', bot: true }), guild, settings), true);
  assert.equal(isAntiAltExempt(member({ id: 'owner' }), guild, settings), true);
  assert.equal(isAntiAltExempt(member({ id: 'guild-owner-role', roles: [guildOwnerRole] }), guild, settings), true);
  assert.equal(isAntiAltExempt(member({ id: 'guild-owner-emoji', roles: [{ id: 'role-owner-emoji', name: '👑・Właściciel' }] }), guild, settings), true);
  assert.equal(isAntiAltExempt(member({ id: 'coowner', roles: [ownerRole] }), guild, settings), true);
  assert.equal(isAntiAltExempt(member({ id: 'admin', permissions: [PermissionFlagsBits.Administrator] }), guild, settings), true);
  assert.equal(isAntiAltExempt(member({ id: SAFE_USER_ID }), guild, settings), true);
  assert.equal(isAntiAltExempt(member({ id: 'role-safe', roles: [{ id: SAFE_ROLE_ID, name: 'Zaufany' }] }), guild, settings), true);
  assert.equal(isAntiAltExempt(member({ id: 'player', roles: [playerRole] }), guild, settings), false);
});

test('wysoka pewność wymaga silnego dopasowania, a samo młode konto po banie zostaje średnie', () => {
  const now = Date.now();
  const banned = {
    userId: 'banned',
    username: 'StrefaHaker',
    globalName: 'StrefaHaker',
    displayName: 'StrefaHaker',
    avatarHash: 'hash-1',
    punishmentType: 'ban',
    punishedAt: new Date(now - 3600_000).toISOString(),
    inviteCode: 'abc123',
    active: true,
  };
  const high = scoreAltMatch({
    joiner: { userId: 'alt', username: 'StrefaHaker2', globalName: 'StrefaHaker', displayName: 'StrefaHaker', avatarHash: 'hash-1', createdAt: new Date(now - 2 * 3600_000), inviteCode: 'abc123' },
    punished: banned,
    now,
  });
  assert.equal(high.confidence, 'high');
  const medium = scoreAltMatch({
    joiner: { userId: 'newbie', username: 'zupelnieinny', globalName: 'KtosInny', displayName: 'KtosInny', avatarHash: null, createdAt: new Date(now - 3 * 3600_000) },
    punished: banned,
    now,
  });
  assert.equal(medium.confidence, 'medium');
  assert.equal(decideEnforcement(medium, { actionMode: 'alert' }).action, 'alert');
  assert.equal(decideEnforcement(high, { actionMode: 'alert' }).action, 'ban');
  assert.equal(decideEnforcement(high, { actionMode: 'alert' }).reason, ANTI_ALT_BAN_REASON);
});

test('powiązane konto daje wysoką pewność, a stare konto bez sygnałów nie jest flagowane', () => {
  const now = Date.now();
  const linked = pickBestMatch(
    { userId: 'alt', username: 'x', createdAt: new Date(now - 400 * 3600_000) },
    [{ userId: 'main', punishmentType: 'ban', punishedAt: new Date(now - 10 * 3600_000).toISOString(), active: true, username: 'main' }],
    [{ userId: 'alt', linkedUserId: 'main' }],
    {},
    now,
  );
  assert.equal(linked.confidence, 'high');
  const clear = pickBestMatch(
    { userId: 'old', username: 'spokojny', createdAt: new Date(now - 400 * 3600_000) },
    [{ userId: 'main', punishmentType: 'ban', punishedAt: new Date(now - 10 * 3600_000).toISOString(), active: true, username: 'inny' }],
    [],
    {},
    now,
  );
  assert.equal(clear, null);
});

test('wejście Właściciel i WS_Właściciel nie jest liczone ani karane nawet przy identycznym profilu', async () => {
  const store = createMemoryAntiAltStore();
  await store.recordPunishment({
    guildId: 'guild', userId: 'banned', username: 'Klon', globalName: 'Klon', displayName: 'Klon',
    avatarHash: 'same', punishmentType: 'ban', punishedAt: new Date().toISOString(), active: true,
  });
  const bans = [];
  const guild = {
    id: 'guild',
    ownerId: 'owner',
    roles: { cache: new Collection([[ownerRole.id, ownerRole], [guildOwnerRole.id, guildOwnerRole]]) },
    members: { ban: async (id, options) => { bans.push({ id, options }); }, fetch: async () => null },
    channels: { fetch: async () => null },
    invites: { fetch: async () => new Collection() },
  };
  const system = createAntiAltSystem({
    client: { user: { id: 'bot' } },
    store,
    featureStore: { snapshot: () => ({ logChannelId: null, logging: { enabled: false, events: {}, eventChannels: {} } }) },
    cfg: { guildId: 'guild', staffRoleId: null },
  });
  for (const roles of [[ownerRole], [guildOwnerRole], [{ id: 'emoji-owner', name: '👑・Właściciel' }]]) {
    const staff = member({ id: `staff-${roles[0].id}`, roles });
    staff.user.username = 'Klon';
    staff.user.globalName = 'Klon';
    staff.user.avatar = 'same';
    staff.displayName = 'Klon';
    staff.guild = guild;
    const result = await system.memberJoined(staff);
    assert.equal(result.skipped, true, roles[0].name);
    assert.equal(result.reason, 'exempt', roles[0].name);
  }
  assert.equal(bans.length, 0);
  assert.equal((await store.listDetections('guild')).length, 0);
});

test('wysoka pewność banuje zwykłe konto, a średnie tylko zapisuje alert', async () => {
  const store = createMemoryAntiAltStore();
  await store.recordPunishment({
    guildId: 'guild', userId: 'banned', username: 'StrefaHaker', globalName: 'StrefaHaker', displayName: 'StrefaHaker',
    avatarHash: 'hash-1', punishmentType: 'ban', punishedAt: new Date().toISOString(), inviteCode: null, active: true,
  });
  const bans = [];
  const sent = [];
  const channel = { isTextBased: () => true, send: async payload => { sent.push(payload); return payload; } };
  const guild = {
    id: 'guild',
    ownerId: 'owner',
    roles: { cache: new Collection() },
    members: { ban: async (id, options) => { bans.push({ id, options }); }, fetch: async () => null },
    channels: { fetch: async () => channel, cache: new Map([['logs', channel]]) },
    invites: { fetch: async () => new Collection() },
  };
  const system = createAntiAltSystem({
    store,
    featureStore: { snapshot: () => ({ logChannelId: 'logs', logging: { enabled: true, events: { moderation: true }, eventChannels: {} } }) },
    cfg: { guildId: 'guild', logChannelId: 'logs' },
  });
  const alt = member({ id: 'alt-user', roles: [playerRole] });
  alt.user.username = 'StrefaHaker';
  alt.user.globalName = 'StrefaHaker';
  alt.user.avatar = 'hash-1';
  alt.displayName = 'StrefaHaker';
  alt.guild = guild;
  const high = await system.memberJoined(alt);
  assert.equal(high.decision.action, 'ban');
  assert.equal(bans[0].id, 'alt-user');
  assert.equal(bans[0].options.reason, ANTI_ALT_BAN_REASON);

  const newbie = member({ id: 'fresh', roles: [playerRole] });
  newbie.user.username = 'calkiemnowy';
  newbie.user.globalName = 'InnaOsoba';
  newbie.user.avatar = null;
  newbie.displayName = 'InnaOsoba';
  newbie.guild = guild;
  const medium = await system.memberJoined(newbie);
  assert.equal(medium.decision.action, 'alert');
  assert.equal(bans.length, 1);
  assert.ok(sent.length >= 1);
});

test('komenda /anty-multikonto jest zarejestrowana bez default_member_permissions', () => {
  assert.equal(isAntiAltCommand('anty-multikonto'), true);
  const payload = antiAltCommands[0].toJSON();
  assert.equal(payload.default_member_permissions ?? null, null);
  assert.equal(payload.dm_permission, false);
  assert.ok(payload.options.some(option => option.name === 'status'));
  assert.ok(guildRegistrationCommands.some(command => command.name === 'anty-multikonto'));
});

test('zwykły gracz nie zmieni konfiguracji anty-multikonto', async () => {
  const store = createMemoryAntiAltStore();
  const replies = [];
  const system = createAntiAltSystem({
    store,
    featureStore: { snapshot: () => ({}) },
    cfg: { guildId: 'guild' },
  });
  await system.command({
    commandName: 'anty-multikonto',
    guildId: 'guild',
    guild: { id: 'guild', ownerId: 'owner', roles: { cache: new Collection() } },
    user: { id: 'player', tag: 'Gracz#1' },
    member: { id: 'player', roles: { cache: new Collection() } },
    memberPermissions: { has: () => false },
    options: { getSubcommand: () => 'status' },
    reply: async payload => { replies.push(payload); },
    inGuild: () => true,
  });
  assert.match(replies[0].content, /WS_Właściciel|uprawnienie/i);
});
