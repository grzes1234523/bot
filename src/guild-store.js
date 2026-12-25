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
