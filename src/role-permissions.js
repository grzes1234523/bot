import { ChannelType, EmbedBuilder, MessageFlags, OverwriteType, PermissionFlagsBits as P, SlashCommandBuilder } from 'discord.js';
import { hasAdminAccess, isPrivilegedRoleName } from './guild-store.js';
import { serverPresets } from './server-presets.js';

const NAME_SEPARATOR = '・';

export function foldRoleName(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[łŁ]/g, 'l')
    .toLocaleLowerCase('pl')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function bitsOf(flags) {
  return flags.reduce((bits, flag) => bits | BigInt(flag), 0n);
}

const MEMBER_FLAGS = [
  P.ViewChannel, P.SendMessages, P.SendMessagesInThreads, P.ReadMessageHistory, P.AddReactions,
  P.EmbedLinks, P.AttachFiles, P.UseExternalEmojis, P.ChangeNickname, P.CreateInstantInvite,
  P.Connect, P.Speak, P.Stream, P.UseVAD, P.UseApplicationCommands,
];

const TIER_PERMISSIONS = {
  owner: bitsOf([P.Administrator]),
  coowner: bitsOf([
    P.ManageGuild, P.ManageChannels, P.ManageRoles, P.ManageMessages, P.ManageThreads,
    P.ManageNicknames, P.ManageWebhooks, P.ManageGuildExpressions, P.KickMembers, P.BanMembers,
    P.ModerateMembers, P.MuteMembers, P.DeafenMembers, P.MoveMembers, P.ViewAuditLog,
    P.MentionEveryone, P.CreateInstantInvite, P.SendMessages, P.SendMessagesInThreads,
    P.CreatePublicThreads, P.CreatePrivateThreads, P.EmbedLinks, P.AttachFiles, P.AddReactions,
    P.UseExternalEmojis, P.UseExternalStickers, P.ReadMessageHistory, P.Connect, P.Speak, P.Stream,
    P.UseVAD, P.PrioritySpeaker, P.ViewChannel, P.UseApplicationCommands,
  ]),
  admin: bitsOf([
    P.ManageChannels, P.ManageMessages, P.ManageThreads, P.ManageNicknames, P.KickMembers,
    P.BanMembers, P.ModerateMembers, P.MuteMembers, P.DeafenMembers, P.MoveMembers, P.ViewAuditLog,
    P.CreateInstantInvite, P.SendMessages, P.SendMessagesInThreads, P.CreatePublicThreads,
    P.CreatePrivateThreads, P.EmbedLinks, P.AttachFiles, P.AddReactions, P.UseExternalEmojis,
    P.UseExternalStickers, P.ReadMessageHistory, P.Connect, P.Speak, P.Stream, P.UseVAD,
    P.ViewChannel, P.UseApplicationCommands,
  ]),
  moderator: bitsOf([
    P.ModerateMembers, P.KickMembers, P.ManageMessages, P.ManageThreads, P.ManageNicknames,
    P.MuteMembers, P.MoveMembers, P.ViewAuditLog, P.CreateInstantInvite, P.SendMessages,
    P.SendMessagesInThreads, P.CreatePublicThreads, P.EmbedLinks, P.AttachFiles, P.AddReactions,
    P.UseExternalEmojis, P.ReadMessageHistory, P.Connect, P.Speak, P.Stream, P.UseVAD,
    P.ViewChannel, P.UseApplicationCommands,
  ]),
  helper: bitsOf([
    P.ModerateMembers, P.ManageMessages, P.ManageNicknames, P.MoveMembers, P.CreateInstantInvite,
    P.SendMessages, P.SendMessagesInThreads, P.CreatePublicThreads, P.EmbedLinks, P.AttachFiles,
    P.AddReactions, P.UseExternalEmojis, P.ReadMessageHistory, P.Connect, P.Speak, P.Stream,
    P.UseVAD, P.ViewChannel, P.UseApplicationCommands,
  ]),
  vip: bitsOf([
    ...MEMBER_FLAGS, P.UseExternalStickers, P.CreatePublicThreads, P.SendVoiceMessages,
  ]),
  member: bitsOf(MEMBER_FLAGS),
  unverified: bitsOf([P.ReadMessageHistory]),
  everyone: bitsOf([P.ReadMessageHistory, P.UseApplicationCommands]),
  decorative: 0n,
};

