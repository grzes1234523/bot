import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withTimeout } from './async-operation.js';
import { levelSettings, levelRanking, levelPanelRanking, levelForXp, xpForLevel, validateLevelSettings } from './levels.js';
import { renderLevelCardPng } from './level-card.js';
import { activeBackground, generateLevelBackground, rememberBackground, resetBackground, validateLevelCardImage } from './level-card-background.js';
import { createLevelChannel } from './level-channel.js';
import { welcomeSettings, configureWelcome, farewellSettings, configureFarewell } from './welcome.js';
import { communitySettings, saveCommunitySettings, decideIdea } from './community.js';
import { LANGUAGE_CHOICES, translatorSnapshot } from './translator-languages.js';
import { saveTranslatorPanel } from './translator.js';
import { sttConfigured, sttMissingNote, translationProviders } from './translate.js';
import { logSettings, logEvents, saveLogSettings } from './log-settings.js';
import { authorizeBackupExport, backupExportToNdjson, buildBackupExport, protectedLogSettings, validateProtectedLogSettings } from './protected-logs.js';
import { createProtectedLogStore } from './protected-log-store.js';
import { createAntiAltStore } from './anti-alt-store.js';
import { createAntiAltSystem, validateAntiAltPanelBody } from './anti-alt.js';
import { readServerStatistics } from './server-statistics.js';
import { guildStore, botInvite, memberHasAdminAccess } from './guild-store.js';
import { VERIFY_CUSTOM_ID } from './verification.js';
import { ensureVerificationChannelVisibility, syncGuildRolePermissions } from './role-permissions.js';
import { millionaireSummary } from './millionaires.js';
import { fetchUserGuilds, fetchBotGuildIds, chooseHomeGuild, manageableGuilds as selectManageableGuilds } from './guild-discovery.js';
import { loadReleases } from './changelog-releases.js';
import { ActionRowBuilder, AutoModerationActionType, AutoModerationRuleEventType, AutoModerationRuleTriggerType, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, PermissionFlagsBits } from 'discord.js';

const PANEL_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'panel');
const API = 'https://discord.com/api/v10';
const sessions = new Map();
const SESSION_TTL = 8 * 60 * 60 * 1000;

const json = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};

function memberCanManagePanel(member, guild) {
  return memberHasAdminAccess(member, guild);
}

async function resolveGuildMember(guild, userId) {
  if (!guild?.members?.fetch || !userId) return null;
  return guild.members.fetch({ user: userId, force: true }).catch(() => guild.members.fetch(userId).catch(() => null));
}

async function expandManageableGuilds(client, userId, oauthGuilds, botIds) {
  const extraIds = [];
  for (const info of oauthGuilds ?? []) {
    if (!info?.id || extraIds.includes(info.id) || !botIds?.has?.(info.id)) continue;
    if (info.owner === true) continue;
    try { if ((BigInt(info.permissions ?? '0') & (8n | 32n)) !== 0n) continue; } catch { /* sprawdź rolę członka */ }
    const guild = client.guilds.cache.get(info.id) ?? await client.guilds.fetch?.(info.id).catch(() => null);
    if (!guild) continue;
    if (typeof guild.roles?.fetch === 'function' && !(guild.roles.cache?.size > 1)) await guild.roles.fetch().catch(() => null);
    const member = await resolveGuildMember(guild, userId);
    if (memberCanManagePanel(member, guild)) extraIds.push(info.id);
  }
  return selectManageableGuilds(oauthGuilds, extraIds);
}

async function readJson(req, maxBytes = 8192) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('Treść żądania jest za duża.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function cookieSignature(id, secret) {
  return crypto.createHmac('sha256', secret).update(id).digest('hex');
}

function parseSession(req, secret) {
  const raw = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith('strefa_panel='))?.slice('strefa_panel='.length);
  if (!raw) return null;
  const [id, signature] = raw.split('.');
  if (!id || !signature) return null;
  const expected = Buffer.from(cookieSignature(id, secret));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  const session = sessions.get(id);
  if (!session || Date.now() - session.createdAt > SESSION_TTL) {
    sessions.delete(id);
    return null;
  }
  return { id, value: session };
}

function setSessionCookie(res, id, secret, baseUrl) {
  const secure = baseUrl.startsWith('https://') ? '; Secure' : '';
  res.setHeader('Set-Cookie', `strefa_panel=${id}.${cookieSignature(id, secret)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL / 1000}${secure}`);
}

