import test from 'node:test';
import assert from 'node:assert/strict';
import { Collection, PermissionFlagsBits } from 'discord.js';
import {
  hasAdminAccess,
  hasPrivilegedRole,
  isPrivilegedRole,
  isPrivilegedRoleName,
  memberHasAdminAccess,
} from '../src/guild-store.js';
import { canPublishChangelog, ensureChangelogChannel, handleChangelogCommand } from '../src/changelog.js';
import { createTranslatorSystem } from '../src/translator.js';
import { createWelcomeSystem } from '../src/welcome.js';
import { createLevelSystem } from '../src/levels.js';
import { createFeatureHandlers } from '../src/features.js';
import { createRecruitmentHandlers } from '../src/recruitment.js';
import { createProSystem } from '../src/pro-system.js';
import { ChannelType } from 'discord.js';

const ownerRole = { id: 'role-owner', name: 'WS_Właściciel', permissions: { has: () => false } };

function privilegedInteraction(overrides = {}) {
  const replies = [];
  const interaction = {
    guildId: 'guild',
    guild: {
      id: 'guild',
      ownerId: 'owner',
      roles: { cache: new Collection([[ownerRole.id, ownerRole]]) },
    },
    user: { id: 'coowner' },
    memberPermissions: { has: () => false },
    member: { roles: { cache: new Collection([[ownerRole.id, ownerRole]]) } },
    reply: async payload => { replies.push(payload); },
    deferReply: async () => { interaction.deferred = true; },
    editReply: async payload => { replies.push(payload); },
    inGuild: () => true,
    options: {
      getBoolean: () => true,
      getSubcommand: () => 'lista',
      getChannel: () => null,
      getString: name => ({ typ: 'dodano', obszar: 'bot', opis: 'Rola właściciela' }[name]),
    },
    ...overrides,
  };
  return { interaction, replies };
}

test('nazwa roli WS_Właściciel jest rozpoznawana bez względu na wielkość liter, ASCII i emoji', () => {
  for (const name of ['WS_Właściciel', 'ws_właściciel', 'WS_Wlasciciel', '  WS_Właściciel  ', '👑 WS_Właściciel', 'WS_Właściciel 👑']) {
    assert.equal(isPrivilegedRoleName(name), true, name);
    assert.equal(isPrivilegedRole({ name }), true, name);
  }
  for (const name of ['Gracz', 'Moderator', 'Właściciel', 'Administrator', 'WS_Helper', '']) {
    assert.equal(isPrivilegedRoleName(name), false, name);
  }
});

test('hasPrivilegedRole czyta cache ról, tablicę ID i zwykłe mocki', () => {
  const guild = { roles: { cache: new Collection([[ownerRole.id, ownerRole], ['player', { id: 'player', name: 'Gracz' }]]) } };
  assert.equal(hasPrivilegedRole({ guild, member: { roles: { cache: new Collection([[ownerRole.id, ownerRole]]) } } }), true);
  assert.equal(hasPrivilegedRole({ guild, member: { roles: [ownerRole.id] } }), true);
  assert.equal(hasPrivilegedRole({ guild, member: { roles: ['player'] } }), false);
  assert.equal(hasPrivilegedRole({ member: { roles: { cache: new Map([[ownerRole.id, ownerRole]]) } } }), true);
  assert.equal(hasPrivilegedRole({ member: { roles: { cache: new Collection() } } }), false);
  assert.equal(hasAdminAccess({
    guild: { id: 'guild', ownerId: 'owner', roles: guild.roles },
    user: { id: 'coowner' },
    memberPermissions: { has: () => false },
    member: { roles: [ownerRole.id] },
  }), true);
  assert.equal(memberHasAdminAccess({
    id: 'coowner',
    permissions: { has: () => false },
    roles: { cache: new Collection([[ownerRole.id, ownerRole]]) },
  }, { ownerId: 'owner', roles: guild.roles }), true);
});

