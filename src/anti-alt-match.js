import { PermissionFlagsBits } from 'discord.js';
import { hasPrivilegedRole, hasRoleId, isPrivilegedRoleName, memberHasAdminAccess } from './guild-store.js';

export const ANTI_ALT_BAN_REASON = 'Omijanie kary multikontem — permanentny ban';
export const ANTI_ALT_ACTION_MODES = ['alert', 'timeout', 'auto_ban'];
export const ANTI_ALT_DEFAULTS = {
  enabled: true,
  minAccountAgeHours: 72,
  watchWindowHours: 48,
  actionMode: 'alert',
  timeoutMinutes: 60,
  logChannelId: null,
  whitelistUserIds: [],
  whitelistRoleIds: [],
};

export function normalizeIdentity(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[łŁ]/g, 'l')
    .toLocaleLowerCase('pl')
    .replace(/[^a-z0-9]+/g, '');
}

export function levenshtein(left, right) {
  const a = String(left ?? '');
  const b = String(right ?? '');
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let last = i - 1;
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = prev[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + cost);
      last = current;
    }
  }
  return prev[b.length];
}

export function nameSimilarity(left, right) {
  const a = normalizeIdentity(left);
  const b = normalizeIdentity(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const aBase = a.replace(/\d+$/g, '');
  const bBase = b.replace(/\d+$/g, '');
  if (aBase && aBase === bBase && aBase.length >= 4) return 0.95;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen < 3) return 0;
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) return 0.86;
  return Math.max(0, 1 - (levenshtein(a, b) / maxLen));
}

export function identityNames(profile = {}) {
  return [...new Set([profile.username, profile.globalName, profile.displayName, profile.nick]
    .map(value => String(value ?? '').trim())
    .filter(Boolean))];
}

export function bestNameSimilarity(joiner, punished) {
  let best = 0;
  for (const left of identityNames(joiner)) {
    for (const right of identityNames(punished)) best = Math.max(best, nameSimilarity(left, right));
  }
  return best;
}

export function isDefaultAvatar(hash) {
  return hash == null || hash === '' || hash === 'null';
}

export function accountAgeHours(createdAt, now = Date.now()) {
  const created = createdAt instanceof Date ? createdAt.getTime() : Date.parse(createdAt);
  if (!Number.isFinite(created)) return Number.POSITIVE_INFINITY;
  return Math.max(0, (now - created) / 3_600_000);
}

export function isYoungAccount(createdAt, minAccountAgeHours, now = Date.now()) {
  return accountAgeHours(createdAt, now) < Number(minAccountAgeHours);
}

export function isWithinWatchWindow(punishedAt, watchWindowHours, now = Date.now()) {
  const at = punishedAt instanceof Date ? punishedAt.getTime() : Date.parse(punishedAt);
  if (!Number.isFinite(at)) return false;
  return now - at <= Number(watchWindowHours) * 3_600_000 && now >= at;
}

