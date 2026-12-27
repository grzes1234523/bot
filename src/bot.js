import path from 'node:path';
import {
  Client, Events, GatewayIntentBits, MessageFlags, Partials,
} from 'discord.js';
import { readConfig } from './config.js';
import { clearObsoleteGlobalCommands, registerGuildCommands } from './command-registration.js';
import { startPanelServer } from './panel-server.js';
import { ApplicationStore } from './store.js';
import { FeatureStore } from './feature-store.js';
import { isFeatureCommand } from './features.js';
import { createGuildRuntimes } from './guild-runtime.js';
import { createGuildApplicationStores } from './guild-applications.js';
import { guildRegistrationCommands } from './commands.js';
import { createProSystem, isProCommand } from './pro-system.js';
import { closeDatabase, databaseEnabled } from './database.js';
import { BotStatusReporter, sanitizeDiagnostic } from './status-reporter.js';
import { WorkerStatus } from './worker-status.js';
import { withTimeout } from './async-operation.js';
import { levelCommands } from './levels.js';
import { handleChangelogCommand, publishGuildChangelog } from './changelog.js';
import { welcomeCommands, farewellCommands } from './welcome.js';
import { communityCommands } from './community.js';
import { createServerBuilderSystem, serverBuilderCommands } from './server-builder.js';
import { commandFailureMessage } from './guild-store.js';
import { createTranslatorSystem, isTranslatorCommand } from './translator.js';
import { createProtectedLogStore } from './protected-log-store.js';
import { createProtectedLogSystem } from './protected-logs.js';
import { isVerificationButton } from './verification.js';
import { handleRolePermissionCommand, isRolePermissionCommand, syncClientRolePermissions, syncGuildRolePermissions } from './role-permissions.js';
import { createAntiAltStore } from './anti-alt-store.js';
import { createAntiAltSystem, isAntiAltButton, isAntiAltCommand } from './anti-alt.js';
const cfg = readConfig();
const dataDirectory = process.env.STREFA_BOT_DATA_DIR?.trim() || path.join(process.cwd(), 'data');
const store = new ApplicationStore(path.join(dataDirectory, 'applications.json'));
await store.init();
const featureStore = new FeatureStore(path.join(dataDirectory, 'features.json'));
await featureStore.init();
const protectedLogStore = await createProtectedLogStore({ dataDirectory });
const antiAltStore = await createAntiAltStore({ dataDirectory });
const applicationStores = createGuildApplicationStores({ primaryStore: store, primaryGuildId: cfg.guildId, dataDirectory });
const client = new Client({ intents: [
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMembers,
  GatewayIntentBits.GuildPresences,
  GatewayIntentBits.GuildVoiceStates,
  GatewayIntentBits.GuildMessages,
  GatewayIntentBits.GuildMessageReactions,
  GatewayIntentBits.GuildModeration,
  GatewayIntentBits.GuildInvites,
  GatewayIntentBits.MessageContent,
], partials: [Partials.Message, Partials.Channel, Partials.Reaction] });
const statusReporter = new BotStatusReporter({
  client, cfg,
  getChannelId:()=>featureStore.snapshot().botStatusChannelId,
  clearConnectionError: () => clearWorkerConnectionErrors(),
});
const workerStatus = new WorkerStatus(cfg);
const runtimes = createGuildRuntimes({ client, cfg, applicationStore: store, applicationStores, reportFailure, featureStore });
const featureHandlers = runtimes.features;
const proSystem = createProSystem({ client, featureStore, cfg });
const serverBuilder = createServerBuilderSystem({ client });
const translatorSystem = createTranslatorSystem({ client, featureStore, cfg, reportFailure });
const protectedLogs = createProtectedLogSystem({ client, featureStore, store: protectedLogStore, cfg });
const antiAltSystem = createAntiAltSystem({ client, store: antiAltStore, featureStore, cfg, reportFailure });
const levelSystem = runtimes.levels;
const welcomeSystem = runtimes.welcome;
const farewellSystem = runtimes.farewell;
const communitySystem = runtimes.community;
const panelServer = startPanelServer({ client, getApplications: () => store.list(), getGuildApplications: async id => { const apps = await applicationStores.get(id); await apps.refresh(); return apps.list(); }, featureStore, protectedLogStore, antiAltStore });
const shutdownTimers = new Set();
let shutdownPromise;

const errorMessage = '❌ Nie udało się wykonać operacji. Spróbuj ponownie lub skontaktuj się z administracją.';

