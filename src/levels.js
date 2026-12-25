import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { hasAdminAccess } from './guild-store.js';
import { withTimeout } from './async-operation.js';
import { cachedGuildBackground, renderLevelCardPng } from './level-card.js';
import { LEVEL_PACE_VERSION, XP_LEVEL_FACTOR, levelPaceDefaults, migrateLevelPace } from './level-pace.js';

export { LEVEL_PACE_VERSION, XP_LEVEL_FACTOR, migrateLevelPace, migrateStoredLevelPaces, previousLevelPace } from './level-pace.js';

const LEVEL_CARD_TIMEOUT_MS = 2500;

export const levelDefaults = { enabled: true, messagesEnabled: true, voiceEnabled: true, announceCard: true, ...levelPaceDefaults, announcementChannelId: null, rewards: [] };
const levelCardCommand=name=>new SlashCommandBuilder().setName(name).setDescription('Pokazuje kartę poziomu, ranking i pasek XP.').addUserOption(o=>o.setName('uzytkownik').setDescription('Osoba, której poziom chcesz sprawdzić'));
export const levelCommands = [
  levelCardCommand('level'),
  levelCardCommand('poziom'),
  new SlashCommandBuilder().setName('ranking').setDescription('Pokazuje TOP 10 poziomów na serwerze.'),
  new SlashCommandBuilder().setName('poziomy-ustaw').setDescription('Włącza lub wyłącza system poziomów.')
    .addBooleanOption(o => o.setName('wlaczone').setDescription('Czy zbierać XP za aktywność?').setRequired(true)),
];
export const xpForLevel = level => XP_LEVEL_FACTOR * Math.max(0, level) ** 2;
export const levelForXp = xp => Math.floor(Math.sqrt(Math.max(0, Number(xp) || 0) / XP_LEVEL_FACTOR));
export function levelSettings(state, guildId) { return { ...levelDefaults, ...migrateLevelPace(state.levels?.guilds?.[guildId]?.settings ?? {}) }; }
export function levelRanking(state, guildId) {
  return Object.entries(state.levels?.guilds?.[guildId]?.users ?? {}).map(([id, user]) => ({ ...user, id, level: levelForXp(user.xp) }))
    .sort((a, b) => b.xp - a.xp || a.id.localeCompare(b.id));
}
export function levelPanelRanking(state, guildId, limit = 100) {
  return levelRanking(state, guildId).slice(0, limit).map(user => ({
    id: user.id,
    name: user.name || user.id,
    level: levelForXp(user.xp),
    xp: Number(user.xp) || 0,
  }));
}
export function validateLevelSettings(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Nieprawidłowe ustawienia poziomów.');
  for (const key of ['enabled', 'messagesEnabled', 'voiceEnabled']) if (typeof body[key] !== 'boolean') throw new Error('Sprawdź przełączniki XP.');
  for (const [key, min, max] of [['messageXp', 1, 1000], ['messageCooldownSeconds', 10, 3600], ['voiceXpPerMinute', 1, 1000]]) {
    if (!Number.isInteger(body[key]) || body[key] < min || body[key] > max) throw new Error(`Nieprawidłowa wartość ${key}.`);
  }
  if (!Array.isArray(body.rewards) || body.rewards.length > 20) throw new Error('Możesz ustawić maksymalnie 20 ról za poziomy.');
  const seen = new Set();
  if (body.announcementChannelId != null && body.announcementChannelId !== '' && !/^\d{17,20}$/.test(body.announcementChannelId)) throw new Error('Wybierz poprawny kanał powiadomień.');
  const announceCard = body.announceCard == null ? true : body.announceCard;
  if (typeof announceCard !== 'boolean') throw new Error('Sprawdź przełączniki XP.');
  for (const reward of body.rewards) {
    if (!Number.isInteger(reward.level) || reward.level < 1 || reward.level > 1000 || !/^\d{17,20}$/.test(reward.roleId) || seen.has(reward.roleId)) throw new Error('Sprawdź poziomy i role nagród; role nie mogą się powtarzać.');
    seen.add(reward.roleId);
  }
  return { ...Object.fromEntries([...Object.keys(levelDefaults)].map(key => [key, body[key]])), announcementChannelId: body.announcementChannelId || null, announceCard, xpPaceVersion: LEVEL_PACE_VERSION };
}
function ensureGuild(state, guildId) {
  state.levels ??= { guilds: {} };
  state.levels.guilds ??= {};
  const guild = state.levels.guilds[guildId] ??= { settings: { ...levelDefaults }, users: {} };
  guild.settings = { ...levelDefaults, ...migrateLevelPace(guild.settings ?? {}) };
  guild.users ??= {};
  return guild;
}

