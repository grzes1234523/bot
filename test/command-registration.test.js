import test from 'node:test';
import assert from 'node:assert/strict';
import { SlashCommandBuilder } from 'discord.js';
import { registerGuildCommands } from '../src/command-registration.js';

const commands = ['pierwsza', 'auto-mod-fraza', 'ostatnia'].map(name => new SlashCommandBuilder().setName(name).setDescription('Opis').setDMPermission(false));

function fixture() {
  const setCalls = [];
  const errors = [];
  const logs = [];
  const guild = {
    id: '123',
    name: 'Testowy',
    available: true,
    commands: { set: async data => { setCalls.push(data); return { size: data.length }; } },
  };
  return {
    guild,
    setCalls,
    errors,
    logs,
    args: {
      guild,
      commands,
      reportFailure: (context, error) => errors.push({ context, error }),
      log: message => logs.push(message),
    },
  };
}

test('rejestruje komendy zbiorczo jednym wywołaniem set i loguje podsumowanie', async () => {
  const f = fixture();
  const result = await registerGuildCommands(f.args);
  assert.equal(result.ok, true);
  assert.equal(result.updated, 3);
  assert.equal(result.failed, 0);
  assert.equal(f.setCalls.length, 1);
  assert.deepEqual(f.setCalls[0].map(command => command.name), ['pierwsza', 'auto-mod-fraza', 'ostatnia']);
  assert.equal(f.setCalls[0][0].description, 'Opis');
  assert.equal(f.setCalls[0][0].dm_permission, false);
  assert.equal(typeof f.setCalls[0][0].toJSON, 'undefined');
  assert.deepEqual(f.logs, ['✅ Zarejestrowano 3 komend na serwerze Testowy (123)']);
  assert.equal(f.errors.length, 0);
});

test('domyślny log to console.log', async () => {
  const f = fixture();
  delete f.args.log;
  const lines = [];
  const original = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  try {
    await registerGuildCommands(f.args);
  } finally {
    console.log = original;
  }
  assert.ok(lines.includes('✅ Zarejestrowano 3 komend na serwerze Testowy (123)'));
});

test('50001 i 10004 przy set zgłaszają brak dostępu bot + applications.commands', async () => {
  for (const code of [50001, 10004]) {
    const f = fixture();
    f.guild.commands.set = async () => { throw { code, message: 'Missing Access', rawError: { code, message: 'Missing Access' } }; };
    const result = await registerGuildCommands(f.args);
    assert.equal(result.reason, 'missing_access');
    assert.equal(result.ok, false);
    assert.equal(f.setCalls.length, 0);
    assert.equal(f.logs.length, 0);
    assert.equal(f.errors.length, 1);
    assert.match(f.errors[0].context, /Testowy \(123\)/);
    assert.match(f.errors[0].context, /bot \+ applications\.commands/);
    assert.equal(f.errors[0].error.code, code);
  }
});

test('inny błąd API podaje kod, komunikat i rawError', async () => {
  const f = fixture();
  const rawError = {
    message: 'Invalid Form Body',
    code: 50035,
    errors: { 0: { name: { _errors: [{ code: 'APPLICATION_COMMANDS_DUPLICATE_NAME', message: 'Nazwa zajęta' }] } } },
  };
  f.guild.commands.set = async data => {
    f.setCalls.push(data);
    const error = new Error('Invalid Form Body\n0.name[APPLICATION_COMMANDS_DUPLICATE_NAME]: Nazwa zajęta');
    error.code = 50035;
    error.status = 400;
    error.rawError = rawError;
    throw error;
  };
  const result = await registerGuildCommands(f.args);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'set_failed');
  assert.equal(result.failed, 1);
  assert.equal(result.updated, 0);
  assert.equal(f.setCalls.length, 1);
  assert.equal(f.logs.length, 0);
  assert.equal(f.errors.length, 1);
  assert.match(f.errors[0].context, /Testowy \(123\)/);
  assert.match(f.errors[0].context, /code=50035/);
  assert.match(f.errors[0].context, /status=400/);
  assert.match(f.errors[0].context, /Invalid Form Body/);
  assert.match(f.errors[0].context, /rawError=/);
  assert.match(f.errors[0].context, /APPLICATION_COMMANDS_DUPLICATE_NAME/);
  assert.match(f.errors[0].context, /komendy: pierwsza, auto-mod-fraza, ostatnia/);
  assert.equal(f.errors[0].error.rawError, rawError);
});

test('niedostępny albo nieaktywny serwer nie wywołuje set', async () => {
  const inactive = fixture();
  inactive.args.isActive = () => false;
  assert.equal((await registerGuildCommands(inactive.args)).reason, 'unavailable');
  assert.equal(inactive.setCalls.length, 0);

  const unavailable = fixture();
  unavailable.guild.available = false;
  assert.equal((await registerGuildCommands(unavailable.args)).reason, 'unavailable');
  assert.equal(unavailable.setCalls.length, 0);
  assert.equal(unavailable.logs.length, 0);
});

test('utrata serwera w trakcie set nie loguje sukcesu i nie ponawia żądania', async () => {
  const f = fixture();
  let active = true;
  f.args.isActive = () => active;
  f.guild.commands.set = async data => { f.setCalls.push(data); active = false; return { size: data.length }; };
  const result = await registerGuildCommands(f.args);
  assert.equal(result.reason, 'unavailable');
  assert.equal(result.updated, 3);
  assert.equal(f.setCalls.length, 1);
  assert.equal(f.logs.length, 0);
  assert.equal(f.errors.length, 0);
});

test('brak commands.set zgłasza jeden czytelny błąd zamiast wyjątku', async () => {
  const f = fixture();
  f.guild.commands = { fetch: async () => { throw new Error('nie powinno być odczytu'); }, create: async () => { throw new Error('nie powinno być tworzenia'); } };
  const result = await registerGuildCommands(f.args);
  assert.equal(result.reason, 'set_unavailable');
  assert.equal(f.errors.length, 1);
  assert.match(f.errors[0].context, /commands\.set jest niedostępna dla Testowy \(123\)/);
  assert.equal(f.logs.length, 0);
});
