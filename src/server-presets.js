import { ChannelType } from 'discord.js';
import { serverLayout } from './server-layout.js';

const category=key=>serverLayout.find(c=>c.key===key);
const text=(name,extra)=>({name,type:ChannelType.GuildText,...(extra??{})});
const voice=(name,extra)=>({name,type:ChannelType.GuildVoice,...(extra??{})});
const group=(key,name,channels,extra)=>({key,name,channels,...(extra??{})});
const bar='\uFF5C';
const mark=(emoji,name)=>`${emoji}${bar}${name}`;
const core=['👑 Właściciel','🛡️ Administrator','🛡️ Moderator','🎮 Gracz','🤖 Bot'];
const staff=[category('help'),category('admin'),category('logs')];
export const serverPresets={
  prosty:{name:'1. Prosty i czytelny',roles:[...core,'👤 Gość'],categories:[
    category('start'),group('community','💬 SPOŁECZNOŚĆ',[text('💬・ogólny'),text('🤣・memy'),text('💡・pomysły')]),
    group('voice','🔊 GŁOSOWE',[voice('🚀・Lobby'),voice('🔊・Rozmowy')]),category('help'),category('admin')
  ]},
  gaming:{name:'2. Gamingowy',roles:[...core,'⭐ VIP','Minecraft','CS2','Fortnite'],categories:[
    category('start'),category('info'),group('gaming','🎮 GRY',[text('🔎・szukam-ekipy'),text('⛏️・minecraft'),text('🎯・cs2'),text('🪂・fortnite')]),
    group('fun','🎲 ZABAWY',[text('💎・milionerzy'),text('🧠・quizy'),text('💰・ekonomia')]),
    group('voice','🔊 GŁOSOWE',[voice('🚀・Lobby'),voice('🎮・Ekipa-1'),voice('🎮・Ekipa-2'),voice('➕・Utwórz-pokój')]),category('help'),category('admin'),category('logs')
  ]},
  spolecznosc:{name:'3. Rozbudowana społeczność',roles:[...core,'🛟 Pomocnik','⭐ VIP','👤 Gość','REKRUTACYJNY'],categories:serverLayout},
  wydarzenia:{name:'4. Strefa z wydarzeniami',roles:[...core,'📅 Organizator','⚔️ Kapitan','🎟️ Uczestnik','🏆 Zwycięzca'],categories:[
    category('start'),group('players','🎮 STREFA GRACZA',[text('💬・rozmowy'),text('📸・multimedia'),text('💡・propozycje')]),
    group('tournaments','🏆 TURNIEJE',[text('📋・zapisy'),text('⚔️・drużyny'),text('🏅・wyniki')]),
    group('events','📅 WYDARZENIA',[text('🗓️・kalendarz'),text('🎁・konkursy')]),category('help'),
    group('voice','🔊 GŁOSOWE',[voice('🎤・Scena'),voice('⚔️・Drużyna-1'),voice('⚔️・Drużyna-2'),voice('➕・Utwórz-pokój')]),category('admin'),category('logs')
  ]},
  obecny:{name:'5. Obecny styl serwera',roles:[...core,'🛟 Pomocnik','⭐ VIP','👤 Gość','REKRUTACYJNY'],categories:[
    group('statistics','📊 STATYSTYKI',[voice(mark('🟢','online'),{counter:true}),voice(mark('👥','wszyscy'),{counter:true}),voice(mark('🤖','boty'),{counter:true})]),
    group('info','📢 INFORMACJE',[text(mark('📜','regulamin'),{readOnly:true}),text(mark('📢','ogłoszenia'),{readOnly:true}),text(mark('✅','weryfikacja'),{readOnly:true}),text(mark('👋','powitania'),{readOnly:true}),text(mark('💔','pożegnania'),{readOnly:true}),text(mark('🎁','oferty'))]),
    group('community','💬 SPOŁECZNOŚĆ',[text(mark('💬','ogólny')),text(mark('👋','przedstaw-się')),text(mark('📸','media')),text(mark('🤣','memy')),text(mark('💡','pomysły'))]),
    group('economy','💰 EKONOMIA',[text(mark('💰','ekonomia')),text(mark('🏦','bank')),text(mark('💼','praca')),text(mark('🎁','codzienna'))]),
    group('levels','🏆 POZIOMY',[text(mark('🏆','rankingi'),{readOnly:true}),text(mark('⭐','poziomy'))]),
    group('games','🎮 ROZRYWKA',[text(mark('🎮','gry')),text(mark('🎲','zabawy')),text(mark('💎','milionerzy'))]),
    group('recruitment','📋 REKRUTACJA',[text(mark('📋','złóż-podanie'),{readOnly:true}),text(mark('🔒','podania-administracja'),{private:true})]),
    group('help','🎫 POMOC',[text(mark('🎫','zgłoszenia'),{readOnly:true}),voice(mark('🎫','poczekalnia'))]),
    group('voice','🔊 STREFA GŁOSOWA',[voice(mark('🚀','lobby')),voice(mark('🔊','rozmowy')),voice(mark('🎮','gaming')),voice(mark('🎧','muzyka')),voice(mark('🌙','afk')),voice(mark('➕','utwórz-pokój'))]),
    group('events','📅 WYDARZENIA',[text(mark('📅','wydarzenia'),{readOnly:true}),text(mark('🎁','konkursy')),text(mark('🗓️','kalendarz'))]),
    group('admin','🛡️ ADMINISTRACJA',[text(mark('🛠️','administracja')),text(mark('🛡️','mod-chat')),text(mark('🤖','status-bota'))],{private:true}),
    group('logs','📜 LOGI',[text(mark('🛡️','logi-moderacji')),text(mark('💬','logi-wiadomości')),text(mark('🔊','logi-głosowe')),text(mark('👥','logi-członków')),text(mark('📺','logi-kanałów')),text(mark('🤖','logi-automod')),text(mark('🎫','logi-ticketów')),text(mark('📋','logi-rekrutacji'))],{private:true}),
  ]},
  minecraft:{name:'6. Minecraft / BoxPvP',roles:[...core,'⛏️ Gracz MC','⚔️ BoxPvP','👑 VIP MC'],categories:[
    category('start'),
    group('mc','⛏️ MINECRAFT',[text('🌐・ip-serwera'),text('📜・regulamin-mc'),text('📰・aktualizacje'),text('🛒・sklep-mc')]),
    group('box','⚔️ BOXPVP',[text('🏆・ranking-pvp'),text('🧰・zestawy'),text('🤝・sojusze'),text('🏰・klany')]),
    group('modes','🌍 TRYBY',[text('🌲・survival'),text('⚔️・boxpvp'),text('🏝️・skyblock'),text('🎲・minigry-mc')]),
    group('voice','🔊 ARENY MC',[voice('🚀・Lobby-MC'),voice('⚔️・Arena'),voice('🏰・Klan'),voice('➕・Utwórz-pokój')]),
    ...staff,
  ]},
  survival:{name:'7. Survival / SMP',roles:[...core,'🌲 Osiadły','🗺️ Odkrywca','🏡 Budowniczy'],categories:[
    category('start'),
    group('world','🌲 SURVIVAL',[text('🗺️・mapa-smp'),text('📜・zasady-smp'),text('📅・sezon'),text('💡・porady')]),
    group('bases','🏡 BAZY',[text('🏠・pokaż-bazę'),text('🤝・współpraca'),text('🛒・handel-smp')]),
    group('trips','🗺️ PRZYGODY',[text('🧭・wyprawy'),text('📸・znaleziska'),text('💎・rzadkie-dropy')]),
    group('voice','🔊 GŁOS SMP',[voice('🌾・Spawn'),voice('🏡・Baza'),voice('🌲・Eksploracja'),voice('➕・Utwórz-pokój')]),
    ...staff,
  ]},
  anarchia:{name:'8. Anarchia',roles:[...core,'💀 Anarchista','🏴‍☠️ Bandyta','⚔️ Wojownik'],categories:[
    group('news','⚠️ OGŁOSZENIA',[text('📢・ogłoszenia-anarchia'),text('📜・zasady-mini'),text('🌐・ip-anarchia')]),
    group('anarchy','💀 ANARCHIA',[text('🤝・sojusze-anarchia'),text('⚔️・wojny'),text('💀・bounty'),text('🏰・bazy-klanów')]),
    group('chaos','💬 CHAOS',[text('💬・ogólny'),text('🤣・memy'),text('📸・klipy-pvp')]),
    group('voice','🔊 ARENA',[voice('⚔️・Arena-AN'),voice('💀・Zasadzka'),voice('➕・Utwórz-pokój')]),
    ...staff,
  ]},
  esport:{name:'9. E-sport i Turnieje',roles:[...core,'🎯 Zawodnik','🎙️ Komentator','🏆 Mistrz'],categories:[
    category('start'),
    group('leagues','🎯 LIGI',[text('🏅・drabinka'),text('⚔️・scrimy'),text('📊・wyniki-ligi'),text('📜・regulamin-rozgrywek')]),
    group('casters','🎙️ CASTERZY',[text('📺・transmisje'),text('🎥・vod-review'),text('🧠・analizy')]),
    group('teams','🛡️ DRUŻYNY',[text('👥・skład'),text('📋・szukam-drużyny'),text('🗺️・taktyki')]),
    group('voice','🔊 STREFY',[voice('🎤・Scena-ESP'),voice('🎧・Taktyczna'),voice('🎙️・Komentarz'),voice('➕・Utwórz-pokój')]),
    ...staff,
  ]},
  streamer:{name:'10. Streamer / YouTube',roles:[...core,'🎥 Streamer','✂️ Montażysta','🔔 Subskrybent'],categories:[
    category('start'),
    group('stream','🎥 STREAM',[text('📅・harmonogram'),text('🔴・live'),text('🎬・vod'),text('🎯・cele')]),
    group('youtube','✂️ YOUTUBE',[text('▶️・premiery'),text('💡・pomysły-filmów'),text('🖼️・miniatury')]),
    group('fans','💬 FANDOM',[text('💬・ogólny'),text('✂️・klipy'),text('🎨・fanart-stream')]),
    group('voice','🔊 STUDIO',[voice('🚀・Poczekalnia-live'),voice('🎙️・Nagranie'),voice('🎧・Odsłuch'),voice('➕・Utwórz-pokój')]),
    ...staff,
  ]},
  roleplay:{name:'11. Roleplay',roles:[...core,'🎭 Postać','📖 Narrator','📰 Dziennikarz'],categories:[
    group('lore','📖 LORE',[text('📜・zasady-rp'),text('🗺️・mapa-miasta'),text('🏛️・frakcje'),text('📚・kronika')]),
    group('plot','🎭 FABUŁA',[text('📢・ogłoszenia-rp'),text('🗓️・wydarzenia-rp'),text('🎬・scenki'),text('📝・zgłoś-scenkę')]),
    group('city','🏙️ MIASTO',[text('🛍️・rynek'),text('🏥・szpital'),text('🚓・posterunek'),text('📰・redakcja')]),
    group('ooc','💬 POZA FABUŁĄ',[text('💬・ogólny'),text('💡・pomysły-fabularne')]),
    group('voice','🔊 SCENY',[voice('🎭・Scena-RP'),voice('☕・Kawiarnia'),voice('🌃・Ulica'),voice('➕・Utwórz-pokój')]),
    ...staff,
  ]},
  klan:{name:'12. Klan / Gildia',roles:[...core,'🏰 Lider klanu','⚔️ Oficer','🛡️ Rekrut klanu','🤝 Sojusznik'],categories:[
    category('start'),
    group('clan','🏰 KLAN',[text('📢・ogłoszenia-klanu'),text('📜・regulamin-klanu'),text('👥・skład-klanu'),text('📋・rekrutacja-klanu')]),
    group('strategy','⚔️ STRATEGIA',[text('🗺️・taktyki-klanu'),text('⚔️・wojny-klanów'),text('🤝・sojusze-klanu'),text('📸・zrzuty')]),
    group('barracks','💬 KOSZARY',[text('💬・ogólny'),text('🤣・memy-klanu'),text('🏆・osiągnięcia-klanu')]),
    group('voice','🔊 SZTAB',[voice('🏰・Sztab'),voice('⚔️・Skład-1'),voice('⚔️・Skład-2'),voice('➕・Utwórz-pokój')]),
    ...staff,
  ]},
  handel:{name:'13. Ekonomia i Handel',roles:[...core,'💰 Handlarz','🏦 Bankier','📈 Inwestor'],categories:[
    group('economy','💰 EKONOMIA',[text('💰・ekonomia'),text('👛・portfel'),text('🏦・bank'),text('💼・praca')]),
    group('market','🛒 TARG',[text('🏷️・oferty'),text('⚖️・aukcje'),text('🔁・wymiana'),text('⭐・sklep')]),
    group('ranks','📈 RANKING FINANSOWY',[text('🏆・ranking-bogactwa'),text('📊・transakcje')]),
    group('chat','💬 RYNEK',[text('💬・ogólny'),text('💡・pomysły-handlu')]),
    group('voice','🔊 TARGOWISKO',[voice('🛒・Targ'),voice('🤝・Negocjacje'),voice('➕・Utwórz-pokój')]),
    ...staff,
  ]},
  minigry:{name:'14. 4Fun i Mini-gry',roles:[...core,'🎲 Gracz 4Fun','😄 Animator','🏆 Mistrz minigier'],categories:[
    category('start'),
    group('mini','🎲 MINI-GRY',[text('💎・milionerzy'),text('🧠・quizy'),text('⭕・kółko-i-krzyżyk'),text('🔢・zgadnij-liczbę')]),
    group('fun','😄 4FUN',[text('🤣・memy'),text('🎯・wyzwania'),text('🎁・losowania'),text('🎬・klipy-zabaw')]),
    group('chat','💬 LUŹNO',[text('💬・ogólny'),text('👋・przedstaw-się')]),
    group('voice','🔊 IMPREZA',[voice('🎉・Impreza'),voice('🎲・Minigry'),voice('➕・Utwórz-pokój')]),
    ...staff,
  ]},
  muzyka:{name:'15. Muzyka i Chill',roles:[...core,'🎧 DJ','🎤 Wokal','🌙 Słuchacz'],categories:[
    category('start'),
    group('music','🎧 MUZYKA',[text('🎵・propozycje-utworów'),text('📀・playlisty'),text('🎤・koncerty'),text('📝・teksty')]),
    group('chill','🌙 CHILL',[text('💬・ogólny'),text('🌙・lo-fi'),text('📚・polecajki'),text('📸・zdjęcia')]),
    group('stage','🎙️ SCENA MUZYCZNA',[text('📅・harmonogram-sceny'),text('🎶・występy')]),
    group('voice','🔊 ODSŁUCH',[voice('🎧・Chill'),voice('🎵・Lo-Fi'),voice('🎤・Karaoke'),voice('🌙・Ambient'),voice('➕・Utwórz-pokój')]),
    ...staff,
  ]},
  technologia:{name:'16. Technologia i Programowanie',roles:[...core,'💻 Programista','🛠️ DevOps','📚 Mentor','🐛 Tester'],categories:[
    category('start'),
    group('code','💻 KOD',[text('💬・ogólny'),text('🆘・pomoc-kod'),text('🚀・projekty'),text('📎・snippety')]),
    group('shop','🛠️ WARSZTAT',[text('🌿・git'),text('👀・code-review'),text('🐛・bugi'),text('☁️・deploy')]),
    group('learn','📚 NAUKA',[text('📖・zasoby'),text('🎓・kursy'),text('❓・pytania')]),
    group('off','☕ OFFTOPIC',[text('😄・luźny'),text('🤣・memy-it')]),
    group('voice','🔊 PRACA',[voice('👥・Pair'),voice('🗣️・Standup'),voice('➕・Utwórz-pokój')]),
    ...staff,
  ]},
  anime:{name:'17. Anime i Popkultura',roles:[...core,'🌸 Otaku','📺 Recenzent','🎨 Artysta'],categories:[
    group('anime','🌸 ANIME',[text('📅・sezon'),text('⭐・rekomendacje'),text('💬・dyskusje'),text('⚠️・spoilery')]),
    group('pop','📺 POPKULTURA',[text('🎬・seriale'),text('🎥・filmy'),text('🎮・gry-fabularne'),text('🎵・muzyka-jp')]),
    group('art','🎨 TWÓRCZOŚĆ',[text('🖼️・fanart'),text('👗・cosplay'),text('✍️・fanfik')]),
    group('chat','💬 SPOŁECZNOŚĆ ANIME',[text('💬・ogólny'),text('🤣・memy-anime'),text('👋・przedstaw-się')]),
    group('voice','🔊 SEANS',[voice('📺・Seans'),voice('🎤・Karaoke-AN'),voice('➕・Utwórz-pokój')]),
    ...staff,
  ]},
  vip:{name:'18. Społeczność VIP / Premium',roles:[...core,'💎 VIP','👑 Elita','🎁 Patron','🛟 Opiekun VIP'],categories:[
    category('start'),
    group('vip','💎 STREFA VIP',[text('👋・powitanie-vip'),text('⭐・przywileje'),text('📢・ogłoszenia-vip')]),
    group('rewards','🎁 NAGRODY',[text('🎉・dropy'),text('🏆・konkursy-vip'),text('💜・podziękowania')]),
    group('salon','💬 SALON',[text('💬・ogólny'),text('💡・propozycje-vip'),text('📸・media-vip')]),
    group('voice','🔊 SALON GŁOSOWY',[voice('💎・Salon-VIP'),voice('🌙・Prywatny'),voice('➕・Utwórz-pokój')]),
    ...staff,
  ]},
  nocny:{name:'19. Nocny / Estetyczny',roles:[...core,'🌙 Nocny marek','✨ Esteta','🖤 Szeptacz'],categories:[
    category('start'),
    group('night','🌙 NOC',[text('💬・nocne-rozmowy'),text('🌌・nocne-myśli'),text('📖・cytaty')]),
    group('look','✨ ESTETYKA',[text('📷・zdjęcia-nocy'),text('🎨・palety'),text('🖼️・inspiracje'),text('🎧・ambient')]),
    group('quiet','🕯️ STREFA CISZY',[text('🕯️・powoli'),text('📚・polecajki-na-noc'),text('🌙・playlista-nocna')]),
    group('voice','🔊 AMBIENT',[voice('🌙・Nocny'),voice('✨・Ambient'),voice('😴・AFK'),voice('➕・Utwórz-pokój')]),
    ...staff,
  ]},
  allinone:{name:'20. Mega All-in-One',roles:[...core,'🛟 Pomocnik','⭐ VIP','👤 Gość','REKRUTACYJNY','📅 Organizator','💰 Handlarz'],categories:[
    ...serverLayout.filter(item=>item.key!=='admin'&&item.key!=='logs'),
    group('market','🛒 TARG',[text('🏷️・oferty-graczy'),text('⚖️・aukcje'),text('🔁・wymiana'),text('🏦・bank-serwera')]),
    group('leagues','🎯 LIGI',[text('🏅・drabinka-ligi'),text('⚔️・scrimy-ligi'),text('📺・transmisje-ligi')]),
    group('stage','🎤 SCENA',[voice('🎤・Scena-główna'),voice('🎧・Chill-strefa'),voice('➕・Pokój-tematyczny')]),
    category('admin'),category('logs'),
  ]},
};
export const presetChoices=Object.entries(serverPresets).map(([value,preset])=>({name:preset.name,value}));
