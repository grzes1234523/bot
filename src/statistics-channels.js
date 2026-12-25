import { ChannelType } from 'discord.js';

export const VOICE_RENAME_COOLDOWN_MS = 5.5 * 60 * 1000;
export const STATISTICS_EVENT_DEBOUNCE_MS = 15_000;
export const STATISTICS_EMBED_INTERVAL_MS = 90_000;
export const STATISTICS_COUNTER_INTERVAL_MS = 6 * 60 * 1000;

const COUNTER_LABELS = {
  online: { emoji: '🟢', label: 'online', key: 'onlineChannelId' },
  members: { emoji: '👥', label: 'wszyscy', key: 'membersChannelId' },
  bots: { emoji: '🤖', label: 'boty', key: 'botsChannelId' },
};

export function foldStatisticsName(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLocaleLowerCase('pl')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function tokensWithoutCount(name) {
  const tokens = foldStatisticsName(name).split(' ').filter(Boolean);
  if (tokens.length && /^\d+$/.test(tokens.at(-1))) tokens.pop();
  return tokens;
}

export function counterKindFromName(name) {
  const tokens = tokensWithoutCount(name);
  const key = tokens.at(-1) ?? '';
  if (key === 'online') return 'online';
  if (key === 'wszyscy' || key === 'members' || key === 'czlonkowie') return 'members';
  if (key === 'boty' || key === 'bots') return 'bots';
  return null;
}

export function isStatisticsPanelName(name) {
  const folded = foldStatisticsName(name);
  return folded === 'statystyki' || folded.endsWith(' statystyki') || folded.startsWith('statystyki ');
}

export function isVoiceCounterType(type) {
  return type === ChannelType.GuildVoice || type === ChannelType.GuildStageVoice;
}

export function isStatisticsCategoryName(name) {
  return foldStatisticsName(name).includes('statystyki');
}

export function detectCounterSeparator(name) {
  const value = String(name ?? '');
  if (/\s·\s/.test(value)) return ' · ';
  if (value.includes('\uFF5C') || value.includes('｜')) return '｜';
  if (value.includes('・')) return '・';
  if (value.includes('|')) return '|';
  if (value.includes('·')) return ' · ';
  if (value.includes('•')) return ' • ';
  return '・';
}

export function formatCounterChannelName(kind, count, currentName = '') {
  const spec = COUNTER_LABELS[kind];
  if (!spec) throw new Error(`Nieznany licznik statystyk: ${kind}`);
  const separator = detectCounterSeparator(currentName);
  const emoji = currentName.match(/^\p{Extended_Pictographic}/u)?.[0] ?? spec.emoji;
  const label = tokensWithoutCount(currentName).at(-1) || spec.label;
  return `${emoji}${separator}${label} ${count}`;
}

function channelValues(guild) {
  const cache = guild?.channels?.cache;
  if (!cache) return [];
  if (typeof cache.values === 'function') return [...cache.values()].filter(Boolean);
  if (Array.isArray(cache)) return cache.filter(Boolean);
  return [];
}

function parentName(guild, channel) {
  if (channel?.parent?.name) return channel.parent.name;
  const parentId = channel?.parentId;
  if (!parentId) return '';
  return guild?.channels?.cache?.get?.(parentId)?.name ?? '';
}

function preferredChannel(candidates, savedId, guild, categoryId) {
  if (savedId) {
    const saved = candidates.find(channel => channel.id === savedId) ?? guild?.channels?.cache?.get?.(savedId);
    if (saved) return saved;
  }
  const inCategory = candidates.filter(channel => (
    (categoryId && channel.parentId === categoryId)
    || isStatisticsCategoryName(parentName(guild, channel))
  ));
  return inCategory[0] ?? candidates[0] ?? null;
}

export function discoverStatisticsChannels(guild, saved = {}) {
  const channels = channelValues(guild);
  const category = preferredChannel(
    channels.filter(channel => channel.type === ChannelType.GuildCategory && isStatisticsCategoryName(channel.name)),
    saved.categoryId,
    guild,
    null,
  );
  const categoryId = category?.id ?? saved.categoryId ?? null;
  const found = {
    categoryId,
    onlineChannelId: saved.onlineChannelId ?? null,
    membersChannelId: saved.membersChannelId ?? null,
    botsChannelId: saved.botsChannelId ?? null,
    panelChannelId: saved.panelChannelId ?? null,
    panelMessageId: saved.panelMessageId ?? null,
  };

  for (const kind of ['online', 'members', 'bots']) {
    const spec = COUNTER_LABELS[kind];
    const savedId = saved[spec.key];
    const savedChannel = savedId ? (guild?.channels?.cache?.get?.(savedId) ?? channels.find(channel => channel.id === savedId)) : null;
    if (isVoiceCounterType(savedChannel?.type)) {
      found[spec.key] = savedChannel.id;
      continue;
    }
    const match = preferredChannel(
      channels.filter(channel => isVoiceCounterType(channel.type) && counterKindFromName(channel.name) === kind),
      null,
      guild,
      categoryId,
    );
    found[spec.key] = match?.id ?? null;
  }

  const savedPanel = saved.panelChannelId
    ? (guild?.channels?.cache?.get?.(saved.panelChannelId) ?? channels.find(channel => channel.id === saved.panelChannelId))
    : null;
  if (savedPanel && (savedPanel.isTextBased?.() || savedPanel.type === ChannelType.GuildText || savedPanel.type === ChannelType.GuildAnnouncement)) {
    found.panelChannelId = savedPanel.id;
  } else {
    const panel = preferredChannel(
      channels.filter(channel => (
        (channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement || channel.isTextBased?.())
        && isStatisticsPanelName(channel.name)
      )),
      null,
      guild,
      categoryId,
    );
    found.panelChannelId = panel?.id ?? saved.panelChannelId ?? null;
  }
  return found;
}

export function statisticsSettingsChanged(previous = {}, next = {}) {
  return ['categoryId', 'onlineChannelId', 'membersChannelId', 'botsChannelId', 'panelChannelId', 'panelMessageId']
    .some(key => (previous?.[key] ?? null) !== (next?.[key] ?? null));
}

export function isStatisticsEmbedMessage(message, botId) {
  if (!message || !botId) return false;
  const authorId = message.author?.id ?? message.authorId;
  if (authorId !== botId) return false;
  const title = message.embeds?.[0]?.title ?? message.embeds?.[0]?.data?.title ?? '';
  return /statystyk/i.test(title);
}

export function createChannelRenameGuard({
  now = Date.now,
  cooldownMs = VOICE_RENAME_COOLDOWN_MS,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
} = {}) {
  const lastRename = new Map();
  const pending = new Map();

  function remaining(channelId) {
    if (!lastRename.has(channelId)) return 0;
    return Math.max(0, cooldownMs - (now() - lastRename.get(channelId)));
  }

  function clearPending(channelId) {
    const entry = pending.get(channelId);
    if (!entry) return;
    clearTimeoutFn(entry.timer);
    pending.delete(channelId);
  }

  async function rename(channel, nextName, onReady) {
    if (!channel || typeof channel.setName !== 'function') return { status: 'missing' };
    if (channel.name === nextName) {
      clearPending(channel.id);
      return { status: 'unchanged' };
    }
    const wait = remaining(channel.id);
    if (wait > 0) {
      const previous = pending.get(channel.id);
      if (previous) clearTimeoutFn(previous.timer);
      const timer = setTimeoutFn(() => {
        pending.delete(channel.id);
        void Promise.resolve(onReady?.()).catch(() => {});
      }, wait);
      timer.unref?.();
      pending.set(channel.id, { timer, nextName });
      return { status: 'deferred', wait };
    }
    await channel.setName(nextName, 'Odświeżenie liczników serwera');
    lastRename.set(channel.id, now());
    clearPending(channel.id);
    return { status: 'renamed' };
  }

  function stop() {
    for (const channelId of pending.keys()) clearPending(channelId);
  }

  return { rename, remaining, stop, lastRename, pending };
}

export function retryAfterMs(error, fallback = 30_000) {
  const seconds = Number(
    error?.retry_after
    ?? error?.retryAfter
    ?? error?.data?.retry_after
    ?? String(error?.message ?? '').match(/Retry after ([\d.]+) seconds/i)?.[1],
  );
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds * 1000) + 250;
  const retryAfterHeader = Number(error?.headers?.['retry-after'] ?? error?.rawError?.retry_after);
  if (Number.isFinite(retryAfterHeader) && retryAfterHeader > 0) {
    return Math.ceil((retryAfterHeader > 100 ? retryAfterHeader : retryAfterHeader * 1000)) + 250;
  }
  return fallback;
}