test('WS_Właściciel bez bitu Administrator przechodzi /aktualizacja, tłumacza i inne komendy administracyjne', async () => {
  const { interaction, replies } = privilegedInteraction();
  assert.equal(canPublishChangelog(interaction), true);

  const changelogState = {};
  await handleChangelogCommand(interaction, { update: async change => change(changelogState) }, { log: () => {}, deploy: null });
  assert.equal(changelogState.changelog.guild[0].description, 'Rola właściciela');

  const translatorStore = { snapshot: () => ({ translator: { guilds: {} } }), update: async change => change({ translator: { guilds: {} } }) };
  const translator = createTranslatorSystem({ client: {}, featureStore: translatorStore, cfg: { staffRoleId: '' } });
  await translator.command({ ...interaction, deferred: false, replied: false, commandName: 'tlumacz-kanal', options: { getSubcommand: () => 'lista' } });
  assert.match(String(replies.at(-1).content ?? replies.at(-1)), /Brak zapisanych reguł|reguł/i);

  const voiceStore = {
    snapshot: () => ({ translator: { guilds: { guild: { channels: {}, voice: { linkedTextChannelId: null } } } } }),
    update: async change => change({ translator: { guilds: { guild: { channels: {}, voice: {} } } } }),
  };
  await createTranslatorSystem({ client: {}, featureStore: voiceStore, cfg: { staffRoleId: '' } }).command({
    ...interaction,
    deferred: false,
    replied: false,
    commandName: 'tlumacz-glosowy',
    guild: { ...interaction.guild, id: 'guild' },
    options: { getSubcommand: () => 'kanal', getChannel: () => ({ id: 'text', type: ChannelType.GuildText }) },
  });
  assert.match(String(replies.at(-1).content ?? replies.at(-1)), /tłumaczone|odczytywane/i);

  const welcomeStore = { snapshot: () => ({ welcome: { guilds: {} } }), update: async change => change({ welcome: { guilds: {} } }) };
  await createWelcomeSystem({ featureStore: welcomeStore, guildId: 'guild' }).command({ ...interaction, deferred: false, replied: false, commandName: 'powitanie-wylacz' });
  assert.match(String(replies.at(-1).content ?? replies.at(-1)), /wyłączone|Powitania/i);

  const levelState = { levels: { guilds: {} } };
  await createLevelSystem({
    client: { guilds: { cache: new Map() } },
    featureStore: { snapshot: () => structuredClone(levelState), update: async change => change(levelState) },
    guildId: 'guild',
  }).command({ ...interaction, deferred: false, replied: false, commandName: 'poziomy-ustaw', reply: async payload => replies.push(payload.content ?? payload) });
  assert.equal(levelState.levels.guilds.guild.settings.enabled, true);

  const featureReplies = [];
  const features = createFeatureHandlers({
    client: {},
    cfg: { guildId: 'guild' },
    featureStore: { snapshot: () => ({ autoChannels: { createdIds: [] }, tickets: { items: [], guildSettings: {} }, automod: { keywords: [] } }), update: async () => {} },
  });
  await features.command({
    ...interaction,
    deferred: false,
    replied: false,
    guild: { ...interaction.guild, autoModerationRules: { fetch: async () => new Collection() } },
    commandName: 'auto-mod-lista',
    reply: async payload => featureReplies.push(payload),
  });
  assert.doesNotMatch(String(featureReplies.at(-1).content ?? ''), /wymaga uprawnienia|⛔/);

  const recruitment = createRecruitmentHandlers({
    client: {},
    cfg: { guildId: 'guild' },
    featureStore: { snapshot: () => ({}), update: async () => {} },
    store: { list: () => [] },
    reportFailure: () => {},
  });
  await recruitment.command({ ...interaction, deferred: false, replied: false, commandName: 'rekrutacja-lista', options: { getString: () => null } });
  assert.match(String(replies.at(-1).content ?? replies.at(-1)), /Brak podań|podań/i);

  const ticketReplies = [];
  await createProSystem({ client: {}, featureStore: { snapshot: () => ({ tickets: { items: [], guildSettings: {}, panels: [] } }), update: async () => {} }, cfg: {} })
    .command({
      ...interaction,
      deferred: false,
      replied: false,
      guild: { ...interaction.guild, channels: { fetch: async () => new Collection() } },
      commandName: 'ticket-admin',
      options: { getSubcommand: () => 'lista' },
      reply: async payload => ticketReplies.push(payload),
    });
  assert.doesNotMatch(String(ticketReplies.at(-1)?.content ?? ''), /administracji serwera|Zarządzanie serwerem/);
});

test('zwykły gracz nadal nie przechodzi sprawdzeń administracyjnych', () => {
  const player = {
    guild: { id: 'guild', ownerId: 'owner' },
    user: { id: 'player' },
    memberPermissions: { has: () => false },
    member: { roles: { cache: new Collection([['player', { id: 'player', name: 'Gracz' }]]) } },
  };
  assert.equal(hasAdminAccess(player), false);
  assert.equal(canPublishChangelog(player), false);
  assert.equal(hasAdminAccess({ ...player, memberPermissions: { has: flag => flag === PermissionFlagsBits.ManageGuild } }), true);
});

test('kanał informacja-bot dopuszcza rolę WS_Właściciel bez uprawnienia Administrator', async () => {
  const created = [];
  const privileged = { id: 'ws-owner', name: 'WS_Właściciel', permissions: { has: () => false } };
  const unrelated = { id: 'player-role', name: 'Gracz', permissions: { has: () => false } };
  const guild = {
    id: '123456789012345679',
    name: 'Strefa',
    roles: { everyone: { id: 'everyone' }, cache: new Collection([[privileged.id, privileged], [unrelated.id, unrelated]]) },
    members: { me: { id: 'bot', permissions: { has: () => true } } },
    channels: {
      cache: new Map(),
      create: async options => {
        created.push(options);
        return { id: 'new', name: options.name, type: options.type, permissionsFor: () => ({ has: () => true }), send: async () => ({ id: 'm' }) };
      },
    },
  };
  await ensureChangelogChannel(guild, () => {});
  const ids = created[0].permissionOverwrites.map(item => item.id);
  assert.ok(ids.includes(privileged.id));
  assert.equal(ids.includes(unrelated.id), false);
  const overwrite = created[0].permissionOverwrites.find(item => item.id === privileged.id);
  assert.ok(overwrite.allow.includes(PermissionFlagsBits.ViewChannel));
  assert.ok(overwrite.allow.includes(PermissionFlagsBits.ReadMessageHistory));
});
