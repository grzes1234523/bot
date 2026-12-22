import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Collection, PermissionFlagsBits as P } from 'discord.js';
import { commands } from '../src/commands.js';
import { featureCommands, isFeatureCommand, createFeatureHandlers } from '../src/features.js';
import { registerGuildCommands } from '../src/command-registration.js';

const shortNames = ['mute', 'unmute', 'ban', 'unban'];

function commandJson(name) {
  return featureCommands.find(command => command.name === name).toJSON();
}

function fixture() {
  const state = {
    autoChannels: { createdIds: [] },
    logChannelId: 'logs',
    moderation: { permissions: {}, protectedRoleIds: [], hierarchyEnabled: false },
  };
  const actions = { timeouts: [], bans: [], unbans: [], kicks: [] };
  const sent = [];
  const replies = [];
  const members = new Map();
  const makeMember = (id, fields = {}) => {
    const member = {
      id,
      communicationDisabledUntilTimestamp: fields.until ?? null,
      roles: { cache: new Collection(fields.roles ?? []), highest: { position: fields.position ?? 1 } },
      timeout: async (ms, reason) => { actions.timeouts.push({ id, ms, reason }); },
      kick: async reason => { actions.kicks.push({ id, reason }); },
    };
    members.set(id, member);
    return member;
  };
  const target = makeMember('target');
  const channel = { isTextBased: () => true, send: async payload => sent.push(payload) };
  const guild = {
    id: 'guild',
    ownerId: 'owner',
    channels: { fetch: async id => (id === 'logs' ? channel : null) },
    members: {
      fetch: async id => members.get(id) ?? null,
      ban: async (id, options) => { actions.bans.push({ id, options }); },
      unban: async (id, reason) => { actions.unbans.push({ id, reason }); },
    },
  };
  const handlers = createFeatureHandlers({
    client: { user: { id: 'bot' } },
    cfg: { guildId: 'guild', logChannelId: 'logs' },
    featureStore: { snapshot: () => structuredClone(state), update: async change => change(state) },
  });
  const interaction = ({ commandName, userId = 'mod', permissions = [P.Administrator], roles = [], rolePosition = 10, options = {} }) => ({
    commandName,
    guild,
    guildId: 'guild',
    user: { id: userId, tag: 'Mod#1' },
    member: { id: userId, roles: { cache: new Collection(roles.map(id => [id, { id }])), highest: { position: rolePosition } } },
    memberPermissions: { has: flag => Array.isArray(flag) ? flag.every(bit => permissions.includes(bit)) : permissions.includes(flag) },
    options: {
      getUser: (name, required) => options[name] ?? (required ? missing(name) : null),
      getString: (name, required) => (name in options ? options[name] : required ? missing(name) : null),
      getInteger: (name, required) => (name in options ? options[name] : required ? missing(name) : null),
    },
    reply: async payload => replies.push(payload),
    inGuild: () => true,
  });
  return { state, actions, sent, replies, members, makeMember, target, guild, handlers, interaction };
}

function missing(name) { throw new Error(`Brak opcji ${name}`); }
function embed(sent) { return sent.at(-1).embeds[0].toJSON(); }

