import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { LANGUAGE_CHOICES, TRANSLATOR_LANGUAGES, languageByFlag, translatorGuild, translatorSnapshot } from '../src/translator-languages.js';
import { translateText, sttConfigured, sttMissingNote } from '../src/translate.js';
import { SpeechQueue } from '../src/translator-tts.js';
import { translatorCommands, isTranslatorCommand, validateTranslatorPanelBody, saveTranslatorPanel, createTranslatorSystem } from '../src/translator.js';
import {
  attachVoiceDiagnostics,
  describeVoiceConnectionState,
  missingVoiceChannelPermissions,
  voiceDependencyReport,
  voiceJoinFailureMessage,
  voicePermissionErrorMessage,
} from '../src/translator-voice.js';
import { FeatureStore } from '../src/feature-store.js';
import { guildRegistrationCommands } from '../src/commands.js';

test('tłumacz obsługuje dokładnie 21 języków ze zrzutu', () => {
  assert.equal(TRANSLATOR_LANGUAGES.length, 21);
  assert.deepEqual(TRANSLATOR_LANGUAGES.map(language => language.code), ['pl', 'nl', 'ru', 'de', 'hu', 'ro', 'th', 'vi', 'ko', 'tr', 'cs', 'zh-CN', 'es', 'it', 'zh-TW', 'fr', 'uk', 'sv', 'pt-BR', 'en', 'ja']);
  assert.equal(LANGUAGE_CHOICES.length, 21);
  assert.equal(languageByFlag('🇵🇱')?.code, 'pl');
  assert.equal(languageByFlag('🇯🇵')?.code, 'ja');
  assert.equal(languageByFlag('🇺🇸')?.code, 'en');
});

test('komendy tłumacza są po polsku i bez bramki uprawnień Discorda', () => {
  const names = translatorCommands.map(command => command.name);
  assert.deepEqual(names, ['tlumacz', 'tlumacz-kanal', 'tlumacz-glosowy']);
  assert.equal(isTranslatorCommand('tlumacz'), true);
  for (const command of translatorCommands) {
    const payload = command.toJSON();
    assert.equal(payload.default_member_permissions ?? null, null, payload.name);
    assert.ok(guildRegistrationCommands.some(item => item.name === payload.name));
  }
  const channel = translatorCommands[1].toJSON();
  assert.deepEqual(channel.options.map(option => option.name), ['wlacz', 'wylacz', 'lista', 'mostek']);
  const voice = translatorCommands[2].toJSON();
  assert.deepEqual(voice.options.map(option => option.name), ['dolacz', 'mow', 'kanal', 'zatrzymaj', 'status']);
  const translate = translatorCommands[0].toJSON();
  assert.equal(translate.options.find(option => option.name === 'jezyk').choices.length, 21);
});

test('tłumaczenie korzysta z darmowego zapasu, gdy płatne klucze nie są ustawione', async () => {
  const previous = { deepl: process.env.DEEPL_API_KEY, openai: process.env.OPENAI_API_KEY };
  delete process.env.DEEPL_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const fetchImpl = async url => {
      if (String(url).includes('translate.googleapis.com')) {
        return { ok: true, json: async () => [[['Hello', 'Cześć']], null, 'pl'] };
      }
      throw new Error(`nieoczekiwany adres ${url}`);
    };
    const result = await translateText('Cześć', 'en', { fetchImpl });
    assert.equal(result.text, 'Hello');
    assert.equal(result.provider, 'google');
    assert.equal(result.detected, 'pl');
  } finally {
    if (previous.deepl == null) delete process.env.DEEPL_API_KEY; else process.env.DEEPL_API_KEY = previous.deepl;
    if (previous.openai == null) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous.openai;
  }
});