const TIER_STYLE = {
  owner: { name: `👑${NAME_SEPARATOR}Właściciel`, color: 0xf1c40f, hoist: true, emoji: '👑' },
  coowner: { name: `👑${NAME_SEPARATOR}WS_Właściciel`, color: 0xf39c12, hoist: true, emoji: '👑' },
  admin: { name: `🛡️${NAME_SEPARATOR}Admin`, color: 0xe74c3c, hoist: true, emoji: '🛡️' },
  moderator: { name: `⚔️${NAME_SEPARATOR}Moderator`, color: 0x9b59b6, hoist: true, emoji: '⚔️' },
  helper: { name: `🧰${NAME_SEPARATOR}Helper`, color: 0x1abc9c, hoist: true, emoji: '🧰' },
  vip: { name: `💎${NAME_SEPARATOR}VIP`, color: 0xe91e63, hoist: true, emoji: '💎' },
  booster: { name: `🚀${NAME_SEPARATOR}Booster`, color: 0xf47fff, hoist: true, emoji: '🚀' },
  sponsor: { name: `💖${NAME_SEPARATOR}Sponsor`, color: 0xe91e63, hoist: true, emoji: '💖' },
  friend: { name: `🤝${NAME_SEPARATOR}Przyjaciel`, color: 0xe91e63, hoist: true, emoji: '🤝' },
  member: { name: `🎮${NAME_SEPARATOR}Członek`, color: 0x2ecc71, hoist: true, emoji: '🎮' },
  unverified: { name: `🔒${NAME_SEPARATOR}Niezweryfikowany`, color: 0x95a5a6, hoist: false, emoji: '🔒' },
  decorative: { hoist: false },
};

const STAFF_TIERS = new Set(['owner', 'coowner', 'admin', 'moderator', 'helper']);
const POLISH_TIERS = new Set([
  'owner', 'coowner', 'admin', 'moderator', 'helper', 'vip', 'booster', 'sponsor', 'friend',
  'member', 'unverified',
]);

const CORE_PRESET_KEYS = new Set([
  'wlasciciel', 'administrator', 'moderator', 'gracz', 'bot', 'vip', 'pomocnik', 'gosc', 'rekrutacyjny',
]);

function collectDecorativeKeys() {
  const keys = new Set(['bot', 'gosc', 'rekrutacyjny']);
  for (const preset of Object.values(serverPresets)) {
    for (const name of preset.roles ?? []) {
      const key = foldRoleName(name);
      if (!key || CORE_PRESET_KEYS.has(key)) continue;
      if (classifyFoldedName(key).tier !== 'unknown') continue;
      keys.add(key);
    }
  }
  return keys;
}

function classifyFoldedName(key) {
  if (!key) return { tier: 'unknown' };
  if (isPrivilegedRoleName(key) || key === 'wswlasciciel' || key.includes('wswlasciciel')) {
    return { tier: 'coowner' };
  }
  if (key.includes('niezweryfik') || key.includes('unverified') || key.includes('oczekujac')) {
    return { tier: 'unverified' };
  }
  if (key === 'owner' || key.includes('wlasciciel')) return { tier: 'owner' };
  if (key === 'admin' || key.includes('administrator')) return { tier: 'admin' };
  if (key === 'mod' || key.includes('moderator')) return { tier: 'moderator' };
  if (key === 'helper' || key === 'support' || key.includes('pomocnik')) return { tier: 'helper' };
  if (key === 'booster') return { tier: 'booster' };
  if (key === 'sponsor') return { tier: 'sponsor' };
  if (key === 'przyjaciel') return { tier: 'friend' };
  if (key === 'vip') return { tier: 'vip' };
  if (key === 'gracz') return { tier: 'member', memberName: 'Gracz' };
  if (key === 'zweryfikowany' || key === 'zweryfikowana' || key === 'verified') {
    return { tier: 'member', memberName: 'Zweryfikowany' };
  }
  if (key === 'uzytkownik') return { tier: 'member', memberName: 'Użytkownik' };
  if (key === 'member' || key === 'czlonek') return { tier: 'member', memberName: 'Członek' };
  return { tier: 'unknown' };
}

