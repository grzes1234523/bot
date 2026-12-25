import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import ffmpegStatic from 'ffmpeg-static';
import { languageByCode } from './translator-languages.js';

const USER_AGENT = 'Mozilla/5.0 StrefaBotTranslator/1.0';

export function ensureFfmpegPath() {
  if (ffmpegStatic) {
    process.env.FFMPEG_PATH = ffmpegStatic;
    const directory = ffmpegStatic.replace(/[/\\][^/\\]+$/, '');
    if (directory && !String(process.env.PATH ?? '').split(':').includes(directory)) {
      process.env.PATH = `${directory}:${process.env.PATH ?? ''}`;
    }
  }
  return process.env.FFMPEG_PATH || 'ffmpeg';
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function chunkText(text, size = 180) {
  const value = String(text ?? '').trim();
  if (!value) return [];
  const chunks = [];
  let rest = value;
  while (rest.length) {
    if (rest.length <= size) {
      chunks.push(rest);
      break;
    }
    let cut = rest.lastIndexOf(' ', size);
    if (cut < 40) cut = size;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return chunks.filter(Boolean);
}

async function fetchBuffer(url, options = {}, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url, { ...options, headers: { 'User-Agent': USER_AGENT, ...(options.headers ?? {}) } });
      if (!response.ok) throw new Error(`TTS HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(250 * attempt);
    }
  }
  throw lastError;
}

async function googleTts(text, language) {
  const tl = languageByCode(language)?.tts ?? 'pl';
  const parts = [];
  for (const chunk of chunkText(text)) {
    const params = new URLSearchParams({ ie: 'UTF-8', client: 'gtx', tl, q: chunk });
    parts.push(await fetchBuffer(`https://translate.google.com/translate_tts?${params}`));
  }
  if (!parts.length) throw new Error('Brak tekstu do odczytania.');
  return Buffer.concat(parts);
}

async function openaiTts(text, language) {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) return null;
  const response = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.OPENAI_TTS_MODEL?.trim() || 'gpt-4o-mini-tts',
      voice: process.env.OPENAI_TTS_VOICE?.trim() || 'alloy',
      input: String(text).slice(0, 1500),
      format: 'mp3',
    }),
  });
  if (!response.ok) throw new Error(`OpenAI TTS HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

export async function synthesizeSpeech(text, language) {
  const input = String(text ?? '').trim();
  if (!input) throw new Error('Brak tekstu do odczytania.');
  try {
    const openai = await openaiTts(input, language);
    if (openai?.length) return openai;
  } catch {
    // Darmowy TTS Google zostaje zapasem, gdy OpenAI nie odpowie.
  }
  return googleTts(input, language);
}

export function mp3ToPcmStream(mp3Buffer) {
  const ffmpeg = ensureFfmpegPath();
  const child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1'], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.end(mp3Buffer);
  child.stderr.on('data', () => {});
  child.on('error', error => child.stdout.destroy(error));
  return child.stdout;
}

export function pcmStreamFromMp3(mp3Buffer) {
  return Readable.from(mp3ToPcmStream(mp3Buffer));
}

export class SpeechQueue {
  #items = [];
  #playing = false;
  #play;

  constructor(play) {
    this.#play = play;
  }

  get size() { return this.#items.length + (this.#playing ? 1 : 0); }
  get playing() { return this.#playing; }

  enqueue(item) {
    this.#items.push(item);
    return this.#pump();
  }

  clear() {
    this.#items = [];
  }

  async #pump() {
    if (this.#playing) return;
    this.#playing = true;
    try {
      while (this.#items.length) {
        const item = this.#items.shift();
        await this.#play(item);
      }
    } finally {
      this.#playing = false;
    }
  }
}
