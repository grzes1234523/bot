import {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { isGuildOwner } from './guild-store.js';
import {
  LANGUAGE_CHOICES,
  isSupportedLanguage,
  languageByFlag,
  languageName,
  translatorGuild,
  translatorSnapshot,
} from './translator-languages.js';
import { sttConfigured, sttMissingNote, translateText, translationProviders } from './translate.js';
import {
  getVoiceSession,
  joinTranslatorVoice,
  leaveTranslatorVoice,
  missingVoiceChannelPermissions,
  speakInGuild,
  voiceDependencyReport,
  voiceJoinFailureMessage,
  voicePermissionErrorMessage,
  voiceStatusText,
} from './translator-voice.js';

const TRANSLATION_FOOTER = 'StrefaBot • tłumacz';
const TEXT_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread, ChannelType.PrivateThread];
const VOICE_TYPES = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];

const languageOption = (option, name, description, required = true) => option
  .setName(name)
  .setDescription(description)
  .setRequired(required)
  .addChoices(...LANGUAGE_CHOICES);

export const translatorCommands = [
  new SlashCommandBuilder().setName('tlumacz').setDescription('Tłumaczy podany tekst na wybrany język.')
    .addStringOption(o => o.setName('tekst').setDescription('Tekst do przetłumaczenia').setRequired(true).setMinLength(1).setMaxLength(1800))
    .addStringOption(o => languageOption(o, 'jezyk', 'Język tłumaczenia'))
    .addStringOption(o => languageOption(o, 'zrodlo', 'Język źródłowy; pomiń, aby wykryć automatycznie', false)),
  new SlashCommandBuilder().setName('tlumacz-kanal').setDescription('Włącza automatyczne tłumaczenie na kanale tekstowym.').setDMPermission(false)
    .addSubcommand(s => s.setName('wlacz').setDescription('Tłumaczy nowe wiadomości na wybranym kanale.')
      .addStringOption(o => languageOption(o, 'jezyk', 'Język docelowy tłumaczenia'))
      .addChannelOption(o => o.setName('kanal').setDescription('Kanał tekstowy; domyślnie bieżący').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addBooleanOption(o => o.setName('reakcje').setDescription('Czy tłumaczyć po reakcji z flagą (domyślnie tak)')))
    .addSubcommand(s => s.setName('wylacz').setDescription('Wyłącza automatyczne tłumaczenie na kanale.')
      .addChannelOption(o => o.setName('kanal').setDescription('Kanał tekstowy; domyślnie bieżący').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand(s => s.setName('lista').setDescription('Pokazuje zapisane reguły tłumaczenia kanałów.'))
    .addSubcommand(s => s.setName('mostek').setDescription('Łączy dwa kanały dwukierunkowym tłumaczeniem.')
      .addChannelOption(o => o.setName('kanal_a').setDescription('Pierwszy kanał').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
      .addStringOption(o => languageOption(o, 'jezyk_a', 'Język pierwszego kanału'))
      .addChannelOption(o => o.setName('kanal_b').setDescription('Drugi kanał').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
      .addStringOption(o => languageOption(o, 'jezyk_b', 'Język drugiego kanału'))),
  new SlashCommandBuilder().setName('tlumacz-glosowy').setDescription('Tłumacz głosowy: dołącza, odczytuje tłumaczenia i pokazuje stan.').setDMPermission(false)
    .addSubcommand(s => s.setName('dolacz').setDescription('Dołącza do Twojego kanału głosowego i włącza tłumacza.')
      .addStringOption(o => languageOption(o, 'jezyk', 'Język, w którym bot ma mówić', false)))
    .addSubcommand(s => s.setName('mow').setDescription('Tłumaczy tekst i odczytuje go na kanale głosowym.')
      .addStringOption(o => o.setName('tekst').setDescription('Tekst do przetłumaczenia i odczytania').setRequired(true).setMinLength(1).setMaxLength(500))
      .addStringOption(o => languageOption(o, 'jezyk', 'Język odczytu; domyślnie język sesji', false)))
    .addSubcommand(s => s.setName('kanal').setDescription('Łączy kanał tekstowy z odczytem na głos.')
      .addChannelOption(o => o.setName('kanal').setDescription('Kanał, z którego bot czyta wiadomości').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)))
    .addSubcommand(s => s.setName('zatrzymaj').setDescription('Zatrzymuje tłumacza głosowego i rozłącza bota.'))
    .addSubcommand(s => s.setName('status').setDescription('Pokazuje stan tłumacza głosowego.')),
];

translatorCommands[0].setDMPermission(true);
for (const command of translatorCommands.slice(1)) command.setDMPermission(false);

const translatorNames = new Set(translatorCommands.map(command => command.name));
export function isTranslatorCommand(name) { return translatorNames.has(name); }

function manager(interaction, staffRoleId) {
  return isGuildOwner(interaction) || Boolean(
    interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ||
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ||
    (staffRoleId && interaction.member?.roles?.cache?.has?.(staffRoleId)),
  );
}

function translationEmbed({ original, translated, target, detected, author }) {
  return new EmbedBuilder()
    .setColor(0x8b5cf6)
    .setTitle(`🌐 ${languageName(target)}`)
    .setDescription(translated.slice(0, 4000))
    .addFields(
      { name: 'Oryginał', value: original.slice(0, 1000) || '—' },
      { name: 'Wykryty język', value: detected ? languageName(detected) : 'automatycznie', inline: true },
      { name: 'Autor', value: author || '—', inline: true },
    )
    .setFooter({ text: TRANSLATION_FOOTER });
}

function isTranslatorMessage(message) {
  return Boolean(message?.author?.bot && message.embeds?.some(embed => embed.footer?.text === TRANSLATION_FOOTER));
}

export function validateTranslatorPanelBody(body, { textChannelIds = new Set(), voiceChannelIds = new Set() } = {}) {
  if (!body || typeof body !== 'object') throw new Error('Nieprawidłowe dane tłumacza.');
  if (body.action === 'save-voice') {
    if (!isSupportedLanguage(body.targetLang)) throw new Error('Wybierz język tłumacza głosowego.');
    const linked = body.linkedTextChannelId || null;
    if (linked && textChannelIds.size && !textChannelIds.has(linked)) throw new Error('Wybierz kanał tekstowy z listy.');
    return {
      action: 'save-voice',
      targetLang: body.targetLang,
      linkedTextChannelId: linked,
      speakTranslations: body.speakTranslations !== false,
      liveStt: body.liveStt !== false,
      reactionsEnabled: body.reactionsEnabled !== false,
    };
  }
  if (body.action === 'add-rule') {
    if (!body.channelId || (textChannelIds.size && !textChannelIds.has(body.channelId))) throw new Error('Wybierz kanał tekstowy.');
    if (!isSupportedLanguage(body.targetLang)) throw new Error('Wybierz język docelowy.');
    const mode = body.mode === 'bridge' ? 'bridge' : 'auto';
    if (mode === 'bridge') {
      if (!body.bridgeChannelId || body.bridgeChannelId === body.channelId) throw new Error('Mostek wymaga dwóch różnych kanałów.');
      if (textChannelIds.size && !textChannelIds.has(body.bridgeChannelId)) throw new Error('Wybierz drugi kanał mostka.');
      if (!isSupportedLanguage(body.bridgeLang)) throw new Error('Wybierz język drugiego kanału.');
    }
    return {
      action: 'add-rule',
      channelId: body.channelId,
      targetLang: body.targetLang,
      mode,
      bridgeChannelId: mode === 'bridge' ? body.bridgeChannelId : null,
      bridgeLang: mode === 'bridge' ? body.bridgeLang : null,
      reactionsEnabled: body.reactionsEnabled !== false,
    };
  }
  if (body.action === 'remove-rule') {
    if (!body.channelId) throw new Error('Wskaż kanał do usunięcia.');
    return { action: 'remove-rule', channelId: body.channelId };
  }
  throw new Error('Nieznana operacja tłumacza.');
}

export async function saveTranslatorPanel({ featureStore, guildId, body, textChannelIds, voiceChannelIds }) {
  const parsed = validateTranslatorPanelBody(body, { textChannelIds, voiceChannelIds });
  await featureStore.update(state => {
    const guild = translatorGuild(state, guildId);
    if (parsed.action === 'save-voice') {
      guild.voice = {
        targetLang: parsed.targetLang,
        linkedTextChannelId: parsed.linkedTextChannelId,
        speakTranslations: parsed.speakTranslations,
        liveStt: parsed.liveStt,
      };
      guild.reactionsEnabled = parsed.reactionsEnabled;
      return;
    }
    if (parsed.action === 'remove-rule') {
      const current = guild.channels[parsed.channelId];
      delete guild.channels[parsed.channelId];
      if (current?.bridgeChannelId) delete guild.channels[current.bridgeChannelId];
      return;
    }
    guild.channels[parsed.channelId] = {
      targetLang: parsed.targetLang,
      mode: parsed.mode,
      bridgeChannelId: parsed.bridgeChannelId,
      reactionsEnabled: parsed.reactionsEnabled,
      enabled: true,
    };
    if (parsed.mode === 'bridge') {
      guild.channels[parsed.bridgeChannelId] = {
        targetLang: parsed.bridgeLang,
        mode: 'bridge',
        bridgeChannelId: parsed.channelId,
        reactionsEnabled: parsed.reactionsEnabled,
        enabled: true,
      };
    }
  });
  return parsed;
}

export function createTranslatorSystem({ client, featureStore, cfg, reportFailure = () => {} }) {
  const recent = new Map();
  const ephemeral = { flags: MessageFlags.Ephemeral };

  function remember(id) {
    recent.set(id, Date.now());
    if (recent.size > 500) {
      for (const [key, at] of recent) if (Date.now() - at > 10 * 60_000) recent.delete(key);
    }
  }

  function seen(id) {
    return recent.has(id);
  }

  async function reply(interaction, payload) {
    const data = typeof payload === 'string' ? { content: payload, ...ephemeral } : payload;
    if (interaction.deferred || interaction.replied) return interaction.editReply(data);
    return interaction.reply(data);
  }

  async function handleTranslate(interaction) {
    await interaction.deferReply();
    const text = interaction.options.getString('tekst', true);
    const target = interaction.options.getString('jezyk', true);
    const source = interaction.options.getString('zrodlo') || 'auto';
    const result = await translateText(text, target, { source });
    await interaction.editReply({ embeds: [translationEmbed({ original: text, translated: result.text, target, detected: result.detected, author: interaction.user.toString() })] });
  }

  async function handleChannel(interaction) {
    if (!manager(interaction, cfg.staffRoleId)) return reply(interaction, { content: 'Wymagane uprawnienie Zarządzanie serwerem.', ...ephemeral });
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;
    if (sub === 'lista') {
      const snapshot = translatorSnapshot(featureStore.snapshot(), guildId);
      const rules = Object.entries(snapshot.channels);
      if (!rules.length) return reply(interaction, { content: 'Brak zapisanych reguł tłumaczenia kanałów.', ...ephemeral });
      const lines = rules.map(([channelId, rule]) => {
        const mode = rule.mode === 'bridge' ? `mostek → <#${rule.bridgeChannelId}>` : 'automatyczne';
        return `• <#${channelId}> → **${languageName(rule.targetLang)}** (${mode})`;
      });
      return reply(interaction, { content: `Zapisane reguły:\n${lines.join('\n')}`, ...ephemeral });
    }
    if (sub === 'wylacz') {
      const channel = interaction.options.getChannel('kanal') ?? interaction.channel;
      await featureStore.update(state => {
        const guild = translatorGuild(state, guildId);
        const current = guild.channels[channel.id];
        delete guild.channels[channel.id];
        if (current?.bridgeChannelId) delete guild.channels[current.bridgeChannelId];
      });
      return reply(interaction, { content: `Wyłączono tłumaczenie na kanale ${channel}.`, ...ephemeral });
    }
    if (sub === 'wlacz') {
      const channel = interaction.options.getChannel('kanal') ?? interaction.channel;
      if (!TEXT_TYPES.includes(channel.type) && channel.type !== ChannelType.GuildText) {
        return reply(interaction, { content: 'Wybierz kanał tekstowy.', ...ephemeral });
      }
      const targetLang = interaction.options.getString('jezyk', true);
      const reactions = interaction.options.getBoolean('reakcje');
      await featureStore.update(state => {
        const guild = translatorGuild(state, guildId);
        guild.channels[channel.id] = {
          targetLang,
          mode: 'auto',
          bridgeChannelId: null,
          reactionsEnabled: reactions !== false,
          enabled: true,
        };
      });
      return reply(interaction, { content: `Włączono automatyczne tłumaczenie na ${channel} → **${languageName(targetLang)}**.`, ...ephemeral });
    }
    if (sub === 'mostek') {
      const channelA = interaction.options.getChannel('kanal_a', true);
      const channelB = interaction.options.getChannel('kanal_b', true);
      const langA = interaction.options.getString('jezyk_a', true);
      const langB = interaction.options.getString('jezyk_b', true);
      if (channelA.id === channelB.id) return reply(interaction, { content: 'Mostek wymaga dwóch różnych kanałów.', ...ephemeral });
      await featureStore.update(state => {
        const guild = translatorGuild(state, guildId);
        guild.channels[channelA.id] = { targetLang: langA, mode: 'bridge', bridgeChannelId: channelB.id, reactionsEnabled: true, enabled: true };
        guild.channels[channelB.id] = { targetLang: langB, mode: 'bridge', bridgeChannelId: channelA.id, reactionsEnabled: true, enabled: true };
      });
      return reply(interaction, { content: `Połączono ${channelA} (${languageName(langA)}) z ${channelB} (${languageName(langB)}).`, ...ephemeral });
    }
  }

  async function handleVoice(interaction) {
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    if (!guild) return reply(interaction, { content: 'Tłumacz głosowy działa na serwerze Discord.', ...ephemeral });
    const defaults = translatorSnapshot(featureStore.snapshot(), guild.id).voice;

    if (sub === 'status') return reply(interaction, { content: voiceStatusText(guild.id), ...ephemeral });
    if (sub === 'zatrzymaj') {
      const left = leaveTranslatorVoice(guild.id);
      return reply(interaction, { content: left ? 'Zatrzymano tłumacza głosowego.' : 'Tłumacz głosowy nie był uruchomiony.', ...ephemeral });
    }
    if (sub === 'kanal') {
      if (!manager(interaction, cfg.staffRoleId)) return reply(interaction, { content: 'Wymagane uprawnienie Zarządzanie serwerem.', ...ephemeral });
      const channel = interaction.options.getChannel('kanal', true);
      await featureStore.update(state => { translatorGuild(state, guild.id).voice.linkedTextChannelId = channel.id; });
      return reply(interaction, { content: `Wiadomości z ${channel} będą tłumaczone i odczytywane na kanale głosowym.`, ...ephemeral });
    }
    if (sub === 'dolacz') {
      const member = interaction.member?.voice?.channel
        ? interaction.member
        : await guild.members.fetch(interaction.user.id).catch(() => interaction.member);
      const voiceChannel = member?.voice?.channel;
      if (!voiceChannel || !VOICE_TYPES.includes(voiceChannel.type)) {
        return reply(interaction, { content: 'Najpierw dołącz do kanału głosowego.', ...ephemeral });
      }
      const me = guild.members.me ?? await guild.members.fetchMe();
      const missing = missingVoiceChannelPermissions(voiceChannel, me);
      if (missing.length) {
        return reply(interaction, { content: voicePermissionErrorMessage(missing), ...ephemeral });
      }
      const targetLang = interaction.options.getString('jezyk') || defaults.targetLang || 'pl';
      await interaction.deferReply({ ...ephemeral });
      const notices = [];
      try {
        await joinTranslatorVoice({
          guild,
          channel: voiceChannel,
          targetLang,
          textChannelId: defaults.linkedTextChannelId,
          liveStt: defaults.liveStt !== false,
          onNotice: text => notices.push(text),
          onTranscript: async ({ userId, transcript, translated }) => {
            const textChannelId = getVoiceSession(guild.id)?.textChannelId || defaults.linkedTextChannelId || interaction.channelId;
            const textChannel = await guild.channels.fetch(textChannelId).catch(() => null);
            if (textChannel?.isTextBased()) {
              await textChannel.send({
                embeds: [translationEmbed({ original: transcript, translated, target: targetLang, detected: null, author: `<@${userId}>` })],
                allowedMentions: { parse: [] },
              }).catch(() => {});
            }
          },
        });
      } catch (error) {
        reportFailure('Błąd dołączania tłumacza głosowego', error);
        return interaction.editReply({ content: voiceJoinFailureMessage(error, error.voiceDiagnostics) });
      }
      await featureStore.update(state => { translatorGuild(state, guild.id).voice.targetLang = targetLang; });
      const extra = notices[0] ? `\n${notices[0]}` : (defaults.liveStt !== false && !sttConfigured() ? `\n${sttMissingNote()}` : '');
      return interaction.editReply({ content: `Dołączono do ${voiceChannel}. Tłumaczenia będą odczytywane po **${languageName(targetLang)}**.${extra}` });
    }
    if (sub === 'mow') {
      if (!getVoiceSession(guild.id)) return reply(interaction, { content: 'Najpierw użyj `/tlumacz-glosowy dołącz`.', ...ephemeral });
      await interaction.deferReply({ ...ephemeral });
      const text = interaction.options.getString('tekst', true);
      const target = interaction.options.getString('jezyk') || getVoiceSession(guild.id).targetLang;
      const result = await translateText(text, target);
      await speakInGuild(guild.id, result.text, target);
      return interaction.editReply({ content: `Odczytuję po **${languageName(target)}**: ${result.text}` });
    }
  }

  async function command(interaction) {
    if (interaction.commandName === 'tlumacz') return handleTranslate(interaction);
    if (interaction.commandName === 'tlumacz-kanal') return handleChannel(interaction);
    if (interaction.commandName === 'tlumacz-glosowy') return handleVoice(interaction);
  }

  async function postTranslation(channel, payload) {
    if (!channel?.isTextBased?.()) return;
    await channel.send({ ...payload, allowedMentions: { parse: [] } });
  }

  async function translateMessage(message, target, { replyTo = message, destination = message.channel } = {}) {
    const content = String(message.content ?? '').trim();
    if (!content) return null;
    const result = await translateText(content, target);
    const embed = translationEmbed({
      original: content,
      translated: result.text,
      target,
      detected: result.detected,
      author: message.author?.toString?.() ?? '—',
    });
    if (destination.id === message.channelId && replyTo?.reply) {
      await replyTo.reply({ embeds: [embed], allowedMentions: { parse: [] } });
    } else {
      await postTranslation(destination, { embeds: [embed] });
    }
    return result;
  }

  async function maybeSpeakLinked(message, snapshot) {
    const session = getVoiceSession(message.guildId);
    if (!session) return;
    const linked = snapshot.voice.linkedTextChannelId;
    const voiceTextId = message.channelId === session.channelId;
    if (!linked && !voiceTextId) return;
    if (linked && message.channelId !== linked && !voiceTextId) return;
    if (snapshot.voice.speakTranslations === false) return;
    const content = String(message.content ?? '').trim();
    if (!content) return;
    const result = await translateText(content, session.targetLang);
    await session.speak(result.text, session.targetLang);
  }

  async function message(incoming) {
    const message = incoming.partial ? await incoming.fetch().catch(() => null) : incoming;
    if (!message?.guildId || message.author?.bot || isTranslatorMessage(message) || seen(message.id)) return;
    remember(message.id);
    const snapshot = translatorSnapshot(featureStore.snapshot(), message.guildId);
    const rule = snapshot.channels[message.channelId];
    try {
      if (rule?.enabled !== false && rule?.targetLang) {
        if (rule.mode === 'bridge' && rule.bridgeChannelId) {
          const destination = await message.guild.channels.fetch(rule.bridgeChannelId).catch(() => null);
          const peer = snapshot.channels[rule.bridgeChannelId];
          await translateMessage(message, peer?.targetLang || rule.targetLang, { destination: destination ?? message.channel });
        } else {
          await translateMessage(message, rule.targetLang);
        }
      }
      await maybeSpeakLinked(message, snapshot);
    } catch (error) {
      reportFailure('Błąd automatycznego tłumaczenia wiadomości', error);
    }
  }

  async function reaction(incomingReaction, user) {
    if (user?.bot) return;
    const reaction = incomingReaction.partial ? await incomingReaction.fetch().catch(() => null) : incomingReaction;
    const message = reaction?.message?.partial ? await reaction.message.fetch().catch(() => null) : reaction?.message;
    if (!reaction || !message?.guildId || message.author?.bot) return;
    const language = languageByFlag(reaction.emoji?.name);
    if (!language) return;
    const snapshot = translatorSnapshot(featureStore.snapshot(), message.guildId);
    const rule = snapshot.channels[message.channelId];
    if (snapshot.reactionsEnabled === false || rule?.reactionsEnabled === false) return;
    const key = `${message.id}:${language.code}:${user.id}`;
    if (seen(key)) return;
    remember(key);
    try {
      await translateMessage(message, language.code);
    } catch (error) {
      reportFailure('Błąd tłumaczenia po reakcji z flagą', error);
    }
  }

  async function voiceState(oldState, newState) {
    const guildId = newState.guild?.id ?? oldState.guild?.id;
    const session = getVoiceSession(guildId);
    if (!session) return;
    const channel = newState.guild.channels.cache.get(session.channelId);
    const humans = channel?.members?.filter(member => !member.user.bot).size ?? 0;
    if (humans === 0) leaveTranslatorVoice(guildId);
  }

  return {
    command,
    message,
    reaction,
    voiceState,
    providers: translationProviders,
    voiceReport: voiceDependencyReport,
  };
}