const DECORATIVE_KEYS = collectDecorativeKeys();

export function classifyRoleName(name) {
  const key = foldRoleName(name);
  const classified = classifyFoldedName(key);
  if (classified.tier !== 'unknown') return classified;
  if (DECORATIVE_KEYS.has(key) || /^(poziom|level)\d+$/.test(key) || key.startsWith('ping') || key.endsWith('ping')) {
    return { tier: 'decorative' };
  }
  return { tier: 'unknown' };
}

export function classifyRole(role, guild) {
  if (!role) return { tier: 'unknown' };
  const everyoneId = guild?.roles?.everyone?.id ?? guild?.id ?? null;
  if (everyoneId != null && (String(role.id) === String(everyoneId) || String(role.id) === String(guild?.id))) {
    return { tier: 'everyone' };
  }
  if (role.managed) return { tier: 'managed' };
  return classifyRoleName(role.name);
}

export function isStaffAccessRole(role) {
  if (!role || role.managed) return false;
  return STAFF_TIERS.has(classifyRoleName(role.name).tier);
}

function iterateRoles(roles) {
  if (!roles) return [];
  if (Array.isArray(roles)) return roles;
  if (typeof roles.values === 'function') return [...roles.values()];
  if (typeof roles[Symbol.iterator] === 'function') {
    return [...roles].map(entry => (Array.isArray(entry) ? (entry[1] ?? entry[0]) : entry));
  }
  return [];
}

export function staffAccessRoles(source) {
  const roles = source?.roles?.cache ?? source?.cache ?? source?.roles ?? source;
  const found = [];
  const seen = new Set();
  for (const role of iterateRoles(roles)) {
    if (!role?.id || seen.has(String(role.id)) || !isStaffAccessRole(role)) continue;
    seen.add(String(role.id));
    found.push(role);
  }
  return found;
}

export function ticketAccessRoles(guild) {
  const found = [];
  const seen = new Set();
  for (const role of [...staffAccessRoles(guild), ...iterateRoles(guild?.roles?.cache ?? guild?.roles)]) {
    if (!role?.id || seen.has(String(role.id))) continue;
    if (!isStaffAccessRole(role) && !isPrivilegedRoleName(role.name)) continue;
    seen.add(String(role.id));
    found.push(role);
  }
  return found;
}

export function rolesShareIdentity(left, right) {
  const a = classifyRoleName(left);
  const b = classifyRoleName(right);
  if (a.tier !== 'unknown' && a.tier === b.tier) {
    if (a.tier === 'member') return foldRoleName(left) === foldRoleName(right) || a.memberName === b.memberName;
    if (a.tier === 'decorative') return foldRoleName(left) === foldRoleName(right);
    return true;
  }
  return foldRoleName(left) === foldRoleName(right);
}

export function permissionBits(value) {
  if (value == null) return 0n;
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return BigInt(value);
  if (typeof value.bitfield === 'bigint') return value.bitfield;
  if (typeof value.bitfield === 'number' || typeof value.bitfield === 'string') return BigInt(value.bitfield);
  if (Array.isArray(value)) return bitsOf(value);
  if (typeof value.has === 'function' && value.bitfield != null) return BigInt(value.bitfield);
  return 0n;
}

export function targetPermissionsForTier(tier, currentBits = 0n) {
  if (tier === 'coowner') {
    const base = TIER_PERMISSIONS.coowner;
    return (currentBits & BigInt(P.Administrator)) ? (base | BigInt(P.Administrator)) : base;
  }
  return TIER_PERMISSIONS[tier] ?? null;
}

function aestheticFor(classified) {
  if (classified.tier === 'member') {
    const label = classified.memberName || 'Członek';
    return { name: `🎮${NAME_SEPARATOR}${label}`, color: 0x2ecc71, hoist: true, emoji: '🎮' };
  }
  if (classified.tier === 'vip' || classified.tier === 'booster' || classified.tier === 'sponsor' || classified.tier === 'friend') {
    return TIER_STYLE[classified.tier];
  }
  return TIER_STYLE[classified.tier] ?? null;
}

