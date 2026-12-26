import test from 'node:test';
import assert from 'node:assert/strict';
import { Collection } from 'discord.js';
import { collectLiveServerStatistics, collectServerStatistics, countOnlineHumans, readServerStatistics, createStatisticsMemberLoader } from '../src/server-statistics.js';
import { createFeatureHandlers } from '../src/features.js';

function guildFixture() {
  const cache = new Collection([
    ['human', { user: { bot: false }, presence: { status: 'online' } }],
    ['offline', { user: { bot: false } }],
    ['bot', { user: { bot: true }, presence: { status: 'idle' } }],
  ]);
  return { id: 'guild', memberCount: 3, members: { cache, fetch: async () => cache } };
}
test('liczy pełną listę członków, ludzi, boty i widoczne statusy online', () => {
  const result = collectServerStatistics(guildFixture());
  assert.deepEqual([result.members, result.humans, result.bots, result.online], [3, 2, 1, 1]);
  assert.ok(readServerStatistics(result, 'guild'));
});
test('nie wlicza botów online, idle ani dnd do licznika online przy pełnej liście członków', () => {
  const cache = new Collection([
    ['human-online', { user: { bot: false }, presence: { status: 'online' } }],
    ['human-idle', { user: { bot: false }, presence: { status: 'idle' } }],
    ['human-dnd', { user: { bot: false }, presence: { status: 'dnd' } }],
    ['human-offline', { user: { bot: false }, presence: { status: 'offline' } }],
    ['human-invisible', { user: { bot: false }, presence: { status: 'invisible' } }],
    ['bot-online', { user: { bot: true }, presence: { status: 'online' } }],
    ['bot-idle', { user: { bot: true }, presence: { status: 'idle' } }],
    ['bot-dnd', { user: { bot: true }, presence: { status: 'dnd' } }],
  ]);
  const guild = { id: 'guild', memberCount: 8, members: { cache, fetch: async () => cache } };
  const result = collectServerStatistics(guild);
  assert.deepEqual([result.members, result.humans, result.bots, result.online], [8, 5, 3, 3]);
  assert.equal(countOnlineHumans(guild), 3);
  assert.ok(result.online <= result.humans);
});
test('odrzuca zapisane statystyki, gdy online przekracza liczbę ludzi', () => {
  const snapshot = collectServerStatistics(guildFixture(), 1000000);
  assert.equal(readServerStatistics({ ...snapshot, online: snapshot.humans + 1 }, 'guild', 1000000), null);
});
test('nie przedstawia niepełnego cache REST jako zera ludzi i jednego bota', () => {
  const guild = guildFixture(); guild.members.cache.delete('human');
  assert.equal(collectServerStatistics(guild), null);
  guild.memberCount = undefined; assert.equal(collectServerStatistics(guild), null);
});
test('odrzuca stare, obce oraz niespójne liczniki', () => {
  const snapshot = collectServerStatistics(guildFixture(), 1000000);
  assert.equal(readServerStatistics(snapshot, 'other', 1000000), null);
  assert.equal(readServerStatistics(snapshot, 'guild', 1200001), null);
  assert.equal(readServerStatistics({ ...snapshot, bots: 5 }, 'guild', 1000000), null);
});
test('publikuje dane dla panelu nawet bez utworzonych kanałów głosowych', async () => {
  const state = { autoChannels: { createdIds: [] } };
  const featureStore = { snapshot: () => structuredClone(state), update: async fn => fn(state) };
  const handlers = createFeatureHandlers({ client: {}, cfg: { guildId: 'guild' }, featureStore });
  const guild = guildFixture(); await handlers.refreshStatisticsChannels(guild);
  assert.equal(state.serverStatistics.members, 3);
  guild.members.cache.get('human').presence.status = 'offline';
  await handlers.publishStatistics(guild); assert.equal(state.serverStatistics.online, 0);
});

