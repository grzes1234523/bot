export const LEVEL_PACE_VERSION = 2;
export const XP_LEVEL_FACTOR = 50;
export const previousLevelPace = { messageXp: 15, messageCooldownSeconds: 60, voiceXpPerMinute: 5 };
export const levelPaceDefaults = { messageXp: 25, messageCooldownSeconds: 25, voiceXpPerMinute: 10, xpPaceVersion: LEVEL_PACE_VERSION };

export function migrateLevelPace(settings = {}) {
  const incomingVersion = Number(settings?.xpPaceVersion);
  const next = { ...settings };
  if (incomingVersion >= LEVEL_PACE_VERSION) return next;
  if (next.messageXp == null || next.messageXp === previousLevelPace.messageXp) next.messageXp = levelPaceDefaults.messageXp;
  if (next.messageCooldownSeconds == null || next.messageCooldownSeconds === previousLevelPace.messageCooldownSeconds) next.messageCooldownSeconds = levelPaceDefaults.messageCooldownSeconds;
  if (next.voiceXpPerMinute == null || next.voiceXpPerMinute === previousLevelPace.voiceXpPerMinute) next.voiceXpPerMinute = levelPaceDefaults.voiceXpPerMinute;
  next.xpPaceVersion = LEVEL_PACE_VERSION;
  return next;
}

export function migrateStoredLevelPaces(state) {
  const guilds = state?.levels?.guilds;
  if (!guilds || typeof guilds !== 'object') return state;
  for (const guild of Object.values(guilds)) {
    if (!guild || typeof guild !== 'object' || !guild.settings) continue;
    guild.settings = migrateLevelPace(guild.settings);
  }
  return state;
}