test('krótkie komendy mają uprawnienia Discorda i trafiają do rejestracji gildii', async () => {
  assert.deepEqual(commandJson('mute').options, commandJson('moderacja-timeout').options);
  assert.equal(commandJson('mute').description, commandJson('moderacja-timeout').description);
  assert.deepEqual(commandJson('ban').options.slice(0, 2), commandJson('moderacja-ban').options);
  const deleteOption = commandJson('ban').options[2];
  assert.equal(deleteOption.name, 'usun-wiadomosci');
  assert.equal(deleteOption.min_value, 0);
  assert.equal(deleteOption.max_value, 7);
  assert.equal(deleteOption.required, false);
  const unban = commandJson('unban');
  assert.equal(unban.options[0].name, 'id');
  assert.equal(unban.options[0].required, true);
  assert.equal(unban.options[0].min_length, 17);
  assert.equal(unban.options[0].max_length, 20);
  assert.equal(commandJson('moderacja-timeout').default_member_permissions ?? null, null);
  assert.equal(commandJson('mute').default_member_permissions ?? null, null);
  assert.equal(commandJson('moderacja-ban').options.some(option => option.name === 'usun-wiadomosci'), false);
  const panel = fs.readFileSync(new URL('../src/panel/index.html', import.meta.url), 'utf8');
  for (const name of shortNames) {
    assert.equal(isFeatureCommand(name), true);
    assert.ok(commands.some(command => command.name === name));
    assert.match(panel, new RegExp(`<strong>/${name}</strong>`));
  }
  const created = [];
  const guild = { id: '123', name: 'Testowy', available: true, commands: { set: async data => { created.push(...data.map(command => command.name)); } } };
  const result = await registerGuildCommands({ guild, commands: featureCommands.filter(command => shortNames.includes(command.name)), log: () => {} });
  assert.equal(result.ok, true);
  assert.equal(result.updated, 4);
  assert.deepEqual(created.sort(), [...shortNames].sort());
});

test('mute i moderacja-timeout stosują ten sam timeout i ten sam log', async () => {
  const logs = [];
  for (const commandName of ['mute', 'moderacja-timeout']) {
    const f = fixture();
    await f.handlers.command(f.interaction({ commandName, options: { uzytkownik: { id: 'target' }, minuty: 10, powod: 'spam' } }));
    assert.deepEqual(f.actions.timeouts, [{ id: 'target', ms: 10 * 60 * 1000, reason: 'spam' }]);
    assert.match(f.replies[0].content, /Wyciszono <@target> na 10 min/);
    const entry = embed(f.sent);
    assert.equal(entry.title, '⏱️ Timeout');
    assert.match(entry.description, /<@target>[\s\S]*10 min[\s\S]*<@mod>[\s\S]*spam/);
    assert.equal(f.state.botLogs[0].event, 'moderation');
    logs.push(entry.description);
  }
  assert.equal(logs[0], logs[1]);
});

test('unmute zdejmuje timeout, a brak wyciszenia nic nie zmienia', async () => {
  const active = fixture();
  active.target.communicationDisabledUntilTimestamp = Date.now() + 60_000;
  await active.handlers.command(active.interaction({ commandName: 'unmute', options: { uzytkownik: { id: 'target' }, powod: 'ok' } }));
  assert.deepEqual(active.actions.timeouts, [{ id: 'target', ms: null, reason: 'ok' }]);
  assert.match(active.replies[0].content, /Zdjęto wyciszenie/);
  assert.equal(embed(active.sent).title, '🔊 Zdjęto timeout');
  assert.equal(active.state.botLogs[0].event, 'moderation');

  const idle = fixture();
  idle.target.communicationDisabledUntilTimestamp = Date.now() - 1000;
  await idle.handlers.command(idle.interaction({ commandName: 'unmute', options: { uzytkownik: { id: 'target' } } }));
  assert.equal(idle.actions.timeouts.length, 0);
  assert.equal(idle.sent.length, 0);
  assert.match(idle.replies[0].content, /nie jest wyciszony/);
});

