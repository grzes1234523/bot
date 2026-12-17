const accessDenied = error => [50001, 10004].includes(Number(error?.code ?? error?.rawError?.code));

function commandPayload(command) {
  const data = command && typeof command.toJSON === 'function' ? command.toJSON() : command;
  return data && typeof data === 'object' ? JSON.parse(JSON.stringify(data)) : data;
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

export async function registerGuildCommands({ guild, commands, isActive = () => true, reportFailure = () => {}, log = console.log }) {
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
  try {
    payloads = commands.map(commandPayload);
    registered = await guild.commands.set(payloads);
  } catch (error) {
    if (accessDenied(error)) return denied(error);
    const names = payloads.map(command => command?.name ?? '?').join(', ');
    reportFailure(`Nie udało się zbiorczo zarejestrować ${payloads.length} komend na serwerze ${scope}: ${apiErrorText(error)}${names ? ` | komendy: ${names}` : ''}`.slice(0, 4000), error);
    return { ok: false, reason: 'set_failed', updated: 0, failed: 1 };
  }
  if (!isActive() || guild.available === false) return { ok: false, reason: 'unavailable', updated: payloads.length };
  const count = Number.isInteger(registered?.size) ? registered.size : payloads.length;
  log(`✅ Zarejestrowano ${count} komend na serwerze ${scope}`);
  return { ok: true, updated: count, unchanged: 0, failed: 0 };
}
