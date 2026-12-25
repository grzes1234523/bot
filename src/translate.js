import { languageByCode, normalizeDetectedLanguage } from './translator-languages.js';

const MAX_TEXT = 1800;
const USER_AGENT = 'StrefaBotTranslator/1.0';

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function clipText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}

async function fetchJson(url, options = {}, { attempts = 3, fetchImpl = fetch } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        ...options,
        headers: { 'User-Agent': USER_AGENT, ...(options.headers ?? {}) },
      });
      if (!response.ok) {
        const body = await response.text().catch(() => '');
        const error = new Error(`HTTP ${response.status}${body ? `: ${body.slice(0, 180)}` : ''}`);
        error.status = response.status;
        throw error;
      }
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(250 * (2 ** (attempt - 1)));
    }
  }
  throw lastError;
}

function googleTarget(code) {
  return languageByCode(code)?.google ?? code;
}

function deeplTarget(code) {
  return languageByCode(code)?.deepl ?? null;
}

function deeplSource(code) {
  const value = deeplTarget(code);
  if (!value) return null;
  if (value === 'EN-US') return 'EN';
  if (value === 'PT-BR') return 'PT';
  if (value === 'ZH-HANT') return 'ZH';
  return value;
}

function parseGooglePayload(payload) {
  if (!Array.isArray(payload) || !Array.isArray(payload[0])) throw new Error('Nieprawidłowa odpowiedź tłumacza.');
  const text = payload[0].map(part => Array.isArray(part) ? part[0] : '').join('').trim();
  if (!text) throw new Error('Tłumacz zwrócił pusty wynik.');
  const detected = normalizeDetectedLanguage(payload[2] ?? payload[8]?.[0]?.[0]);
  return { text, detected };
}

async function translateWithDeepL(text, target, source, fetchImpl) {
  const key = process.env.DEEPL_API_KEY?.trim();
  const deeplLang = deeplTarget(target);
  if (!key || !deeplLang) return null;
  const endpoint = key.endsWith(':fx') ? 'https://api-free.deepl.com/v2/translate' : 'https://api.deepl.com/v2/translate';
  const body = new URLSearchParams({ text, target_lang: deeplLang });
  const sourceLang = source && source !== 'auto' ? deeplSource(source) : null;
  if (sourceLang) body.set('source_lang', sourceLang);
  const payload = await fetchJson(endpoint, {
    method: 'POST',
    headers: { Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  }, { fetchImpl });
  const translated = payload?.translations?.[0]?.text?.trim();
  if (!translated) throw new Error('DeepL zwrócił pusty wynik.');
  return {
    text: translated,
    detected: normalizeDetectedLanguage(payload.translations[0].detected_source_language) ?? source ?? null,
    provider: 'deepl',
  };
}

async function translateWithOpenAI(text, target, source, fetchImpl) {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) return null;
  const targetName = languageByCode(target)?.name ?? target;
  const sourceHint = source && source !== 'auto' ? `Tekst źródłowy jest w języku ${languageByCode(source)?.name ?? source}.` : 'Wykryj język źródłowy automatycznie.';
  const payload = await fetchJson('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.OPENAI_TRANSLATE_MODEL?.trim() || 'gpt-4o-mini',
      temperature: 0,
      messages: [
        { role: 'system', content: 'Jesteś tłumaczem. Zwróć wyłącznie przetłumaczony tekst, bez komentarzy i cudzysłowów.' },
        { role: 'user', content: `${sourceHint} Przetłumacz na język: ${targetName}.\n\n${text}` },
      ],
    }),
  }, { fetchImpl });
  const translated = payload?.choices?.[0]?.message?.content?.trim();
  if (!translated) throw new Error('OpenAI zwrócił pusty wynik.');
  return { text: translated, detected: source && source !== 'auto' ? source : null, provider: 'openai' };
}

async function translateWithGoogle(text, target, source, fetchImpl) {
  const params = new URLSearchParams({
    client: 'gtx',
    sl: source && source !== 'auto' ? googleTarget(source) : 'auto',
    tl: googleTarget(target),
    dt: 't',
    q: text,
  });
  const payload = await fetchJson(`https://translate.googleapis.com/translate_a/single?${params}`, {}, { fetchImpl });
  return { ...parseGooglePayload(payload), provider: 'google' };
}

async function translateWithMyMemory(text, target, source, fetchImpl) {
  const from = source && source !== 'auto' ? googleTarget(source) : 'autodetect';
  const params = new URLSearchParams({ q: text, langpair: `${from}|${googleTarget(target)}` });
  const payload = await fetchJson(`https://api.mymemory.translated.net/get?${params}`, {}, { fetchImpl });
  const translated = payload?.responseData?.translatedText?.trim();
  if (!translated || payload?.responseStatus === 403) throw new Error('MyMemory nie zwrócił tłumaczenia.');
  return {
    text: translated,
    detected: normalizeDetectedLanguage(payload?.responseData?.detectedLanguage) ?? (source !== 'auto' ? source : null),
    provider: 'mymemory',
  };
}

export function translationProviders() {
  return {
    deepl: Boolean(process.env.DEEPL_API_KEY?.trim()),
    openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
    google: true,
    mymemory: true,
  };
}

export async function translateText(text, target, { source = 'auto', fetchImpl = fetch } = {}) {
  const input = clipText(text);
  if (!input) throw new Error('Podaj tekst do przetłumaczenia.');
  if (!languageByCode(target)) throw new Error('Wybierz jeden z 21 obsługiwanych języków.');
  if (source && source !== 'auto' && !languageByCode(source)) throw new Error('Język źródłowy nie jest obsługiwany.');

  const providers = [
    () => translateWithDeepL(input, target, source, fetchImpl),
    () => translateWithOpenAI(input, target, source, fetchImpl),
    () => translateWithGoogle(input, target, source, fetchImpl),
    () => translateWithMyMemory(input, target, source, fetchImpl),
  ];
  const errors = [];
  for (const provider of providers) {
    try {
      const result = await provider();
      if (result?.text) return { ...result, source: input, target };
    } catch (error) {
      errors.push(error.message);
    }
  }
  throw new Error(`Nie udało się przetłumaczyć tekstu. ${errors.filter(Boolean).slice(-2).join(' ')}`.trim());
}

export function sttConfigured() {
  return Boolean(process.env.OPENAI_API_KEY?.trim() || process.env.GROQ_API_KEY?.trim());
}

export function sttMissingNote() {
  return 'Rozpoznawanie mowy na żywo wymaga opcjonalnego klucza OPENAI_API_KEY albo GROQ_API_KEY. Tłumaczenie tekstu i odczyt na głos działają bez płatnych kluczy.';
}
