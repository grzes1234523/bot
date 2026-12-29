import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType, Collection, OverwriteType, PermissionFlagsBits as P } from 'discord.js';
import { isPrivilegedRoleName } from '../src/guild-store.js';
import { foldName } from '../src/verification.js';
import { isStaffRoleName } from '../src/server-builder.js';
import {
  classifyRole,
  classifyRoleName,
  ensureVerificationChannelVisibility,
  handleRolePermissionCommand,
  isVerificationChannelName,
  permissionBits,
  previewGuildRolePermissions,
  rolePermissionCommands,
  rolesShareIdentity,
  syncGuildRolePermissions,
  targetPermissionsForTier,
  verificationOverwriteReady,
} from '../src/role-permissions.js';

function bits(flags) {
  return flags.reduce((value, flag) => value | BigInt(flag), 0n);
}

function hasFlag(value, flag) {
  return (permissionBits(value) & BigInt(flag)) === BigInt(flag);
}

function makeRole(overrides = {}) {
  const role = {
    id: overrides.id ?? `role-${overrides.name ?? 'x'}`,
    name: overrides.name ?? 'Rola',
    color: overrides.color ?? 0,
    hoist: overrides.hoist ?? false,
    managed: overrides.managed ?? false,
    editable: overrides.editable ?? true,
    unicodeEmoji: overrides.unicodeEmoji ?? null,
    permissions: { bitfield: overrides.permissions ?? 0n, has: flag => hasFlag(overrides.permissions ?? 0n, flag) },
    edits: [],
    async edit(data) {
      this.edits.push(data);
      if (data.permissions != null) {
        this.permissions = { bitfield: BigInt(data.permissions), has: flag => hasFlag(data.permissions, flag) };
      }
      if (data.name) this.name = data.name;
      if (data.color != null) this.color = data.color;
      if (data.hoist != null) this.hoist = data.hoist;
      if (data.unicodeEmoji) this.unicodeEmoji = data.unicodeEmoji;
      return this;
    },
    async setPermissions(value) {
      return this.edit({ permissions: value });
    },
    ...overrides,
  };
  if (!role.permissions?.bitfield && overrides.permissions == null) {
    role.permissions = { bitfield: 0n, has: () => false };
  }
  return role;
}

function makeOverwrite(id, { allow = [], deny = [] } = {}) {
  return {
    id,
    allow: { bitfield: bits(allow) },
    deny: { bitfield: bits(deny) },
  };
}

function makeChannel({ id, name, type = ChannelType.GuildText, overwrites = [] } = {}) {
  const cache = new Collection(overwrites.map(item => [item.id, item]));
  const channel = {
    id,
    name,
    type,
    permissionOverwrites: {
      cache,
      edits: [],
      async edit(roleId, options, extra) {
        this.edits.push({ roleId, options, extra });
        const current = cache.get(roleId) ?? makeOverwrite(roleId);
        const allow = new Set();
        const deny = new Set();
        for (const [flagName, flag] of Object.entries(P)) {
          if (typeof flag !== 'bigint' && typeof flag !== 'number') continue;
          if ((permissionBits(current.allow) & BigInt(flag)) === BigInt(flag)) allow.add(flag);
          if ((permissionBits(current.deny) & BigInt(flag)) === BigInt(flag)) deny.add(flag);
        }
        for (const [key, value] of Object.entries(options ?? {})) {
          const flag = P[key];
          if (flag == null) continue;
          allow.delete(flag);
          deny.delete(flag);
          if (value === true) allow.add(flag);
          if (value === false) deny.add(flag);
        }
        const next = makeOverwrite(roleId, { allow: [...allow], deny: [...deny] });
        cache.set(roleId, next);
        return channel;
      },
    },
  };
  return channel;
}

