export const TRANSLATOR_LANGUAGES = [
  { code: 'pl', name: 'Polski', flag: '🇵🇱', google: 'pl', deepl: 'PL', tts: 'pl', whisper: 'pl' },
  { code: 'nl', name: 'Holenderski', flag: '🇳🇱', google: 'nl', deepl: 'NL', tts: 'nl', whisper: 'nl' },
  { code: 'ru', name: 'Rosyjski', flag: '🇷🇺', google: 'ru', deepl: 'RU', tts: 'ru', whisper: 'ru' },
  { code: 'de', name: 'Niemiecki', flag: '🇩🇪', google: 'de', deepl: 'DE', tts: 'de', whisper: 'de' },
  { code: 'hu', name: 'Węgierski', flag: '🇭🇺', google: 'hu', deepl: 'HU', tts: 'hu', whisper: 'hu' },
  { code: 'ro', name: 'Rumuński', flag: '🇷🇴', google: 'ro', deepl: 'RO', tts: 'ro', whisper: 'ro' },
  { code: 'th', name: 'Tajski', flag: '🇹🇭', google: 'th', deepl: null, tts: 'th', whisper: 'th' },
  { code: 'vi', name: 'Wietnamski', flag: '🇻🇳', google: 'vi', deepl: null, tts: 'vi', whisper: 'vi' },
  { code: 'ko', name: 'Koreański', flag: '🇰🇷', google: 'ko', deepl: 'KO', tts: 'ko', whisper: 'ko' },
  { code: 'tr', name: 'Turecki', flag: '🇹🇷', google: 'tr', deepl: 'TR', tts: 'tr', whisper: 'tr' },
  { code: 'cs', name: 'Czeski', flag: '🇨🇿', google: 'cs', deepl: 'CS', tts: 'cs', whisper: 'cs' },
  { code: 'zh-CN', name: 'Chiński uproszczony', flag: '🇨🇳', google: 'zh-CN', deepl: 'ZH', tts: 'zh-CN', whisper: 'zh' },
  { code: 'es', name: 'Hiszpański', flag: '🇪🇸', google: 'es', deepl: 'ES', tts: 'es', whisper: 'es' },
  { code: 'it', name: 'Włoski', flag: '🇮🇹', google: 'it', deepl: 'IT', tts: 'it', whisper: 'it' },
  { code: 'zh-TW', name: 'Chiński tradycyjny', flag: '🇹🇼', google: 'zh-TW', deepl: 'ZH-HANT', tts: 'zh-TW', whisper: 'zh' },
  { code: 'fr', name: 'Francuski', flag: '🇫🇷', google: 'fr', deepl: 'FR', tts: 'fr', whisper: 'fr' },
  { code: 'uk', name: 'Ukraiński', flag: '🇺🇦', google: 'uk', deepl: 'UK', tts: 'uk', whisper: 'uk' },
  { code: 'sv', name: 'Szwedzki', flag: '🇸🇪', google: 'sv', deepl: 'SV', tts: 'sv', whisper: 'sv' },
  { code: 'pt-BR', name: 'Portugalski brazylijski', flag: '🇧🇷', google: 'pt', deepl: 'PT-BR', tts: 'pt', whisper: 'pt' },
  { code: 'en', name: 'Angielski (Stany Zjednoczone)', flag: '🇺🇸', google: 'en', deepl: 'EN-US', tts: 'en', whisper: 'en' },
  { code: 'ja', name: 'Japoński', flag: '🇯🇵', google: 'ja', deepl: 'JA', tts: 'ja', whisper: 'ja' },
];

const byCode = new Map(TRANSLATOR_LANGUAGES.map(language => [language.code, language]));
const byFlag = new Map(TRANSLATOR_LANGUAGES.map(language => [language.flag, language]));

export const LANGUAGE_CHOICES = TRANSLATOR_LANGUAGES.map(language => ({ name: language.name, value: language.code }));

export function languageByCode(code) {
  return byCode.get(String(code ?? '')) ?? null;
}

export function languageByFlag(flag) {
  const value = String(flag ?? '');
  return byFlag.get(value) ?? byFlag.get(value.replace(/\uFE0F/g, '')) ?? null;
}

export function languageName(code) {
  return languageByCode(code)?.name ?? String(code ?? '');
}

export function isSupportedLanguage(code) {
  return byCode.has(String(code ?? ''));
}

export function normalizeDetectedLanguage(code) {
  const raw = String(code ?? '').trim();
  if (!raw) return null;
  if (byCode.has(raw)) return raw;
  const lower = raw.toLowerCase();
  if (lower === 'zh' || lower === 'zh-cn' || lower === 'zh-hans') return 'zh-CN';
  if (lower === 'zh-tw' || lower === 'zh-hant' || lower === 'zh-hk') return 'zh-TW';
  if (lower === 'pt' || lower === 'pt-br') return 'pt-BR';
  if (lower.startsWith('en')) return 'en';
  const short = lower.split('-')[0];
  return TRANSLATOR_LANGUAGES.find(language => language.code.toLowerCase() === short || language.google === short)?.code ?? null;
}

export function translatorGuildDefaults() {
  return {
    channels: {},
    voice: {
      targetLang: 'pl',
      linkedTextChannelId: null,
      speakTranslations: true,
      liveStt: true,
    },
    reactionsEnabled: true,
  };
}

export function translatorGuild(state, guildId) {
  state.translator ??= { guilds: {} };
  state.translator.guilds ??= {};
  const defaults = translatorGuildDefaults();
  const guild = state.translator.guilds[guildId] ??= translatorGuildDefaults();
  guild.channels ??= {};
  guild.voice = { ...defaults.voice, ...(guild.voice ?? {}) };
  if (!isSupportedLanguage(guild.voice.targetLang)) guild.voice.targetLang = 'pl';
  if (guild.reactionsEnabled == null) guild.reactionsEnabled = true;
  return guild;
}

export function translatorSnapshot(state, guildId) {
  const guild = translatorGuild(structuredClone(state ?? {}), guildId);
  return {
    channels: guild.channels,
    voice: guild.voice,
    reactionsEnabled: guild.reactionsEnabled !== false,
  };
}