export function startPanelServer({ client, getApplications: rootGetApplications, getGuildApplications, featureStore: rootFeatureStore, discordMode = 'gateway', getWorkerStatus, refreshData, workerStatusTimeoutMs = 2000, refreshDataTimeoutMs = 2000, protectedLogStore, antiAltStore }) {
  const logArchive = protectedLogStore ?? null;
  const getLogArchive = async () => logArchive ?? createProtectedLogStore();
  const getAntiAltStore = async () => antiAltStore ?? createAntiAltStore();
  const antiAltPanel = async () => createAntiAltSystem({ client, store: await getAntiAltStore(), featureStore: rootFeatureStore, cfg: { guildId: PRIMARY_GUILD_ID } });
  if (!['gateway', 'rest'].includes(discordMode)) throw new Error('Nieznany tryb połączenia panelu z Discordem.');
  const creatingLevelChannel = new Set();
  // The panel's REST access and the worker's Gateway connection are independent.
  const isDiscordAvailable = () => discordMode === 'rest' || client.isReady();
  const connectionStatus = async (guildId = PRIMARY_GUILD_ID) => {
    if (discordMode === 'gateway') {
      const ready = client.isReady();
      return { botReady: ready, discordReady: ready, botStatus: ready ? 'online' : 'offline', botLastSeen: null, lastError: null };
    }
    let worker = { botReady: null, botStatus: 'unknown', botLastSeen: null, lastError: null };
    if (getWorkerStatus) {
      const unavailable = { botReady: null, botStatus: 'unavailable', botLastSeen: null, lastError: null };
      try {
        worker = await withTimeout(() => getWorkerStatus(guildId), workerStatusTimeoutMs) ?? unavailable;
      } catch { worker = unavailable; }
    }
    const lastError = worker.botStatus === 'online' || worker.botReady === true ? null : (worker.lastError ?? null);
    return { ...worker, lastError, discordReady: isDiscordAvailable() };
  };
  const { CLIENT_ID = '', CLIENT_SECRET = '', GUILD_ID: PRIMARY_GUILD_ID = '', PANEL_BASE_URL = 'http://localhost:3000', PANEL_SESSION_SECRET = '', PANEL_HOST = '127.0.0.1' } = process.env;
  const panelPort = Number(process.env.PORT || process.env.PANEL_PORT || 3000);
  const baseUrl = PANEL_BASE_URL.replace(/\/+$/, '');
  const redirectUri = `${baseUrl}/auth/discord/callback`;
  const configReady = Boolean(CLIENT_ID && CLIENT_SECRET && PRIMARY_GUILD_ID && PANEL_SESSION_SECRET.length >= 32);

  const server = http.createServer(async (req, res) => {
    const requestUrl = new URL(req.url || '/', 'http://localhost');
    const route = requestUrl.pathname;
    const sessionAtStart = configReady ? parseSession(req, PANEL_SESSION_SECRET) : null;
    const GUILD_ID = sessionAtStart?.value.guildId || PRIMARY_GUILD_ID;
    const featureStore = guildStore(rootFeatureStore, GUILD_ID, PRIMARY_GUILD_ID);
    let selectedApplications;
    const getApplications = () => selectedApplications ?? (GUILD_ID === PRIMARY_GUILD_ID ? rootGetApplications() : []);
    try {
      if (req.method === 'GET' && route === '/invite') {
        res.writeHead(302, { Location: botInvite(CLIENT_ID) }); return res.end();
      }
      if (req.method === 'GET' && route === '/health') {
        return json(res, 200, { ok: true, ...await connectionStatus(), panelConfigured: configReady });
      }

      if (req.method === 'GET' && route === '/auth/discord') {
        if (!configReady) return res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Uzupełnij CLIENT_SECRET i PANEL_SESSION_SECRET w pliku .env, a potem uruchom ponownie bota.');
        const id = crypto.randomBytes(32).toString('hex');
        const session = { createdAt: Date.now(), oauthState: crypto.randomBytes(32).toString('hex') };
        sessions.set(id, session);
        setSessionCookie(res, id, PANEL_SESSION_SECRET, baseUrl);
        const params = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: redirectUri, response_type: 'code', scope: 'identify guilds', state: session.oauthState });
        res.writeHead(302, { Location: `https://discord.com/oauth2/authorize?${params}` });
        return res.end();
      }

      if (req.method === 'GET' && route === '/auth/discord/callback') {
        const current = parseSession(req, PANEL_SESSION_SECRET);
        const code = requestUrl.searchParams.get('code');
        const state = requestUrl.searchParams.get('state');
        if (requestUrl.searchParams.has('error')) return res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Logowanie Discord anulowane. Możesz wrócić do panelu.');
        if (!configReady) return res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Panel OAuth2 nie jest skonfigurowany. Uzupełnij CLIENT_SECRET i PANEL_SESSION_SECRET w lokalnym pliku .env, sprawdź PANEL_BASE_URL, a potem uruchom bota ponownie.');
        if (!current || !code || !state || state !== current.value.oauthState) return res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Sesja logowania wygasła albo jest nieprawidłowa. Wróć do panelu i zaloguj się ponownie.');

        const tokenResponse = await fetch(`${API}/oauth2/token`, {
          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
        });
        if (!tokenResponse.ok) {
          const oauthError = await tokenResponse.json().catch(() => ({}));
          console.error('Discord OAuth token exchange rejected:', tokenResponse.status, oauthError.error ?? 'unknown');
          throw new Error(`Discord odrzucił wymianę kodu OAuth2 (${oauthError.error ?? 'unknown'}).`);
        }
        const token = await tokenResponse.json();
        const authHeaders = { Authorization: `Bearer ${token.access_token}` };
        const [userResponse, guilds] = await Promise.all([
          fetch(`${API}/users/@me`, { headers: authHeaders }),
          fetchUserGuilds(token.access_token),
        ]);
        if (!userResponse.ok) throw new Error('Discord nie zwrócił danych konta.');
        const user = await userResponse.json();
        const botIds = await fetchBotGuildIds(client, discordMode);
        const manageableGuilds = await expandManageableGuilds(client, user.id, guilds, botIds);
        const selected = chooseHomeGuild(manageableGuilds, botIds, PRIMARY_GUILD_ID);
        if (selected && !client.guilds.cache.has(selected.id) && client.guilds.fetch) await client.guilds.fetch(selected.id);
        const selectedGuild = selected ? client.guilds.cache.get(selected.id) : null;
        if (selectedGuild?.channels?.fetch && selectedGuild?.roles?.fetch) await Promise.all([selectedGuild.channels.fetch(), selectedGuild.roles.fetch()]);
        const newId = crypto.randomBytes(32).toString('hex');
        sessions.delete(current.id);
        sessions.set(newId, { createdAt: Date.now(), discordAccessToken: token.access_token, guildListUpdatedAt: Date.now(), user: { id: user.id, username: user.global_name || user.username }, guildId: selected?.id || PRIMARY_GUILD_ID, manageableGuilds, botGuildIds: [...botIds], canManage: Boolean(selected) });
        setSessionCookie(res, newId, PANEL_SESSION_SECRET, baseUrl);
        res.writeHead(302, { Location: '/#server-control' });
        return res.end();
      }

      if (req.method === 'POST' && route === '/auth/logout') {
        const current = parseSession(req, PANEL_SESSION_SECRET);
        if (current) sessions.delete(current.id);
        res.writeHead(204, { 'Set-Cookie': 'strefa_panel=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
        return res.end();
      }

      if ((req.method === 'GET' || req.method === 'POST') && route.startsWith('/api/')) {
        const current = configReady ? parseSession(req, PANEL_SESSION_SECRET) : null;
        if (req.method === 'GET' && route === '/api/logs/backup') {
          const access = authorizeBackupExport(req, { session: current });
          if (!access.ok) return json(res, 401, { error: 'Wymagane logowanie panelu albo token NAS_LOG_BACKUP_TOKEN.' });
          const archive = await getLogArchive();
          const since = requestUrl.searchParams.get('since');
          const guildFilter = access.via === 'panel' ? GUILD_ID : (requestUrl.searchParams.get('guildId') || null);
          const payload = buildBackupExport({
            logs: await archive.listLogs({ guildId: guildFilter, since, limit: 5000 }),
            deletions: await archive.listDeletions({ guildId: guildFilter, since, limit: 5000 }),
            since,
          });
          if (String(req.headers.accept ?? '').includes('application/x-ndjson') || requestUrl.searchParams.get('format') === 'ndjson') {
            res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
            return res.end(backupExportToNdjson(payload));
          }
          return json(res, 200, payload);
        }
        if (route === '/api/guilds') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (requestUrl.searchParams.get('refresh') === '1' || Date.now() - (current.value.guildListUpdatedAt || 0) >= 60000) {
            try {
              const guilds = await fetchUserGuilds(current.value.discordAccessToken);
              const botIds = await fetchBotGuildIds(client, discordMode);
              current.value.botGuildIds = [...botIds];
              current.value.manageableGuilds = await expandManageableGuilds(client, current.value.user.id, guilds, botIds);
              current.value.guildListUpdatedAt = Date.now();
            } catch (error) { return json(res, error.status === 401 ? 401 : 502, { error: error.status === 401 ? error.message : 'Nie można odświeżyć serwerów z Discorda. Spróbuj ponownie.', needsLogin: error.status === 401 }); }
          }
          if (req.method === 'GET') {
            const botIds = await fetchBotGuildIds(client, discordMode);
            current.value.botGuildIds = [...botIds];
            return json(res, 200, { selected: GUILD_ID, guilds: (current.value.manageableGuilds ?? []).map(guild => ({ ...guild, installed: botIds.has(guild.id), invite: botInvite(CLIENT_ID, guild.id) })) });
          }
          if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
          const body = await readJson(req), id = String(body.guildId ?? '');
          if (!(current.value.manageableGuilds ?? []).some(guild => guild.id === id)) return json(res, 403, { error: 'Nie zarządzasz tym serwerem. Zaloguj się ponownie po zmianie uprawnień.' });
          const guild = client.guilds.cache.get(id) ?? await client.guilds.fetch?.(id).catch(() => null);
          if (!guild) return json(res, 400, { error: 'Najpierw dodaj bota do tego serwera.' });
          const member = await resolveGuildMember(guild, current.value.user.id);
          if (!memberCanManagePanel(member, guild)) return json(res, 403, { error: 'Nie masz już uprawnienia Zarządzanie serwerem.' });
          await Promise.all([guild.channels.fetch(), guild.roles.fetch()]);
          current.value.guildId = id; current.value.canManage = true;
          return json(res, 200, { ok: true, guildId: id });
        }
        if (current?.value.user && req.headers['x-guild-id'] && req.headers['x-guild-id'] !== GUILD_ID) return json(res, 409, { error: 'Serwer został zmieniony w innej karcie. Odśwież stronę przed zapisaniem.' });
        if (current?.value.user && current.value.canManage && client.guilds.cache.get(GUILD_ID)?.members?.fetch) {
          const guild = client.guilds.cache.get(GUILD_ID);
          const member = await resolveGuildMember(guild, current.value.user.id);
          if (!memberCanManagePanel(member, guild)) { current.value.canManage = false; return json(res, 403, { error: 'Brak uprawnienia Zarządzanie serwerem. Zaloguj się ponownie po zmianie uprawnień.' }); }
        }
        if (route === '/api/session') {
          if (!current?.value.user) return json(res, 401, { authenticated: false, configured: configReady });
          const guild = client.guilds.cache.get(GUILD_ID);
          return json(res, 200, { authenticated: true, user: current.value.user, canManage: current.value.canManage, guildId: GUILD_ID, ...await connectionStatus(GUILD_ID), guildName: guild?.name || 'Serwer Discord', guildIcon: guild?.iconURL({ size: 128 }) || null });
        }
        if (current?.value.user && current.value.canManage && refreshData) {
          try { await withTimeout(refreshData, refreshDataTimeoutMs); }
          catch { return json(res, 503, { error: 'Nie można odświeżyć danych ze wspólnej bazy. Spróbuj ponownie za chwilę.' }); }
        }
        if (current?.value.user && current.value.canManage && getGuildApplications && ['/api/recruitment', '/api/statistics'].includes(route)) {
          try { selectedApplications = await withTimeout(() => getGuildApplications(GUILD_ID), refreshDataTimeoutMs); }
          catch { return json(res, 503, { error: 'Nie można pobrać rekrutacji tego serwera.' }); }
        }
        if (req.method === 'POST' && current?.value.user && current.value.canManage && req.headers.origin === new URL(baseUrl).origin) {
          const actor = { id: current.value.user.id, name: current.value.user.username };
          res.once('finish', () => {
            if (res.statusCode < 200 || res.statusCode >= 300) return;
            const entry = { id: crypto.randomUUID(), at: new Date().toISOString(), guildId: GUILD_ID, actor, route, action: ({ '/api/logs': 'Zmieniono logi', '/api/logs/protection': 'Zmieniono ochronę logów', '/api/welcome': 'Zmieniono powitania', '/api/farewell': 'Zmieniono pożegnania', '/api/levels': 'Zmieniono poziomy', '/api/levels/channel': 'Utworzono lub wybrano kanał poziomów', '/api/community': 'Zmieniono zabawy lub pomysły', '/api/economy/settings': 'Zmieniono ekonomię', '/api/tickets/panels': 'Zmieniono panel ticketów', '/api/moderation': 'Zmieniono moderację', '/api/automod': 'Zmieniono Auto Mod', '/api/verification': 'Zmieniono weryfikację', '/api/auto-channels': 'Zmieniono auto kanały', '/api/voice-support': 'Zmieniono wsparcie głosowe', '/api/translator': 'Zmieniono tłumacza', '/api/anti-alt': 'Zmieniono ochronę anty-multikonto' })[route] || 'Zmieniono ustawienia panelu' };
            featureStore.update(state => { state.panelActivity = [...(state.panelActivity ?? []), entry].slice(-1000); }).catch(error => console.error('Nie udało się zapisać aktywności panelu:', error.message));
          });
        }
        if (route === '/api/logs') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Wymagane uprawnienie Zarządzanie serwerem.' });
          const guild = client.guilds.cache.get(GUILD_ID);
          if (!guild || !isDiscordAvailable()) return json(res, 503, { error: 'Brak połączenia z Discordem.' });
          if (req.method === 'POST') {
            if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
            try { await saveLogSettings({ guild, featureStore, body: await readJson(req) }); return json(res, 200, { ok: true }); }
            catch (error) { return json(res, 400, { error: error.message }); }
          }
          const state = featureStore.snapshot(), channels = await guild.channels.fetch();
          return json(res, 200, { settings: logSettings(state), channelId: state.logChannelId || (GUILD_ID === PRIMARY_GUILD_ID ? process.env.LOG_CHANNEL_ID : null) || null, eventTypes: logEvents, entries: (state.botLogs ?? []).filter(entry => entry.guildId === GUILD_ID).slice(-100).reverse(), categories: channels.filter(c => c?.type === ChannelType.GuildCategory).map(c => ({ id:c.id,name:c.name })), channels: channels.filter(c => c && [ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(c.type)).map(c => ({ id:c.id,name:c.name,categoryId:c.parentId })) });
        }
        if (route === '/api/logs/protection') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Wymagane uprawnienie Zarządzanie serwerem.' });
          if (req.method === 'POST') {
            if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
            try {
              const settings = validateProtectedLogSettings(await readJson(req));
              await featureStore.update(state => { state.protectedLogs = settings; });
              return json(res, 200, { ok: true, settings: protectedLogSettings(featureStore.snapshot()) });
            } catch (error) { return json(res, 400, { error: error.message }); }
          }
          const archive = await getLogArchive();
          return json(res, 200, {
            settings: protectedLogSettings(featureStore.snapshot()),
            deletions: await archive.listDeletions({ guildId: GUILD_ID, limit: 50 }),
          });
        }
        if (route === '/api/translator') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Wymagane uprawnienie Zarządzanie serwerem.' });
          const guild = client.guilds.cache.get(GUILD_ID);
          if (!guild || !isDiscordAvailable()) return json(res, 503, { error: 'Brak połączenia z Discordem.' });
          const channels = await guild.channels.fetch();
          const textChannels = channels.filter(c => c && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(c.type)).map(c => ({ id: c.id, name: c.name, categoryId: c.parentId }));
          const voiceChannels = channels.filter(c => c && [ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(c.type)).map(c => ({ id: c.id, name: c.name }));
          if (req.method === 'POST') {
            if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
            try {
              await saveTranslatorPanel({
                featureStore: rootFeatureStore,
                guildId: GUILD_ID,
                body: await readJson(req),
                textChannelIds: new Set(textChannels.map(channel => channel.id)),
                voiceChannelIds: new Set(voiceChannels.map(channel => channel.id)),
              });
              return json(res, 200, { ok: true });
            } catch (error) { return json(res, 400, { error: error.message }); }
          }
          const snapshot = translatorSnapshot(rootFeatureStore.snapshot(), GUILD_ID);
          return json(res, 200, {
            languages: LANGUAGE_CHOICES,
            channels: snapshot.channels,
            voice: snapshot.voice,
            reactionsEnabled: snapshot.reactionsEnabled,
            textChannels,
            voiceChannels,
            providers: translationProviders(),
            sttConfigured: sttConfigured(),
            sttNote: sttConfigured() ? 'Rozpoznawanie mowy jest skonfigurowane.' : sttMissingNote(),
          });
        }
        if (route === '/api/community' || route === '/api/activity') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Wymagane uprawnienie Zarządzanie serwerem.' });
          const guild = client.guilds.cache.get(GUILD_ID);
          if (!guild || !isDiscordAvailable()) return json(res, 503, { error: 'Brak połączenia z Discordem.' });
          if (route === '/api/activity') {
            if (req.method !== 'GET') return json(res, 405, { error: 'Historia jest dostępna tylko do odczytu.' });
            const state = featureStore.snapshot(), users = levelRanking(state, GUILD_ID), g = state.community?.guilds?.[GUILD_ID];
            return json(res, 200, { messages: users.reduce((sum, u) => sum + (u.messageCount || 0), 0), voiceMinutes: users.reduce((sum, u) => sum + (u.voiceMinutes || 0), 0), draws: g?.draws ?? 0, quizzes: g?.quizCount ?? 0, miniGames: g?.miniGamesPlayed ?? 0, millionaires: g?.millionairesPlayed ?? 0, ideas: g?.ideas?.length ?? 0, entries: (state.panelActivity ?? []).filter(entry => entry.guildId === GUILD_ID).slice(-100).reverse() });
          }
          if (req.method === 'POST') {
            if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
            try {
              const body = await readJson(req);
              if (body.action === 'decide') await decideIdea({ guild, featureStore, id: body.id, status: body.status, actorId: current.value.user.id });
              else await saveCommunitySettings({ guild, featureStore, body });
              return json(res, 200, { ok: true });
            } catch (error) { return json(res, 400, { error: error.message }); }
          }
          const state = featureStore.snapshot(), channels = await guild.channels.fetch();
          return json(res, 200, { settings: communitySettings(state, GUILD_ID), millionaires: millionaireSummary(state, GUILD_ID), ideas: (state.community?.guilds?.[GUILD_ID]?.ideas ?? []).slice(-100).reverse().map(idea => ({ ...idea, votes: { yes: Object.values(idea.votes).filter(v => v === 'yes').length, no: Object.values(idea.votes).filter(v => v === 'no').length } })), categories: channels.filter(c => c?.type === ChannelType.GuildCategory).map(c => ({ id: c.id, name: c.name })), channels: channels.filter(c => c && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(c.type)).map(c => ({ id: c.id, name: c.name, categoryId: c.parentId })) });
        }
        if (route === '/api/welcome' || route === '/api/farewell') {
          const settingsFor = route === '/api/farewell' ? farewellSettings : welcomeSettings;
          const configure = route === '/api/farewell' ? configureFarewell : configureWelcome;
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Potrzebujesz uprawnienia Zarządzanie serwerem.' });
          const guild = client.guilds.cache.get(GUILD_ID);
          if (!guild || !isDiscordAvailable()) return json(res, 503, { error: 'Brak połączenia z Discordem.' });
          if (req.method === 'POST') {
            if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
            try {
              const settings = await configure({ guild, featureStore, body: await readJson(req, 3 * 1024 * 1024) });
              return json(res, 200, { ok: true, settings });
            } catch (error) { return json(res, 400, { error: error.message }); }
          }
          const channels = await guild.channels.fetch();
          return json(res, 200, { settings: settingsFor(featureStore.snapshot(), GUILD_ID), categories: channels.filter(c => c?.type === ChannelType.GuildCategory).map(c => ({ id: c.id, name: c.name })), channels: channels.filter(c => c && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(c.type)).map(c => ({ id: c.id, name: c.name, categoryId: c.parentId })) });
        }
        if (route === '/api/levels/background' || route === '/api/levels/card.png') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Potrzebujesz uprawnienia Zarządzanie serwerem.' });
          const record = () => featureStore.snapshot().levelCardBackgrounds?.[GUILD_ID] ?? {};
          if (route === '/api/levels/card.png') {
            if (req.method !== 'GET') return json(res, 405, { error: 'Podgląd jest dostępny tylko do odczytu.' });
            const active = activeBackground(record());
            const mine = levelRanking(featureStore.snapshot(), GUILD_ID).find(item => item.id === current.value.user.id) ?? { xp: 0 };
            const level = levelForXp(mine.xp);
            const png = await renderLevelCardPng({
              displayName: current.value.user.username,
              username: current.value.user.username,
              level,
              progress: Math.max(0, (Number(mine.xp) || 0) - xpForLevel(level)),
              needed: xpForLevel(level + 1) - xpForLevel(level),
              backgroundBuffer: active?.data ? Buffer.from(active.data, 'base64') : undefined,
            });
            res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
            return res.end(png);
          }
          if (req.method === 'GET') {
            const currentBg = record();
            return json(res, 200, { hasSaved: Boolean(currentBg.saved?.data), hasDraft: Boolean(currentBg.draft?.data), version: currentBg.version ?? currentBg.saved?.version ?? 0, source: (currentBg.draft ?? currentBg.saved)?.source ?? null });
          }
          if (req.method !== 'POST') return json(res, 405, { error: 'Nieobsługiwana metoda.' });
          if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
          try {
            const body = await readJson(req, 6 * 1024 * 1024);
            const action = String(body.action ?? '');
            if (action === 'reset') {
              const saved = await featureStore.update(state => resetBackground(state, GUILD_ID));
              return json(res, 200, { ok: true, version: saved.version, hasSaved: false, hasDraft: false, source: null });
            }
            if (action === 'save') {
              const draft = record().draft;
              if (!draft?.data) return json(res, 400, { error: 'Najpierw wgraj zdjęcie albo wygeneruj tło.' });
              const saved = await featureStore.update(state => rememberBackground(state, GUILD_ID, { bytes: Buffer.from(draft.data, 'base64'), mime: draft.mime, source: draft.source, draft: false }));
              return json(res, 200, { ok: true, version: saved.version, hasSaved: true, hasDraft: false, source: saved.saved.source });
            }
            let bytes, mime, source;
            if (action === 'upload') {
              const image = validateLevelCardImage(body);
              bytes = image.bytes; mime = image.mime; source = 'upload';
            } else if (action === 'generate') {
              bytes = await generateLevelBackground(body.prompt);
              mime = 'image/png'; source = 'generated';
            } else return json(res, 400, { error: 'Nieznana akcja tła.' });
            const saved = await featureStore.update(state => rememberBackground(state, GUILD_ID, { bytes, mime, source, draft: true }));
            return json(res, 200, { ok: true, hasDraft: true, hasSaved: Boolean(saved.saved?.data), version: saved.version ?? 0, source });
          } catch (error) {
            return json(res, 400, { error: error.message || 'Nie udało się zapisać tła.' });
          }
        }
        if (route === '/api/levels' || route === '/api/levels/channel') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Potrzebujesz uprawnienia Zarządzanie serwerem.' });
          const guild = client.guilds.cache.get(GUILD_ID);
          if (!isDiscordAvailable() || !guild) return json(res, 503, { error: 'Brak połączenia z serwerem Discord.' });
          if (route === '/api/levels/channel') {
            if (req.method !== 'POST') return json(res, 405, { error: 'Użyj przycisku Utwórz kanał w panelu.' });
            if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
            if (creatingLevelChannel.has(guild.id)) return json(res, 409, { error: 'Kanał jest właśnie tworzony. Poczekaj chwilę.' });
            creatingLevelChannel.add(guild.id);
            try {
              const body = await readJson(req);
              const result = await createLevelChannel({ guild, featureStore, categoryId: body?.categoryId });
              return json(res, 200, result);
            } catch (error) { console.error('Tworzenie kanału poziomów:', error.message); return json(res, 400, { error: 'Nie udało się utworzyć kanału. Sprawdź kategorię oraz uprawnienia bota: Zarządzanie kanałami, Wyświetlanie kanałów i Wysyłanie wiadomości.' }); }
            finally { creatingLevelChannel.delete(guild.id); }
          }
          if (req.method === 'POST') {
            if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
            let settings;
            try { settings = validateLevelSettings(await readJson(req)); }
            catch (error) { return json(res, 400, { error: error.message }); }
            const roles = await guild.roles.fetch();
            const me = guild.members.me ?? await guild.members.fetchMe();
            if (settings.announcementChannelId) {
              const channel = await guild.channels.fetch(settings.announcementChannelId).catch(() => null);
              if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) || !channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) return json(res, 400, { error: 'Wybierz kanał tekstowy, w którym bot może wyświetlać kanał i wysyłać wiadomości.' });
            }
            for (const reward of settings.rewards) {
              const role = roles.get(reward.roleId);
              if (!role || role.id === guild.id || role.managed || !role.editable || !me.permissions.has(PermissionFlagsBits.ManageRoles)) return json(res, 400, { error: 'Bot musi mieć Zarządzanie rolami, a nagrody muszą być poniżej jego najwyższej roli.' });
            }
            await featureStore.update(state => {
              state.levels ??= { guilds: {} };
              state.levels.guilds ??= {};
              const levels = state.levels.guilds[GUILD_ID] ??= { users: {} };
              levels.settings = settings;
            });
            return json(res, 200, { ok: true });
          }
          const state = featureStore.snapshot();
          const ranking = levelRanking(state, GUILD_ID);
          const roles = await guild.roles.fetch();
          const channels = await guild.channels.fetch();
          return json(res, 200, { settings: levelSettings(state, GUILD_ID), ranking: levelPanelRanking(state, GUILD_ID), totals: { users: ranking.length, xp: ranking.reduce((sum, user) => sum + user.xp, 0), voiceMinutes: ranking.reduce((sum, user) => sum + user.voiceMinutes, 0) }, roles: roles.filter(role => role && role.id !== guild.id && !role.managed && role.editable).map(role => ({ id: role.id, name: role.name })), categories: channels.filter(channel => channel?.type === ChannelType.GuildCategory).map(channel => ({ id: channel.id, name: channel.name })), channels: channels.filter(channel => channel && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)).map(channel => ({ id: channel.id, name: channel.name })) });
        }
        if (route === '/api/recruitment') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Potrzebujesz uprawnienia Administrator lub Zarządzanie serwerem.' });
          if (!isDiscordAvailable() || !client.guilds.cache.has(GUILD_ID)) return json(res, 503, { error: 'Bot nie jest połączony ze skonfigurowanym serwerem.' });
          const applications = Object.values(getApplications()).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
          const counts = { pending: 0, accepted: 0, rejected: 0, closed: 0 };
          for (const app of applications) if (Object.hasOwn(counts, app.status)) counts[app.status]++;
          return json(res, 200, { counts, applications: applications.slice(0, 50).map(({ id, status, createdAt, decisionAt }) => ({ id, status, createdAt, decisionAt })) });
        }
        if (route === '/api/features') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Potrzebujesz uprawnienia Administrator lub Zarządzanie serwerem.' });
          if (!isDiscordAvailable() || !client.guilds.cache.has(GUILD_ID)) return json(res, 503, { error: 'Bot nie jest połączony ze skonfigurowanym serwerem.' });
          const state = featureStore.snapshot();
          return json(res, 200, { automations: {
            autoChannels: Boolean(state.autoChannels?.joinChannelId),
            automod: Boolean(state.automod?.ruleId || state.automod?.keywords?.length),
            logs: Boolean(state.logChannelId),
            tickets: Boolean(state.tickets?.categoryId),
            verification: Boolean(state.verification?.roleId),
          } });
        }
        if (route === '/api/automod') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Potrzebujesz uprawnienia Administrator lub Zarządzanie serwerem.' });
          if (!isDiscordAvailable()) return json(res, 503, { error: 'Bot nie jest połączony z Discordem.' });
          const guild = client.guilds.cache.get(GUILD_ID);
          if (!guild) return json(res, 503, { error: 'Bot nie ma dostępu do skonfigurowanego serwera.' });
          const botMember = guild.members.me ?? await guild.members.fetchMe();
          if (!botMember.permissions.has(PermissionFlagsBits.ManageGuild)) return json(res, 403, { error: 'Bot potrzebuje uprawnienia Zarządzanie serwerem, aby konfigurować reguły Auto Mod.' });
          const state = featureStore.snapshot().automod;
          const rules = await guild.autoModerationRules.fetch();
          let rule = (state.ruleId ? rules.get(state.ruleId) : null) ?? rules.find(item => item.name === 'Strefa Auto Mod — blokowane frazy') ?? null;
          const keywords = [...new Set((rule?.triggerMetadata.keywordFilter ?? state.keywords ?? []).map(value => String(value).toLowerCase()))];
          if (req.method === 'GET') return json(res, 200, { keywords, enabled: rule?.enabled ?? state.enabled !== false, configured: Boolean(rule), ruleId: rule?.id ?? null });
          if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
          const body = await readJson(req);
          const action = String(body.action ?? '');
          if (action === 'toggle') {
            const enabled = Boolean(body.enabled);
            if (enabled && !rule) return json(res, 400, { error: 'Najpierw dodaj co najmniej jedną blokowaną frazę.' });
            if (rule && rule.enabled !== enabled) await rule.edit({ enabled }, `Auto Mod ${enabled ? 'włączony' : 'wyłączony'} przez ${current.value.user.username}`);
            await featureStore.update(data => { data.automod.enabled = enabled; if (rule) data.automod.ruleId = rule.id; });
            return json(res, 200, { keywords, enabled, configured: Boolean(rule), ruleId: rule?.id ?? null });
          }
          const phrase = String(body.phrase ?? '').trim().toLowerCase();
          if (!phrase || phrase.length > 60) return json(res, 400, { error: 'Fraza musi mieć od 1 do 60 znaków.' });
          let updatedKeywords = [...keywords];
          if (action === 'add') {
            if (updatedKeywords.includes(phrase)) return json(res, 400, { error: 'Ta fraza jest już na liście.' });
            if (updatedKeywords.length >= 1000) return json(res, 400, { error: 'Osiągnięto limit 1000 fraz w jednej regule.' });
            updatedKeywords.push(phrase);
          } else if (action === 'remove') {
            if (!updatedKeywords.includes(phrase)) return json(res, 404, { error: 'Nie znaleziono tej frazy na liście.' });
            updatedKeywords = updatedKeywords.filter(item => item !== phrase);
          } else return json(res, 400, { error: 'Nieznana operacja Auto Mod.' });
          const enabled = state.enabled !== false;
          const reason = `${action === 'add' ? 'Dodano' : 'Usunięto'} frazę Auto Mod z panelu WWW`;
          if (!updatedKeywords.length) {
            if (rule) await rule.delete(reason);
            rule = null;
          } else if (rule) {
            await rule.edit({ triggerMetadata: { keywordFilter: updatedKeywords }, enabled }, reason);
          } else {
            rule = await guild.autoModerationRules.create({
              name: 'Strefa Auto Mod — blokowane frazy',
              eventType: AutoModerationRuleEventType.MessageSend,
              triggerType: AutoModerationRuleTriggerType.Keyword,
              triggerMetadata: { keywordFilter: updatedKeywords },
              actions: [{ type: AutoModerationActionType.BlockMessage, metadata: { customMessage: 'Ta fraza jest zablokowana przez Auto Mod.' } }],
              enabled,
              reason,
            });
          }
          await featureStore.update(data => { data.automod.keywords = updatedKeywords; data.automod.ruleId = rule?.id ?? null; data.automod.enabled = enabled; });
          return json(res, 200, { keywords: updatedKeywords, enabled: rule?.enabled ?? enabled, configured: Boolean(rule), ruleId: rule?.id ?? null });
        }
        if (route === '/api/server-control') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Potrzebujesz uprawnienia Administrator lub Zarządzanie serwerem.' });
          if (!isDiscordAvailable()) return json(res, 503, { error: 'Bot nie jest połączony z Discordem.' });
          const guild = client.guilds.cache.get(GUILD_ID);
          if (!guild) return json(res, 503, { error: 'Bot nie ma dostępu do skonfigurowanego serwera.' });
          const channels = await guild.channels.fetch();
          const botMember = guild.members.me ?? await guild.members.fetchMe();
          const channelList = channels.filter(channel => channel && channel.type !== ChannelType.GuildCategory).map(channel => {
            const permissions = channel.permissionsFor(botMember);
            const text = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia].includes(channel.type);
            const accessible = Boolean(permissions?.has(PermissionFlagsBits.ViewChannel));
            const canSend = text && Boolean(permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]));
            return { id: channel.id, name: channel.name, type: text ? 'tekstowy' : 'głosowy', parentName: channel.parent?.name ?? 'Bez kategorii', slowmode: channel.rateLimitPerUser ?? 0, accessible, canSend };
          }).sort((a, b) => a.parentName.localeCompare(b.parentName, 'pl') || a.name.localeCompare(b.name, 'pl'));
          return json(res, 200, {
            server: { id: guild.id, name: guild.name, icon: guild.iconURL({ size: 128 }), memberCount: readServerStatistics(featureStore.snapshot().serverStatistics, GUILD_ID)?.members ?? guild.memberCount ?? 0 },
            channels: channelList,
            counts: { servers: (current.value.manageableGuilds ?? []).filter(item => (current.value.botGuildIds ?? []).includes(item.id)).length || 1, channels: channelList.length, ready: channelList.filter(channel => channel.canSend).length, needsAttention: channelList.filter(channel => !channel.accessible).length },
          });
        }
        if (route === '/api/anti-alt') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Potrzebujesz uprawnienia Administrator lub Zarządzanie serwerem.' });
          if (!isDiscordAvailable()) return json(res, 503, { error: 'Bot nie jest połączony z Discordem.' });
          const guild = client.guilds.cache.get(GUILD_ID);
          if (!guild) return json(res, 503, { error: 'Bot nie ma dostępu do skonfigurowanego serwera.' });
          const system = await antiAltPanel();
          if (req.method === 'GET') return json(res, 200, await system.panelSnapshot(guild));
          if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
          const body = await readJson(req);
          const settings = await system.savePanelSettings(guild, await validateAntiAltPanelBody(body));
          return json(res, 200, { ...(await system.panelSnapshot(guild)), settings });
        }
        if (route === '/api/moderation/settings') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Potrzebujesz uprawnienia Administrator lub Zarządzanie serwerem.' });
          if (!isDiscordAvailable()) return json(res, 503, { error: 'Bot nie jest połączony z Discordem.' });
          const guild = client.guilds.cache.get(GUILD_ID);
          if (!guild) return json(res, 503, { error: 'Bot nie ma dostępu do skonfigurowanego serwera.' });
          const channels = await guild.channels.fetch();
          const roles = await guild.roles.fetch();
          const state = featureStore.snapshot();
          if (req.method === 'GET') return json(res, 200, {
            moderation: state.moderation,
            logChannelId: state.logChannelId,
            textChannels: channels.filter(channel => channel && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)).map(channel => ({ id: channel.id, name: channel.name })),
            roles: roles.filter(role => role && role.id !== guild.id && !role.managed).map(role => ({ id: role.id, name: role.name })),
          });
          if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
          const body = await readJson(req);
          const logChannelId = String(body.logChannelId ?? '');
          const logChannel = logChannelId ? channels.get(logChannelId) : null;
          if (logChannelId && (!logChannel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(logChannel.type))) return json(res, 400, { error: 'Wybierz dostępny kanał tekstowy do logów.' });
          if (logChannel) {
            const botMember = guild.members.me ?? await guild.members.fetchMe();
            if (!logChannel.permissionsFor(botMember)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) return json(res, 400, { error: 'Bot potrzebuje dostępu, wysyłania wiadomości i osadzania linków w kanale logów.' });
          }
          const allowedKeys = ['viewWarnings', 'kick', 'warn', 'timeout', 'ban', 'slowmode'];
          const permissions = {};
          for (const key of allowedKeys) {
            const ids = Array.isArray(body.permissions?.[key]) ? [...new Set(body.permissions[key].map(String))] : [];
            if (ids.length > 10 || ids.some(id => !roles.has(id) || roles.get(id).managed || id === guild.id)) return json(res, 400, { error: 'Sprawdź role wybrane przy uprawnieniach moderacji.' });
            permissions[key] = ids;
          }
          const protectedRoleIds = Array.isArray(body.protectedRoleIds) ? [...new Set(body.protectedRoleIds.map(String))] : [];
          if (protectedRoleIds.length > 25 || protectedRoleIds.some(id => !roles.has(id) || roles.get(id).managed || id === guild.id)) return json(res, 400, { error: 'Sprawdź role chronione.' });
          await featureStore.update(data => {
            data.moderation = { permissions, protectedRoleIds, hierarchyEnabled: Boolean(body.hierarchyEnabled) };
            data.logChannelId = logChannel?.id ?? null;
          });
          return json(res, 200, { moderation: featureStore.snapshot().moderation, logChannelId: featureStore.snapshot().logChannelId });
        }
        if (route === '/api/verification/panel') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Potrzebujesz uprawnienia Administrator lub Zarządzanie serwerem.' });
          if (!isDiscordAvailable()) return json(res, 503, { error: 'Bot nie jest połączony z Discordem.' });
          const guild = client.guilds.cache.get(GUILD_ID);
          if (!guild) return json(res, 503, { error: 'Bot nie ma dostępu do skonfigurowanego serwera.' });
          const [channels, roles] = await Promise.all([guild.channels.fetch(), guild.roles.fetch()]);
          const state = featureStore.snapshot().verification;
          if (req.method === 'GET') return json(res, 200, {
            config: { ...state, channelName: channels.get(state.channelId)?.name ?? null, roleName: roles.get(state.roleId)?.name ?? null },
            textChannels: channels.filter(channel => channel && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)).map(channel => ({ id: channel.id, name: channel.name })),
            roles: roles.filter(role => role && role.id !== guild.id && !role.managed).map(role => ({ id: role.id, name: role.name })),
          });
          if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
          const body = await readJson(req);
          const title = String(body.title ?? '').trim();
          const description = String(body.description ?? '').trim();
          const buttonLabel = String(body.buttonLabel ?? '').trim();
          const channel = channels.get(String(body.channelId ?? ''));
          const role = roles.get(String(body.roleId ?? ''));
          if (!title || title.length > 256 || !description || description.length > 3500 || !buttonLabel || buttonLabel.length > 80) return json(res, 400, { error: 'Uzupełnij tytuł, opis i tekst przycisku. Limit opisu to 3500 znaków.' });
          if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) return json(res, 400, { error: 'Wybierz dostępny kanał tekstowy.' });
          if (!role || role.id === guild.id || role.managed) return json(res, 400, { error: 'Wybierz dostępną rolę weryfikacji.' });
          const botMember = guild.members.me ?? await guild.members.fetchMe();
          if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles) || role.position >= botMember.roles.highest.position) return json(res, 400, { error: 'Bot potrzebuje uprawnienia Zarządzanie rolami, a wybrana rola musi być niżej od roli bota.' });
          const channelPermissions = channel.permissionsFor(botMember);
          if (!channelPermissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) return json(res, 400, { error: 'Bot potrzebuje dostępu, wysyłania wiadomości i osadzania linków w wybranym kanale.' });
          const payload = {
            embeds: [new EmbedBuilder().setColor(0x43b581).setTitle(title).setDescription(description)],
            components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(VERIFY_CUSTOM_ID).setLabel(buttonLabel).setEmoji('✅').setStyle(ButtonStyle.Success))],
            allowedMentions: { parse: [] },
          };
          const oldChannel = state.channelId ? channels.get(state.channelId) : null;
          const oldMessage = oldChannel?.isTextBased() ? await oldChannel.messages.fetch(state.messageId).catch(() => null) : null;
          let message;
          if (oldMessage && oldChannel.id === channel.id) { await oldMessage.edit(payload); message = oldMessage; }
          else {
            message = await channel.send(payload);
            if (oldMessage) await oldMessage.delete().catch(() => {});
          }
          await featureStore.update(data => { data.verification = { ...data.verification, roleId: role.id, channelId: channel.id, messageId: message.id, title, description, buttonLabel }; });
          const publishedVerification = { ...featureStore.snapshot().verification, channelId: channel.id, roleId: role.id };
          await syncGuildRolePermissions(guild, {
            featureStore,
            primaryGuildId: PRIMARY_GUILD_ID,
            verification: publishedVerification,
            reason: 'Uprawnienia roli weryfikacji po publikacji panelu StrefaBot',
          }).catch(error => console.warn(`verification role_permissions_failed guildId=${guild.id} roleId=${role.id} error=${error.message}`));
          await ensureVerificationChannelVisibility(guild, {
            settings: publishedVerification,
            extraChannels: [channel],
            reason: 'Panel weryfikacji StrefaBot',
          }).catch(error => console.warn(`verification channel_visibility_failed guildId=${guild.id} channelId=${channel.id} error=${error.message}`));
          console.log(`verification panel_published guildId=${guild.id} roleId=${role.id} channelId=${channel.id} messageId=${message.id}`);
          return json(res, 200, { ok: true, config: { roleId: role.id, channelId: channel.id, messageId: message.id, title, description, buttonLabel, channelName: channel.name, roleName: role.name, messageUrl: message.url } });
        }
        if (route === '/api/auto-channels' || route === '/api/voice-support') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Potrzebujesz uprawnienia Administrator lub Zarządzanie serwerem.' });
          if (!isDiscordAvailable()) return json(res, 503, { error: 'Bot nie jest połączony z Discordem.' });
          const guild = client.guilds.cache.get(GUILD_ID);
          if (!guild) return json(res, 503, { error: 'Bot nie ma dostępu do skonfigurowanego serwera.' });
          const channels = await guild.channels.fetch();
          const roles = route === '/api/voice-support' ? await guild.roles.fetch() : null;
          const state = featureStore.snapshot();
          if (req.method === 'GET') {
            const voiceChannels = channels.filter(channel => channel && channel.type === ChannelType.GuildVoice).map(channel => ({ id: channel.id, name: channel.name, parentName: channel.parent?.name ?? 'Bez kategorii' })).sort((a, b) => a.parentName.localeCompare(b.parentName, 'pl') || a.name.localeCompare(b.name, 'pl'));
            if (route === '/api/auto-channels') return json(res, 200, {
              config: state.autoChannels,
              voiceChannels,
              categories: channels.filter(channel => channel?.type === ChannelType.GuildCategory).map(channel => ({ id: channel.id, name: channel.name })),
              createdCount: state.autoChannels.createdIds?.length ?? 0,
            });
            return json(res, 200, {
              config: state.voiceSupport,
              voiceChannels,
              roles: roles.filter(role => role && role.id !== guild.id && !role.managed).map(role => ({ id: role.id, name: role.name })),
            });
          }
          if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
          const body = await readJson(req);
          if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { error: 'Nieprawidłowe ustawienia kanałów.' });
          const channelId = String(body.channelId ?? '');
          const selectedChannel = channels.get(channelId);
          if (!selectedChannel || selectedChannel.type !== ChannelType.GuildVoice) return json(res, 400, { error: 'Wybierz dostępny kanał głosowy.' });
          if (route === '/api/auto-channels') {
            const categoryId = String(body.categoryId ?? '');
            const category = categoryId ? channels.get(categoryId) : null;
            const template = String(body.template ?? 'Kanał {name}').trim();
            if (categoryId && category?.type !== ChannelType.GuildCategory) return json(res, 400, { error: 'Wybierz dostępną kategorię.' });
            if (!template || template.length > 80) return json(res, 400, { error: 'Szablon nazwy musi mieć od 1 do 80 znaków.' });
            const me = guild.members.me ?? await guild.members.fetchMe();
            if (!me.permissions.has(PermissionFlagsBits.ManageChannels) || !me.permissions.has(PermissionFlagsBits.MoveMembers)) return json(res, 400, { error: 'Bot potrzebuje uprawnień Zarządzanie kanałami i Przenoszenie członków.' });
            await featureStore.update(data => { data.autoChannels.joinChannelId = selectedChannel.id; data.autoChannels.categoryId = category?.id ?? null; data.autoChannels.template = template; });
            return json(res, 200, { config: featureStore.snapshot().autoChannels });
          }
          const roleId = String(body.supportRoleId ?? '');
          const role = roleId ? roles.get(roleId) : null;
          if (roleId && (!role || role.managed || role.id === guild.id)) return json(res, 400, { error: 'Wybierz dostępną rolę obsługi.' });
          await featureStore.update(data => { data.voiceSupport.channelId = selectedChannel.id; data.voiceSupport.supportRoleId = role?.id ?? null; });
          return json(res, 200, { config: featureStore.snapshot().voiceSupport });
        }
        if (route === '/api/statistics') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Potrzebujesz uprawnienia Administrator lub Zarządzanie serwerem.' });
          if (!isDiscordAvailable()) return json(res, 503, { error: 'Bot nie jest połączony z Discordem.' });
          const guild = client.guilds.cache.get(GUILD_ID);
          if (!guild) return json(res, 503, { error: 'Bot nie ma dostępu do skonfigurowanego serwera.' });
          const channels = guild.channels.cache;
          const statistics = readServerStatistics(featureStore.snapshot().serverStatistics, GUILD_ID);
          if (!statistics) return json(res, 503, { error: 'Oczekuję na aktualne statystyki z bota. Spróbuj ponownie za chwilę.' });
          const applications = Object.values(getApplications());
          const economy = featureStore.snapshot();
          const totalCoins = Object.values(economy.economy).reduce((sum, account) => sum + (Number(account.balance) || 0) + (Number(account.bank) || 0), 0);
          const countStatus = status => applications.filter(app => app.status === status).length;
          return json(res, 200, {
            server: guild.name,
            online: statistics.online,
            members: statistics.members,
            humans: statistics.humans,
            bots: statistics.bots,
            textChannels: channels.filter(channel => [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia].includes(channel.type)).size,
            voiceChannels: channels.filter(channel => [ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(channel.type)).size,
            categories: channels.filter(channel => channel.type === ChannelType.GuildCategory).size,
            applications: { pending: countStatus('pending'), accepted: countStatus('accepted'), rejected: countStatus('rejected'), closed: countStatus('closed') },
            economy: { accounts: Object.keys(economy.economy).length, totalCoins, currency: economy.economyConfig.currencySymbol },
            createdTimestamp: guild.createdTimestamp,
            updatedAt: statistics.updatedAt,
          });
        }
        if (route === '/api/economy/settings') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Potrzebujesz uprawnienia Administrator lub Zarządzanie serwerem.' });
          if (!isDiscordAvailable() || !client.guilds.cache.has(GUILD_ID)) return json(res, 503, { error: 'Bot nie jest połączony ze skonfigurowanym serwerem.' });
          if (req.method === 'GET') return json(res, 200, featureStore.snapshot().economyConfig);
          if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
          const body = await readJson(req);
          const currencySymbol = String(body.currencySymbol ?? '').trim();
          const numericFields = ['initialBank', 'initialWallet', 'dailyReward', 'workMin', 'workMax'];
          const values = Object.fromEntries(numericFields.map(key => [key, Number(body[key])]));
          const thousandsSeparator = ['space', 'comma', 'period'].includes(body.thousandsSeparator) ? body.thousandsSeparator : '';
          const currencyPosition = ['left', 'right'].includes(body.currencyPosition) ? body.currencyPosition : '';
          if (!currencySymbol || currencySymbol.length > 16 || !thousandsSeparator || !currencyPosition || numericFields.some(key => !Number.isInteger(values[key]) || values[key] < 0 || values[key] > 1000000) || values.workMin > values.workMax) {
            return json(res, 400, { error: 'Sprawdź nazwę waluty, kwoty oraz zakres zarobków.' });
          }
          const updated = { currencySymbol, ...values, thousandsSeparator, currencyPosition };
          await featureStore.update(state => { state.economyConfig = updated; });
          return json(res, 200, updated);
        }
        if (route === '/api/tickets/panels') {
          if (!current?.value.user) return json(res, 401, { error: 'Zaloguj się przez Discord.' });
          if (!current.value.canManage) return json(res, 403, { error: 'Potrzebujesz uprawnienia Administrator lub Zarządzanie serwerem.' });
          if (!isDiscordAvailable()) return json(res, 503, { error: 'Bot nie jest połączony z Discordem.' });
          const guild = client.guilds.cache.get(GUILD_ID);
          if (!guild) return json(res, 503, { error: 'Bot nie ma dostępu do skonfigurowanego serwera.' });
          if (req.method === 'GET') {
            const [channels, roles] = await Promise.all([guild.channels.fetch(), guild.roles.fetch()]);
            const raw = featureStore.snapshot().tickets;
          const state = { ...raw, ...(GUILD_ID === PRIMARY_GUILD_ID ? {} : { categoryId: null, supportRoleId: null }), ...(raw.guildSettings?.[GUILD_ID] ?? {}), panels: (raw.panels ?? []).filter(panel => (panel.guildId || PRIMARY_GUILD_ID) === GUILD_ID) };
            const panels = (state.panels ?? []).map(panel => ({ ...panel, channelName: channels.get(panel.channelId)?.name ?? panel.channelName ?? 'brak kanału', supportRoleName: roles.get(panel.supportRoleId)?.name ?? null }));
            return json(res, 200, {
              panels,
              textChannels: channels.filter(channel => channel && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)).map(channel => ({ id: channel.id, name: channel.name })),
              categories: channels.filter(channel => channel?.type === ChannelType.GuildCategory).map(channel => ({ id: channel.id, name: channel.name })),
              roles: roles.filter(role => role && role.id !== guild.id && !role.managed).map(role => ({ id: role.id, name: role.name })),
              defaults: { categoryId: state.categoryId, supportRoleId: state.supportRoleId },
            });
          }
          if (req.headers.origin !== new URL(baseUrl).origin) return json(res, 403, { error: 'Nieprawidłowe źródło żądania.' });
          const body = await readJson(req);
          if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { error: 'Nieprawidłowe dane panelu.' });
          const raw = featureStore.snapshot().tickets;
          const state = { ...raw, ...(GUILD_ID === PRIMARY_GUILD_ID ? {} : { categoryId: null, supportRoleId: null }), ...(raw.guildSettings?.[GUILD_ID] ?? {}), panels: (raw.panels ?? []).filter(panel => (panel.guildId || PRIMARY_GUILD_ID) === GUILD_ID) };
          const existing = (state.panels ?? []).find(panel => panel.messageId === String(body.panelId ?? ''));
          const action = String(body.action ?? 'publish');
          if (['publish', 'duplicate', 'resend'].includes(action) && (state.panels ?? []).length >= 10) return json(res, 400, { error: 'Osiągnięto limit 10 paneli ticketów.' });
          if (action === 'delete') {
            if (!existing) return json(res, 404, { error: 'Nie znaleziono panelu ticketów.' });
            const oldChannel = await guild.channels.fetch(existing.channelId).catch(() => null);
            const oldMessage = oldChannel?.isTextBased() ? await oldChannel.messages.fetch(existing.messageId).catch(() => null) : null;
            if (oldMessage) await oldMessage.delete();
            await featureStore.update(data => { data.tickets.panels = (data.tickets.panels ?? []).filter(panel => panel.messageId !== existing.messageId); });
            return json(res, 200, { ok: true });
          }
          const title = String(body.title ?? existing?.title ?? '').trim();
          const description = String(body.description ?? existing?.description ?? '').trim();
          const buttonLabel = String(body.buttonLabel ?? existing?.buttonLabel ?? '').trim();
          const channelId = String(body.channelId ?? existing?.channelId ?? '');
          const categoryId = body.categoryId === '' ? (state.categoryId || null) : String(body.categoryId ?? existing?.categoryId ?? state.categoryId ?? '') || null;
          const supportRoleId = body.supportRoleId === '' ? (state.supportRoleId || null) : String(body.supportRoleId ?? existing?.supportRoleId ?? state.supportRoleId ?? '') || null;
          if (!title || title.length > 256 || !description || description.length > 3500 || !buttonLabel || buttonLabel.length > 80) return json(res, 400, { error: 'Uzupełnij tytuł, opis i etykietę przycisku (maks. 80 znaków).'});
          const channel = await guild.channels.fetch(channelId).catch(() => null);
          if (!channel?.isTextBased() || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) return json(res, 400, { error: 'Wybierz dostępny kanał tekstowy.' });
          const category = categoryId ? await guild.channels.fetch(categoryId).catch(() => null) : null;
          if (categoryId && category?.type !== ChannelType.GuildCategory) return json(res, 400, { error: 'Wybrana kategoria ticketów jest nieprawidłowa.' });
          const supportRole = supportRoleId ? await guild.roles.fetch(supportRoleId).catch(() => null) : null;
          if (supportRoleId && !supportRole) return json(res, 400, { error: 'Nie znaleziono wybranej roli obsługi.' });
          const botMember = guild.members.me ?? await guild.members.fetchMe();
          const permissions = channel.permissionsFor(botMember);
          if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) return json(res, 400, { error: 'Bot potrzebuje uprawnień do wyświetlania kanału, wysyłania wiadomości i osadzania linków.' });
          const payload = {
            embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle(title).setDescription(description)],
            components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('strefa:ticket-pro:open').setLabel(buttonLabel).setEmoji('🎫').setStyle(ButtonStyle.Primary))],
            allowedMentions: { parse: [] },
          };
          if (action === 'edit') {
            if (!existing) return json(res, 404, { error: 'Nie znaleziono panelu ticketów.' });
            if (existing.channelId !== channel.id) return json(res, 400, { error: 'Aby zmienić kanał, użyj akcji Przenieś.' });
            const message = await channel.messages.fetch(existing.messageId).catch(() => null);
            if (!message) return json(res, 404, { error: 'Wiadomość panelu nie istnieje. Użyj opcji Wyślij ponownie.' });
            await message.edit(payload);
            const updated = { ...existing, title, description, buttonLabel, categoryId, supportRoleId, channelName: channel.name };
            await featureStore.update(data => { data.tickets.panels = (data.tickets.panels ?? []).map(panel => panel.messageId === existing.messageId ? updated : panel); data.tickets.guildSettings ??= {}; data.tickets.guildSettings[GUILD_ID] = { ...(data.tickets.guildSettings[GUILD_ID] ?? {}), categoryId, supportRoleId }; if (GUILD_ID === PRIMARY_GUILD_ID) { data.tickets.categoryId = categoryId; data.tickets.supportRoleId = supportRoleId; } });
            return json(res, 200, { ok: true, panel: updated });
          }
          if (!['publish', 'duplicate', 'resend', 'move'].includes(action)) return json(res, 400, { error: 'Nieznana akcja panelu.' });
          if (['duplicate', 'resend', 'move'].includes(action) && !existing) return json(res, 404, { error: 'Nie znaleziono panelu ticketów.' });
          const message = await channel.send(payload);
          const created = { guildId: GUILD_ID, messageId: message.id, channelId: channel.id, channelName: channel.name, categoryId, supportRoleId, title, description, buttonLabel, createdAt: new Date().toISOString() };
          if (action === 'move') {
            const oldChannel = await guild.channels.fetch(existing.channelId).catch(() => null);
            const oldMessage = oldChannel?.isTextBased() ? await oldChannel.messages.fetch(existing.messageId).catch(() => null) : null;
            if (oldMessage) {
              try { await oldMessage.delete(); }
              catch (error) { await message.delete().catch(() => {}); throw error; }
            }
          }
          await featureStore.update(data => {
            const panels = data.tickets.panels ?? [];
            data.tickets.panels = action === 'move' ? [...panels.filter(panel => panel.messageId !== existing.messageId), created] : [...panels, created];
            data.tickets.guildSettings ??= {};
            data.tickets.guildSettings[GUILD_ID] = { ...(data.tickets.guildSettings[GUILD_ID] ?? {}), categoryId, supportRoleId };
            if (GUILD_ID === PRIMARY_GUILD_ID) { data.tickets.categoryId = categoryId; data.tickets.supportRoleId = supportRoleId; }
          });
          return json(res, 200, { ok: true, panel: created });
        }
        return json(res, 404, { error: 'Nie znaleziono endpointu.' });
      }

      if (req.method === 'GET' && route === '/wybor-serwera') {
        const current = configReady ? parseSession(req, PANEL_SESSION_SECRET) : null;
        if (!current?.value.user) { res.writeHead(302, { Location: '/auth/discord' }); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return fs.createReadStream(path.join(PANEL_DIR, 'wybor-serwera.html')).pipe(res);
      }
      if (req.method === 'GET' && route === '/aktualizacje') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return fs.createReadStream(path.join(PANEL_DIR, 'aktualizacje.html')).pipe(res);
      }
      if (req.method === 'GET' && route === '/aktualizacje.js') {
        const safe = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
        try {
          await rootFeatureStore.refresh();
          const entries = rootFeatureStore.snapshot().changelog?.[PRIMARY_GUILD_ID] ?? [];
          res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          return res.end(`window.STREFA_RELEASES = ${safe(loadReleases())};\nwindow.STREFA_CHANGELOG = ${safe(Array.isArray(entries) ? entries : [])};`);
        } catch (error) {
          console.error('Nie udało się wczytać aktualizacji panelu:', error.message);
          res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          return res.end('window.STREFA_RELEASES = [];\nwindow.STREFA_CHANGELOG = [];');
        }
      }
      if (req.method === 'GET' && route === '/poziomy-podglad') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return fs.createReadStream(path.join(PANEL_DIR, 'poziomy-podglad.html')).pipe(res);
      }
      if (req.method === 'GET' && route === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return fs.createReadStream(path.join(PANEL_DIR, 'index.html')).pipe(res);
      }
      if (req.method === 'GET' && /^\/assets\/[\w.-]+$/.test(route)) {
        const assetName = path.basename(route);
        const assetPath = path.join(PANEL_DIR, 'assets', assetName);
        if (!fs.existsSync(assetPath)) return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': assetName.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' });
        return fs.createReadStream(assetPath).pipe(res);
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Nie znaleziono strony.');
    } catch (error) {
      console.error('Błąd panelu WWW:', error.message);
      if (!res.headersSent) json(res, 500, { error: 'Błąd panelu WWW. Spróbuj ponownie.' });
      else res.end();
    }
  });

  server.listen(panelPort, PANEL_HOST, () => {
    console.log(`Panel WWW nasłuchuje na ${PANEL_HOST}:${panelPort}`);
    if (!configReady) console.warn('Panel wymaga CLIENT_SECRET oraz losowego PANEL_SESSION_SECRET (min. 32 znaki) w .env.');
  });
  return server;
}