function permissionTier(classified) {
  if (classified.tier === 'booster' || classified.tier === 'sponsor' || classified.tier === 'friend') return 'vip';
  return classified.tier;
}

const MEMBER_OR_ABOVE_TIERS = new Set([
  'owner', 'coowner', 'admin', 'moderator', 'helper', 'vip', 'booster', 'sponsor', 'friend', 'member',
]);

function resolveVerificationSettings({ verification, featureStore, guildId, primaryGuildId } = {}) {
  return verification ?? verificationSettingsForGuild(featureStore, guildId, primaryGuildId);
}

function classifiedForSync(role, guild, verificationRoleId) {
  const classified = classifyRole(role, guild);
  if (verificationRoleId == null || role?.id == null) return classified;
  if (String(role.id) !== String(verificationRoleId)) return classified;
  if (classified.tier === 'managed' || classified.tier === 'everyone') return classified;
  if (MEMBER_OR_ABOVE_TIERS.has(classified.tier)) return classified;
  return { ...classified, tier: 'member', verificationRole: true };
}

function guildHasRoleIcons(guild) {
  const features = guild?.features;
  if (Array.isArray(features)) return features.includes('ROLE_ICONS');
  if (typeof features?.includes === 'function') return features.includes('ROLE_ICONS');
  return false;
}

function grantableBits(botMember, wanted) {
  const permissions = botMember?.permissions;
  if (permissions?.has?.(P.Administrator)) return wanted;
  const available = permissionBits(permissions);
  if (!available) return wanted;
  let next = wanted & available;
  if ((wanted & BigInt(P.Administrator)) && !permissions?.has?.(P.Administrator)) {
    next &= ~BigInt(P.Administrator);
  }
  return next;
}

function roleEditable(role) {
  if (role?.editable === false) return false;
  return true;
}

async function loadRoles(guild) {
  if (typeof guild?.roles?.fetch === 'function') {
    const fetched = await guild.roles.fetch().catch(() => null);
    if (fetched) return fetched;
  }
  return guild?.roles?.cache ?? null;
}

function currentUnicodeEmoji(role) {
  return role?.unicodeEmoji ?? role?.unicode_emoji ?? null;
}

function buildEditPayload(role, classified, guild, targetBits) {
  const payload = {};
  if (permissionBits(role.permissions) !== targetBits) payload.permissions = targetBits;
  if (classified.verificationRole) return payload;
  if (classified.tier === 'everyone' || classified.tier === 'decorative') {
    if (classified.tier === 'decorative' && role.hoist) payload.hoist = false;
    return payload;
  }
  const style = aestheticFor(classified);
  if (!style) return payload;
  if (style.name && role.name !== style.name) payload.name = style.name;
  if (style.color != null && Number(role.color ?? 0) !== style.color) payload.color = style.color;
  if (typeof style.hoist === 'boolean' && Boolean(role.hoist) !== style.hoist) payload.hoist = style.hoist;
  if (guildHasRoleIcons(guild) && style.emoji && currentUnicodeEmoji(role) !== style.emoji) {
    payload.unicodeEmoji = style.emoji;
  }
  return payload;
}

async function applyRoleEdit(role, payload, reason) {
  if (!payload || !Object.keys(payload).length) return { changed: false };
  const attempt = async data => {
    if (typeof role.edit === 'function') return role.edit(data, reason);
    if (data.permissions != null && typeof role.setPermissions === 'function' && Object.keys(data).length === 1) {
      return role.setPermissions(data.permissions, reason);
    }
    throw new Error('Rola nie obsługuje edycji.');
  };
  try {
    await attempt(payload);
    return { changed: true };
  } catch (error) {
    if (payload.unicodeEmoji) {
      const retry = { ...payload };
      delete retry.unicodeEmoji;
      if (!Object.keys(retry).length) return { changed: false, iconSkipped: true };
      await attempt(retry);
      return { changed: true, iconSkipped: true };
    }
    throw error;
  }
}

export function formatRolePermissionLog(guild, result) {
  const name = guild?.name || guild?.id || 'serwer';
  return `🛡️ Uprawnienia ról [${name}]: zaktualizowano=${result.updated}, bez zmian=${result.unchanged}, pominięto=${result.skipped}`;
}