function failurePayload(interaction, error, fallback = errorMessage) {
  return { content: commandFailureMessage(error, interaction, cfg.clientId, fallback) };
}

async function replyFailure(interaction, error) {
  const payload = failurePayload(interaction, error);
  if (!interaction.isRepliable?.()) return;
  if (interaction.deferred || interaction.replied) await interaction.editReply(payload).catch(() => {});
  else await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral }).catch(() => {});
}

function reportFailure(context, error) {
  console.error(`${context}:`, sanitizeDiagnostic(error, [cfg.token]));
  void statusReporter.reportError(context, error);
}

const workerStatuses = new Map([[cfg.guildId, workerStatus]]);
function publishWorkerStatus(ready = client.isReady(), lastError = null) {
  if (shutdownPromise) return Promise.resolve(false);
  for (const id of client.guilds.cache.keys()) if (!workerStatuses.has(id)) workerStatuses.set(id, new WorkerStatus({ ...cfg, guildId: id }));
  return withTimeout(() => Promise.all([...workerStatuses].map(([id, status]) => status.publish({
    ready: ready && client.guilds.cache.has(id),
    botId: client.user?.id ?? null,
    lastError: ready ? null : lastError,
  }))), 4000, 'Przekroczono czas zapisu stanu połączenia bota.')
    .catch(error => { reportFailure('Nie udało się zapisać stanu połączenia bota', error); return false; });
}

function clearWorkerConnectionErrors() {
  return Promise.all([...workerStatuses.values()].map(status => status.clearConnectionError()));
}

client.once(Events.ClientReady, async ready => {
  console.log(`✅ Zalogowano jako ${ready.user.tag} | rekrutacja 3.0`);
  const connectedGuilds = [...ready.guilds.cache.values()];
  const guildList = connectedGuilds.map(guild => `${guild.name ?? 'nieznany'} (${guild.id})`).join(', ');
  console.log(`✅ Połączone serwery (${connectedGuilds.length}): ${guildList || 'brak'}`);
  console.log(translatorSystem.voiceReport());
  await publishWorkerStatus();
  if (shutdownPromise) return;
  const statusTimer = setInterval(() => { void publishWorkerStatus(); }, 15_000);
  shutdownTimers.add(statusTimer);
  statusTimer.unref?.();
  await statusReporter.online();
  await clearObsoleteGlobalCommands({ applicationCommands: ready.application.commands, isActive: () => !shutdownPromise, reportFailure });
  const guild = await ready.guilds.fetch(cfg.guildId).catch(() => null);
  if (!guild) console.error('Bot nie ma dostępu do głównego GUILD_ID; pozostałe serwery pozostają aktywne.');
  const refreshStats = (options = {}) => Promise.all([...client.guilds.cache.values()].map(server => featureHandlers.refreshStatisticsChannels(server, options)
    .catch(error => reportFailure('Nie udało się odświeżyć liczników serwera', error))));
  console.log('📊 Uruchamiam automatyczne odświeżanie statystyk Discord.');
  const statisticsDataTimer = setInterval(() => Promise.all([...client.guilds.cache.values()].map(server => featureHandlers.publishStatistics(server)
    .catch(error => reportFailure('Nie udało się udostępnić statystyk panelowi', error)))), 30000);
  shutdownTimers.add(statisticsDataTimer);
  statisticsDataTimer.unref?.();
  const statsEmbedTimer = setInterval(() => { void refreshStats({ counters: false, embed: true }); }, 90_000);
  shutdownTimers.add(statsEmbedTimer);
  statsEmbedTimer.unref?.();
  const statsTimer = setInterval(() => { void refreshStats({ refreshMembers: true, counters: true, embed: true }); }, 6 * 60 * 1000);
  shutdownTimers.add(statsTimer);
  statsTimer.unref?.();
  void refreshStats({ refreshMembers: true });
  void syncClientRolePermissions(ready, { reportFailure, featureStore, primaryGuildId: cfg.guildId }).catch(error => reportFailure('Automatyczna synchronizacja uprawnień ról', error));
  for (const joined of ready.guilds.cache.values()) {
    await initializeGuild(joined).catch(error => reportFailure(`Konfiguracja serwera ${joined?.name || 'nieznany'} (${joined?.id || 'bez id'})`, error));
  }
  const levelTimer = setInterval(() => levelSystem.tick().catch(error => reportFailure('Błąd XP za rozmowy', error)), 15000);
  shutdownTimers.add(levelTimer);
  levelTimer.unref?.();
  await levelSystem.tick();
  await proSystem.maintenance().catch(error => reportFailure('Nie udało się wznowić automatyzacji ticketów i publikacji', error));
  await communitySystem.tick().catch(error => reportFailure('Nie udało się wznowić gier', error));
  await antiAltSystem.ready().catch(error => reportFailure('Nie udało się wczytać zaproszeń anty-multikonto', error));
  const maintenanceTimer = setInterval(() => Promise.all([proSystem.maintenance(), communitySystem.tick()]).catch(error => reportFailure('Automatyzacja ticketów lub gier nie powiodła się', error)), 60_000);
  shutdownTimers.add(maintenanceTimer);
  maintenanceTimer.unref?.();
  if (await databaseEnabled()) {
    const sharedStateTimer = setInterval(() => Promise.all([applicationStores.refresh(), featureStore.refresh()])
      .catch(error => reportFailure('Nie udało się odświeżyć współdzielonych danych', error)), 5000);
    shutdownTimers.add(sharedStateTimer);
    sharedStateTimer.unref?.();
  }
});