function makeGuild({ roles, features = [], manageRoles = true, administrator = true, channels = [] } = {}) {
  const everyone = makeRole({ id: 'guild', name: '@everyone', permissions: bits([P.ViewChannel, P.SendMessages, P.Administrator, P.ManageGuild]) });
  const list = [everyone, ...(roles ?? [])];
  const cache = new Collection(list.map(role => [role.id, role]));
  cache.everyone = everyone;
  const channelCache = new Collection(channels.map(channel => [channel.id, channel]));
  return {
    id: 'guild',
    name: 'Strefa Gry i Rozrywki',
    features,
    roles: {
      everyone,
      cache,
      fetch: async () => cache,
    },
    channels: {
      cache: channelCache,
      fetch: async () => channelCache,
    },
    members: {
      me: {
        permissions: {
          has: flag => {
            if (Array.isArray(flag)) return flag.every(item => manageRoles || administrator);
            if (flag === P.Administrator) return administrator;
            if (flag === P.ManageRoles) return manageRoles || administrator;
            return administrator;
          },
          bitfield: administrator ? BigInt(P.Administrator) : (manageRoles ? BigInt(P.ManageRoles) : 0n),
        },
      },
      fetchMe: async function fetchMe() { return this.me; },
    },
  };
}

test('klasyfikacja ról ignoruje emoji, wielkość liter i polskie znaki', () => {
  const samples = [
    ['👑 Właściciel', 'owner'],
    ['👑・Właściciel', 'owner'],
    ['WS_Właściciel', 'coowner'],
    ['👑・WS_Właściciel', 'coowner'],
    ['WS_Wlasciciel', 'coowner'],
    ['🛡️ Administrator', 'admin'],
    ['🛡️・Admin', 'admin'],
    ['Admin', 'admin'],
    ['⚔️・Moderator', 'moderator'],
    ['Mod', 'moderator'],
    ['🛟 Pomocnik', 'helper'],
    ['🧰・Helper', 'helper'],
    ['Support', 'helper'],
    ['⭐ VIP', 'vip'],
    ['💎・VIP', 'vip'],
    ['🚀・Booster', 'booster'],
    ['Sponsor', 'sponsor'],
    ['Przyjaciel', 'friend'],
    ['🎮 Gracz', 'member'],
    ['🎮・Członek', 'member'],
    ['Zweryfikowany', 'member'],
    ['Użytkownik', 'member'],
    ['Niezweryfikowany', 'unverified'],
    ['🔒・Niezweryfikowany', 'unverified'],
    ['Unverified', 'unverified'],
    ['Minecraft', 'decorative'],
    ['⛏️ Gracz MC', 'decorative'],
    ['👑 VIP MC', 'decorative'],
    ['👤 Gość', 'decorative'],
    ['Poziom 12', 'decorative'],
    ['Własna Ranga Eventowa', 'unknown'],
  ];
  for (const [name, tier] of samples) {
    assert.equal(classifyRoleName(name).tier, tier, name);
  }
});

test('sformatowane nazwy nadal pasują do matcherów weryfikacji i WS_Właściciel', () => {
  assert.equal(isPrivilegedRoleName('👑・WS_Właściciel'), true);
  assert.equal(isPrivilegedRoleName('WS_Właściciel'), true);
  assert.equal(foldName('🎮・Członek'), 'czlonek');
  assert.equal(foldName('🎮・Gracz'), 'gracz');
  assert.equal(foldName('🔒・Niezweryfikowany'), 'niezweryfikowany');
  assert.equal(foldName('🛡️・Admin'), 'admin');
  assert.equal(foldName('⚔️・Moderator'), 'moderator');
  assert.equal(foldName('🧰・Helper'), 'helper');
  assert.equal(isStaffRoleName('🛡️・Admin'), true);
  assert.equal(isStaffRoleName('👑・WS_Właściciel'), true);
  assert.equal(rolesShareIdentity('🛡️ Administrator', '🛡️・Admin'), true);
  assert.equal(rolesShareIdentity('🎮 Gracz', '🎮・Gracz'), true);
  assert.equal(rolesShareIdentity('🎮 Gracz', '🎮・Członek'), false);
});

