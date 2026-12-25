import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ChannelType, EmbedBuilder, SlashCommandBuilder, PermissionFlagsBits, MessageFlags } from 'discord.js';
import { isGuildOwner } from './guild-store.js';
import { loadReleases } from './changelog-releases.js';
import { everyoneRoleId, loadGuildRoles, memberOverwrite, roleIsOnGuild, roleOverwrite } from './permission-overwrites.js';

export const CHANGELOG_CHANNEL_NAME = 'informacja-bot';
export const DEFAULT_CHANGELOG_CHANNEL_ID = '1570530877379977296';
const SECTION_LABELS = [['zmienione', 'Zmienione'], ['dodane', 'Dodane'], ['usuniete', 'Usunięte']];
const SHA_RE = /^[0-9a-f]{7,40}$/i;
const TYPE_LABELS = { dodano: 'Dodano', zmieniono: 'Zmieniono', usunieto: 'Usunięto' };
const AREA_LABELS = { bot: 'Bot Discord', strona: 'Strona internetowa' };

export function resolveChangelogChannelId(guildId, { primaryGuildId, channelId } = {}) {
  if (!primaryGuildId || String(guildId) !== String(primaryGuildId)) return '';
  if (channelId === undefined || channelId === null) return DEFAULT_CHANGELOG_CHANNEL_ID;
  const value = String(channelId).trim();
  return /^\d{17,20}$/.test(value) ? value : '';
}

function changelogOptions(logOrOptions) {
  if (typeof logOrOptions === 'function') return { log: logOrOptions };
  return { log: console.error, ...(logOrOptions ?? {}) };
}

function adminOverwrites(guild, me, staffRoleId, roles) {
  const everyoneId = everyoneRoleId(guild);
  const overwrites = [];
  const seen = new Set();
  if (everyoneId) {
    seen.add(String(everyoneId));
    overwrites.push(roleOverwrite(everyoneId, { deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }));
  }
  for (const role of roles?.values?.() ?? []) {
    if (!role?.id || seen.has(String(role.id))) continue;
    if (!role.permissions?.has?.(PermissionFlagsBits.Administrator)) continue;
    seen.add(String(role.id));
    overwrites.push(roleOverwrite(role.id, {
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
      deny: [PermissionFlagsBits.SendMessages],
    }));
  }
  if (staffRoleId && !seen.has(String(staffRoleId)) && roleIsOnGuild(guild, staffRoleId, roles)) {
    seen.add(String(staffRoleId));
    overwrites.push(roleOverwrite(staffRoleId, {
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
      deny: [PermissionFlagsBits.SendMessages],
    }));
  }
  if (me?.id && !seen.has(String(me.id))) {
    overwrites.push(memberOverwrite(me.id, {
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory],
    }));
  }
  return overwrites;
}

async function restrictToAdmins(channel, guild, me, staffRoleId, roles, log, label) {
  if (!me.permissions?.has?.(PermissionFlagsBits.ManageChannels)) {
    log(`Brak uprawnienia Zarządzanie kanałami na ${label}. Uprawnienia kanału informacji nie zostały zmienione.`);
    return;
  }
  if (!channel.permissionOverwrites?.set) return;
  try {
    await channel.permissionOverwrites.set(adminOverwrites(guild, me, staffRoleId, roles), 'Kanał informacji bota widoczny tylko dla administracji');
  } catch (error) {
    log(`Nie zmieniono uprawnień kanału informacji na ${label}: ${error.message}`);
  }
}

function canPost(channel, me) {
  return channel.permissionsFor?.(me)?.has?.([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]) !== false;
}

function isoDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date().toISOString().slice(0, 10) : date.toISOString().slice(0, 10);
}