test('ban używa logiki moderacja-ban i opcjonalnie kasuje wiadomości', async () => {
  const banned = fixture();
  await banned.handlers.command(banned.interaction({ commandName: 'ban', options: { uzytkownik: { id: 'target' }, powod: 'oszustwo', 'usun-wiadomosci': 3 } }));
  assert.deepEqual(banned.actions.bans, [{ id: 'target', options: { reason: 'oszustwo', deleteMessageSeconds: 3 * 24 * 60 * 60 } }]);
  assert.match(banned.replies[0].content, /Zbanowano <@target>/);
  assert.match(embed(banned.sent).description, /oszustwo[\s\S]*ostatnie 3 dni/);
  assert.equal(embed(banned.sent).title, '🔨 Ban');
  assert.equal(banned.state.botLogs[0].event, 'moderation');

  const legacy = fixture();
  await legacy.handlers.command(legacy.interaction({ commandName: 'moderacja-ban', options: { uzytkownik: { id: 'target' }, powod: 'oszustwo', 'usun-wiadomosci': 7 } }));
  assert.deepEqual(legacy.actions.bans, [{ id: 'target', options: { reason: 'oszustwo' } }]);
  assert.equal(embed(legacy.sent).description.includes('dni'), false);

  const absent = fixture();
  await absent.handlers.command(absent.interaction({ commandName: 'ban', options: { uzytkownik: { id: 'gone' }, 'usun-wiadomosci': 0 } }));
  assert.deepEqual(absent.actions.bans, [{ id: 'gone', options: { reason: 'Akcja moderatora Mod#1' } }]);

  const invalid = fixture();
  await invalid.handlers.command(invalid.interaction({ commandName: 'ban', options: { uzytkownik: { id: 'target' }, 'usun-wiadomosci': 8 } }));
  assert.equal(invalid.actions.bans.length, 0);
  assert.match(invalid.replies[0].content, /0 do 7/);
});

test('unban zdejmuje bana po ID i odrzuca złe albo nieistniejące bany', async () => {
  const f = fixture();
  await f.handlers.command(f.interaction({ commandName: 'unban', options: { id: ' 123456789012345678 ', powod: 'apelacja' } }));
  assert.deepEqual(f.actions.unbans, [{ id: '123456789012345678', reason: 'apelacja' }]);
  assert.match(f.replies[0].content, /Odbanowano <@123456789012345678>/);
  assert.equal(embed(f.sent).title, '🔓 Unban');
  assert.equal(f.state.botLogs[0].event, 'moderation');

  await f.handlers.command(f.interaction({ commandName: 'unban', options: { id: 'nie-id' } }));
  assert.equal(f.actions.unbans.length, 1);
  assert.match(f.replies.at(-1).content, /17–20 cyfr/);

  f.guild.members.unban = async () => { const error = new Error('Unknown Ban'); error.code = 10026; throw error; };
  await f.handlers.command(f.interaction({ commandName: 'unban', options: { id: '123456789012345679' } }));
  assert.match(f.replies.at(-1).content, /nie jest zbanowany/);
  assert.equal(f.sent.length, 1);
});