test('każdy poziom ról dostaje właściwy zestaw uprawnień', () => {
  const owner = targetPermissionsForTier('owner');
  assert.equal(owner, BigInt(P.Administrator));

  const coowner = targetPermissionsForTier('coowner');
  for (const flag of [P.ManageGuild, P.ManageChannels, P.ManageRoles, P.ManageMessages, P.BanMembers, P.MentionEveryone, P.PrioritySpeaker]) {
    assert.equal(hasFlag(coowner, flag), true, String(flag));
  }
  assert.equal(hasFlag(coowner, P.Administrator), false);
  assert.equal(hasFlag(targetPermissionsForTier('coowner', BigInt(P.Administrator)), P.Administrator), true);

  const admin = targetPermissionsForTier('admin');
  for (const flag of [P.ManageChannels, P.BanMembers, P.ManageMessages, P.ViewAuditLog]) assert.equal(hasFlag(admin, flag), true);
  for (const flag of [P.Administrator, P.ManageGuild, P.ManageRoles]) assert.equal(hasFlag(admin, flag), false);

  const moderator = targetPermissionsForTier('moderator');
  for (const flag of [P.ModerateMembers, P.KickMembers, P.ManageMessages, P.MuteMembers]) assert.equal(hasFlag(moderator, flag), true);
  assert.equal(hasFlag(moderator, P.BanMembers), false);
  assert.equal(hasFlag(moderator, P.Administrator), false);

  const helper = targetPermissionsForTier('helper');
  for (const flag of [P.ModerateMembers, P.ManageMessages, P.MoveMembers]) assert.equal(hasFlag(helper, flag), true);
  assert.equal(hasFlag(helper, P.KickMembers), false);
  assert.equal(hasFlag(helper, P.BanMembers), false);

  const vip = targetPermissionsForTier('vip');
  for (const flag of [P.ChangeNickname, P.UseExternalStickers, P.SendVoiceMessages, P.CreatePublicThreads, P.Stream]) {
    assert.equal(hasFlag(vip, flag), true);
  }
  assert.equal(hasFlag(vip, P.ModerateMembers), false);
  assert.equal(hasFlag(vip, P.KickMembers), false);

  const member = targetPermissionsForTier('member');
  for (const flag of [P.ViewChannel, P.SendMessages, P.Connect, P.Speak, P.ChangeNickname, P.UseApplicationCommands]) {
    assert.equal(hasFlag(member, flag), true);
  }
  assert.equal(hasFlag(member, P.ModerateMembers), false);

  const unverified = targetPermissionsForTier('unverified');
  assert.equal(unverified, bits([P.ReadMessageHistory]));
  assert.equal(hasFlag(unverified, P.ViewChannel), false);
  assert.equal(hasFlag(unverified, P.SendMessages), false);
  assert.equal(hasFlag(unverified, P.Connect), false);
  assert.equal(hasFlag(unverified, P.AddReactions), false);

  const everyone = targetPermissionsForTier('everyone');
  assert.equal(everyone, bits([P.ReadMessageHistory, P.UseApplicationCommands]));
  assert.equal(hasFlag(everyone, P.ViewChannel), false);
  assert.equal(hasFlag(everyone, P.Administrator), false);
  assert.equal(hasFlag(everyone, P.ManageGuild), false);
  assert.equal(hasFlag(everyone, P.SendMessages), false);

  assert.equal(targetPermissionsForTier('decorative'), 0n);
});