const VERIFICATION_CHANNEL_ALLOW = {
  ViewChannel: true,
  ReadMessageHistory: true,
  SendMessages: false,
};

export function isVerificationChannelName(name) {
  const key = foldRoleName(name);
  return key.includes('weryfikacj') || key.includes('verification');
}

function overwriteFlag(overwrite, flag) {
  const bit = BigInt(flag);
  if (permissionBits(overwrite?.allow) & bit) return true;
  if (permissionBits(overwrite?.deny) & bit) return false;
  return null;
}

export function verificationOverwriteReady(overwrite) {
  return overwriteFlag(overwrite, P.ViewChannel) === true
    && overwriteFlag(overwrite, P.ReadMessageHistory) === true
    && overwriteFlag(overwrite, P.SendMessages) === false;
}

function iterateChannels(channels) {
  if (!channels) return [];
  if (Array.isArray(channels)) return channels;
  if (typeof channels.values === 'function') return [...channels.values()];
  if (typeof channels[Symbol.iterator] === 'function') {
    return [...channels].map(entry => (Array.isArray(entry) ? (entry[1] ?? entry[0]) : entry));
  }
  return [];
}

async function loadChannels(guild) {
  if (typeof guild?.channels?.fetch === 'function') {
    const fetched = await guild.channels.fetch().catch(() => null);
    if (fetched) return fetched;
  }
  return guild?.channels?.cache ?? null;
}

function channelById(channels, channelId) {
  if (channelId == null || channelId === '') return null;
  if (typeof channels?.get === 'function') {
    return channels.get(channelId) ?? channels.get(String(channelId)) ?? null;
  }
  return iterateChannels(channels).find(channel => String(channel?.id) === String(channelId)) ?? null;
}

function isReadableVerificationChannel(channel) {
  if (!channel) return false;
  if (channel.type == null) return true;
  return [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type);
}

export function verificationSettingsForGuild(featureStore, guildId, primaryGuildId) {
  if (!featureStore?.snapshot) return {};
  try {
    const state = featureStore.snapshot() ?? {};
    if (!primaryGuildId || String(guildId) === String(primaryGuildId)) return state.verification ?? {};
    return state.serverModules?.[guildId]?.verification ?? state.serverModules?.[String(guildId)]?.verification ?? {};
  } catch {
    return {};
  }
}

export function findVerificationChannels(guild, channels, settings = {}, extraChannels = []) {
  const found = [];
  const seen = new Set();
  const add = channel => {
    if (!isReadableVerificationChannel(channel) || !channel?.id || seen.has(String(channel.id))) return;
    seen.add(String(channel.id));
    found.push(channel);
  };
  for (const channel of extraChannels) add(channel);
  const configuredId = settings?.channelId ?? settings?.verifyChannelId ?? null;
  add(channelById(channels, configuredId));
  for (const channel of iterateChannels(channels)) {
    if (isVerificationChannelName(channel?.name)) add(channel);
  }
  return found;
}

function overwriteFor(channel, roleId) {
  const cache = channel?.permissionOverwrites?.cache;
  if (!cache || roleId == null) return null;
  if (typeof cache.get === 'function') return cache.get(roleId) ?? cache.get(String(roleId)) ?? null;
  return iterateChannels(cache).find(item => String(item?.id) === String(roleId)) ?? null;
}

async function ensureRoleChannelOverwrite(channel, roleId, reason) {
  if (!channel?.permissionOverwrites?.edit || roleId == null) return false;
  if (verificationOverwriteReady(overwriteFor(channel, roleId))) return false;
  await channel.permissionOverwrites.edit(roleId, VERIFICATION_CHANNEL_ALLOW, {
    type: OverwriteType.Role,
    reason,
  });
  return true;
}