export function normalizeAntiAltSettings(input = {}) {
  const whitelistUserIds = [...new Set((input.whitelistUserIds ?? []).map(String).filter(id => /^\d{17,20}$/.test(id)))].slice(0, 100);
  const whitelistRoleIds = [...new Set((input.whitelistRoleIds ?? []).map(String).filter(id => /^\d{17,20}$/.test(id)))].slice(0, 50);
  const actionMode = ANTI_ALT_ACTION_MODES.includes(input.actionMode) ? input.actionMode : ANTI_ALT_DEFAULTS.actionMode;
  const minAccountAgeHours = clampInt(input.minAccountAgeHours, 1, 24 * 90, ANTI_ALT_DEFAULTS.minAccountAgeHours);
  const watchWindowHours = clampInt(input.watchWindowHours, 1, 24 * 90, ANTI_ALT_DEFAULTS.watchWindowHours);
  const timeoutMinutes = clampInt(input.timeoutMinutes, 1, 40320, ANTI_ALT_DEFAULTS.timeoutMinutes);
  const logChannelId = input.logChannelId && /^\d{17,20}$/.test(String(input.logChannelId)) ? String(input.logChannelId) : null;
  return {
    enabled: input.enabled !== false,
    minAccountAgeHours,
    watchWindowHours,
    actionMode,
    timeoutMinutes,
    logChannelId,
    whitelistUserIds,
    whitelistRoleIds,
  };
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function foldRoleName(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[łŁ]/g, 'l')
    .toLocaleLowerCase('pl')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

export function isOwnerRoleName(name) {
  if (isPrivilegedRoleName(name)) return false;
  const key = foldRoleName(name);
  if (!key || key.includes('wswlasciciel')) return false;
  return key === 'owner' || key === 'wlasciciel' || key.includes('wlasciciel');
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

function memberRoleIds(member) {
  const roles = member?.roles;
  if (!roles) return [];
  if (roles.cache) return [...roles.cache.keys()].map(String);
  if (Array.isArray(roles)) return roles.map(role => String(role?.id ?? role));
  if (typeof roles.values === 'function') return [...roles.values()].map(role => String(role?.id ?? role));
  return [];
}

export function hasOwnerRole(member, guild) {
  if (!member) return false;
  const roles = member?.roles ?? member?.member?.roles;
  return iterateRoles(roles).some(entry => isOwnerRoleName(resolveRole(entry, guild)?.name ?? entry));
}

export function isAntiAltExempt(member, guild, settings = ANTI_ALT_DEFAULTS, { staffRoleId } = {}) {
  if (!member) return true;
  const user = member.user ?? member;
  if (user?.bot || member.bot) return true;
  const userId = String(member.id ?? user?.id ?? '');
  if (!userId) return true;
  if (guild?.ownerId && String(guild.ownerId) === userId) return true;
  if (hasPrivilegedRole({ member, guild })) return true;
  if (hasOwnerRole(member, guild)) return true;
  if (memberHasAdminAccess(member, guild, { staffRoleId })) return true;
  const permissions = member.permissions ?? member.memberPermissions;
  if (permissions?.has?.(PermissionFlagsBits.Administrator) || permissions?.has?.(PermissionFlagsBits.ManageGuild)) return true;
  const normalized = normalizeAntiAltSettings(settings);
  if (normalized.whitelistUserIds.includes(userId)) return true;
  if (normalized.whitelistRoleIds.some(roleId => hasRoleId({ member, guild }, roleId) || memberRoleIds(member).includes(roleId))) return true;
  return false;
}

export function scoreAltMatch({
  joiner,
  punished,
  linked = false,
  now = Date.now(),
  minAccountAgeHours = ANTI_ALT_DEFAULTS.minAccountAgeHours,
  watchWindowHours = ANTI_ALT_DEFAULTS.watchWindowHours,
} = {}) {
  const signals = [];
  let score = 0;
  const young = isYoungAccount(joiner?.createdAt ?? joiner?.accountCreatedAt, minAccountAgeHours, now);
  const recent = isWithinWatchWindow(punished?.punishedAt, watchWindowHours, now);
  const similarity = bestNameSimilarity(joiner, punished);
  const avatarMatch = !isDefaultAvatar(joiner?.avatarHash) && joiner?.avatarHash && joiner.avatarHash === punished?.avatarHash;
  const inviteMatch = Boolean(joiner?.inviteCode && punished?.inviteCode && joiner.inviteCode === punished.inviteCode);
  const severe = ['ban', 'tempban', 'mute', 'timeout'].includes(punished?.punishmentType);

  if (linked) {
    score += 100;
    signals.push({ code: 'linked_alt', weight: 100, detail: 'Ręcznie powiązane multikonto' });
  }
  if (recent) {
    score += 10;
    signals.push({ code: 'recent_punishment', weight: 10, detail: `Kara ${punished?.punishmentType ?? 'moderacyjna'} w oknie obserwacji` });
  }
  if (young) {
    score += 15;
    signals.push({ code: 'young_account', weight: 15, detail: 'Konto młodsze niż ustawiony próg wieku' });
  }
  if (similarity >= 0.92) {
    score += 40;
    signals.push({ code: 'name_exact', weight: 40, detail: `Bardzo podobna nazwa (${Math.round(similarity * 100)}%)` });
  } else if (similarity >= 0.8) {
    score += 25;
    signals.push({ code: 'name_similar', weight: 25, detail: `Podobna nazwa (${Math.round(similarity * 100)}%)` });
  }
  if (avatarMatch) {
    score += 50;
    signals.push({ code: 'avatar_match', weight: 50, detail: 'Ten sam niestandardowy avatar' });
  }
  if (inviteMatch) {
    score += 30;
    signals.push({ code: 'invite_match', weight: 30, detail: `Ten sam kod zaproszenia (${joiner.inviteCode})` });
  }

  let confidence = 'none';
  if (linked && (recent || punished?.active !== false)) confidence = 'high';
  else if (recent && avatarMatch && (similarity >= 0.8 || young)) confidence = 'high';
  else if (recent && similarity >= 0.92 && young && severe) confidence = 'high';
  else if (recent && inviteMatch && similarity >= 0.8 && young) confidence = 'high';
  else if (recent && score >= 70) confidence = 'high';
  else if (recent && young && !avatarMatch && similarity < 0.8 && !inviteMatch && !linked) confidence = 'medium';
  else if (recent && (similarity >= 0.8 || inviteMatch || young || avatarMatch) && score >= 25) confidence = 'medium';

  return {
    score,
    confidence,
    similarity,
    young,
    recent,
    avatarMatch,
    inviteMatch,
    linked: Boolean(linked),
    signals,
    matchedUserId: punished?.userId ?? null,
    punishmentType: punished?.punishmentType ?? null,
  };
}

export function pickBestMatch(joiner, punishments, links, settings, now = Date.now()) {
  const normalized = normalizeAntiAltSettings(settings);
  const linkedIds = new Set((links ?? []).flatMap(link => {
    if (String(link.userId) === String(joiner.userId)) return [String(link.linkedUserId)];
    if (String(link.linkedUserId) === String(joiner.userId)) return [String(link.userId)];
    return [];
  }));
  let best = null;
  for (const punished of punishments ?? []) {
    if (!punished?.userId || String(punished.userId) === String(joiner.userId)) continue;
    if (punished.active === false) continue;
    const linked = linkedIds.has(String(punished.userId));
    const result = scoreAltMatch({
      joiner,
      punished,
      linked,
      now,
      minAccountAgeHours: normalized.minAccountAgeHours,
      watchWindowHours: normalized.watchWindowHours,
    });
    if (result.confidence === 'none') continue;
    if (!best || rankConfidence(result.confidence) > rankConfidence(best.confidence) || (result.confidence === best.confidence && result.score > best.score)) {
      best = { ...result, punished };
    }
  }
  if (!best && linkedIds.size) {
    const linkedUserId = [...linkedIds][0];
    best = {
      ...scoreAltMatch({
        joiner,
        punished: { userId: linkedUserId, punishmentType: 'ban', punishedAt: new Date(now).toISOString(), active: true },
        linked: true,
        now,
        minAccountAgeHours: normalized.minAccountAgeHours,
        watchWindowHours: normalized.watchWindowHours,
      }),
      punished: { userId: linkedUserId, punishmentType: 'linked' },
    };
  }
  return best;
}

function rankConfidence(value) {
  return value === 'high' ? 2 : value === 'medium' ? 1 : 0;
}

export function decideEnforcement(match, settings) {
  const normalized = normalizeAntiAltSettings(settings);
  if (!match || match.confidence === 'none') return { action: 'none', confidence: 'none' };
  if (match.confidence === 'high') return { action: 'ban', confidence: 'high', reason: ANTI_ALT_BAN_REASON };
  if (normalized.actionMode === 'auto_ban') return { action: 'ban', confidence: 'medium', reason: ANTI_ALT_BAN_REASON };
  if (normalized.actionMode === 'timeout') return { action: 'timeout', confidence: 'medium', minutes: normalized.timeoutMinutes };
  return { action: 'alert', confidence: 'medium' };
}

export function memberProfile(member, extra = {}) {
  const user = member?.user ?? member ?? {};
  return {
    userId: String(member?.id ?? user.id ?? extra.userId ?? ''),
    username: user.username ?? extra.username ?? null,
    globalName: user.globalName ?? extra.globalName ?? null,
    displayName: member?.displayName ?? extra.displayName ?? user.globalName ?? user.username ?? null,
    avatarHash: user.avatar ?? extra.avatarHash ?? null,
    createdAt: user.createdAt ?? (user.createdTimestamp ? new Date(user.createdTimestamp) : extra.createdAt) ?? null,
    inviteCode: extra.inviteCode ?? null,
  };
}