test('synchronizacja ustawia uprawnienia i wygląd, a drugie wywołanie nic nie zmienia', async () => {
  const owner = makeRole({ id: 'owner', name: '👑 Właściciel' });
  const coowner = makeRole({ id: 'ws', name: 'WS_Właściciel' });
  const admin = makeRole({ id: 'admin', name: '🛡️ Administrator', permissions: BigInt(P.Administrator) });
  const moderator = makeRole({ id: 'mod', name: '🛡️ Moderator' });
  const helper = makeRole({ id: 'help', name: '🛟 Pomocnik' });
  const vip = makeRole({ id: 'vip', name: '⭐ VIP' });
  const member = makeRole({ id: 'member', name: '🎮 Gracz' });
  const unverified = makeRole({ id: 'unv', name: 'Niezweryfikowany', hoist: true });
  const decorative = makeRole({ id: 'mc', name: 'Minecraft', permissions: BigInt(P.SendMessages), hoist: true });
  const managed = makeRole({ id: 'bot', name: 'StrefaBot', managed: true, permissions: BigInt(P.Administrator) });
  const unknown = makeRole({ id: 'custom', name: 'Ekipa Eventowa', permissions: BigInt(P.SendMessages) });
  const high = makeRole({ id: 'high', name: 'Admin', editable: false, permissions: 0n });
  const guild = makeGuild({
    roles: [owner, coowner, admin, moderator, helper, vip, member, unverified, decorative, managed, unknown, high],
    features: ['ROLE_ICONS'],
  });

  const first = await syncGuildRolePermissions(guild, { log: () => {} });
  assert.equal(owner.name, '👑・Właściciel');
  assert.equal(owner.color, 0xf1c40f);
  assert.equal(owner.hoist, true);
  assert.equal(owner.unicodeEmoji, '👑');
  assert.equal(permissionBits(owner.permissions), BigInt(P.Administrator));

  assert.equal(coowner.name, '👑・WS_Właściciel');
  assert.equal(coowner.name.includes('WS_Właściciel'), true);
  assert.equal(hasFlag(coowner.permissions, P.ManageRoles), true);
  assert.equal(hasFlag(coowner.permissions, P.Administrator), false);

  assert.equal(admin.name, '🛡️・Admin');
  assert.equal(admin.color, 0xe74c3c);
  assert.equal(hasFlag(admin.permissions, P.Administrator), false);
  assert.equal(hasFlag(admin.permissions, P.ManageChannels), true);
  assert.equal(hasFlag(admin.permissions, P.ManageRoles), false);

  assert.equal(moderator.name, '⚔️・Moderator');
  assert.equal(helper.name, '🧰・Helper');
  assert.equal(vip.name, '💎・VIP');
  assert.equal(member.name, '🎮・Gracz');
  assert.equal(unverified.name, '🔒・Niezweryfikowany');
  assert.equal(unverified.hoist, false);
  assert.equal(permissionBits(unverified.permissions), bits([P.ReadMessageHistory]));
  assert.equal(hasFlag(unverified.permissions, P.ViewChannel), false);
  assert.equal(hasFlag(member.permissions, P.ViewChannel), true);

  assert.equal(decorative.name, 'Minecraft');
  assert.equal(permissionBits(decorative.permissions), 0n);
  assert.equal(decorative.hoist, false);

  assert.equal(permissionBits(guild.roles.everyone.permissions), bits([P.ReadMessageHistory, P.UseApplicationCommands]));
  assert.equal(hasFlag(guild.roles.everyone.permissions, P.ViewChannel), false);
  assert.equal(guild.roles.everyone.name, '@everyone');
  assert.equal(guild.roles.everyone.edits.every(edit => edit.name == null && edit.color == null && edit.hoist == null), true);

  assert.equal(managed.edits.length, 0);
  assert.equal(unknown.edits.length, 0);
  assert.equal(high.edits.length, 0);
  assert.ok(first.updated >= 8);
  assert.ok(first.skipped >= 3);
  assert.ok(first.details.some(item => item.reason === 'nieznany typ'));
  assert.ok(first.details.some(item => item.reason === 'rola zarządzana'));
  assert.ok(first.details.some(item => item.reason === 'rola powyżej bota'));

  const editsBefore = [owner, coowner, admin, member].map(role => role.edits.length);
  const second = await syncGuildRolePermissions(guild, { log: () => {} });
  assert.equal(second.updated, 0);
  assert.deepEqual([owner, coowner, admin, member].map(role => role.edits.length), editsBefore);
});

test('brak ROLE_ICONS nie ustawia unicodeEmoji, a błąd ikony nie przerywa reszty edycji', async () => {
  const plain = makeRole({ id: 'admin-plain', name: 'Admin' });
  const guild = makeGuild({ roles: [plain], features: [] });
  await syncGuildRolePermissions(guild, { log: () => {} });
  assert.equal(plain.unicodeEmoji, null);
  assert.equal(plain.name, '🛡️・Admin');
  assert.equal(plain.edits[0].unicodeEmoji, undefined);

  const fragile = makeRole({ id: 'admin-icon', name: 'Administrator' });
  fragile.edit = async function edit(data) {
    this.edits.push(data);
    if (data.unicodeEmoji) throw new Error('Missing Permissions');
    if (data.permissions != null) this.permissions = { bitfield: BigInt(data.permissions), has: flag => hasFlag(data.permissions, flag) };
    if (data.name) this.name = data.name;
    if (data.color != null) this.color = data.color;
    if (data.hoist != null) this.hoist = data.hoist;
    return this;
  };
  const boosted = makeGuild({ roles: [fragile], features: ['ROLE_ICONS'] });
  const result = await syncGuildRolePermissions(boosted, { log: () => {} });
  assert.equal(fragile.name, '🛡️・Admin');
  assert.equal(result.details.find(item => item.id === 'admin-icon')?.iconSkipped, true);
});

