import { withTimeout } from './async-operation.js';

const MEMBER_FETCH_TIMEOUT_MS = 15_000;
const VISIBLE_ONLINE_STATUSES = new Set(['online', 'idle', 'dnd']);

export function memberPresence(member, guild, memberId = member?.id ?? member?.user?.id) {
  return member?.presence ?? guild?.presences?.cache?.get?.(memberId) ?? null;
}

function isBotAccount(member, guild, memberId, presence) {
  if (member?.user?.bot === true) return true;
  if (presence?.user?.bot === true) return true;
  const cached = memberId != null ? guild?.members?.cache?.get?.(memberId) : null;
  return cached?.user?.bot === true;
}

export function isMemberOnline(member, guild, memberId) {
  const id = memberId ?? member?.id ?? member?.user?.id;
  const presence = memberPresence(member, guild, id);
  if (isBotAccount(member, guild, id, presence)) return false;
  return VISIBLE_ONLINE_STATUSES.has(presence?.status);
}

export function countOnlineHumans(guild) {
  const members = guild?.members?.cache;
  if (members?.size) {
    return members.filter((member, id) => isMemberOnline(member, guild, id)).size;
  }
  const presences = guild?.presences?.cache;
  if (!presences?.size) return 0;
  return presences.filter((presence, id) => isMemberOnline(members?.get?.(id) ?? null, guild, id)).size;
}

// Tylko klient Gateway ma kompletną listę członków i ich statusy.
export function collectServerStatistics(guild, now = Date.now()) {
  const members = guild.members.cache;
  if (!Number.isInteger(guild.memberCount) || guild.memberCount < 1 || members.size !== guild.memberCount) return null;
  const bots = members.filter(member => member.user.bot).size;
  return {
    guildId: guild.id, members: members.size, bots, humans: members.size - bots,
    online: countOnlineHumans(guild),
    updatedAt: new Date(now).toISOString(),
  };
}

// Liczniki Discorda korzystają z najlepszych dostępnych danych, nawet gdy cache nie jest jeszcze pełny.
export function collectLiveServerStatistics(guild, now = Date.now()) {
  const complete = collectServerStatistics(guild, now);
  if (complete) return { ...complete, complete: true, cachedMembers: guild.members.cache.size };
  const cache = guild?.members?.cache;
  if (!cache) return null;
  const members = Number.isInteger(guild.memberCount) && guild.memberCount > 0 ? guild.memberCount : cache.size;
  if (!members) return null;
  const bots = cache.filter(member => member.user?.bot).size;
  return {
    guildId: guild.id,
    members,
    bots,
    humans: Math.max(0, members - bots),
    online: countOnlineHumans(guild),
    complete: false,
    cachedMembers: cache.size,
    updatedAt: new Date(now).toISOString(),
  };
}

export function readServerStatistics(snapshot, guildId, now = Date.now()) {
  if (!snapshot || snapshot.guildId !== guildId) return null;
  const age = now - Date.parse(snapshot.updatedAt);
  if (!Number.isFinite(age) || age < -5000 || age > 120000) return null;
  if (!['members', 'bots', 'humans', 'online'].every(key => Number.isInteger(snapshot[key]) && snapshot[key] >= 0)) return null;
  if (snapshot.members !== snapshot.bots + snapshot.humans || snapshot.online > snapshot.humans) return null;
  return snapshot;
}

function rateLimitSeconds(error) {
  return Number(error.retry_after ?? error.retryAfter ?? error.data?.retry_after ?? String(error.message).match(/Retry after ([\d.]+) seconds/i)?.[1]);
}

async function fetchGuildMembers(guild, withPresences, timeoutMs) {
  return withTimeout(
    () => guild.members.fetch({ withPresences, time: timeoutMs }),
    timeoutMs + 1000,
    `Przekroczono czas pobierania członków${withPresences ? ' z obecnościami' : ''}.`,
  );
}

// Wspólna blokada dla panelu, komend i automatycznych liczników.
export function createStatisticsMemberLoader({ now = Date.now, timeoutMs = MEMBER_FETCH_TIMEOUT_MS } = {}) {
  const requests = new WeakMap();
  return async function ensureMembers(guild, { refresh = false } = {}) {
    if (!refresh && collectServerStatistics(guild, now())) return true;
    let state = requests.get(guild);
    if (!state) { state = { nextAttempt: 0, pending: null }; requests.set(guild, state); }
    if (state.pending) return state.pending;
    if (now() < state.nextAttempt) return Boolean(collectServerStatistics(guild, now()));
    state.nextAttempt = now() + 35000;
    state.pending = (async () => {
      try {
        try {
          await fetchGuildMembers(guild, true, timeoutMs);
        } catch (error) {
          if (error.name === 'GatewayRateLimitError') throw error;
          console.warn(`Pobieranie członków z obecnościami nie powiodło się na ${guild.name ?? guild.id}: ${error.message}. Próbuję bez withPresences.`);
          await fetchGuildMembers(guild, false, timeoutMs);
        }
        return Boolean(collectServerStatistics(guild, now()) || collectLiveServerStatistics(guild, now()));
      } catch (error) {
        if (error.name !== 'GatewayRateLimitError') {
          if (collectServerStatistics(guild, now())) return true;
          throw error;
        }
        const seconds = rateLimitSeconds(error);
        state.nextAttempt = Math.max(state.nextAttempt, now() + (Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 35000) + 1000);
        return Boolean(collectServerStatistics(guild, now()));
      } finally { state.pending = null; }
    })();
    return state.pending;
  };
}
export const ensureStatisticsMembers = createStatisticsMemberLoader();
