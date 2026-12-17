import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType } from 'discord.js';
import { logSettings, saveLogSettings } from '../src/log-settings.js';
import { createFeatureHandlers } from '../src/features.js';

function fixture() {
  const state={autoChannels:{createdIds:[]},logChannelId:'channel'},sent=[];
  const featureStore={snapshot:()=>structuredClone(state),update:async fn=>fn(state)};
  const channel={id:'channel',type:ChannelType.GuildText,parentId:'category',isTextBased:()=>true,permissionsFor:()=>({has:()=>true}),send:async payload=>sent.push(payload)};
  const guild={id:'guild',members:{me:{}},channels:{fetch:async id=>id==='category'?{type:ChannelType.GuildCategory}:channel}};
  const handlers=createFeatureHandlers({client:{},cfg:{guildId:'guild'},featureStore,applicationStore:{}});
  return {state,sent,featureStore,channel,guild,handlers};
}
test('zapis konfiguracji logów zachowuje kanał, kategorię i przełączniki',async()=>{
  const f=fixture();const body={...logSettings({}),channelId:'channel',categoryId:'category'};body.events.voice=false;
  await saveLogSettings({...f,body});assert.equal(f.state.logChannelId,'channel');assert.equal(f.state.logging.categoryId,'category');assert.equal(f.state.logging.events.voice,false);
  f.channel.parentId='inna';await assert.rejects(saveLogSettings({...f,body}),/kategorii/);
});
test('brak uprawnień i niepełne przełączniki są odrzucane',async()=>{
  const f=fixture();const body={...logSettings({}),channelId:'channel'};f.channel.permissionsFor=()=>({has:()=>false});
  await assert.rejects(saveLogSettings({...f,body}),/potrzebuje/);await assert.rejects(saveLogSettings({...f,body:{...body,events:{}}}),/przełączniki/);
});
test('log usunięcia wiadomości wysyła embed i zapisuje historię bez treści wiadomości',async()=>{
  const f=fixture();await f.handlers.messageDeleted({guild:f.guild,author:{id:'user'},channelId:'text',content:'prywatna treść'});
  assert.equal(f.sent.length,1);assert.equal(f.state.botLogs.length,1);assert.equal(f.state.botLogs[0].event,'messages');assert.ok(!f.state.botLogs[0].description.includes('prywatna treść'));
});
test('wyłączenie zdarzenia lub wszystkich logów zatrzymuje wysyłanie i zapis',async()=>{
  const f=fixture();f.state.logging=logSettings({});f.state.logging.events.messages=false;
  await f.handlers.messageDeleted({guild:f.guild,author:{id:'user'},channelId:'text'});assert.equal(f.sent.length,0);
  f.state.logging.enabled=false;await f.handlers.memberChanged({guild:f.guild,user:{id:'user',username:'User'},id:'user'},true);assert.equal(f.sent.length,0);assert.equal(f.state.botLogs,undefined);
});
test('logi członków są zapisywane osobno i nie dotyczą innych serwerów',async()=>{
  const f=fixture();const member={guild:f.guild,id:'user',user:{username:'User'}};
  await f.handlers.memberChanged(member,false);assert.equal(f.state.botLogs[0].event,'members');
  await f.handlers.memberChanged({...member,guild:{...f.guild,id:'other'}},true);assert.equal(f.sent.length,1);
});

test('wiadomości i członkowie trafiają na odrębne kanały, pozostałe na domyślny',async()=>{
  const f=fixture();f.state.logging={...logSettings({}),eventChannels:{messages:'messages-log',members:'members-log'}};
  const destinations=[];f.guild.channels.fetch=async id=>{destinations.push(id);return f.channel;};
  await f.handlers.messageDeleted({guild:f.guild,author:{id:'user'},channelId:'text'});
  await f.handlers.memberChanged({guild:f.guild,id:'user',user:{username:'User'}},true);
  await f.handlers.channelChanged({guild:f.guild,id:'new',name:'Kanał'},true);
  assert.deepEqual(destinations,['messages-log','members-log','channel']);
  assert.deepEqual(f.state.botLogs.map(entry=>entry.channelId),destinations);
});

test('zmiana statusu głosu nie trafia do logów, a wejście, przeniesienie i wyjście tak', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  f.state.voiceSupport = { channelId: 'poczekalnia', supportRoleId: null };
  const member = { id: 'user', user: { bot: false } };
  const voice = (id, extra = {}) => ({ guild: f.guild, member, channel: id ? { id } : null, channelId: id, selfMute: false, selfDeaf: false, serverMute: false, serverDeaf: false, selfVideo: false, streaming: false, suppress: false, ...extra });
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };
  const text = () => (f.state.botLogs ?? []).map(entry => entry.description).join('\n');

  await f.handlers.voiceState(voice('lobby'), voice('lobby', { selfMute: true }));
  await f.handlers.voiceState(voice('lobby', { selfMute: true }), voice('lobby'));
  await f.handlers.voiceState(voice('lobby'), voice('lobby', { selfDeaf: true }));
  await f.handlers.voiceState(voice('lobby'), voice('lobby', { serverMute: true, serverDeaf: true, selfVideo: true, streaming: true, suppress: true }));
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(f.sent.length, 0);
  assert.equal(f.state.botLogs, undefined);

  await f.handlers.voiceState(voice(null), voice('lobby'));
  await f.handlers.voiceState(voice('lobby'), voice('lobby', { selfMute: true }));
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(f.sent.length, 1);
  assert.match(text(), /Dołączył do kanału głosowego: <#lobby>/);
  assert.equal(text().includes('Zmienił status'), false);
  assert.equal(text().includes('Mikrofon użytkownika'), false);

  await f.handlers.voiceState(voice('lobby', { selfMute: true }), voice('talk'));
  t.mock.timers.tick(1000);
  await settle();
  await f.handlers.voiceState(voice('talk'), voice(null));
  await settle();
  assert.match(text(), /Przeniósł się z <#lobby> do <#talk>/);
  assert.match(text(), /Opuścił kanał głosowy: <#talk>/);
  assert.equal(text().includes('Słuchawki użytkownika'), false);
  assert.equal(f.sent.length, 3);
  assert.deepEqual(f.state.botLogs.map(entry => entry.event), ['voice', 'voice', 'voice']);
  assert.ok(f.sent.every(payload => payload.embeds[0].toJSON().title === '🎙️ Aktywność głosowa'));
});

test('można zapisać komplet osobnych kanałów bez domyślnego i zachować je przy starszym zapisie',async()=>{
  const f=fixture();const body={...logSettings({}),channelId:null};
  body.eventChannels=Object.fromEntries(Object.keys(body.events).map(key=>[key,`log-${key}`]));
  await saveLogSettings({...f,body});assert.equal(f.state.logChannelId,null);assert.deepEqual(f.state.logging.eventChannels,body.eventChannels);
  const older={enabled:true,events:body.events,channelId:null};await saveLogSettings({...f,body:older});assert.deepEqual(f.state.logging.eventChannels,body.eventChannels);
  await assert.rejects(saveLogSettings({...f,body:{...body,eventChannels:{messages:'log-message'}}}),/każdego/);
});