const initializingGuilds = new Map();
function initializeGuild(guild) {
  if (initializingGuilds.has(guild.id)) return initializingGuilds.get(guild.id);
  const task = (async () => {
    const registration = await registerGuildCommands({ guild,
      commands: guildRegistrationCommands,
      isActive: () => client.guilds.cache.has(guild.id) && !shutdownPromise, reportFailure });
    if (!registration.ok || !client.guilds.cache.has(guild.id)) return;
    await withTimeout(
      () => publishGuildChangelog(guild, featureStore, { log: message => console.error(message), primaryGuildId: cfg.guildId, staffRoleId: cfg.staffRoleId, channelId: process.env.CHANGELOG_CHANNEL_ID }),
      20_000,
      `Publikacja informacji bota na ${guild.name} przekroczyła czas.`,
    ).catch(error => reportFailure(`Informacje bota na ${guild.name} (${guild.id})`, error));
    await withTimeout(() => applicationStores.get(guild.id), 15_000, `Baza rekrutacji ${guild.name} nie odpowiedziała.`).catch(error => reportFailure(`Baza rekrutacji ${guild.name} (${guild.id})`, error));
    const runtime = runtimes.get(guild.id);
    if (!runtime) return;
    void runtime.features.refreshStatisticsChannels(guild, { refreshMembers: true }).catch(error => reportFailure(`Początkowe statystyki serwera ${guild.name} (${guild.id})`, error));
    await runtime.recruitment.recoverUnsent(guild);
  })().finally(() => initializingGuilds.delete(guild.id));
  initializingGuilds.set(guild.id, task);
  return task;
}
client.on(Events.GuildCreate, guild => {
  void initializeGuild(guild).then(() => publishWorkerStatus())
    .catch(error => reportFailure('Konfiguracja nowego serwera nie powiodła się', error));
  void syncGuildRolePermissions(guild, { featureStore, primaryGuildId: cfg.guildId }).catch(error => reportFailure(`Uprawnienia ról na ${guild?.name || 'serwerze'}`, error));
});
client.on(Events.GuildDelete, guild => { runtimes.remove(guild.id); void publishWorkerStatus(); });

