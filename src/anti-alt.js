import {
  ActionRowBuilder,
  AuditLogEvent,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';
import { hasAdminAccess } from './guild-store.js';
import { logSettings } from './log-settings.js';
import {
  ANTI_ALT_BAN_REASON,
  decideEnforcement,
  isAntiAltExempt,
  memberProfile,
  normalizeAntiAltSettings,
  pickBestMatch,
} from './anti-alt-match.js';

export const ANTI_ALT_COMMAND = 'anty-multikonto';
const BUTTON_PREFIX = 'strefa:antialt:';

export const antiAltCommands = [
  new SlashCommandBuilder()
    .setName(ANTI_ALT_COMMAND)
    .setDescription('Ochrona przed multikontami omijającymi kary.')
    .setDMPermission(false)
    .addSubcommand(s => s.setName('status').setDescription('Pokazuje stan ochrony i ostatnie wykrycia.'))
    .addSubcommand(s => s.setName('konfiguracja').setDescription('Zmienia progi i tryb działania ochrony.')
      .addBooleanOption(o => o.setName('wlacz').setDescription('Włącz albo wyłącz ochronę'))
      .addIntegerOption(o => o.setName('min_wiek_h').setDescription('Minimalny wiek konta w godzinach').setMinValue(1).setMaxValue(2160))
      .addIntegerOption(o => o.setName('okno_h').setDescription('Okno obserwacji po karze w godzinach').setMinValue(1).setMaxValue(2160))
      .addStringOption(o => o.setName('tryb').setDescription('Działanie przy średnim podejrzeniu').addChoices(
        { name: 'Alert dla administracji', value: 'alert' },
        { name: 'Timeout', value: 'timeout' },
        { name: 'Automatyczny ban', value: 'auto_ban' },
      ))
      .addIntegerOption(o => o.setName('timeout_min').setDescription('Czas timeoutu w minutach').setMinValue(1).setMaxValue(40320))
      .addChannelOption(o => o.setName('kanal_logow').setDescription('Kanał alertów; puste = kanał logów serwera').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand(s => s.setName('whitelist').setDescription('Dodaje albo usuwa wyjątek użytkownika lub roli.')
      .addStringOption(o => o.setName('operacja').setDescription('Dodaj albo usuń wyjątek').setRequired(true).addChoices(
        { name: 'Dodaj', value: 'dodaj' },
        { name: 'Usuń', value: 'usun' },
      ))
      .addUserOption(o => o.setName('uzytkownik').setDescription('Użytkownik zwolniony z kontroli'))
      .addRoleOption(o => o.setName('rola').setDescription('Rola zwolniona z kontroli')))
    .addSubcommand(s => s.setName('wykrycia').setDescription('Pokazuje ostatnie wykrycia multikont.'))
    .addSubcommand(s => s.setName('powiaz').setDescription('Ręcznie łączy dwa konta jako multikonta.')
      .addUserOption(o => o.setName('uzytkownik').setDescription('Podejrzane konto').setRequired(true))
      .addUserOption(o => o.setName('konto_glowne').setDescription('Wcześniej ukarane konto').setRequired(true))
      .addStringOption(o => o.setName('powod').setDescription('Powód powiązania').setMaxLength(300)))
    .addSubcommand(s => s.setName('ban-alt').setDescription('Banuje konto jako multikonto omijające karę.')
      .addUserOption(o => o.setName('uzytkownik').setDescription('Konto do zbanowania').setRequired(true))
      .addUserOption(o => o.setName('konto_glowne').setDescription('Powiązane ukarane konto'))
      .addStringOption(o => o.setName('powod').setDescription('Dodatkowy opis').setMaxLength(300)))
    .addSubcommand(s => s.setName('bezpieczny').setDescription('Oznacza konto jako bezpieczne i dodaje je do wyjątków.')
      .addUserOption(o => o.setName('uzytkownik').setDescription('Użytkownik do zwolnienia z kontroli').setRequired(true))),
];

const antiAltNames = new Set(antiAltCommands.map(command => command.name));
export function isAntiAltCommand(name) { return antiAltNames.has(name); }
export function isAntiAltButton(customId) { return String(customId ?? '').startsWith(BUTTON_PREFIX); }

function manager(interaction, staffRoleId) {
  return hasAdminAccess(interaction, { staffRoleId });
}

function snowflake(value) {
  const id = String(value ?? '').trim();
  return /^\d{17,20}$/.test(id) ? id : null;
}

function formatSignals(signals = []) {
  return signals.length ? signals.map(signal => `• ${signal.detail || signal.code}`).join('\n') : '• brak szczegółów';
}

function actionLabel(action) {
  return ({ ban: 'permanentny ban', timeout: 'timeout', alert: 'alert dla administracji', none: 'brak' })[action] ?? action;
}

export function createAntiAltSystem({
  client, store, featureStore, cfg, reportFailure = () => {}, now = Date.now,
} = {}) {
  const inviteCache = new Map();

  async function settingsFor(guildId) {
    return normalizeAntiAltSettings(await store.getSettings(guildId));
  }

  async function resolveLogChannel(guild, settings) {
    const state = featureStore?.snapshot?.() ?? {};
    const logging = logSettings(state);
    const fallback = logging.eventChannels?.moderation || state.logChannelId || (guild.id === cfg?.guildId ? cfg?.logChannelId : null);
    const channelId = settings.logChannelId || fallback;
    if (!channelId) return null;
    const channel = guild.channels?.cache?.get?.(channelId) ?? await guild.channels?.fetch?.(channelId).catch(() => null);
    if (!channel?.isTextBased?.() || typeof channel.send !== 'function') return null;
    return channel;
  }

  async function sendLog(guild, settings, embed, components = []) {
    const channel = await resolveLogChannel(guild, settings);
    if (!channel) return null;
    try {
      return await channel.send({ embeds: [embed], components, allowedMentions: { parse: [] } });
    } catch (error) {
      console.warn('Nie udało się wysłać logu anty-multikonto:', error.message);
      return null;
    }
  }

  function detectionEmbed({ member, match, decision, detection, profile }) {
    const created = profile.createdAt ? Math.floor(new Date(profile.createdAt).getTime() / 1000) : null;
    const embed = new EmbedBuilder()
      .setColor(match.confidence === 'high' ? 0xed4245 : 0xedaa33)
      .setTitle(match.confidence === 'high' ? '⛔ Multikonto — wysoka pewność' : '⚠️ Podejrzenie multikonta')
      .setDescription(`Reguła serwera: zakładanie multikont do omijania kar jest zakazane i kończy się permanentnym banem.`)
      .addFields(
        { name: 'Nowe konto', value: `<@${profile.userId}> (${profile.username || 'nieznane'})\nID: \`${profile.userId}\``, inline: true },
        { name: 'Powiązane konto', value: match.matchedUserId ? `<@${match.matchedUserId}>\nID: \`${match.matchedUserId}\`` : 'brak', inline: true },
        { name: 'Pewność', value: `${match.confidence} · wynik ${match.score}`, inline: true },
        { name: 'Kara źródłowa', value: match.punishmentType || 'powiązanie ręczne', inline: true },
        { name: 'Wiek konta', value: created ? `<t:${created}:R>` : 'nieznany', inline: true },
        { name: 'Działanie', value: actionLabel(decision.action), inline: true },
        { name: 'Sygnały', value: formatSignals(match.signals).slice(0, 1024) },
      )
      .setTimestamp();
    if (member?.user?.displayAvatarURL) embed.setThumbnail(member.user.displayAvatarURL({ size: 128 }));
    if (detection?.id) embed.setFooter({ text: `Wykrycie #${detection.id} • StrefaBot anty-multikonto` });
    return embed;
  }

  function alertButtons(detectionId) {
    return [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}ban:${detectionId}`).setLabel('Permanentny ban — multikonto').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}safe:${detectionId}`).setLabel('Oznacz jako bezpieczne').setStyle(ButtonStyle.Success),
    )];
  }

  async function cacheGuildInvites(guild) {
    if (!guild?.invites?.fetch) return;
    const invites = await guild.invites.fetch().catch(() => null);
    if (!invites) return;
    inviteCache.set(guild.id, new Map([...invites.values()].map(invite => [invite.code, invite.uses ?? 0])));
  }

  async function detectInviteCode(guild) {
    if (!guild?.invites?.fetch) return null;
    const previous = inviteCache.get(guild.id) ?? new Map();
    const invites = await guild.invites.fetch().catch(() => null);
    if (!invites) return null;
    let used = null;
    for (const invite of invites.values()) {
      const before = previous.get(invite.code) ?? 0;
      if ((invite.uses ?? 0) > before) used = invite.code;
    }
    inviteCache.set(guild.id, new Map([...invites.values()].map(invite => [invite.code, invite.uses ?? 0])));
    if (!used && guild.vanityURLCode) {
      const vanity = await guild.fetchVanityData?.().catch(() => null);
      if (vanity?.code) used = vanity.code;
    }
    return used;
  }

  async function lastInviteFor(guildId, userId) {
    const join = await store.lastJoin(guildId, userId);
    return join?.inviteCode ?? null;
  }

  async function recordPunishment(guild, user, { type, reason, moderatorId, expiresAt, member } = {}) {
    if (!guild?.id || !user?.id || user.bot) return null;
    const settings = await settingsFor(guild.id);
    const resolvedMember = member ?? await guild.members?.fetch?.(user.id).catch(() => null);
    if (resolvedMember && isAntiAltExempt(resolvedMember, guild, settings, { staffRoleId: cfg?.staffRoleId })) return null;
    const profile = memberProfile(resolvedMember ?? user, { userId: user.id });
    return store.recordPunishment({
      guildId: guild.id,
      userId: String(user.id),
      username: profile.username ?? user.username ?? null,
      globalName: profile.globalName ?? user.globalName ?? null,
      displayName: profile.displayName ?? user.username ?? null,
      avatarHash: profile.avatarHash ?? user.avatar ?? null,
      punishmentType: type,
      reason: reason ?? null,
      moderatorId: moderatorId ?? null,
      expiresAt: expiresAt ?? null,
      inviteCode: await lastInviteFor(guild.id, String(user.id)),
      active: true,
    });
  }

  async function evaluateMember(member, { source = 'join' } = {}) {
    const guild = member?.guild;
    if (!guild || !member) return { skipped: true, reason: 'missing' };
    const settings = await settingsFor(guild.id);
    if (!settings.enabled) return { skipped: true, reason: 'disabled' };
    if (isAntiAltExempt(member, guild, settings, { staffRoleId: cfg?.staffRoleId })) {
      return { skipped: true, reason: 'exempt' };
    }
    const inviteCode = source === 'join' ? await detectInviteCode(guild) : (await lastInviteFor(guild.id, member.id));
    const profile = memberProfile(member, { inviteCode });
    if (source === 'join') {
      await store.recordJoin({
        guildId: guild.id,
        userId: profile.userId,
        username: profile.username,
        globalName: profile.globalName,
        displayName: profile.displayName,
        avatarHash: profile.avatarHash,
        accountCreatedAt: profile.createdAt ? new Date(profile.createdAt).toISOString() : null,
        inviteCode,
      });
    }
    const since = new Date(now() - settings.watchWindowHours * 3_600_000).toISOString();
    const punishments = (await store.listActivePunishments(guild.id, { since }))
      .filter(item => item.userId !== profile.userId);
    const links = await store.listLinks(guild.id, profile.userId);
    const match = pickBestMatch({ ...profile, createdAt: profile.createdAt }, punishments, links, settings, now());
    if (!match) return { skipped: true, reason: 'clear', profile };
    const decision = decideEnforcement(match, settings);
    const detection = await store.recordDetection({
      guildId: guild.id,
      userId: profile.userId,
      matchedUserId: match.matchedUserId,
      confidence: match.confidence,
      score: match.score,
      signals: match.signals,
      actionTaken: decision.action,
      status: decision.action === 'alert' ? 'open' : 'acted',
      details: { source, inviteCode, punishmentType: match.punishmentType },
    });
    if (decision.action === 'ban') {
      await guild.members.ban(profile.userId, { reason: ANTI_ALT_BAN_REASON, deleteMessageSeconds: 0 }).catch(error => {
        reportFailure('Nie udało się zbanować multikonta', error);
        throw error;
      });
      await store.resolveDetection(guild.id, detection.id, { status: 'banned', actionTaken: 'ban' });
    } else if (decision.action === 'timeout' && typeof member.timeout === 'function') {
      await member.timeout(decision.minutes * 60 * 1000, 'Podejrzenie omijania kary multikontem').catch(error => {
        reportFailure('Nie udało się wyciszyć podejrzanego multikonta', error);
      });
      await store.resolveDetection(guild.id, detection.id, { status: 'timeout', actionTaken: 'timeout' });
    }
    const embed = detectionEmbed({ member, match, decision, detection, profile });
    const components = decision.action === 'alert' ? alertButtons(detection.id) : [];
    await sendLog(guild, settings, embed, components);
    return { skipped: false, match, decision, detection, profile };
  }

  async function memberJoined(member) {
    try {
      return await evaluateMember(member, { source: 'join' });
    } catch (error) {
      reportFailure('Błąd ochrony anty-multikonto przy wejściu', error);
      return { skipped: true, reason: 'error' };
    }
  }

  async function memberVerified(member) {
    try {
      const settings = await settingsFor(member.guild.id);
      if (!settings.enabled) return { skipped: true, reason: 'disabled' };
      const open = (await store.listDetections(member.guild.id, { limit: 20 }))
        .find(item => item.userId === member.id && item.status === 'open');
      if (open) return { skipped: true, reason: 'already_open' };
      return await evaluateMember(member, { source: 'verification' });
    } catch (error) {
      reportFailure('Błąd ochrony anty-multikonto przy weryfikacji', error);
      return { skipped: true, reason: 'error' };
    }
  }

  async function guildBanAdd(ban) {
    const guild = ban.guild;
    const user = ban.user;
    if (!guild || !user) return;
    await recordPunishment(guild, user, { type: 'ban', reason: ban.reason ?? null });
  }

  async function guildBanRemove(ban) {
    if (!ban?.guild?.id || !ban?.user?.id) return;
    await store.deactivatePunishments(ban.guild.id, String(ban.user.id), ['ban', 'tempban']);
  }

  async function guildMemberUpdate(oldMember, newMember) {
    const guild = newMember?.guild ?? oldMember?.guild;
    if (!guild || !newMember) return;
    const before = oldMember?.communicationDisabledUntilTimestamp ?? 0;
    const after = newMember.communicationDisabledUntilTimestamp ?? 0;
    if (after > Date.now() && after !== before) {
      await recordPunishment(guild, newMember.user, {
        type: 'timeout',
        member: newMember,
        expiresAt: new Date(after).toISOString(),
        reason: 'Timeout Discord',
      });
    } else if (before > Date.now() && after <= Date.now()) {
      await store.deactivatePunishments(guild.id, newMember.id, ['timeout', 'mute']);
    }
  }

  async function guildMemberRemove(member) {
    const guild = member?.guild;
    if (!guild || member.user?.bot) return;
    const logs = await guild.fetchAuditLogs?.({ type: AuditLogEvent.MemberKick, limit: 5 }).catch(() => null);
    const entry = logs?.entries?.find(item => item.target?.id === member.id && Date.now() - item.createdTimestamp < 15_000);
    if (!entry) return;
    await recordPunishment(guild, member.user, {
      type: 'kick',
      member,
      reason: entry.reason ?? null,
      moderatorId: entry.executor?.id ?? null,
    });
  }

  async function ready() {
    if (!client?.guilds?.cache) return;
    for (const guild of client.guilds.cache.values()) await cacheGuildInvites(guild);
  }

  async function inviteChanged(invite) {
    if (invite?.guild) await cacheGuildInvites(invite.guild);
  }

  async function reply(interaction, content, extra = {}) {
    const payload = { content, flags: MessageFlags.Ephemeral, ...extra };
    if (interaction.deferred || interaction.replied) return interaction.editReply(payload);
    return interaction.reply(payload);
  }

  async function ensureManager(interaction) {
    if (manager(interaction, cfg?.staffRoleId)) return true;
    await reply(interaction, '⛔ Ta komenda wymaga uprawnienia Zarządzanie serwerem, Administrator albo roli WS_Właściciel.');
    return false;
  }

  function statusText(settings, detections) {
    const lines = [
      `🛡️ **Anty-multikonto:** ${settings.enabled ? 'włączone' : 'wyłączone'}`,
      `Minimalny wiek konta: **${settings.minAccountAgeHours} h**`,
      `Okno po karze: **${settings.watchWindowHours} h**`,
      `Tryb średniego podejrzenia: **${settings.actionMode}**`,
      `Timeout: **${settings.timeoutMinutes} min**`,
      `Kanał alertów: ${settings.logChannelId ? `<#${settings.logChannelId}>` : 'kanał logów serwera'}`,
      `Wyjątki: **${settings.whitelistUserIds.length}** użytkowników, **${settings.whitelistRoleIds.length}** ról`,
      'Role `Właściciel` i `WS_Właściciel`, właściciel serwera Discord, administratorzy, boty i whitelist są całkowicie pomijane.',
    ];
    if (detections.length) {
      lines.push('', '**Ostatnie wykrycia:**');
      for (const item of detections.slice(0, 8)) {
        lines.push(`• #${item.id} <@${item.userId}> → ${item.matchedUserId ? `<@${item.matchedUserId}>` : 'brak'} · ${item.confidence} · ${item.status}`);
      }
    } else lines.push('', 'Brak zapisanych wykryć.');
    return lines.join('\n');
  }

  async function command(interaction) {
    if (!interaction.inGuild?.()) return reply(interaction, 'Ta komenda działa tylko na serwerze Discord.');
    if (!await ensureManager(interaction)) return true;
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    const settings = await settingsFor(guild.id);
    if (sub === 'status') {
      const detections = await store.listDetections(guild.id, { limit: 8 });
      return reply(interaction, statusText(settings, detections), { allowedMentions: { parse: [] } });
    }
    if (sub === 'konfiguracja') {
      const patch = {};
      const enabled = interaction.options.getBoolean('wlacz');
      const minAge = interaction.options.getInteger('min_wiek_h');
      const windowHours = interaction.options.getInteger('okno_h');
      const mode = interaction.options.getString('tryb');
      const timeout = interaction.options.getInteger('timeout_min');
      const channel = interaction.options.getChannel('kanal_logow');
      if (enabled != null) patch.enabled = enabled;
      if (minAge != null) patch.minAccountAgeHours = minAge;
      if (windowHours != null) patch.watchWindowHours = windowHours;
      if (mode) patch.actionMode = mode;
      if (timeout != null) patch.timeoutMinutes = timeout;
      if (channel) patch.logChannelId = channel.id;
      const saved = await store.saveSettings(guild.id, { ...settings, ...patch });
      return reply(interaction, `✅ Zapisano konfigurację anty-multikonto.\n${statusText(saved, [])}`);
    }
    if (sub === 'whitelist') {
      const operation = interaction.options.getString('operacja', true);
      const user = interaction.options.getUser('uzytkownik');
      const role = interaction.options.getRole('rola');
      if (!user && !role) return reply(interaction, 'Wskaż użytkownika albo rolę.');
      const next = { ...settings };
      if (user) {
        const ids = new Set(next.whitelistUserIds);
        if (operation === 'dodaj') ids.add(user.id); else ids.delete(user.id);
        next.whitelistUserIds = [...ids];
      }
      if (role) {
        const ids = new Set(next.whitelistRoleIds);
        if (operation === 'dodaj') ids.add(role.id); else ids.delete(role.id);
        next.whitelistRoleIds = [...ids];
      }
      const saved = await store.saveSettings(guild.id, next);
      return reply(interaction, `✅ Zaktualizowano wyjątki. Użytkownicy: ${saved.whitelistUserIds.length}, role: ${saved.whitelistRoleIds.length}.`);
    }
    if (sub === 'wykrycia') {
      const detections = await store.listDetections(guild.id, { limit: 15 });
      return reply(interaction, statusText(settings, detections), { allowedMentions: { parse: [] } });
    }
    if (sub === 'powiaz') {
      const user = interaction.options.getUser('uzytkownik', true);
      const primary = interaction.options.getUser('konto_glowne', true);
      if (user.id === primary.id) return reply(interaction, 'Wskaż dwa różne konta.');
      await store.addLink({
        guildId: guild.id,
        userId: user.id,
        linkedUserId: primary.id,
        reason: interaction.options.getString('powod') || `Powiązano przez ${interaction.user.tag}`,
        createdBy: interaction.user.id,
      });
      return reply(interaction, `✅ Powiązano <@${user.id}> z kontem <@${primary.id}>.`);
    }
    if (sub === 'ban-alt') {
      const user = interaction.options.getUser('uzytkownik', true);
      const member = await guild.members.fetch(user.id).catch(() => null);
      if (member && isAntiAltExempt(member, guild, settings, { staffRoleId: cfg?.staffRoleId })) {
        return reply(interaction, '⛔ Tego użytkownika nie można karać systemem anty-multikonto (Właściciel, WS_Właściciel, administracja, bot albo whitelist).');
      }
      if (user.id === guild.ownerId || user.bot) return reply(interaction, 'Nie można zbanować właściciela serwera ani bota.');
      const primary = interaction.options.getUser('konto_glowne');
      if (primary) {
        await store.addLink({
          guildId: guild.id, userId: user.id, linkedUserId: primary.id,
          reason: interaction.options.getString('powod') || 'Ręczny ban multikonta',
          createdBy: interaction.user.id,
        });
      }
      await guild.members.ban(user.id, { reason: ANTI_ALT_BAN_REASON });
      await store.recordDetection({
        guildId: guild.id, userId: user.id, matchedUserId: primary?.id ?? null,
        confidence: 'high', score: 100, signals: [{ code: 'manual_ban', detail: 'Ręczny ban multikonta' }],
        actionTaken: 'ban', status: 'banned', details: { moderatorId: interaction.user.id },
      });
      await sendLog(guild, settings, new EmbedBuilder()
        .setColor(0xed4245)
        .setTitle('🔨 Ręczny ban multikonta')
        .setDescription(`Użytkownik: <@${user.id}>\nModerator: <@${interaction.user.id}>\nPowód: ${ANTI_ALT_BAN_REASON}`)
        .setTimestamp());
      return reply(interaction, `✅ Zbanowano <@${user.id}> za omijanie kary multikontem.`);
    }
    if (sub === 'bezpieczny') {
      const user = interaction.options.getUser('uzytkownik', true);
      const next = { ...settings, whitelistUserIds: [...new Set([...settings.whitelistUserIds, user.id])] };
      await store.saveSettings(guild.id, next);
      const open = (await store.listDetections(guild.id, { limit: 50 })).filter(item => item.userId === user.id && item.status === 'open');
      for (const item of open) await store.resolveDetection(guild.id, item.id, { status: 'safe', resolvedBy: interaction.user.id, actionTaken: 'whitelist' });
      return reply(interaction, `✅ <@${user.id}> jest oznaczony jako bezpieczny i dodany do wyjątków.`);
    }
    return reply(interaction, 'Nieznana podkomenda anty-multikonto.');
  }

  async function button(interaction) {
    if (!isAntiAltButton(interaction.customId)) return false;
    if (!manager(interaction, cfg?.staffRoleId)) {
      await reply(interaction, '⛔ Tylko administracja może rozpatrzyć alert multikonta.');
      return true;
    }
    const [, , action, rawId] = interaction.customId.split(':');
    const detection = await store.getDetection(interaction.guildId, Number(rawId));
    if (!detection) {
      await reply(interaction, 'To wykrycie nie jest już dostępne.');
      return true;
    }
    const settings = await settingsFor(interaction.guildId);
    if (action === 'ban') {
      const member = await interaction.guild.members.fetch(detection.userId).catch(() => null);
      if (member && isAntiAltExempt(member, interaction.guild, settings, { staffRoleId: cfg?.staffRoleId })) {
        await reply(interaction, '⛔ Tego użytkownika nie można karać systemem anty-multikonto.');
        return true;
      }
      await interaction.guild.members.ban(detection.userId, { reason: ANTI_ALT_BAN_REASON });
      await store.resolveDetection(interaction.guildId, detection.id, { status: 'banned', resolvedBy: interaction.user.id, actionTaken: 'ban' });
      await interaction.update({ content: `✅ Zbanowano <@${detection.userId}> jako multikonto.`, components: [], embeds: interaction.message.embeds }).catch(async () => {
        await reply(interaction, `✅ Zbanowano <@${detection.userId}> jako multikonto.`);
      });
      return true;
    }
    if (action === 'safe') {
      const next = { ...settings, whitelistUserIds: [...new Set([...settings.whitelistUserIds, detection.userId])] };
      await store.saveSettings(interaction.guildId, next);
      await store.resolveDetection(interaction.guildId, detection.id, { status: 'safe', resolvedBy: interaction.user.id, actionTaken: 'whitelist' });
      await interaction.update({ content: `✅ <@${detection.userId}> oznaczony jako bezpieczny.`, components: [], embeds: interaction.message.embeds }).catch(async () => {
        await reply(interaction, `✅ <@${detection.userId}> oznaczony jako bezpieczny.`);
      });
      return true;
    }
    await reply(interaction, 'Nieznana akcja alertu.');
    return true;
  }

  async function savePanelSettings(guild, body) {
    const current = await settingsFor(guild.id);
    const next = normalizeAntiAltSettings({
      ...current,
      enabled: body.enabled ?? current.enabled,
      minAccountAgeHours: body.minAccountAgeHours ?? current.minAccountAgeHours,
      watchWindowHours: body.watchWindowHours ?? current.watchWindowHours,
      actionMode: body.actionMode ?? current.actionMode,
      timeoutMinutes: body.timeoutMinutes ?? current.timeoutMinutes,
      logChannelId: Object.hasOwn(body, 'logChannelId') ? (snowflake(body.logChannelId) || null) : current.logChannelId,
      whitelistUserIds: Array.isArray(body.whitelistUserIds) ? body.whitelistUserIds : current.whitelistUserIds,
      whitelistRoleIds: Array.isArray(body.whitelistRoleIds) ? body.whitelistRoleIds : current.whitelistRoleIds,
    });
    if (next.logChannelId) {
      const channel = await guild.channels.fetch(next.logChannelId).catch(() => null);
      if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
        throw new Error('Wybierz dostępny kanał tekstowy na alerty anty-multikonto.');
      }
    }
    return store.saveSettings(guild.id, next);
  }

  async function panelSnapshot(guild) {
    const settings = await settingsFor(guild.id);
    const detections = await store.listDetections(guild.id, { limit: 25 });
    const channels = await guild.channels.fetch();
    const roles = await guild.roles.fetch();
    return {
      settings,
      detections,
      textChannels: channels.filter(channel => channel && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)).map(channel => ({ id: channel.id, name: channel.name })),
      roles: roles.filter(role => role && role.id !== guild.id && !role.managed).map(role => ({ id: role.id, name: role.name })),
    };
  }

  return {
    command,
    button,
    memberJoined,
    memberVerified,
    guildBanAdd,
    guildBanRemove,
    guildMemberUpdate,
    guildMemberRemove,
    ready,
    inviteChanged,
    recordPunishment,
    evaluateMember,
    savePanelSettings,
    panelSnapshot,
    settingsFor,
    cacheGuildInvites,
  };
}

export async function validateAntiAltPanelBody(body) {
  if (!body || typeof body !== 'object') throw new Error('Sprawdź ustawienia anty-multikonto.');
  if (typeof body.enabled !== 'boolean') throw new Error('Ustaw, czy ochrona ma być włączona.');
  return normalizeAntiAltSettings(body);
}
