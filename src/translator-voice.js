import { PassThrough } from 'node:stream';
import OpusScript from 'opusscript';
import { PermissionFlagsBits } from 'discord.js';
import {
  AudioPlayerStatus,
  EndBehaviorType,
  StreamType,
  VoiceConnectionDisconnectReason,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  generateDependencyReport,
  joinVoiceChannel,
} from '@discordjs/voice';
import { languageName } from './translator-languages.js';
import { sanitizeDiagnostic } from './status-reporter.js';
import { sttConfigured, sttMissingNote, translateText } from './translate.js';
import { SpeechQueue, ensureFfmpegPath, mp3ToPcmStream, synthesizeSpeech } from './translator-tts.js';

ensureFfmpegPath();

const sessions = new Map();
export const VOICE_JOIN_TIMEOUT_MS = 20_000;
const VOICE_PERMISSION_LABELS = [
  [PermissionFlagsBits.ViewChannel, 'Zobacz kanał'],
  [PermissionFlagsBits.Connect, 'Połącz'],
  [PermissionFlagsBits.Speak, 'Mów'],
];

function voiceLog(message, extra = {}) {
  const details = Object.entries(extra)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${value}`)
    .join(' ');
  console.log(`[tlumacz-glosowy] ${message}${details ? ` ${details}` : ''}`);
}

export function describeVoiceConnectionState(state = {}) {
  const closeCode = Number(state?.closeCode);
  return {
    status: state?.status ?? 'unknown',
    reason: state?.reason ?? null,
    closeCode: Number.isFinite(closeCode) ? closeCode : null,
  };
}

export function missingVoiceChannelPermissions(channel, member) {
  const permissions = channel?.permissionsFor?.(member);
  return VOICE_PERMISSION_LABELS
    .filter(([flag]) => !permissions?.has?.(flag))
    .map(([, label]) => label);
}

export function voicePermissionErrorMessage(missing) {
  if (!missing?.length) return null;
  if (missing.length === 1) return `Bot potrzebuje uprawnienia ${missing[0]} na tym kanale głosowym.`;
  const last = missing[missing.length - 1];
  return `Bot potrzebuje uprawnień ${missing.slice(0, -1).join(', ')} i ${last} na tym kanale głosowym.`;
}

export function voiceJoinFailureMessage(error, diagnostics = {}) {
  const closeCode = diagnostics.closeCode ?? error?.voiceDiagnostics?.closeCode ?? error?.closeCode;
  const aborted = error?.name === 'AbortError' || error?.code === 'ABORT_ERR' || /aborted/i.test(String(error?.message ?? ''));
  if (closeCode === 4017) {
    return 'Nie udało się połączyć z kanałem głosowym: Discord wymaga szyfrowania DAVE, a handshake głosu nie został dokończony. Spróbuj ponownie za chwilę; jeśli błąd wraca, sprawdź logi Render.';
  }
  if (closeCode === 4014) {
    return 'Discord rozłączył bota z kanału głosowego. Sprawdź, czy bot nadal ma uprawnienia Połącz i Mów, i użyj ponownie `/tlumacz-glosowy dolacz`.';
  }
  if (aborted) {
    return 'Nie udało się połączyć z kanałem głosowym w ciągu 20 sekund. Sprawdź uprawnienia bota: Zobacz kanał, Połącz i Mów. Jeśli problem wraca, w logach Render będzie kod zamknięcia połączenia.';
  }
  return 'Nie udało się dołączyć do kanału głosowego. Sprawdź uprawnienia bota (Zobacz kanał, Połącz i Mów) i spróbuj ponownie.';
}

export function attachVoiceDiagnostics(connection, { guildId, channelId, diagnostics } = {}) {
  const ids = { guildId, channelId };
  connection.on('stateChange', (oldState, newState) => {
    const next = describeVoiceConnectionState(newState);
    if (diagnostics) {
      diagnostics.status = next.status;
      if (next.closeCode != null) diagnostics.closeCode = next.closeCode;
      if (next.reason != null) diagnostics.reason = next.reason;
    }
    voiceLog('stan polaczenia', {
      ...ids,
      from: oldState?.status,
      to: next.status,
      reason: next.reason,
      closeCode: next.closeCode,
    });
  });
  connection.on('error', error => {
    console.error('[tlumacz-glosowy] blad polaczenia:', sanitizeDiagnostic(error));
  });
  return diagnostics;
}

function pcmToWav(pcm, { sampleRate = 16000, channels = 1 } = {}) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function stereo48kToMono16k(pcm) {
  const frames = Math.floor(pcm.length / 4);
  const outFrames = Math.floor(frames / 3);
  const out = Buffer.alloc(outFrames * 2);
  for (let i = 0; i < outFrames; i += 1) {
    const src = i * 3;
    const left = pcm.readInt16LE(src * 4);
    const right = pcm.readInt16LE(src * 4 + 2);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round((left + right) / 2))), i * 2);
  }
  return out;
}

async function transcribeWav(wav) {
  const groq = process.env.GROQ_API_KEY?.trim();
  const openai = process.env.OPENAI_API_KEY?.trim();
  if (!groq && !openai) {
    const error = new Error(sttMissingNote());
    error.code = 'STT_NOT_CONFIGURED';
    throw error;
  }
  const endpoint = groq ? 'https://api.groq.com/openai/v1/audio/transcriptions' : 'https://api.openai.com/v1/audio/transcriptions';
  const key = groq || openai;
  const model = groq ? (process.env.GROQ_STT_MODEL?.trim() || 'whisper-large-v3') : (process.env.OPENAI_STT_MODEL?.trim() || 'whisper-1');
  const form = new FormData();
  form.set('model', model);
  form.set('file', new Blob([wav], { type: 'audio/wav' }), 'mowa.wav');
  const response = await fetch(endpoint, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form });
  if (!response.ok) throw new Error(`Rozpoznawanie mowy HTTP ${response.status}`);
  const payload = await response.json();
  return String(payload?.text ?? '').trim();
}

function decodeOpusStream(opusStream) {
  const decoder = new OpusScript(48000, 2, OpusScript.Application.AUDIO);
  const pcmChunks = [];
  return new Promise((resolve, reject) => {
    opusStream.on('data', packet => {
      try { pcmChunks.push(Buffer.from(decoder.decode(packet))); }
      catch { /* pomiń uszkodzoną ramkę, nie przerywaj całej wypowiedzi */ }
    });
    opusStream.on('error', reject);
    opusStream.on('end', () => {
      try { decoder.delete?.(); } catch { /* dekoder i tak kończy pracę */ }
      resolve(Buffer.concat(pcmChunks));
    });
  });
}

export function voiceDependencyReport() {
  try { return generateDependencyReport(); }
  catch (error) { return `Nie udało się odczytać zależności głosu: ${error.message}`; }
}

export function getVoiceSession(guildId) {
  return sessions.get(guildId) ?? null;
}

export function listVoiceSessions() {
  return [...sessions.values()].map(session => session.status());
}

async function playPcm(session, pcmStream) {
  const resource = createAudioResource(pcmStream, { inputType: StreamType.Raw });
  session.player.play(resource);
  await entersState(session.player, AudioPlayerStatus.Playing, 10_000).catch(() => {});
  await entersState(session.player, AudioPlayerStatus.Idle, 120_000).catch(() => {});
}

export async function speakInGuild(guildId, text, language) {
  const session = sessions.get(guildId);
  if (!session) throw new Error('Bot nie jest połączony z kanałem głosowym. Użyj /tlumacz-glosowy dołącz.');
  return session.speak(text, language);
}

export async function joinTranslatorVoice({ guild, channel, targetLang, textChannelId = null, liveStt = true, onTranscript, onNotice }) {
  if (!guild || !channel) throw new Error('Nie znaleziono kanału głosowego.');
  const existing = sessions.get(guild.id);
  if (existing) existing.destroy();

  const diagnostics = { status: null, closeCode: null, reason: null };
  voiceLog('dolaczanie', { guildId: guild.id, channelId: channel.id, dave: true });
  const connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: false,
    selfMute: false,
    daveEncryption: true,
  });
  attachVoiceDiagnostics(connection, { guildId: guild.id, channelId: channel.id, diagnostics });
  try {
    await entersState(connection, VoiceConnectionStatus.Ready, VOICE_JOIN_TIMEOUT_MS);
  } catch (error) {
    voiceLog('dolaczanie nieudane', {
      guildId: guild.id,
      channelId: channel.id,
      status: diagnostics.status ?? connection.state?.status,
      closeCode: diagnostics.closeCode,
      reason: diagnostics.reason,
      error: sanitizeDiagnostic(error),
    });
    try { connection.destroy(); } catch { /* połączenie mogło już zostać zamknięte */ }
    error.voiceDiagnostics = { ...diagnostics };
    throw error;
  }
  voiceLog('gotowe', { guildId: guild.id, channelId: channel.id, status: connection.state?.status });

  const player = createAudioPlayer();
  connection.subscribe(player);

  const session = {
    guildId: guild.id,
    channelId: channel.id,
    targetLang,
    textChannelId,
    liveStt: Boolean(liveStt),
    connection,
    player,
    speaking: false,
    queue: null,
    status() {
      return {
        guildId: guild.id,
        channelId: channel.id,
        targetLang,
        queue: this.queue?.size ?? 0,
        liveStt: this.liveStt && sttConfigured(),
        sttConfigured: sttConfigured(),
      };
    },
    async speak(text, language = targetLang) {
      const spoken = String(text ?? '').trim();
      if (!spoken) return;
      await this.queue.enqueue({ text: spoken, language });
    },
    destroy() {
      try { this.queue?.clear(); } catch { /* kolejka i tak jest porzucana */ }
      try { player.stop(true); } catch { /* odtwarzacz mógł już zostać zatrzymany */ }
      try { connection.destroy(); } catch { /* połączenie mogło już zostać zamknięte */ }
      sessions.delete(guild.id);
    },
  };

  session.queue = new SpeechQueue(async item => {
    session.speaking = true;
    try {
      const mp3 = await synthesizeSpeech(item.text, item.language);
      await playPcm(session, mp3ToPcmStream(mp3));
    } finally {
      session.speaking = false;
    }
  });

  sessions.set(guild.id, session);

  connection.on(VoiceConnectionStatus.Disconnected, async (_oldState, newState) => {
    const next = describeVoiceConnectionState(newState ?? connection.state);
    voiceLog('rozlaczenie', {
      guildId: guild.id,
      channelId: channel.id,
      reason: next.reason,
      closeCode: next.closeCode,
      websocket: next.reason === VoiceConnectionDisconnectReason.WebSocketClose,
    });
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
      ]);
    } catch {
      session.destroy();
    }
  });

  if (session.liveStt) {
    if (!sttConfigured()) {
      onNotice?.(sttMissingNote());
    } else {
      attachReceiver({ guild, session, onTranscript, onNotice });
    }
  }

  return session;
}

function attachReceiver({ guild, session, onTranscript, onNotice }) {
  const receiver = session.connection.receiver;
  const active = new Set();
  receiver.speaking.on('start', userId => {
    if (session.speaking || active.has(userId) || userId === guild.members.me?.id) return;
    const member = guild.members.cache.get(userId);
    if (member?.user?.bot) return;
    active.add(userId);
    const opusStream = receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: 900 } });
    decodeOpusStream(opusStream).then(async pcm => {
      active.delete(userId);
      if (!pcm?.length || pcm.length < 48000 * 2 * 2 * 0.35) return;
      const wav = pcmToWav(stereo48kToMono16k(pcm));
      const transcript = await transcribeWav(wav);
      if (!transcript) return;
      const translated = await translateText(transcript, session.targetLang);
      await onTranscript?.({ userId, transcript, translated: translated.text, language: session.targetLang });
      if (translated.text) await session.speak(translated.text, session.targetLang);
    }).catch(error => {
      active.delete(userId);
      if (error?.code === 'STT_NOT_CONFIGURED') onNotice?.(sttMissingNote());
      else onNotice?.(`Nie udało się rozpoznać mowy: ${error.message}`);
    });
  });
}

export function leaveTranslatorVoice(guildId) {
  const session = sessions.get(guildId);
  if (!session) return false;
  session.destroy();
  return true;
}

export function voiceStatusText(guildId) {
  const session = sessions.get(guildId);
  if (!session) return 'Tłumacz głosowy jest wyłączony. Użyj `/tlumacz-glosowy dołącz`.';
  const stt = session.liveStt
    ? (sttConfigured() ? 'rozpoznawanie mowy włączone' : sttMissingNote())
    : 'rozpoznawanie mowy wyłączone w ustawieniach';
  return [
    `Tłumacz głosowy działa na kanale <#${session.channelId}>.`,
    `Język odczytu: **${languageName(session.targetLang)}**.`,
    `Kolejka wypowiedzi: ${session.queue.size}.`,
    stt,
  ].join('\n');
}

export function createSilenceStream() {
  return new PassThrough();
}