test('kolejka TTS odtwarza wypowiedzi po kolei', async () => {
  const order = [];
  const queue = new SpeechQueue(async item => {
    order.push(`start:${item}`);
    await new Promise(resolve => setTimeout(resolve, 20));
    order.push(`end:${item}`);
  });
  await Promise.all([queue.enqueue('a'), queue.enqueue('b')]);
  assert.deepEqual(order, ['start:a', 'end:a', 'start:b', 'end:b']);
});

test('brak klucza STT daje polski komunikat i nie udaje konfiguracji', () => {
  const previous = { openai: process.env.OPENAI_API_KEY, groq: process.env.GROQ_API_KEY };
  delete process.env.OPENAI_API_KEY;
  delete process.env.GROQ_API_KEY;
  try {
    assert.equal(sttConfigured(), false);
    assert.match(sttMissingNote(), /OPENAI_API_KEY|GROQ_API_KEY/);
    assert.match(sttMissingNote(), /bez płatnych kluczy/);
  } finally {
    if (previous.openai == null) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous.openai;
    if (previous.groq == null) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = previous.groq;
  }
});

test('panel zapisuje reguły kanałów i domyślne ustawienia głosowe', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'strefa-translator-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new FeatureStore(path.join(directory, 'features.json'));
  await store.init();
  const textChannelIds = new Set(['111111111111111111', '222222222222222222']);
  await saveTranslatorPanel({
    featureStore: store,
    guildId: 'guild',
    body: { action: 'add-rule', channelId: '111111111111111111', targetLang: 'en', mode: 'auto', reactionsEnabled: true },
    textChannelIds,
  });
  await saveTranslatorPanel({
    featureStore: store,
    guildId: guildIdSafe(),
    body: { action: 'add-rule', channelId: '111111111111111111', targetLang: 'pl', mode: 'bridge', bridgeChannelId: '222222222222222222', bridgeLang: 'en', reactionsEnabled: true },
    textChannelIds,
  });
  await saveTranslatorPanel({
    featureStore: store,
    guildId: 'guild',
    body: { action: 'save-voice', targetLang: 'de', linkedTextChannelId: '111111111111111111', speakTranslations: true, liveStt: true, reactionsEnabled: true },
    textChannelIds,
  });
  const snapshot = translatorSnapshot(store.snapshot(), 'guild');
  assert.equal(snapshot.channels['111111111111111111'].mode, 'bridge');
  assert.equal(snapshot.channels['222222222222222222'].targetLang, 'en');
  assert.equal(snapshot.voice.targetLang, 'de');
  await saveTranslatorPanel({ featureStore: store, guildId: 'guild', body: { action: 'remove-rule', channelId: '111111111111111111' }, textChannelIds });
  assert.equal(translatorSnapshot(store.snapshot(), 'guild').channels['111111111111111111'], undefined);
  assert.throws(() => validateTranslatorPanelBody({ action: 'add-rule', channelId: 'x', targetLang: 'zz' }), /język/i);
});

function guildIdSafe() { return 'guild'; }

test('zwykły gracz nie zapisze reguły kanału tłumacza', async () => {
  const replies = [];
  const store = { snapshot: () => ({ translator: { guilds: {} } }), update: async () => { throw new Error('zapis zabroniony'); } };
  const system = createTranslatorSystem({ client: {}, featureStore: store, cfg: { staffRoleId: '' } });
  await system.command({
    commandName: 'tlumacz-kanal',
    guildId: 'guild',
    guild: { id: 'guild', ownerId: 'owner' },
    user: { id: 'player' },
    memberPermissions: { has: () => false },
    member: { roles: { cache: new Map() } },
    options: { getSubcommand: () => 'lista' },
    reply: async payload => replies.push(payload),
    deferred: false,
    replied: false,
  });
  assert.match(replies[0].content, /Zarządzanie serwerem/);
});

test('magazyn uzupełnia pustą konfigurację tłumacza', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'strefa-translator-store-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'features.json');
  await fs.writeFile(file, JSON.stringify({ economy: { user1: { balance: 2 } } }));
  const store = new FeatureStore(file);
  await store.init();
  assert.deepEqual(store.snapshot().translator, { guilds: {} });
  const guild = translatorGuild(store.snapshot(), 'abc');
  assert.equal(guild.voice.targetLang, 'pl');
});

