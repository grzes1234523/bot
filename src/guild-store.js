import { initialState } from './feature-store.js';
import { PermissionFlagsBits } from 'discord.js';

// Starszy serwer zachowuje dokładnie dotychczasowe dane. Nowe serwery dostają
// niezależne ustawienia; dokumenty z własnym guildId pozostają wspólne.
const sharedKeys = new Set(['levels', 'welcome', 'farewell', 'community', 'tickets', 'embeds', 'levelCardBackgrounds', 'translator']);
const localKeys = [...Object.keys(initialState()), 'logging', 'botLogs', 'serverStatistics', 'recruitment', 'botStatusChannelId']
  .filter(key => !sharedKeys.has(key));

export function guildStore(root, guildId, primaryGuildId) {
  if (guildId === primaryGuildId) return root;
  if (!/^\d{17,20}$/.test(guildId)) throw new Error('Nieprawidłowy serwer Discord.');
  function view(state) {
    const defaults = initialState(), local = state.serverModules?.[guildId] ?? {};
    const result = { ...state };
    for (const key of localKeys) {
      if (Object.hasOwn(local, key)) result[key] = local[key];
      else if (Object.hasOwn(defaults, key)) result[key] = defaults[key];
      else delete result[key];
    }
    return result;
  }
  return {
    snapshot: () => structuredClone(view(root.snapshot())),
    refresh: async () => { await root.refresh?.(); return structuredClone(view(root.snapshot())); },
    update: change => root.update(async state => {
      const scoped = view(state);
      const result = await change(scoped);
      state.serverModules ??= {};
      const local = state.serverModules[guildId] ??= {};
      for (const key of localKeys) {
        if (Object.hasOwn(scoped, key)) local[key] = scoped[key];
        else delete local[key];
      }
      for (const key of sharedKeys) if (Object.hasOwn(scoped, key)) state[key] = scoped[key];
      return result;
    }),
  };
}

export function guildConfig(cfg, guildId) {
  if (guildId === cfg.guildId) return cfg;
  return { ...cfg, guildId, staffRoleId: null, logChannelId: null, applicationChannelId: null, acceptedRoleId: null, botStatusChannelId: null };
}

export function isGuildOwner(interaction) {
  const userId = interaction?.user?.id;
  const ownerId = interaction?.guild?.ownerId;
  return Boolean(userId && ownerId && String(userId) === String(ownerId));
}

const PRIVILEGED_ROLE_KEY = 'wswlasciciel';

function foldRoleName(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[łŁ]/g, 'l')
    .toLocaleLowerCase('pl')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

export function isPrivilegedRoleName(name) {
  return foldRoleName(name) === PRIVILEGED_ROLE_KEY;
}

export function isPrivilegedRole(role) {
  if (role == null) return false;
  if (typeof role === 'string') return isPrivilegedRoleName(role);
  return isPrivilegedRoleName(role.name);
}

function iterateRoles(roles) {
  if (!roles) return [];
  if (Array.isArray(roles)) return roles;
  if (roles.cache) return iterateRoles(roles.cache);
  if (typeof roles.values === 'function') return [...roles.values()];
  if (typeof roles[Symbol.iterator] === 'function') {
    return [...roles].map(entry => (Array.isArray(entry) ? (entry[1] ?? entry[0]) : entry));
  }
  return [];
}

function resolveRole(entry, guild) {
  if (entry == null) return null;
  if (typeof entry === 'object') {
    if (entry.name) return entry;
    const id = entry.id != null ? String(entry.id) : '';
    if (!id) return entry;
    return guild?.roles?.cache?.get?.(id) ?? guild?.roles?.resolve?.(id) ?? entry;
  }
  const id = String(entry);
  return guild?.roles?.cache?.get?.(id) ?? guild?.roles?.resolve?.(id) ?? { id };
}

function memberOf(interactionOrMember) {
  if (!interactionOrMember) return null;
  return interactionOrMember.member ?? interactionOrMember;
}

function guildOf(interactionOrMember) {
  const member = memberOf(interactionOrMember);
  return interactionOrMember?.guild ?? member?.guild ?? null;
}