test('role moderacji decydują o mute, unmute, ban i unban, a samo uprawnienie Discorda nie wystarcza', async () => {
  const f = fixture();
  f.state.moderation.permissions = { timeout: ['mod-role'], ban: ['ban-role'] };
  const run = (commandName, roles, options) => f.handlers.command(f.interaction({ commandName, permissions: [], roles, options }));
  await run('mute', ['mod-role'], { uzytkownik: { id: 'target' }, minuty: 5 });
  assert.equal(f.actions.timeouts.length, 1);
  f.target.communicationDisabledUntilTimestamp = Date.now() + 60_000;
  await run('unmute', ['mod-role'], { uzytkownik: { id: 'target' } });
  assert.equal(f.actions.timeouts.length, 2);
  await run('ban', ['mod-role'], { uzytkownik: { id: 'target' } });
  assert.equal(f.actions.bans.length, 0);
  assert.match(f.replies.at(-1).content, /uprawnień/);
  await run('ban', ['ban-role'], { uzytkownik: { id: 'target' } });
  await run('unban', ['ban-role'], { id: '123456789012345678' });
  assert.equal(f.actions.bans.length, 1);
  assert.equal(f.actions.unbans.length, 1);
  await run('mute', ['ban-role'], { uzytkownik: { id: 'target' }, minuty: 5 });
  assert.equal(f.actions.timeouts.length, 2);

  const visibleOnly = fixture();
  await visibleOnly.handlers.command(visibleOnly.interaction({ commandName: 'mute', permissions: [P.ModerateMembers], options: { uzytkownik: { id: 'target' }, minuty: 5 } }));
  await visibleOnly.handlers.command(visibleOnly.interaction({ commandName: 'ban', permissions: [P.BanMembers], options: { uzytkownik: { id: 'target' } } }));
  assert.equal(visibleOnly.actions.timeouts.length, 0);
  assert.equal(visibleOnly.actions.bans.length, 0);
  assert.match(visibleOnly.replies[0].content, /uprawnień/);
  assert.match(visibleOnly.replies[1].content, /uprawnień/);

  const manager = fixture();
  await manager.handlers.command(manager.interaction({ commandName: 'unmute', permissions: [P.ManageGuild], options: { uzytkownik: { id: 'target' } } }));
  assert.match(manager.replies[0].content, /nie jest wyciszony/);

  const owner = fixture();
  owner.target.communicationDisabledUntilTimestamp = Date.now() + 60_000;
  await owner.handlers.command(owner.interaction({ commandName: 'unmute', userId: 'owner', permissions: [], options: { uzytkownik: { id: 'target' } } }));
  assert.equal(owner.actions.timeouts.length, 1);
  assert.match(owner.replies[0].content, /Zdjęto wyciszenie/);
});

test('ochrona rangi, hierarchia, właściciel i bot blokują krótkie kary', async () => {
  const protectedMember = fixture();
  protectedMember.state.moderation.protectedRoleIds = ['protected'];
  protectedMember.target.roles.cache.set('protected', { id: 'protected' });
  await protectedMember.handlers.command(protectedMember.interaction({ commandName: 'mute', options: { uzytkownik: { id: 'target' }, minuty: 5 } }));
  await protectedMember.handlers.command(protectedMember.interaction({ commandName: 'ban', options: { uzytkownik: { id: 'target' } } }));
  assert.equal(protectedMember.actions.timeouts.length, 0);
  assert.equal(protectedMember.actions.bans.length, 0);
  assert.match(protectedMember.replies[0].content, /chronioną/);

  const hierarchy = fixture();
  hierarchy.state.moderation.hierarchyEnabled = true;
  hierarchy.target.roles.highest.position = 50;
  await hierarchy.handlers.command(hierarchy.interaction({ commandName: 'ban', options: { uzytkownik: { id: 'target' } } }));
  assert.equal(hierarchy.actions.bans.length, 0);
  assert.match(hierarchy.replies[0].content, /Hierarchia/);

  const missing = fixture();
  await missing.handlers.command(missing.interaction({ commandName: 'mute', options: { uzytkownik: { id: 'gone' }, minuty: 5 } }));
  assert.match(missing.replies[0].content, /nie ma na serwerze/);

  const owner = fixture();
  owner.makeMember('owner');
  owner.makeMember('bot');
  await owner.handlers.command(owner.interaction({ commandName: 'mute', options: { uzytkownik: { id: 'owner' }, minuty: 5 } }));
  await owner.handlers.command(owner.interaction({ commandName: 'ban', options: { uzytkownik: { id: 'bot' } } }));
  assert.equal(owner.actions.timeouts.length, 0);
  assert.equal(owner.actions.bans.length, 0);
  assert.match(owner.replies[0].content, /właściciela serwera ani bota/);
});

test('moderacja-kick nadal wyrzuca członka i zapisuje log', async () => {
  const f = fixture();
  await f.handlers.command(f.interaction({ commandName: 'moderacja-kick', options: { uzytkownik: { id: 'target' }, powod: 'spam' } }));
  assert.deepEqual(f.actions.kicks, [{ id: 'target', reason: 'spam' }]);
  assert.equal(embed(f.sent).title, '👢 Kick');
});