client.on(Events.InteractionCreate, async interaction => {
  if (interaction.isChatInputCommand?.()) {
    console.log(`slash commandName=${interaction.commandName} guildId=${interaction.guildId ?? ''} channelId=${interaction.channelId ?? ''} userId=${interaction.user?.id ?? ''}`);
  }
  if ((interaction.isButton() || interaction.isModalSubmit()) && interaction.customId.startsWith('strefa:rebuild:')) {
    return interaction.reply({content:'Usuwanie kanałów tym panelem jest wyłączone. Użyj /rozbuduj-serwer, aby dodać brakujące elementy bez kasowania.',flags:MessageFlags.Ephemeral});
  }
  if (interaction.isChatInputCommand() && isRolePermissionCommand(interaction.commandName)) {
    try { await handleRolePermissionCommand(interaction, { featureStore, primaryGuildId: cfg.guildId }); }
    catch (error) { reportFailure('Błąd synchronizacji uprawnień ról', error); await replyFailure(interaction, error); }
    return;
  }
  if (interaction.isChatInputCommand() && serverBuilderCommands.some(command=>command.name===interaction.commandName)) {
    try { await serverBuilder.command(interaction); }
    catch(error) { reportFailure('Błąd dodawania kanałów lub ról',error);const payload=failurePayload(interaction,error,/Bot potrzebuje/.test(error?.message??'')?error.message:'Nie udało się dodać elementów. Niczego nie usunięto.');if(interaction.deferred||interaction.replied)await interaction.editReply(payload).catch(()=>{});else await interaction.reply({...payload,flags:MessageFlags.Ephemeral}).catch(()=>{}); }
    return;
  }
  if ((interaction.isChatInputCommand() && communityCommands.some(command => command.name === interaction.commandName)) || (interaction.isButton() && interaction.customId.startsWith('strefa:community:'))) {
    try { if (interaction.isButton()) await communitySystem.button(interaction); else await communitySystem.command(interaction); }
    catch (error) { reportFailure('Błąd zabawy lub pomysłu', error); const payload = failurePayload(interaction, error, 'Nie udało się wykonać działania. Sprawdź konfigurację kanału i uprawnienia bota.'); if (interaction.deferred) await interaction.editReply(payload).catch(() => {}); else if (!interaction.replied) await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral }).catch(() => {}); }
    return;
  }
  if (interaction.isChatInputCommand() && farewellCommands.some(command => command.name === interaction.commandName)) {
    try { await farewellSystem.command(interaction); }
    catch (error) { reportFailure('Błąd konfiguracji pożegnań', error); await replyFailure(interaction, error); }
    return;
  }
  if (interaction.isChatInputCommand() && welcomeCommands.some(command => command.name === interaction.commandName)) {
    try { await welcomeSystem.command(interaction); }
    catch (error) { reportFailure('Błąd konfiguracji powitań', error); await replyFailure(interaction, error); }
    return;
  }
  if (interaction.isChatInputCommand() && isTranslatorCommand(interaction.commandName)) {
    try { await translatorSystem.command(interaction); }
    catch (error) { reportFailure('Błąd tłumacza', error); await replyFailure(interaction, error); }
    return;
  }
  if (interaction.isChatInputCommand() && isAntiAltCommand(interaction.commandName)) {
    try { await antiAltSystem.command(interaction); }
    catch (error) { reportFailure('Błąd komendy anty-multikonto', error); await replyFailure(interaction, error); }
    return;
  }
  if (interaction.isButton() && isAntiAltButton(interaction.customId)) {
    try { await antiAltSystem.button(interaction); }
    catch (error) { reportFailure('Błąd przycisku anty-multikonto', error); await replyFailure(interaction, error); }
    return;
  }
  if (interaction.isChatInputCommand() && interaction.commandName === 'aktualizacja') {
    try { await handleChangelogCommand(interaction, featureStore, { log: message => console.error(message), primaryGuildId: cfg.guildId, staffRoleId: cfg.staffRoleId, channelId: process.env.CHANGELOG_CHANNEL_ID }); }
    catch (error) { reportFailure('Błąd zapisu aktualizacji', error); if (!interaction.replied && !interaction.deferred) await interaction.reply({...failurePayload(interaction, error),flags:MessageFlags.Ephemeral}).catch(()=>{}); }
    return;
  }
  if (interaction.isChatInputCommand() && levelCommands.some(command => command.name === interaction.commandName)) {
    try { await levelSystem.command(interaction); }
    catch (error) { reportFailure('Błąd komendy poziomów', error); if (!interaction.replied && !interaction.deferred) await interaction.reply({ ...failurePayload(interaction, error), flags: MessageFlags.Ephemeral }).catch(() => {}); }
    return;
  }
  const isFeature = interaction.isChatInputCommand() && isFeatureCommand(interaction.commandName);
  const isVerifyButton = interaction.isButton() && isVerificationButton(interaction.customId);
  const isFeatureButton = interaction.isButton() && (interaction.customId.startsWith('strefa:') || isVerifyButton);
  if (isVerifyButton) {
    console.log(`verification button_received guildId=${interaction.guildId ?? ''} channelId=${interaction.channelId ?? ''} userId=${interaction.user?.id ?? ''} customId=${interaction.customId}`);
  }
  const isPro = interaction.isChatInputCommand() && isProCommand(interaction.commandName);
  const isProInteraction = (interaction.isButton() || interaction.isStringSelectMenu() || interaction.isModalSubmit()) && (interaction.customId.startsWith('strefa:ticket-pro:') || interaction.customId.startsWith('strefa:embed:'));
  const relevant = isFeature || isFeatureButton || isPro || isProInteraction || (interaction.isChatInputCommand() ? interaction.commandName.startsWith('rekrutacja-')
    : (interaction.isButton() || interaction.isModalSubmit()) && interaction.customId.startsWith('recruitment:'));
  if (!relevant) return;
  try {
    if (isPro) return await proSystem.command(interaction);
    if (isProInteraction) return interaction.isModalSubmit() ? await proSystem.modal(interaction) : await proSystem.button(interaction);
    if (interaction.isButton() && interaction.customId === 'strefa:ticket:close') return await proSystem.closeLegacy(interaction);
    if (isFeature) return await featureHandlers.command(interaction);
    if (isFeatureButton) {
      await featureHandlers.button(interaction);
      if (isVerificationButton(interaction.customId) && interaction.member) {
        await antiAltSystem.memberVerified(interaction.member).catch(error => reportFailure('Błąd anty-multikonto po weryfikacji', error));
      }
      if (interaction.isRepliable?.() && !interaction.replied && !interaction.deferred) {
        console.warn(`unhandled_button guildId=${interaction.guildId ?? ''} customId=${interaction.customId} userId=${interaction.user?.id ?? ''}`);
        await interaction.reply({ content: 'Ten przycisk nie jest już obsługiwany. Poproś administrację o ponowne opublikowanie panelu.', flags: MessageFlags.Ephemeral }).catch(() => {});
      }
      return;
    }
    if (!interaction.inGuild()) {
      return interaction.reply({ content: 'Rekrutacja działa na serwerze Discord.', flags: MessageFlags.Ephemeral });
    }
    await applicationStores.get(interaction.guildId);
    const recruitment = runtimes.get(interaction.guildId).recruitment;
    if (interaction.isChatInputCommand()) return await recruitment.command(interaction);
    if (interaction.isButton()) return await recruitment.button(interaction);
    if (interaction.isModalSubmit()) return await recruitment.modal(interaction);
  } catch (error) {
    reportFailure('Błąd obsługi interakcji', error);
    if (interaction.isRepliable()) { const payload = failurePayload(interaction, error); if (interaction.deferred || interaction.replied) await interaction.editReply(payload).catch(() => {}); else await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral }).catch(() => {}); }
  }
});