test('brak ManageRoles pomija synchronizację bez wyjątku', async () => {
  const admin = makeRole({ id: 'admin', name: 'Admin' });
  const guild = makeGuild({ roles: [admin], manageRoles: false, administrator: false });
  const logs = [];
  const result = await syncGuildRolePermissions(guild, { log: message => logs.push(message) });
  assert.equal(admin.edits.length, 0);
  assert.ok(result.skipped >= 1);
  assert.match(logs.join('\n'), /🛡️ Uprawnienia ról \[Strefa Gry i Rozrywki\]/);
  assert.match(logs.join('\n'), /Zarządzanie rolami/);
});

test('podgląd nie edytuje ról, a komenda wymaga dostępu administracyjnego', async () => {
  const admin = makeRole({ id: 'admin', name: 'Administrator' });
  const guild = makeGuild({ roles: [admin] });
  const preview = await previewGuildRolePermissions(guild);
  assert.equal(admin.edits.length, 0);
  assert.ok(preview.updated >= 1);

  const payload = rolePermissionCommands[0].toJSON();
  assert.equal(payload.name, 'uprawnienia-rol');
  assert.equal(payload.default_member_permissions ?? null, null);
  assert.equal(payload.dm_permission, false);

  const replies = [];
  const player = {
    guild,
    guildId: guild.id,
    user: { id: 'player' },
    memberPermissions: { has: () => false },
    member: { roles: { cache: new Collection() } },
    options: { getString: () => 'synchronizuj' },
    reply: async value => replies.push(value),
  };
  await handleRolePermissionCommand(player);
  assert.match(replies[0].content, /WS_Właściciel|Zarządzanie serwerem/);
  assert.equal(admin.edits.length, 0);

  const ownerRole = { id: 'ws', name: '👑・WS_Właściciel' };
  const coownerReplies = [];
  const coowner = {
    guild: { ...guild, ownerId: 'owner', roles: { ...guild.roles, cache: new Collection([...guild.roles.cache, [ownerRole.id, ownerRole]]) } },
    guildId: guild.id,
    user: { id: 'coowner' },
    memberPermissions: { has: () => false },
    member: { roles: { cache: new Collection([[ownerRole.id, ownerRole]]) } },
    options: { getString: () => 'podglad' },
    reply: async value => coownerReplies.push(value),
  };
  await handleRolePermissionCommand(coowner);
  assert.equal(Array.isArray(coownerReplies[0].embeds), true);
  assert.equal(admin.edits.length, 0);

  const adminReplies = [];
  const adminUser = {
    guild,
    guildId: guild.id,
    user: { id: 'admin-user' },
    memberPermissions: { has: flag => flag === P.ManageGuild },
    member: { roles: { cache: new Collection() } },
    options: { getString: () => 'synchronizuj' },
    deferred: false,
    reply: async value => adminReplies.push(value),
    deferReply: async () => { adminUser.deferred = true; },
    editReply: async value => adminReplies.push(value),
  };
  await handleRolePermissionCommand(adminUser);
  assert.equal(admin.name, '🛡️・Admin');
  assert.equal(Array.isArray(adminReplies.at(-1).embeds), true);
});

test('classifyRole oznacza @everyone i role managed', () => {
  const guild = makeGuild();
  assert.equal(classifyRole(guild.roles.everyone, guild).tier, 'everyone');
  assert.equal(classifyRole({ id: 'bot', name: 'Bot', managed: true }, guild).tier, 'managed');
});

test('nazwa kanału weryfikacji jest rozpoznawana po złożeniu', () => {
  assert.equal(isVerificationChannelName('✅・weryfikacja'), true);
  assert.equal(isVerificationChannelName('verification'), true);
  assert.equal(isVerificationChannelName('💬・ogólny'), false);
});