export function buildLevelCard({user,member,account,rank,guild,timestamp=Date.now()}) {
  const xp=Math.max(0,Number(account.xp)||0),level=levelForXp(xp);
  const start=xpForLevel(level),next=xpForLevel(level+1),progress=xp-start,needed=next-start;
  const filled=Math.min(20,Math.floor(progress/needed*20));
  const bar='█'.repeat(filled)+'░'.repeat(20-filled);
  const format=value=>value.toLocaleString('pl-PL');
  const name=member?.displayName||user.globalName||user.username;
  const embed=new EmbedBuilder().setColor(0x9d5cff).setTitle('Karta poziomu')
    .setDescription(`**User:** ${name}\n**Level:** ${level}\n\n\`${format(progress)} / ${format(needed)} XP\`   **LEVEL ${level}**\n\`${bar}\`\nNastępny: Poziom ${level+1}`)
    .setFooter({text:`${guild?.name||'Serwer Discord'} · Ranking ${rank?'#'+rank:'—'} · Łącznie ${format(xp)} XP · Wiadomości: ${account.messageCount||0} · Rozmowy: ${account.voiceMinutes||0} min`})
    .setTimestamp(timestamp);
  const avatar=member?.displayAvatarURL?.({size:256})||user.displayAvatarURL?.({size:256});
  if(avatar)embed.setThumbnail(avatar);
  return embed;
}

export function buildRankingEmbed(ranking, viewerId) {
  const medals = ['🥇', '🥈', '🥉'];
  const top = ranking.slice(0, 10);
  const lines = top.map((user, index) => {
    const place = medals[index] ?? `**${index + 1}.**`;
    const label = user.name ? `${user.name} (<@${user.id}>)` : `<@${user.id}>`;
    return `${place} ${label} · poziom **${user.level}** · **${Number(user.xp).toLocaleString('pl-PL')} XP**`;
  });
  let description = lines.join('\n') || 'Nikt jeszcze nie zdobył XP. Zacznij rozmawiać!';
  const place = ranking.findIndex(user => user.id === viewerId);
  if (place < 0 || place >= 10) {
    const own = place < 0
      ? 'Twoje miejsce: **poza rankingiem** · 0 XP'
      : `Twoje miejsce: **#${place + 1}** · poziom **${ranking[place].level}** · **${Number(ranking[place].xp).toLocaleString('pl-PL')} XP**`;
    description += `\n\n${own}`;
  }
  return new EmbedBuilder().setColor(0x9d5cff).setTitle('🏆 Ranking TOP 10').setDescription(description.slice(0, 4096));
}

export async function deliverLevelCard(interaction, card, { render = renderPreparedCard, timeoutMs = LEVEL_CARD_TIMEOUT_MS, log = console.error } = {}) {
  let acknowledged = Boolean(interaction.deferred || interaction.replied);
  if (!acknowledged) {
    await interaction.deferReply();
    acknowledged = true;
  }
  const fallback = { embeds: [buildLevelCard(card)], allowedMentions: { parse: [] } };
  try {
    const png = await withTimeout(() => render(card), timeoutMs, 'Rysowanie karty poziomu przekroczyło limit czasu.');
    if (!Buffer.isBuffer(png) || png.length < 8 || png[0] !== 0x89) throw new Error('Renderer nie zwrócił pliku PNG.');
    const payload = { files: [{ attachment: png, name: 'poziom.png' }], allowedMentions: { parse: [] } };
    if (acknowledged) await interaction.editReply(payload);
    else await interaction.reply(payload);
  } catch (error) {
    log(`[poziom] Nie udało się narysować karty: ${error?.message || error}`);
    try {
      if (acknowledged) await interaction.editReply(fallback);
      else await interaction.reply(fallback);
    } catch (replyError) {
      log(`[poziom] Nie udało się wysłać zapasowego embedu: ${replyError?.message || replyError}`);
    }
  }
}

async function renderPreparedCard(card) {
  const { loadImage } = await import('@napi-rs/canvas');
  const account = card.account ?? { xp: 0 };
  const level = levelForXp(account.xp);
  const backgroundImage = await cachedGuildBackground(card.guildId, card.snapshot ?? {}, loadImage).catch(error => {
    console.error(`[poziom] Nie udało się odczytać tła serwera: ${error.message}`);
    return null;
  });
  return renderLevelCardPng({
    displayName: card.member?.displayName || card.user?.globalName || card.user?.username,
    username: card.user?.username,
    level,
    progress: Math.max(0, (Number(account.xp) || 0) - xpForLevel(level)),
    needed: Math.max(1, xpForLevel(level + 1) - xpForLevel(level)),
    avatarUrl: card.member?.displayAvatarURL?.({ extension: 'png', size: 256 }) || card.user?.displayAvatarURL?.({ extension: 'png', size: 256 }),
    backgroundImage,
  });
}