test('pełny cache nie pobiera ponownie członków przy kolejnych odświeżeniach',async()=>{
 const guild=guildFixture();let calls=0;guild.members.fetch=async()=>{calls++;};const ensure=createStatisticsMemberLoader();
 assert.equal(await ensure(guild),true);await ensure(guild);assert.equal(calls,0);
});
test('wymuszone odświeżenie pobiera członków razem z obecnościami',async()=>{
 const guild=guildFixture();let calls=0,options=null;guild.members.fetch=async value=>{calls++;options=value;};
 const ensure=createStatisticsMemberLoader();assert.equal(await ensure(guild,{refresh:true}),true);assert.equal(calls,1);assert.equal(options.withPresences,true);
});
test('jednoczesne odświeżenia współdzielą jedno pobranie',async()=>{
 const guild=guildFixture();guild.memberCount=4;let calls=0,finish;guild.members.fetch=()=>{calls++;return new Promise(resolve=>{finish=()=>{guild.members.cache.set('new',{user:{bot:false}});resolve();};});};
 const ensure=createStatisticsMemberLoader();const first=ensure(guild);const second=ensure(guild);await Promise.resolve();finish();assert.deepEqual(await Promise.all([first,second]),[true,true]);assert.equal(calls,1);
});
test('limit Gateway zachowuje dane i respektuje Retry after, potem ponawia',async()=>{
 const guild=guildFixture();guild.memberCount=4;let clock=100000,calls=0;
 guild.members.fetch=async()=>{calls++;if(calls===1){const error=new Error('Request with opcode 8 was rate limited. Retry after 60 seconds.');error.name='GatewayRateLimitError';throw error;}guild.members.cache.set('new',{user:{bot:false}});};
 const ensure=createStatisticsMemberLoader({now:()=>clock});assert.equal(await ensure(guild),false);clock+=40000;assert.equal(await ensure(guild),false);assert.equal(calls,1);clock+=22000;assert.equal(await ensure(guild),true);assert.equal(calls,2);
});
test('inne błędy pobierania nie są ukrywane',async()=>{
 const guild=guildFixture();guild.memberCount=4;guild.members.fetch=async()=>{throw new Error('Brak dostępu');};const ensure=createStatisticsMemberLoader();await assert.rejects(ensure(guild),/Brak dostępu/);
});
test('niepełne dane nie nadpisują kanałów ani opublikowanych statystyk',async()=>{
 const guild=guildFixture();guild.memberCount=4;guild.members.fetch=async()=>{const e=new Error('Retry after 29.192 seconds.');e.name='GatewayRateLimitError';throw e;};
 const previous={members:3};const state={autoChannels:{createdIds:[]},serverStatistics:previous,statisticsChannels:{membersChannelId:'test'}};
 const handlers=createFeatureHandlers({client:{},cfg:{guildId:'guild'},featureStore:{snapshot:()=>structuredClone(state),update:async fn=>fn(state)}});
 await handlers.refreshStatisticsChannels(guild);assert.deepEqual(state.serverStatistics,previous);
});
test('liczniki na żywo korzystają z memberCount i cache presence, gdy lista nie jest pełna',()=>{
 const guild=guildFixture();guild.memberCount=4;guild.presences={cache:new Collection([['human',{status:'online'}]])};
 guild.members.cache.get('human').presence=null;
 const live=collectLiveServerStatistics(guild);
 assert.equal(live.complete,false);assert.equal(live.members,4);assert.equal(live.online,1);
});
test('fallback presence nie wlicza botów online, idle ani dnd',()=>{
 const cache=new Collection([
  ['human-online',{user:{bot:false},presence:null}],
  ['human-idle',{user:{bot:false},presence:null}],
  ['human-dnd',{user:{bot:false},presence:null}],
  ['human-offline',{user:{bot:false},presence:null}],
  ['bot-online',{user:{bot:true},presence:null}],
  ['bot-idle',{user:{bot:true},presence:null}],
  ['bot-dnd',{user:{bot:true},presence:null}],
 ]);
 const guild={
  id:'guild', memberCount:8, members:{cache},
  presences:{cache:new Collection([
   ['human-online',{status:'online',user:{bot:false}}],
   ['human-idle',{status:'idle',user:{bot:false}}],
   ['human-dnd',{status:'dnd',user:{bot:false}}],
   ['human-offline',{status:'offline',user:{bot:false}}],
   ['bot-online',{status:'online',user:{bot:true}}],
   ['bot-idle',{status:'idle'}],
   ['bot-dnd',{status:'dnd',user:{bot:true}}],
  ])},
 };
 const live=collectLiveServerStatistics(guild);
 assert.equal(live.complete,false);
 assert.deepEqual([live.members, live.humans, live.bots, live.online], [8, 5, 3, 3]);
 assert.equal(countOnlineHumans(guild), 3);
});
test('gdy nie ma cache członków, licznik online z presence pomija boty',()=>{
 const guild={
  id:'guild',
  members:{cache:new Collection()},
  presences:{cache:new Collection([
   ['human',{status:'online',user:{bot:false}}],
   ['idle-human',{status:'idle',user:{bot:false}}],
   ['bot-online',{status:'online',user:{bot:true}}],
   ['bot-dnd',{status:'dnd',user:{bot:true}}],
  ])},
 };
 assert.equal(countOnlineHumans(guild), 2);
});
test('presence bez flagi bota nie liczy się, gdy członek w cache jest botem',()=>{
 const cache=new Collection([
  ['human',{user:{bot:false},presence:null}],
  ['bot',{user:{bot:true},presence:null}],
 ]);
 const guild={
  id:'guild', memberCount:3, members:{cache},
  presences:{cache:new Collection([
   ['human',{status:'dnd'}],
   ['bot',{status:'online'}],
  ])},
 };
 const live=collectLiveServerStatistics(guild);
 assert.equal(live.online, 1);
 assert.equal(countOnlineHumans(guild), 1);
});
test('gdy withPresences pada, loader pobiera członków bez obecności',async()=>{
 const guild=guildFixture();guild.memberCount=4;const calls=[];
 guild.members.fetch=async options=>{calls.push(options?.withPresences===true);if(options?.withPresences)throw new Error('Presence fetch failed');guild.members.cache.set('new',{user:{bot:false},presence:{status:'online'}});};
 const ensure=createStatisticsMemberLoader({timeoutMs:50});
 assert.equal(await ensure(guild,{refresh:true}),true);assert.deepEqual(calls,[true,false]);assert.equal(guild.members.cache.size,4);
});