test('synchronizacja zostawia #weryfikacja widoczne dla @everyone i niezweryfikowanych, a zwykłych kanałów nie rusza', async () => {
  const unverified = makeRole({ id: 'unv', name: 'Niezweryfikowany' });
  const member = makeRole({ id: 'member', name: '🎮 Gracz' });
  const verify = makeChannel({
    id: 'verify',
    name: '✅・weryfikacja',
    overwrites: [makeOverwrite('guild', { deny: [P.ViewChannel, P.SendMessages] })],
  });
  const general = makeChannel({ id: 'general', name: '💬・ogólny' });
  const staff = makeChannel({
    id: 'staff',
    name: '🛠️・administracja',
    overwrites: [makeOverwrite('guild', { deny: [P.ViewChannel] })],
  });
  const custom = makeChannel({ id: 'custom', name: 'wlasny-kanal' });
  const guild = makeGuild({
    roles: [unverified, member],
    channels: [verify, general, staff, custom],
  });

  const first = await syncGuildRolePermissions(guild, {
    log: () => {},
    verification: { channelId: 'verify' },
  });
  assert.equal(hasFlag(guild.roles.everyone.permissions, P.ViewChannel), false);
  assert.equal(hasFlag(unverified.permissions, P.ViewChannel), false);
  assert.equal(hasFlag(member.permissions, P.ViewChannel), true);
  assert.equal(verificationOverwriteReady(verify.permissionOverwrites.cache.get('guild')), true);
  assert.equal(verificationOverwriteReady(verify.permissionOverwrites.cache.get('unv')), true);
  assert.equal(verify.permissionOverwrites.edits[0].extra.type, OverwriteType.Role);
  assert.equal(general.permissionOverwrites.edits.length, 0);
  assert.equal(staff.permissionOverwrites.edits.length, 0);
  assert.equal(custom.permissionOverwrites.edits.length, 0);
  assert.equal(first.verification.updated, 1);

  const editsBefore = verify.permissionOverwrites.edits.length;
  const second = await syncGuildRolePermissions(guild, {
    log: () => {},
    verification: { channelId: 'verify' },
  });
  assert.equal(second.updated, 0);
  assert.equal(second.verification.updated, 0);
  assert.equal(second.verification.unchanged, 1);
  assert.equal(verify.permissionOverwrites.edits.length, editsBefore);
});

test('kanał weryfikacji jest znajdowany po channelId nawet bez nazwy weryfikacja', async () => {
  const verify = makeChannel({ id: 'gate', name: 'wejscie' });
  const guild = makeGuild({ channels: [verify] });
  const result = await ensureVerificationChannelVisibility(guild, {
    settings: { channelId: 'gate' },
    log: () => {},
  });
  assert.equal(result.updated, 1);
  assert.equal(verificationOverwriteReady(verify.permissionOverwrites.cache.get('guild')), true);
});

test('błąd nadpisań kanału weryfikacji nie przerywa synchronizacji ról', async () => {
  const member = makeRole({ id: 'member', name: 'Członek' });
  const verify = makeChannel({ id: 'verify', name: 'weryfikacja' });
  verify.permissionOverwrites.edit = async () => { throw new Error('Missing Permissions'); };
  const guild = makeGuild({ roles: [member], channels: [verify] });
  const logs = [];
  const result = await syncGuildRolePermissions(guild, { log: message => logs.push(message) });
  assert.equal(member.name, '🎮・Członek');
  assert.equal(result.verification.skipped, 1);
  assert.match(logs.join('\n'), /Kanał weryfikacji/);
});

test('rola weryfikacji 👤｜Gość dostaje uprawnienia członka, inne ozdobne zostają puste', async () => {
  const guest = makeRole({
    id: '1520823731558289729',
    name: '👤｜Gość',
    color: 0x95a5a6,
    hoist: true,
    permissions: 0n,
  });
  const minecraft = makeRole({ id: 'mc', name: 'Minecraft', permissions: BigInt(P.SendMessages), hoist: true });
  const custom = makeRole({ id: 'event', name: 'Własna Ranga Eventowa', permissions: BigInt(P.SendMessages) });
  const guild = makeGuild({ roles: [guest, minecraft, custom] });
  const memberBits = targetPermissionsForTier('member');

  const result = await syncGuildRolePermissions(guild, {
    log: () => {},
    verification: { roleId: guest.id },
  });

  assert.equal(permissionBits(guest.permissions), memberBits);
  assert.equal(hasFlag(guest.permissions, P.ViewChannel), true);
  assert.equal(hasFlag(guest.permissions, P.SendMessages), true);
  assert.equal(hasFlag(guest.permissions, P.ReadMessageHistory), true);
  assert.equal(hasFlag(guest.permissions, P.Connect), true);
  assert.equal(hasFlag(guest.permissions, P.Speak), true);
  assert.equal(guest.name, '👤｜Gość');
  assert.equal(guest.color, 0x95a5a6);
  assert.equal(guest.hoist, true);
  assert.equal(guest.edits.every(edit => edit.name == null && edit.color == null && edit.hoist == null && edit.unicodeEmoji == null), true);

  assert.equal(permissionBits(minecraft.permissions), 0n);
  assert.equal(minecraft.hoist, false);
  assert.equal(custom.edits.length, 0);
  assert.equal(permissionBits(custom.permissions), BigInt(P.SendMessages));
  assert.ok(result.details.some(item => item.id === guest.id && item.tier === 'member'));
});