function gitLogHead(cwd = process.cwd()) {
  if (!fs.existsSync(path.join(cwd, '.git'))) return null;
  try {
    const raw = execFileSync('git', ['log', '-1', '--format=%H%x1f%s%x1f%cI'], {
      cwd, encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const [sha, subject, committedAt] = raw.split('\x1f');
    if (!SHA_RE.test(sha || '')) return null;
    return { sha: sha.toLowerCase(), subject: String(subject || '').trim(), date: isoDate(committedAt) };
  } catch {
    return null;
  }
}

export function resolveDeployInfo(env = process.env, { cwd = process.cwd(), gitLog = gitLogHead } = {}) {
  const envSha = String(env.RENDER_GIT_COMMIT || env.SOURCE_VERSION || env.GIT_COMMIT || '').trim();
  const branch = String(env.RENDER_GIT_BRANCH || env.GIT_BRANCH || '').trim();
  const git = typeof gitLog === 'function' ? gitLog(cwd) : null;
  const sha = SHA_RE.test(envSha) ? envSha.toLowerCase() : git?.sha;
  if (!sha) return null;
  const short = sha.slice(0, 7);
  return {
    sha,
    shortSha: short,
    branch: branch || '',
    subject: String(git?.subject || env.RENDER_GIT_COMMIT_MESSAGE || '').trim(),
    date: git?.date || isoDate(new Date()),
    id: `deploy-${short}`,
  };
}

export function deployRelease(info) {
  const short = info.shortSha || String(info.sha || '').slice(0, 7);
  const subject = String(info.subject || '').trim().slice(0, 240);
  const added = subject
    ? `Wdrożono commit ${short}: ${subject}`
    : `Wdrożono wersję ${String(info.date || '').replaceAll('-', '.')} (${short}).`;
  return {
    id: info.id || `deploy-${short}`,
    version: short,
    date: info.date || isoDate(new Date()),
    zmienione: info.branch ? [`Gałąź wdrożenia: ${info.branch}.`] : [],
    dodane: [added.slice(0, 300)],
    usuniete: [],
  };
}

export function changelogEmbed(release, publishedAt = new Date()) {
  const entry = typeof release.version === 'string' && Array.isArray(release.zmienione) ? release : loadReleases([release])[0];
  const when = publishedAt instanceof Date ? publishedAt : new Date(publishedAt);
  const field = items => (items.length ? items.map(item => `• ${item}`).join('\n') : '—').slice(0, 1024);
  return new EmbedBuilder()
    .setColor(0x9d5cff)
    .setTitle(`Aktualizacja ${entry.version}`.slice(0, 256))
    .setDescription(`Data: ${entry.date}`)
    .addFields(...SECTION_LABELS.map(([key, name]) => ({ name, value: field(entry[key]) })))
    .setFooter({ text: 'informacja-bot' })
    .setTimestamp(Number.isNaN(when.getTime()) ? new Date() : when);
}

export function manualChangelogEmbed(entry, publishedAt = new Date()) {
  const when = publishedAt instanceof Date ? publishedAt : new Date(publishedAt);
  const type = TYPE_LABELS[entry?.type] || 'Aktualizacja';
  const area = AREA_LABELS[entry?.area] || 'Projekt';
  return new EmbedBuilder()
    .setColor(0x9d5cff)
    .setTitle(`Aktualizacja • ${type}`.slice(0, 256))
    .setDescription(String(entry?.description || '').slice(0, 4096) || '—')
    .addFields(
      { name: 'Rodzaj', value: type, inline: true },
      { name: 'Obszar', value: area, inline: true },
    )
    .setFooter({ text: 'informacja-bot' })
    .setTimestamp(Number.isNaN(when.getTime()) ? new Date() : when);
}

function isTextChannel(channel, guild) {
  return channel?.type === ChannelType.GuildText && (!channel.guildId || channel.guildId === guild.id);
}

async function fetchConfiguredChannel(guild, configuredId) {
  const fetched = await guild.channels?.fetch?.(configuredId).catch(() => null);
  if (isTextChannel(fetched, guild)) return fetched;
  const cached = guild.channels?.cache?.get?.(configuredId) ?? null;
  return isTextChannel(cached, guild) ? cached : null;
}

async function listGuildChannels(guild) {
  const cache = guild.channels?.cache;
  const cached = [...(cache?.values?.() ?? [])];
  if (cached.some(channel => channel?.type === ChannelType.GuildText && String(channel.name || '').toLowerCase() === CHANGELOG_CHANNEL_NAME)) {
    return cached;
  }
  if (typeof guild.channels?.fetch === 'function') {
    const fetched = await guild.channels.fetch().catch(() => null);
    if (fetched?.values) return [...fetched.values()];
  }
  return cached;
}

async function usableChannel(channel, guild, me, staffRoleId, roles, log, label, missingMessage) {
  await restrictToAdmins(channel, guild, me, staffRoleId, roles, log, label);
  if (!canPost(channel, me)) {
    log(missingMessage);
    return null;
  }
  return channel;
}

export async function ensureChangelogChannel(guild, logOrOptions = console.error) {
  const options = changelogOptions(logOrOptions);
  const log = options.log;
  const label = `${guild?.name || 'serwer'} (${guild?.id || 'bez id'})`;
  const me = guild?.members?.me ?? await guild?.members?.fetchMe?.().catch(() => null);
  if (!me) {
    log(`Kanał informacji bota: bot nie widzi siebie na ${label}.`);
    return null;
  }
  const { roles } = await loadGuildRoles(guild);
  const configuredId = resolveChangelogChannelId(guild?.id, options);
  if (configuredId) {
    const channel = await fetchConfiguredChannel(guild, configuredId);
    if (channel) {
      return usableChannel(channel, guild, me, options.staffRoleId, roles, log, label,
        `Kanał ${configuredId} na ${label} istnieje, ale bot nie może wysyłać wiadomości.`);
    }
    log(`CHANGELOG_CHANNEL_ID ${configuredId} nie jest kanałem tekstowym na ${label}. Używam kanału informacja-bot.`);
  }
  const existing = (await listGuildChannels(guild)).find(channel => channel?.type === ChannelType.GuildText && String(channel.name || '').toLowerCase() === CHANGELOG_CHANNEL_NAME);
  if (existing) {
    return usableChannel(existing, guild, me, options.staffRoleId, roles, log, label,
      `Kanał informacja-bot na ${label} istnieje, ale bot nie może wysyłać wiadomości.`);
  }
  if (!me.permissions?.has?.(PermissionFlagsBits.ManageChannels)) {
    log(`Brak uprawnienia Zarządzanie kanałami na ${label}. Nie utworzono kanału informacja-bot.`);
    return null;
  }
  try {
    return await guild.channels.create({
      name: CHANGELOG_CHANNEL_NAME,
      type: ChannelType.GuildText,
      topic: 'Informacje o zmianach, dodatkach i usunięciach w bocie oraz na stronie. Widoczne dla administracji.',
      permissionOverwrites: adminOverwrites(guild, me, options.staffRoleId, roles),
      reason: 'Kanał informacji o zmianach bota',
    });
  } catch (error) {
    log(`Nie utworzono kanału informacja-bot na ${label}: ${error.message}`);
    return null;
  }
}

function postedReleaseIds(record, channel) {
  if (Array.isArray(record)) return String(channel?.name || '').toLowerCase() === CHANGELOG_CHANNEL_NAME ? record : [];
  if (record?.channelId === channel?.id && Array.isArray(record.ids)) return record.ids;
  return [];
}

async function rememberPosts(featureStore, guildId, channel, ids) {
  await featureStore.update(state => {
    state.changelogPosts ??= {};
    const current = postedReleaseIds(state.changelogPosts[guildId], channel);
    state.changelogPosts[guildId] = { channelId: channel.id, ids: [...new Set([...current, ...ids])] };
  });
}

function deployFromOptions(options) {
  if (options.deploy === null || options.deploy === false) return null;
  if (options.deploy && typeof options.deploy === 'object') {
    const sha = String(options.deploy.sha || options.deploy.shortSha || '').trim();
    if (!sha) return null;
    const short = (options.deploy.shortSha || sha).slice(0, 7).toLowerCase();
    return {
      sha,
      shortSha: short,
      branch: String(options.deploy.branch || '').trim(),
      subject: String(options.deploy.subject || '').trim(),
      date: options.deploy.date || isoDate(new Date()),
      id: options.deploy.id || `deploy-${short}`,
    };
  }
  return resolveDeployInfo(options.env ?? process.env, { cwd: options.cwd, gitLog: options.gitLog });
}

export async function publishGuildChangelog(guild, featureStore, logOrOptions = console.error) {
  const options = changelogOptions(logOrOptions);
  const log = options.log;
  try {
    const channel = await ensureChangelogChannel(guild, options);
    if (!channel) return { posted: [] };
    const posted = [];
    const known = new Set(postedReleaseIds(featureStore.snapshot().changelogPosts?.[guild.id], channel));
    const pending = loadReleases().filter(release => !known.has(release.id))
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    for (const release of pending) {
      await channel.send({ embeds: [changelogEmbed(release, new Date())] });
      await rememberPosts(featureStore, guild.id, channel, [release.id]);
      posted.push(release.id);
      known.add(release.id);
    }
    const deploy = deployFromOptions(options);
    if (deploy?.id && !known.has(deploy.id)) {
      if (posted.length === 0) {
        await channel.send({ embeds: [changelogEmbed(deployRelease(deploy), new Date())] });
        posted.push(deploy.id);
      }
      await rememberPosts(featureStore, guild.id, channel, [deploy.id]);
    }
    return { posted };
  } catch (error) {
    log(`Nie udało się opublikować informacji bota na ${guild?.name || guild?.id}: ${error.message}`);
    return { posted: [] };
  }
}

export function canPublishChangelog(interaction, staffRoleId) {
  if (isGuildOwner(interaction)) return true;
  if (interaction.memberPermissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  if (interaction.memberPermissions?.has?.(PermissionFlagsBits.ManageGuild)) return true;
  const roles = interaction.member?.roles?.cache;
  return Boolean(staffRoleId && (roles?.has?.(staffRoleId) || roles?.has?.(String(staffRoleId))));
}

async function respondChangelog(interaction, content) {
  if (interaction.deferred || interaction.replied) return interaction.editReply({ content });
  return interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

export const changelogCommands = [
  new SlashCommandBuilder().setName('aktualizacja').setDescription('Dodaj wpis do historii zmian bota i strony').setDMPermission(false)
    .addStringOption(option => option.setName('typ').setDescription('Rodzaj zmiany').setRequired(true)
      .addChoices({name:'Dodano',value:'dodano'},{name:'Zmieniono',value:'zmieniono'},{name:'Usunięto',value:'usunieto'}))
    .addStringOption(option => option.setName('obszar').setDescription('Czego dotyczy zmiana').setRequired(true)
      .addChoices({name:'Bot Discord',value:'bot'},{name:'Strona',value:'strona'}))
    .addStringOption(option => option.setName('opis').setDescription('Opis aktualizacji (maks. 1000 znaków)').setRequired(true).setMaxLength(1000)),
];

export async function handleChangelogCommand(interaction, featureStore, logOrOptions = console.error) {
  const options = changelogOptions(logOrOptions);
  if (!canPublishChangelog(interaction, options.staffRoleId)) {
    return interaction.reply({ content:'Tylko właściciel, administrator, osoba z uprawnieniem Zarządzanie serwerem albo rola obsługi może publikować aktualizacje.', flags:MessageFlags.Ephemeral });
  }
  const type=interaction.options.getString('typ',true);
  const area=interaction.options.getString('obszar',true);
  const description=interaction.options.getString('opis',true).trim();
  if (!['dodano','zmieniono','usunieto'].includes(type) || !['bot','strona'].includes(area) || !description || description.length>1000) {
    return interaction.reply({content:'Nieprawidłowe dane aktualizacji.',flags:MessageFlags.Ephemeral});
  }
  if (!interaction.deferred && !interaction.replied && typeof interaction.deferReply === 'function') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
  }
  const entry = { type, area, description, timestamp: new Date().toISOString(), authorId: interaction.user.id };
  await featureStore.update(state=>{
    state.changelog ??= {};
    const entries=Array.isArray(state.changelog[interaction.guildId])?state.changelog[interaction.guildId]:[];
    state.changelog[interaction.guildId]=[entry,...entries].slice(0,200);
  });
  let posted = false;
  try {
    const channel = interaction.guild ? await ensureChangelogChannel(interaction.guild, options) : null;
    if (channel) {
      await channel.send({ embeds: [manualChangelogEmbed(entry)] });
      posted = true;
    }
  } catch (error) {
    options.log(`Nie udało się wysłać wpisu /aktualizacja na kanał informacji: ${error.message}`);
  }
  const content = posted
    ? '✅ Aktualizacja zapisana na stronie i wysłana na kanał informacji bota.'
    : '✅ Aktualizacja zapisana. Pojawi się na stronie po odświeżeniu. Nie udało się wysłać embedu na kanał informacji bota.';
  return respondChangelog(interaction, content);
}