test('migracja tłumacza i panel zawierają sekcję po polsku', async () => {
  const sql = await fs.readFile(new URL('../migrations/003_translator.sql', import.meta.url), 'utf8');
  assert.match(sql, /translator_channel_rules/);
  assert.match(sql, /translator_voice_defaults/);
  const html = await fs.readFile(new URL('../src/panel/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="module-tlumacz"/);
  assert.match(html, /Tłumacz głosowy/);
  assert.match(html, /\/api\/translator/);
});

test('zależności głosu zawierają DAVE, szyfrowanie, Opus i FFmpeg', async () => {
  const pkg = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.match(pkg.dependencies['@discordjs/voice'], /\^0\.19\./);
  assert.ok(pkg.dependencies['@snazzah/davey']);
  const require = createRequire(import.meta.url);
  const davey = require('@snazzah/davey');
  assert.equal(typeof davey.DAVESession, 'function');
  const report = voiceDependencyReport();
  assert.match(report, /@discordjs\/voice: 0\.19\./);
  assert.match(report, /@snazzah\/davey: /);
  assert.doesNotMatch(report, /@snazzah\/davey: not found/);
  assert.match(report, /opusscript: /);
  assert.match(report, /aes-256-gcm: yes|libsodium-wrappers: /);
  assert.match(report, /FFmpeg[\s\S]*libopus: yes/);
});

test('diagnostyka połączenia głosowego zapisuje kod zamknięcia bez sekretów', () => {
  const connection = new EventEmitter();
  const diagnostics = {};
  attachVoiceDiagnostics(connection, { guildId: 'guild', channelId: 'voice', diagnostics });
  connection.emit('stateChange', { status: 'connecting' }, { status: 'disconnected', reason: 0, closeCode: 4017 });
  assert.deepEqual(describeVoiceConnectionState({ status: 'disconnected', reason: 0, closeCode: 4017 }), {
    status: 'disconnected',
    reason: 0,
    closeCode: 4017,
  });
  assert.equal(diagnostics.closeCode, 4017);
  assert.equal(diagnostics.status, 'disconnected');
});

test('brak uprawnień głosu i timeout dołączania dają polski komunikat', async () => {
  const channel = {
    type: ChannelType.GuildVoice,
    permissionsFor: () => ({
      has: flag => flag === PermissionFlagsBits.ViewChannel,
    }),
  };
  assert.deepEqual(missingVoiceChannelPermissions(channel, { id: 'bot' }), ['Połącz', 'Mów']);
  assert.match(voicePermissionErrorMessage(['Połącz', 'Mów']), /Połącz i Mów/);
  const timeout = new Error('The operation was aborted');
  timeout.name = 'AbortError';
  timeout.code = 'ABORT_ERR';
  assert.match(voiceJoinFailureMessage(timeout), /20 sekund/);
  assert.match(voiceJoinFailureMessage(timeout, { closeCode: 4017 }), /DAVE/);

  const replies = [];
  const store = { snapshot: () => ({ translator: { guilds: {} } }), update: async () => {} };
  const system = createTranslatorSystem({ client: {}, featureStore: store, cfg: { staffRoleId: '' } });
  await system.command({
    commandName: 'tlumacz-glosowy',
    guildId: 'guild',
    guild: {
      id: 'guild',
      members: { me: { id: 'bot' }, fetchMe: async () => ({ id: 'bot' }) },
    },
    user: { id: 'player' },
    member: { voice: { channel } },
    options: { getSubcommand: () => 'dolacz', getString: () => null },
    reply: async payload => replies.push(payload),
    deferred: false,
    replied: false,
  });
  assert.match(replies[0].content, /Połącz i Mów/);
});