test('nieznana rola wskazana jako weryfikacja dostaje uprawnienia członka', async () => {
  const custom = makeRole({ id: 'custom-verify', name: 'Wejście Klubu', permissions: 0n, color: 0x3498db });
  const other = makeRole({ id: 'other-custom', name: 'Ekipa Eventowa', permissions: BigInt(P.SendMessages) });
  const guild = makeGuild({ roles: [custom, other] });

  await syncGuildRolePermissions(guild, {
    log: () => {},
    featureStore: { snapshot: () => ({ verification: { roleId: custom.id } }) },
    primaryGuildId: guild.id,
  });

  assert.equal(permissionBits(custom.permissions), targetPermissionsForTier('member'));
  assert.equal(hasFlag(custom.permissions, P.ViewChannel), true);
  assert.equal(custom.name, 'Wejście Klubu');
  assert.equal(custom.color, 0x3498db);
  assert.equal(other.edits.length, 0);
});

test('podgląd roli weryfikacji pokazuje uprawnienia członka bez zmiany wyglądu', async () => {
  const guest = makeRole({ id: 'guest', name: '👤｜Gość', color: 0x111111, hoist: true, permissions: 0n });
  const minecraft = makeRole({ id: 'mc', name: 'Minecraft', permissions: BigInt(P.ViewChannel) });
  const guild = makeGuild({ roles: [guest, minecraft] });

  const preview = await previewGuildRolePermissions(guild, { verification: { roleId: guest.id } });
  const guestPreview = preview.details.find(item => item.id === guest.id);
  const decorativePreview = preview.details.find(item => item.id === minecraft.id);

  assert.equal(guest.edits.length, 0);
  assert.equal(guestPreview?.tier, 'member');
  assert.equal(guestPreview?.status, 'updated');
  assert.match(guestPreview?.permissions ?? '', /ViewChannel/);
  assert.equal(decorativePreview?.tier, 'decorative');
  assert.equal(guest.name, '👤｜Gość');
  assert.equal(guest.color, 0x111111);
  assert.equal(guest.hoist, true);
});

test('rola weryfikacji wyższa niż członek nie jest obniżana', async () => {
  const admin = makeRole({ id: 'admin-verify', name: 'Admin', permissions: 0n });
  const guild = makeGuild({ roles: [admin] });
  await syncGuildRolePermissions(guild, {
    log: () => {},
    verification: { roleId: admin.id },
  });
  assert.equal(admin.name, '🛡️・Admin');
  assert.equal(hasFlag(admin.permissions, P.ManageChannels), true);
  assert.equal(hasFlag(admin.permissions, P.ViewChannel), true);
  assert.notEqual(permissionBits(admin.permissions), targetPermissionsForTier('member'));
});

test('rola weryfikacji powyżej bota zostaje pominięta', async () => {
  const guest = makeRole({
    id: 'guest-high',
    name: '👤｜Gość',
    editable: false,
    permissions: 0n,
  });
  const guild = makeGuild({ roles: [guest] });
  const result = await syncGuildRolePermissions(guild, {
    log: () => {},
    verification: { roleId: guest.id },
  });
  assert.equal(guest.edits.length, 0);
  assert.equal(permissionBits(guest.permissions), 0n);
  assert.ok(result.details.some(item => item.id === guest.id && item.reason === 'rola powyżej bota'));
});