export function hasRoleId(interactionOrMember, roleId) {
  if (roleId == null || roleId === '') return false;
  const id = String(roleId);
  const member = memberOf(interactionOrMember);
  const roles = member?.roles ?? interactionOrMember?.roles;
  if (!roles) return false;
  if (roles.cache?.has?.(id) || roles.cache?.has?.(roleId)) return true;
  if (typeof roles.has === 'function' && (roles.has(id) || roles.has(roleId))) return true;
  if (Array.isArray(roles) && roles.some(role => String(role?.id ?? role) === id)) return true;
  if (typeof roles.includes === 'function' && (roles.includes(id) || roles.includes(roleId))) return true;
  return iterateRoles(roles).some(role => String(role?.id ?? role) === id);
}

export function hasPrivilegedRole(interactionOrMember) {
  if (!interactionOrMember) return false;
  const member = memberOf(interactionOrMember);
  const guild = guildOf(interactionOrMember);
  const roles = member?.roles ?? interactionOrMember.roles;
  return iterateRoles(roles).some(entry => isPrivilegedRole(resolveRole(entry, guild)));
}

export function privilegedRoles(source) {
  const roles = source?.roles?.cache ?? source?.cache ?? source;
  const found = [];
  const seen = new Set();
  for (const role of iterateRoles(roles)) {
    if (!role?.id || seen.has(String(role.id)) || !isPrivilegedRole(role)) continue;
    seen.add(String(role.id));
    found.push(role);
  }
  return found;
}

function permissionHolder(interaction) {
  return interaction?.memberPermissions ?? interaction?.member?.permissions ?? interaction?.permissions ?? null;
}

export function hasAdminAccess(interaction, { staffRoleId } = {}) {
  if (!interaction) return false;
  if (isGuildOwner(interaction)) return true;
  const member = memberOf(interaction);
  const guild = guildOf(interaction);
  const userId = interaction.user?.id ?? member?.id ?? member?.user?.id;
  if (userId && guild?.ownerId && String(userId) === String(guild.ownerId)) return true;
  if (hasPrivilegedRole(interaction)) return true;
  const permissions = permissionHolder(interaction);
  if (permissions?.has?.(PermissionFlagsBits.Administrator) || permissions?.has?.(PermissionFlagsBits.ManageGuild)) return true;
  if (staffRoleId && hasRoleId(interaction, staffRoleId)) return true;
  return false;
}

export function memberHasAdminAccess(member, guild, options = {}) {
  if (!member) return false;
  return hasAdminAccess({
    user: { id: member.id ?? member.user?.id },
    guild: guild ?? member.guild,
    member,
    memberPermissions: member.permissions,
  }, options);
}

export function inviteClientId(interaction, fallback = '') {
  return String(
    interaction?.applicationId
    || interaction?.client?.application?.id
    || interaction?.client?.user?.id
    || fallback
    || '',
  ).trim();
}

export function botInvite(clientId, guildId = '') {
  const query = new URLSearchParams({
    client_id: clientId,
    scope: 'bot applications.commands',
    integration_type: '0',
    permissions: String(PermissionFlagsBits.Administrator),
  });
  if (guildId) query.set('guild_id', guildId);
  return `https://discord.com/oauth2/authorize?${query}`;
}

export function isMissingBotPermissions(error) {
  const code = Number(error?.code ?? error?.rawError?.code);
  if (code === 50013) return true;
  const text = `${error?.message ?? ''} ${error?.rawError?.message ?? ''}`;
  return /missing permissions/i.test(text);
}

export function administratorInviteHint(interaction, clientId = '') {
  const id = inviteClientId(interaction, clientId);
  if (!id) return '';
  const guildId = interaction?.guildId || interaction?.guild?.id || '';
  return ` Właściciel serwera może nadać botowi wszystkie uprawnienia (Administrator): ${botInvite(id, guildId)}`;
}

export function withAdministratorInvite(message, interaction, clientId = '') {
  return `${message}${administratorInviteHint(interaction, clientId)}`;
}

export function commandFailureMessage(error, interaction, clientId, fallback) {
  if (!isMissingBotPermissions(error)) return fallback;
  return `Botowi brakuje uprawnień Discord.${administratorInviteHint(interaction, clientId)}`;
}