export async function ensureVerificationChannelVisibility(guild, {
  settings = {},
  extraChannels = [],
  log = console.log,
  reason = 'Widoczność kanału weryfikacji StrefaBot',
} = {}) {
  const result = { updated: 0, unchanged: 0, skipped: 0, channels: [] };
  if (!guild) {
    result.skipped += 1;
    return result;
  }
  try {
    const channels = await loadChannels(guild);
    const targets = findVerificationChannels(guild, channels, settings, extraChannels);
    if (!targets.length) return result;

    const roles = iterateRoles(await loadRoles(guild));
    const everyoneId = guild.roles?.everyone?.id ?? guild.id;
    const unverifiedIds = roles
      .filter(role => classifyRole(role, guild).tier === 'unverified')
      .map(role => role.id);

    for (const channel of targets) {
      const label = channel.name || channel.id;
      try {
        let changed = false;
        if (await ensureRoleChannelOverwrite(channel, everyoneId, reason)) changed = true;
        for (const roleId of unverifiedIds) {
          if (await ensureRoleChannelOverwrite(channel, roleId, reason)) changed = true;
        }
        if (changed) {
          result.updated += 1;
          result.channels.push({ id: channel.id, name: label, status: 'updated' });
        } else {
          result.unchanged += 1;
          result.channels.push({ id: channel.id, name: label, status: 'unchanged' });
        }
      } catch (error) {
        result.skipped += 1;
        result.channels.push({ id: channel.id, name: label, status: 'skipped', reason: error?.message || 'błąd nadpisań' });
        log(`🛡️ Kanał weryfikacji [${guild.name || guild.id}] #${label}: pominięto — ${error?.message || error}`);
      }
    }
  } catch (error) {
    result.skipped += 1;
    log(`🛡️ Kanał weryfikacji [${guild?.name || guild?.id || 'serwer'}]: pominięto — ${error?.message || error}`);
  }
  return result;
}

export async function syncGuildRolePermissions(guild, {
  log = console.log,
  reason = 'Automatyczna synchronizacja uprawnień ról StrefaBot',
  featureStore,
  primaryGuildId,
  verification,
} = {}) {
  const result = {
    updated: 0,
    unchanged: 0,
    skipped: 0,
    details: [],
  };
  if (!guild) {
    result.skipped += 1;
    result.details.push({ name: 'brak serwera', status: 'skipped', reason: 'brak serwera' });
    return result;
  }

  let botMember = guild.members?.me ?? null;
  if (!botMember && typeof guild.members?.fetchMe === 'function') {
    botMember = await guild.members.fetchMe().catch(() => null);
  }
  const canManage = Boolean(
    botMember?.permissions?.has?.(P.Administrator) || botMember?.permissions?.has?.(P.ManageRoles),
  );
  if (!canManage) {
    const roles = iterateRoles(await loadRoles(guild));
    result.skipped = Math.max(roles.length, 1);
    result.details.push({ name: guild.name, status: 'skipped', reason: 'bot nie ma Zarządzanie rolami' });
    log(`${formatRolePermissionLog(guild, result)} — bot nie ma uprawnienia Zarządzanie rolami`);
    return result;
  }

  const settings = resolveVerificationSettings({
    verification,
    featureStore,
    guildId: guild.id,
    primaryGuildId,
  });
  const verificationRoleId = settings?.roleId ?? null;

  const roles = iterateRoles(await loadRoles(guild));
  for (const role of roles) {
    const classified = classifiedForSync(role, guild, verificationRoleId);
    const label = role?.name || role?.id || 'rola';
    if (classified.tier === 'managed') {
      result.skipped += 1;
      result.details.push({ id: role.id, name: label, tier: 'managed', status: 'skipped', reason: 'rola zarządzana' });
      continue;
    }
    if (classified.tier === 'unknown') {
      result.skipped += 1;
      result.details.push({ id: role.id, name: label, tier: 'unknown', status: 'skipped', reason: 'nieznany typ' });
      continue;
    }
    if (classified.tier !== 'everyone' && !roleEditable(role)) {
      result.skipped += 1;
      result.details.push({ id: role.id, name: label, tier: classified.tier, status: 'skipped', reason: 'rola powyżej bota' });
      continue;
    }
    if (classified.tier === 'everyone' && role.editable === false && !canManage) {
      result.skipped += 1;
      result.details.push({ id: role.id, name: label, tier: 'everyone', status: 'skipped', reason: 'rola powyżej bota' });
      continue;
    }

    const currentBits = permissionBits(role.permissions);
    const wanted = targetPermissionsForTier(permissionTier(classified), currentBits);
    if (wanted == null) {
      result.skipped += 1;
      result.details.push({ id: role.id, name: label, tier: classified.tier, status: 'skipped', reason: 'nieznany typ' });
      continue;
    }
    const targetBits = grantableBits(botMember, wanted);
    const payload = buildEditPayload(role, classified, guild, targetBits);
    if (!Object.keys(payload).length) {
      result.unchanged += 1;
      result.details.push({ id: role.id, name: label, tier: classified.tier, status: 'unchanged' });
      continue;
    }
    try {
      const applied = await applyRoleEdit(role, payload, reason);
      if (applied.changed) {
        result.updated += 1;
        result.details.push({
          id: role.id,
          name: payload.name ?? label,
          tier: classified.tier,
          status: 'updated',
          iconSkipped: applied.iconSkipped === true,
        });
      } else {
        result.unchanged += 1;
        result.details.push({ id: role.id, name: label, tier: classified.tier, status: 'unchanged' });
      }
    } catch (error) {
      result.skipped += 1;
      result.details.push({
        id: role.id,
        name: label,
        tier: classified.tier,
        status: 'skipped',
        reason: error?.message || 'błąd edycji',
      });
    }
  }

  result.verification = await ensureVerificationChannelVisibility(guild, {
    settings,
    log,
    reason: 'Widoczność kanału weryfikacji po synchronizacji uprawnień ról',
  });

  log(formatRolePermissionLog(guild, result));
  return result;
}