export function createLevelSystem({ client, featureStore, guildId, now = Date.now, renderLevelCard, levelCardTimeoutMs, levelCardLog } = {}) {
  const options = { renderLevelCard, levelCardTimeoutMs, levelCardLog };
  const voiceSince = new Map();
  let ticking = false;
  async function rewardRoles(member, xp) {
    if (!member) return;
    const settings = levelSettings(featureStore.snapshot(), guildId);
    const level = levelForXp(xp);
    for (const reward of settings.rewards) {
      if (reward.level > level || member.roles.cache.has(reward.roleId)) continue;
      const role = member.guild.roles.cache.get(reward.roleId);
      if (role?.editable && !role.managed && role.id !== guildId) {
        await member.roles.add(role, `Osiągnięto poziom ${level}`).catch(error => console.warn('Nie udało się nadać roli za poziom:', error.message));
      }
    }
  }
  async function award(member, source, time, sourceChannel) {
    let awardedXp = null;
    let previousLevel = 0;
    await featureStore.update(state => {
      const settings = levelSettings(state, guildId);
      if (!settings.enabled || !(source === 'message' ? settings.messagesEnabled : settings.voiceEnabled)) return;
      const guild = ensureGuild(state, guildId);
      guild.users ??= {};
      const user = guild.users[member.id] ??= { xp: 0, messageCount: 0, voiceMinutes: 0 };
      const last = source === 'message' ? user.lastMessageAt : user.lastVoiceAt;
      const cooldown = source === 'message' ? settings.messageCooldownSeconds * 1000 : 60000;
      if (last != null && time - last < cooldown) return;
      user.name = member.displayName || member.user.username;
      previousLevel = levelForXp(user.xp);
      user.xp = Math.min(Number.MAX_SAFE_INTEGER, (Number(user.xp) || 0) + (source === 'message' ? settings.messageXp : settings.voiceXpPerMinute));
      if (source === 'message') { user.lastMessageAt = time; user.messageCount++; }
      else { user.lastVoiceAt = time; user.voiceMinutes++; }
      awardedXp = user.xp;
    });
    if (awardedXp != null) {
      await rewardRoles(member, awardedXp);
      const level = levelForXp(awardedXp);
      if (level > previousLevel) {
        try { await announceLevelUp(member, awardedXp, level, sourceChannel); }
        catch (error) { levelUpLog(error, 'Nie udało się wysłać powiadomienia o awansie'); }
      }
    }
  }
  function levelUpLog(error, label) {
    (options.levelCardLog ?? console.error)(`[poziom] ${label}: ${error?.message || error}`);
  }
  async function levelUpChannel(member, settings, sourceChannel) {
    if (settings.announcementChannelId) {
      const channel = await member.guild.channels.fetch(settings.announcementChannelId);
      return channel?.isTextBased() && !channel.isThread?.() ? channel : null;
    }
    return sourceChannel?.isTextBased?.() ? sourceChannel : null;
  }
  async function announceLevelUp(member, xp, level, sourceChannel) {
    const settings = levelSettings(featureStore.snapshot(), guildId);
    if (settings.announceCard === false) return;
    const mentions = { parse: [], users: [member.id] };
    const fallback = { content: `🎉 <@${member.id}> zdobywa **poziom ${level}**! Łącznie **${xp} XP**.`, allowedMentions: mentions };
    let channel;
    try {
      channel = await levelUpChannel(member, settings, sourceChannel);
    } catch (error) {
      levelUpLog(error, 'Nie udało się wysłać powiadomienia o awansie');
      return;
    }
    if (!channel) return;
    try {
      const render = options.renderLevelCard ?? renderPreparedCard;
      const png = await withTimeout(() => render({
        user: member.user,
        member,
        account: { xp },
        guildId,
        snapshot: featureStore.snapshot(),
      }), options.levelCardTimeoutMs ?? LEVEL_CARD_TIMEOUT_MS, 'Rysowanie karty poziomu przekroczyło limit czasu.');
      if (!Buffer.isBuffer(png) || png.length < 8 || png[0] !== 0x89) throw new Error('Renderer nie zwrócił pliku PNG.');
      await channel.send({
        content: `🎉 <@${member.id}> awansował(a) na poziom **${level}**!`,
        files: [{ attachment: png, name: 'poziom.png' }],
        allowedMentions: mentions,
      });
    } catch (error) {
      levelUpLog(error, 'Nie udało się narysować karty awansu');
      try { await channel.send(fallback); }
      catch (sendError) { levelUpLog(sendError, 'Nie udało się wysłać zapasowego powiadomienia o awansie'); }
    }
  }
  async function message(message) {
    if (message.guildId !== guildId || message.author?.bot || message.webhookId || message.system || !message.member) return;
    const settings = levelSettings(featureStore.snapshot(), guildId);
    if (!settings.enabled || !settings.messagesEnabled) return;
    const last = featureStore.snapshot().levels?.guilds?.[guildId]?.users?.[message.author.id]?.lastMessageAt;
    if (last != null && now() - last < settings.messageCooldownSeconds * 1000) return;
    await award(message.member, 'message', now(), message.channel);
  }
  function eligible(state) {
    if (!state?.channel || !state.member || state.member.user.bot || state.channelId === state.guild.afkChannelId || state.mute || state.deaf || state.suppress) return false;
    return state.channel.members.filter(member => !member.user.bot && !member.voice.mute && !member.voice.deaf && !member.voice.suppress).size >= 2;
  }
  function voiceState(oldState, newState) {
    if (newState.guild.id !== guildId) return;
    for (const channel of [oldState.channel, newState.channel].filter(Boolean)) {
      for (const member of channel.members.values()) {
        if (eligible(member.voice)) {
          if (!voiceSince.has(member.id)) voiceSince.set(member.id, now());
        } else voiceSince.delete(member.id);
      }
    }
    if (!eligible(newState)) voiceSince.delete(newState.id);
  }
  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      const settings = levelSettings(featureStore.snapshot(), guildId);
      if (!settings.enabled || !settings.voiceEnabled) { voiceSince.clear(); return; }
      const guild = client.guilds.cache.get(guildId);
      if (!guild) return;
      const active = new Set();
      for (const state of guild.voiceStates.cache.values()) {
        if (!eligible(state)) continue;
        active.add(state.id);
        if (!voiceSince.has(state.id)) voiceSince.set(state.id, now());
        else if (now() - voiceSince.get(state.id) >= 60000) {
          await award(state.member, 'voice', now());
          voiceSince.set(state.id, now());
        }
      }
      for (const id of voiceSince.keys()) if (!active.has(id)) voiceSince.delete(id);
    } finally { ticking = false; }
  }
  async function command(interaction) {
    if (interaction.guildId !== guildId) return interaction.reply({ content: 'Ta komenda działa na skonfigurowanym serwerze.', flags: MessageFlags.Ephemeral });
    if (interaction.commandName === 'poziomy-ustaw') {
      if (!hasAdminAccess(interaction)) return interaction.reply({ content: 'Wymagane uprawnienie Zarządzanie serwerem.', flags: MessageFlags.Ephemeral });
      const enabled = interaction.options.getBoolean('wlaczone', true);
      await featureStore.update(state => { ensureGuild(state, guildId).settings.enabled = enabled; });
      return interaction.reply({ content: `System poziomów ${enabled ? 'włączony' : 'wyłączony'}. Ustawienia i role nagród zmienisz w panelu Poziomy na stronie.`, flags: MessageFlags.Ephemeral });
    }
    const ranking = levelRanking(featureStore.snapshot(), guildId);
    if (interaction.commandName === 'ranking') return interaction.reply({ embeds: [buildRankingEmbed(ranking, interaction.user.id)], allowedMentions: { parse: [] } });
    const user = interaction.options.getUser('uzytkownik') ?? interaction.user;
    const account = ranking.find(item => item.id === user.id) ?? { xp: 0, level: 0, messageCount: 0, voiceMinutes: 0 };
    const member = interaction.options.getMember?.('uzytkownik') ?? interaction.guild?.members?.cache?.get(user.id) ?? (user.id===interaction.user.id?interaction.member:null);
    const rank = ranking.findIndex(item=>item.id===user.id);
    const card = { user, member, account, rank: rank < 0 ? null : rank + 1, guild: interaction.guild, guildId, snapshot: featureStore.snapshot(), timestamp: now() };
    return deliverLevelCard(interaction, card, { render: options.renderLevelCard, timeoutMs: options.levelCardTimeoutMs, log: options.levelCardLog });
  }
  return { message, voiceState, tick, command };
}
