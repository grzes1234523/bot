import { OverwriteType } from 'discord.js';

// discord.js resolves overwrite targets through the role and user caches.
// A raw snowflake — the bot, @everyone, or a role from another guild — throws
// "Supplied parameter is not a cached User or Role" unless `type` is set.
export function roleOverwrite(id, { allow, deny } = {}) {
  return rawOverwrite(id, OverwriteType.Role, allow, deny);
}

export function memberOverwrite(id, { allow, deny } = {}) {
  return rawOverwrite(id, OverwriteType.Member, allow, deny);
}

function rawOverwrite(id, type, allow, deny) {
  const overwrite = { id: String(id), type };
  if (allow !== undefined) overwrite.allow = allow;
  if (deny !== undefined) overwrite.deny = deny;
  return overwrite;
}

export function everyoneRoleId(guild) {
  return guild?.roles?.everyone?.id ?? guild?.id ?? null;
}

export function roleIsOnGuild(guild, roleId, roles = guild?.roles?.cache) {
  if (roleId == null || roleId === '') return false;
  const id = String(roleId);
  if (id === String(guild?.id) || id === String(guild?.roles?.everyone?.id ?? '')) return true;
  if (typeof roles?.has === 'function' && roles.has(id)) return true;
  if (typeof roles?.get === 'function' && roles.get(id)) return true;
  if (typeof guild?.roles?.resolve === 'function' && guild.roles.resolve(id)) return true;
  return false;
}

// Prefer the gateway cache when it already contains @everyone and at least one
// other role. Fetch only when that picture is missing, so startup does not
// spend a roles request on every fully loaded guild.
export async function loadGuildRoles(guild) {
  const cache = guild?.roles?.cache;
  const everyoneId = everyoneRoleId(guild);
  const cacheReady = typeof cache?.has === 'function' && everyoneId != null && cache.has(String(everyoneId)) && cache.size > 1;
  if (!cacheReady && typeof guild?.roles?.fetch === 'function') {
    const fetched = await guild.roles.fetch().catch(() => null);
    if (fetched && typeof fetched.has === 'function') return { roles: fetched, known: true };
  }
  if (typeof cache?.has === 'function') return { roles: cache, known: true };
  return { roles: null, known: false };
}
