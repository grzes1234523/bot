import { Routes } from 'discord.js';

const accessDenied = error => [50001, 10004].includes(Number(error?.code ?? error?.rawError?.code));
const entryPointRemoval = error => Number(error?.code ?? error?.rawError?.code) === 50240;
export const ENTRY_POINT_COMMAND_TYPE = 4;
const SLASH_COMMAND_TYPE = 1;

function entryPointCommandPayload(command) {
  const data = command && typeof command.toJSON === 'function' ? command.toJSON() : command;
  if (!data || Number(data.type) !== ENTRY_POINT_COMMAND_TYPE || !data.name) return null;
  const payload = {
    name: data.name,
    type: ENTRY_POINT_COMMAND_TYPE,
    description: typeof data.description === 'string' ? data.description : '',
  };
  const handler = data.handler ?? data.handler_type;
  if (handler != null) payload.handler = handler;
  const nameLocalizations = data.name_localizations ?? data.nameLocalizations;
  const descriptionLocalizations = data.description_localizations ?? data.descriptionLocalizations;
  if (nameLocalizations) payload.name_localizations = nameLocalizations;
  if (descriptionLocalizations) payload.description_localizations = descriptionLocalizations;
  return payload;
}

function mergeEntryPoints(payloads, entryPoints) {
  const kept = [...payloads];
  const present = new Set(kept.filter(command => Number(command?.type) === ENTRY_POINT_COMMAND_TYPE).map(command => command.name));
  for (const entry of entryPoints) {
    if (present.has(entry.name)) continue;
    kept.push(entry);
    present.add(entry.name);
  }
  return kept;
}

async function readEntryPoints(commandManager) {
  if (typeof commandManager?.fetch !== 'function') return [];
  const existing = await commandManager.fetch({ withLocalizations: true });
  const values = existing?.values ? [...existing.values()] : [];
  return values.map(entryPointCommandPayload).filter(Boolean);
}

export function commandPayload(command) {
  const data = command && typeof command.toJSON === 'function' ? command.toJSON() : command;
  if (!data || typeof data !== 'object') return data;
  const payload = JSON.parse(JSON.stringify(data));
  const type = payload.type == null ? SLASH_COMMAND_TYPE : Number(payload.type);
  // JSON.stringify drops undefined, so Discord would keep a previously stored
  // default_member_permissions gate unless the payload sends null explicitly.
  if (type === SLASH_COMMAND_TYPE) payload.default_member_permissions = null;
  return payload;
}

export function commandPayloads(commands) {
  return [...(commands ?? [])].map(commandPayload);
}

export function mergePreservedEntryPoints(payloads, existingCommands) {
  const values = existingCommands?.values ? [...existingCommands.values()] : [...(existingCommands ?? [])];
  return mergeEntryPoints(payloads, values.map(entryPointCommandPayload).filter(Boolean));
}

function apiErrorText(error) {
  if (error == null) return 'nieznany błąd';
  const parts = [];
  if (error.code != null && error.code !== '') parts.push(`code=${error.code}`);
  if (error.status != null) parts.push(`status=${error.status}`);
  if (error.message) parts.push(String(error.message));
  if (error.rawError !== undefined) {
    try { parts.push(`rawError=${JSON.stringify(error.rawError)}`); }
    catch { parts.push('rawError=[nie można serializować]'); }
  }
  return parts.join(' | ') || String(error);
}

export async function registerGlobalCommands({ applicationCommands, commands = [], isActive, reportFailure, log }) {
  return registerGuildCommands({
    guild: { id: 'global', name: 'Komendy globalne', commands: applicationCommands },
    commands,
    preserveEntryPoint: true,
    isActive,
    reportFailure,
    log,
  });
}

export async function clearObsoleteGlobalCommands(options) {
  return registerGlobalCommands({ ...options, commands: [] });
}

export async function registerGuildCommands({ guild, commands, preserveEntryPoint = false, isActive = () => true, reportFailure = () => {}, log = console.log }) {
  const scope = `${guild.name} (${guild.id})`;
  const denied = error => {
    reportFailure(`Rejestracja komend: brak dostępu do serwera ${scope}. Sprawdź, czy bot nadal jest na serwerze i ma instalację bot + applications.commands`, error);
    return { ok: false, reason: 'missing_access' };
  };
  if (!isActive() || guild.available === false) return { ok: false, reason: 'unavailable' };
  if (typeof guild.commands?.set !== 'function') {
    const error = new Error('guild.commands.set is unavailable');
    reportFailure(`Rejestracja komend: zbiorcza metoda commands.set jest niedostępna dla ${scope}`, error);
    return { ok: false, reason: 'set_unavailable' };
  }
  let payloads = [];
  let registered;
  const failSet = (error, sent) => {
    const names = sent.map(command => command?.name ?? '?').join(', ');
    reportFailure(`Nie udało się zbiorczo zarejestrować ${sent.length} komend na serwerze ${scope}: ${apiErrorText(error)}${names ? ` | komendy: ${names}` : ''}`.slice(0, 4000), error);
    return { ok: false, reason: 'set_failed', updated: 0, failed: 1 };
  };
  try {
    payloads = commandPayloads(commands);
    if (preserveEntryPoint) {
      try {
        payloads = mergeEntryPoints(payloads, await readEntryPoints(guild.commands));
      } catch (error) {
        if (accessDenied(error)) return denied(error);
      }
    }
    try {
      registered = await guild.commands.set(payloads);
    } catch (error) {
      if (!preserveEntryPoint || !entryPointRemoval(error)) throw error;
      payloads = mergeEntryPoints(commandPayloads(commands), await readEntryPoints(guild.commands));
      registered = await guild.commands.set(payloads);
    }
  } catch (error) {
    if (accessDenied(error)) return denied(error);
    return failSet(error, payloads);
  }
  if (!isActive() || guild.available === false) return { ok: false, reason: 'unavailable', updated: payloads.length };
  const count = Number.isInteger(registered?.size) ? registered.size : payloads.length;
  log(`✅ Zarejestrowano ${count} komend na serwerze ${scope}`);
  return { ok: true, updated: count, unchanged: 0, failed: 0 };
}

export async function deployRegisteredCommands({ rest, clientId, guildId, commands, log = console.log }) {
  const guildPayloads = commandPayloads(commands);
  await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: guildPayloads });
  log(`✅ Zarejestrowano ${guildPayloads.length} komend na serwerze ${guildId}`);
  const globalRoute = Routes.applicationCommands(clientId);
  const putGlobal = async () => {
    const existing = await rest.get(globalRoute);
    const payloads = mergePreservedEntryPoints([], existing);
    await rest.put(globalRoute, { body: payloads });
    return payloads;
  };
  let globalPayloads;
  try {
    globalPayloads = await putGlobal();
  } catch (error) {
    if (!entryPointRemoval(error)) throw error;
    globalPayloads = await putGlobal();
  }
  log(`✅ Wyczyszczono przestarzałe komendy globalne; zachowano ${globalPayloads.length} komend wejścia Activity`);
  return { guild: guildPayloads.length, global: globalPayloads.length };
}