client.on(Events.Error, error => reportFailure('Błąd klienta Discord', error));
client.on(Events.ShardError, error => {
  reportFailure('Błąd połączenia z Discordem', error);
  void publishWorkerStatus(false, sanitizeDiagnostic(error, [cfg.token]));
});
client.on(Events.ShardDisconnect, () => { void publishWorkerStatus(false, 'Połączenie z Discordem zostało przerwane.'); });
client.on(Events.ShardReconnecting, () => { void publishWorkerStatus(false, 'Bot ponownie łączy się z Discordem.'); });
client.on(Events.ShardResume, () => {
  void statusReporter.online();
  void publishWorkerStatus();
  for (const guild of client.guilds.cache.values()) {
    void runtimes.get(guild.id)?.features.refreshStatisticsChannels(guild, { refreshMembers: true })
      .catch(error => reportFailure(`Statystyki po wznowieniu połączenia ${guild.name} (${guild.id})`, error));
  }
});
client.on(Events.VoiceStateUpdate, (oldState, newState) => featureHandlers.voiceState(oldState, newState));
client.on(Events.VoiceStateUpdate, (oldState, newState) => levelSystem.voiceState(oldState, newState));
client.on(Events.VoiceStateUpdate, (oldState, newState) => translatorSystem.voiceState(oldState, newState).catch(error => reportFailure('Błąd stanu tłumacza głosowego', error)));
client.on(Events.MessageCreate, message => levelSystem.message(message).catch(error => reportFailure('Błąd XP za wiadomość', error)));
client.on(Events.MessageCreate, message => translatorSystem.message(message).catch(error => reportFailure('Błąd tłumacza kanału', error)));
client.on(Events.MessageReactionAdd, (reaction, user) => translatorSystem.reaction(reaction, user).catch(error => reportFailure('Błąd tłumaczenia z reakcji', error)));
client.on(Events.GuildMemberAdd, member => antiAltSystem.memberJoined(member).catch(error => reportFailure('Błąd ochrony anty-multikonto', error)));
client.on(Events.GuildMemberAdd, member => welcomeSystem.memberJoined(member).catch(error => reportFailure('Nie udało się wysłać powitania', error)));
client.on(Events.GuildMemberRemove, member => farewellSystem.memberLeft(member).catch(error => reportFailure('Nie udało się wysłać pożegnania', error)));
client.on(Events.GuildMemberAdd, member => featureHandlers.memberChanged(member, true).catch(error => reportFailure('Błąd logu dołączenia', error)));
client.on(Events.GuildMemberAdd, member => featureHandlers.memberJoinedVerification(member).catch(error => reportFailure('Nie udało się nadać roli niezweryfikowanego', error)));
client.on(Events.GuildMemberRemove, member => featureHandlers.memberChanged(member, false).catch(error => reportFailure('Błąd logu odejścia', error)));
client.on(Events.GuildMemberAdd, member => { if (member.guild) featureHandlers.queueStatisticsRefresh(member.guild); });
client.on(Events.GuildMemberRemove, member => { if (member.guild) featureHandlers.queueStatisticsRefresh(member.guild); });
client.on(Events.GuildMemberRemove, member => antiAltSystem.guildMemberRemove(member).catch(error => reportFailure('Błąd zapisu kicka anty-multikonto', error)));
client.on(Events.GuildMemberUpdate, (oldMember, newMember) => antiAltSystem.guildMemberUpdate(oldMember, newMember).catch(error => reportFailure('Błąd zapisu timeoutu anty-multikonto', error)));
client.on(Events.GuildBanAdd, ban => antiAltSystem.guildBanAdd(ban).catch(error => reportFailure('Błąd zapisu bana anty-multikonto', error)));
client.on(Events.GuildBanRemove, ban => antiAltSystem.guildBanRemove(ban).catch(error => reportFailure('Błąd zdjęcia bana anty-multikonto', error)));
client.on(Events.InviteCreate, invite => antiAltSystem.inviteChanged(invite).catch(error => reportFailure('Błąd cache zaproszeń', error)));
client.on(Events.InviteDelete, invite => antiAltSystem.inviteChanged(invite).catch(error => reportFailure('Błąd cache zaproszeń', error)));
client.on(Events.PresenceUpdate, (_previous, presence) => {
  const guild = presence?.guild ?? client.guilds.cache.get(presence?.guildId);
  if (guild) featureHandlers.queueStatisticsRefresh(guild);
});
client.on(Events.MessageDelete, message => featureHandlers.messageDeleted(message));
client.on(Events.MessageCreate, message => proSystem.message(message).catch(error => reportFailure('Nie udało się zapisać aktywności ticketu', error)));
client.on(Events.MessageCreate, message => protectedLogs.messageCreated(message).catch(error => reportFailure('Błąd archiwizacji chronionego logu', error)));
client.on(Events.MessageDelete, message => protectedLogs.messageDeleted(message).catch(error => reportFailure('Błąd ochrony usuniętego logu', error)));
client.on(Events.MessageBulkDelete, messages => protectedLogs.messageBulkDeleted(messages).catch(error => reportFailure('Błąd ochrony zbiorczo usuniętych logów', error)));
client.on(Events.ChannelCreate, channel => featureHandlers.channelChanged(channel, true));
client.on(Events.ChannelDelete, channel => featureHandlers.channelChanged(channel, false));
client.on(Events.AutoModerationActionExecution, action => featureHandlers.autoModerationAction(action));
process.on('unhandledRejection', error => reportFailure('Nieobsłużona obietnica', error));
async function shutdown() {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    for (const timer of shutdownTimers) clearInterval(timer);
    for (const guild of client.guilds.cache.values()) runtimes.get(guild.id)?.features.stopStatisticsUpdates?.();
    await withTimeout(() => Promise.all([...workerStatuses.values()].map(status => status.stop())), 4000, 'Przekroczono czas zapisu wyłączenia bota.')
      .catch(error => reportFailure('Nie udało się zapisać wyłączenia bota', error));
    await statusReporter.offline();
    const results = await Promise.allSettled([
      new Promise((resolve, reject) => panelServer.close(error => {
        if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
        else resolve();
      })),
      Promise.resolve().then(() => client.destroy()),
      closeDatabase(),
    ]);
    const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
    if (failures.length) throw new AggregateError(failures, 'Nie udało się zamknąć wszystkich zasobów bota.');
  })();
  return shutdownPromise;
}
process.once('SIGINT', () => { void shutdown().catch(error => reportFailure('Błąd zamykania bota', error)); });
process.once('SIGTERM', () => { void shutdown().catch(error => reportFailure('Błąd zamykania bota', error)); });

await client.login(cfg.token).catch(async error => {
  reportFailure('Błąd logowania bota', error);
  process.exitCode = 1;
  await shutdown().catch(shutdownError => reportFailure('Błąd zamykania po nieudanym logowaniu', shutdownError));
});