export async function syncClientRolePermissions(client, { log = console.log, reportFailure, featureStore, primaryGuildId } = {}) {
  const guilds = [...(client?.guilds?.cache?.values?.() ?? [])];
  const results = [];
  for (const guild of guilds) {
    try {
      results.push(await syncGuildRolePermissions(guild, { log, featureStore, primaryGuildId }));
    } catch (error) {
      log(`🛡️ Uprawnienia ról [${guild?.name || guild?.id || 'serwer'}]: pominięto=1 — ${error?.message || error}`);
      reportFailure?.(`Uprawnienia ról na ${guild?.name || 'serwerze'}`, error);
    }
  }
  return results;
}

const TIER_LABELS = {
  owner: 'Właściciel',
  coowner: 'WS_Właściciel',
  admin: 'Admin',
  moderator: 'Moderator',
  helper: 'Helper',
  vip: 'VIP',
  booster: 'Booster',
  sponsor: 'Sponsor',
  friend: 'Przyjaciel',
  member: 'Członek',
  unverified: 'Niezweryfikowany',
  everyone: '@everyone',
  decorative: 'ozdobna',
  managed: 'zarządzana',
  unknown: 'nieznany typ',
};

function summarizePermissions(bits) {
  if (bits === BigInt(P.Administrator) || (bits & BigInt(P.Administrator))) return 'Administrator';
  if (!bits) return 'brak';
  const names = [];
  for (const [name, flag] of Object.entries(P)) {
    if (typeof flag !== 'bigint' && typeof flag !== 'number') continue;
    if (bits & BigInt(flag)) names.push(name);
  }
  return names.slice(0, 8).join(', ') + (names.length > 8 ? ` +${names.length - 8}` : '');
}

export function buildRolePermissionEmbed(guild, result) {
  const lines = (result?.details ?? []).slice(0, 40).map(item => {
    const tier = TIER_LABELS[item.tier] || item.tier || 'rola';
    const status = item.status === 'updated' ? 'zaktualizowano' : item.status === 'unchanged' ? 'bez zmian' : `pominięto (${item.reason || 'pominięto'})`;
    return `• **${item.name}** — ${tier}: ${status}`;
  });
  return new EmbedBuilder()
    .setColor(0x9b59b6)
    .setTitle('🛡️ Uprawnienia i wygląd ról')
    .setDescription([
      `Serwer: **${guild?.name || 'Discord'}**`,
      formatRolePermissionLog(guild, result ?? { updated: 0, unchanged: 0, skipped: 0 }),
      '',
      lines.join('\n') || 'Brak ról do pokazania.',
    ].join('\n').slice(0, 3900))
    .setFooter({ text: 'Role zarządzane i nieznane zostają bez zmian. Nic nie jest usuwane.' });
}

export async function previewGuildRolePermissions(guild, {
  featureStore,
  primaryGuildId,
  verification,
} = {}) {
  const result = { updated: 0, unchanged: 0, skipped: 0, details: [] };
  const settings = resolveVerificationSettings({
    verification,
    featureStore,
    guildId: guild?.id,
    primaryGuildId,
  });
  const verificationRoleId = settings?.roleId ?? null;
  const roles = iterateRoles(await loadRoles(guild));
  for (const role of roles) {
    const classified = classifiedForSync(role, guild, verificationRoleId);
    const label = role?.name || role?.id || 'rola';
    if (classified.tier === 'managed') {
      result.skipped += 1;
      result.details.push({ id: role.id, name: label, tier: 'managed', status: 'skipped', reason: 'rola zarządzana' });
      continue;
    }
    if (classified.tier === 'unknown') {
      result.skipped += 1;
      result.details.push({ id: role.id, name: label, tier: 'unknown', status: 'skipped', reason: 'nieznany typ' });
      continue;
    }
    const currentBits = permissionBits(role.permissions);
    const wanted = targetPermissionsForTier(permissionTier(classified), currentBits);
    const style = classified.verificationRole
      ? null
      : (classified.tier === 'everyone' || classified.tier === 'decorative' ? TIER_STYLE[classified.tier] : aestheticFor(classified));
    const needsPermission = wanted != null && currentBits !== wanted;
    const needsLook = !classified.verificationRole && POLISH_TIERS.has(classified.tier) && style && (
      (style.name && role.name !== style.name)
      || (style.color != null && Number(role.color ?? 0) !== style.color)
      || (typeof style.hoist === 'boolean' && Boolean(role.hoist) !== style.hoist)
    );
    const needsDecorativeHoist = !classified.verificationRole && classified.tier === 'decorative' && role.hoist;
    if (needsPermission || needsLook || needsDecorativeHoist) {
      result.updated += 1;
      result.details.push({
        id: role.id,
        name: label,
        tier: classified.tier,
        status: 'updated',
        permissions: summarizePermissions(wanted ?? 0n),
      });
    } else {
      result.unchanged += 1;
      result.details.push({
        id: role.id,
        name: label,
        tier: classified.tier,
        status: 'unchanged',
        permissions: summarizePermissions(currentBits),
      });
    }
  }
  return result;
}

export const rolePermissionCommands = [
  new SlashCommandBuilder()
    .setName('uprawnienia-rol')
    .setDescription('Pokazuje albo ustawia uprawnienia, nazwy, kolory i ikony ról serwera.')
    .setDMPermission(false)
    .addStringOption(option => option
      .setName('akcja')
      .setDescription('Podgląd bez zmian albo synchronizacja ról')
      .addChoices(
        { name: 'Podgląd', value: 'podglad' },
        { name: 'Synchronizuj', value: 'synchronizuj' },
      )),
];

export async function handleRolePermissionCommand(interaction, { featureStore, primaryGuildId } = {}) {
  const reply = payload => interaction.reply({ ...payload, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (!interaction.guild) return reply({ content: 'Użyj tej komendy na serwerze Discord.' });
  if (!hasAdminAccess(interaction)) {
    return reply({ content: '⛔ Ta komenda wymaga uprawnienia Zarządzanie serwerem, Administrator albo roli WS_Właściciel.' });
  }
  const action = interaction.options?.getString?.('akcja') || 'podglad';
  if (action === 'synchronizuj') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await syncGuildRolePermissions(interaction.guild, {
      reason: `Synchronizacja uprawnień ról przez ${interaction.user?.id || 'administrację'}`,
      featureStore,
      primaryGuildId,
    });
    return interaction.editReply({ embeds: [buildRolePermissionEmbed(interaction.guild, result)], allowedMentions: { parse: [] } });
  }
  const preview = await previewGuildRolePermissions(interaction.guild, { featureStore, primaryGuildId });
  return reply({ embeds: [buildRolePermissionEmbed(interaction.guild, preview)] });
}

export function isRolePermissionCommand(name) {
  return name === 'uprawnienia-rol';
}
