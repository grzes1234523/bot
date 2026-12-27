/** Jedno źródło wpisów o zmianach bota i strony. Daty pochodzą z historii gita. */
export const changelogReleases = [
  {
    id: '2026.12.27-anty-multikonto',
    version: '2026.12.27-anty-multikonto',
    date: '2026-12-27',
    zmienione: [
      'Kary ban, timeout, mute i kick są zapisywane razem z danymi konta, żeby bot mógł wykrywać powroty po karze.',
    ],
    dodane: [
      'Ochrona anty-multikonto pilnuje zasady: zakładanie multikont do omijania kar kończy się permanentnym banem.',
      'Role Właściciel i WS_Właściciel, właściciel serwera Discord, administratorzy, boty i whitelist nie są sprawdzane, liczone ani karane.',
      'Komenda /anty-multikonto oraz panel WWW pokazują konfigurację, wyjątki i ostatnie wykrycia. Średnie podejrzenie domyślnie wysyła alert z przyciskami zamiast od razu banować.',
    ],
    usuniete: [],
  },
  {
    id: '2026.12.26-weryfikacja-widocznosc',
    version: '2026.12.26-weryfikacja-widocznosc',
    date: '2026-12-26',
    zmienione: [
      'Nowe i niezweryfikowane osoby nie widzą już wszystkich kanałów serwera. @everyone i rola Niezweryfikowany nie dostają Wyświetlania kanału.',
      'Po weryfikacji rola Członek / Gracz / Zweryfikowany nadal od razu pokazuje zwykłe kanały. Kanały prywatne, administracyjne i ticketów zostają bez zmian.',
    ],
    dodane: [
      'Synchronizacja uprawnień oraz publikacja panelu zostawiają #weryfikacja widoczne dla @everyone i roli Niezweryfikowany, z odczytem historii i bez pisania, żeby dało się kliknąć przycisk.',
    ],
    usuniete: [],
  },
  {
    id: '2026.12.26-uprawnienia-rol',
    version: '2026.12.26-uprawnienia-rol',
    date: '2026-12-26',
    zmienione: [
      'Role serwera dostają spójne uprawnienia, nazwy z ikoną, kolory i wyróżnienie na liście członków. Role zarządzane i nieznane zostają bez zmian.',
      'Kanał informacja-bot, status-bota i tickety pozostają widoczne dla Właściciela, WS_Właściciel, Admina, Moderatora i Helpera także bez bitu Administrator.',
    ],
    dodane: [
      'Po zalogowaniu bot sam synchronizuje uprawnienia ról w tle. Komenda /uprawnienia-rol pokazuje podgląd albo ponawia synchronizację dla administracji i roli WS_Właściciel.',
    ],
    usuniete: [],
  },
  {
    id: '2026.12.26-online-osoby',
    version: '2026.12.26-online-osoby',
    date: '2026-12-26',
    zmienione: [
      'Licznik 🟢 · online, panel WWW i publikowane statystyki liczą tylko osoby ze statusem online, zaraz wracam albo nie przeszkadzać. Boty nie wchodzą do tej liczby, nawet gdy są widoczne jako online.',
    ],
    dodane: [],
    usuniete: [],
  },
  {
    id: '2026.12.26-weryfikacja',
    version: '2026.12.26-weryfikacja',
    date: '2026-12-26',
    zmienione: [
      'Przycisk weryfikacji od razu potwierdza kliknięcie, nadaje rolę i zdejmuje rolę niezweryfikowanego, także na wcześniej opublikowanych panelach.',
      'Gdy zapisana rola weryfikacji jest pusta albo nieaktualna, bot znajduje rolę po nazwie i zapisuje czytelny log z przyczyną niepowodzenia.',
    ],
    dodane: [
      'Nowi członkowie dostają rolę niezweryfikowanego, jeśli taka rola jest na serwerze, a logi Render pokazują kliknięcie, nadanie roli albo dokładny kod błędu.',
    ],
    usuniete: [],
  },
  {
    id: '2026.12.25-statystyki-live',
    version: '2026.12.25-statystyki-live',
    date: '2026-12-25',
    zmienione: [
      'Automatyczne statystyki startują od razu po zalogowaniu bota i nie czekają na inne zadania startowe.',
      'Panel #statystyki sam znajduje albo publikuje embed i pokazuje czas ostatniej aktualizacji.',
    ],
    dodane: [
      'Logi 📊 Statystyki pokazują znalezione kanały, wyliczone liczby oraz czy Discord przyjął zmianę nazwy albo edycję panelu.',
    ],
    usuniete: [],
  },
  {
    id: '2026.12.25-statystyki',
    version: '2026.12.25-statystyki',
    date: '2026-12-25',
    zmienione: [
      'Kanały statystyk online, wszyscy i boty oraz panel #statystyki odświeżają się automatycznie, także gdy bot rozpoznaje je po nazwie z emoji i kropką.',
      'Liczniki głosowe zmieniają nazwę tylko przy nowej liczbie i respektują limit Discorda, a panel tekstowy edytuje istniejącą wiadomość zamiast wysyłać kolejne.',
    ],
    dodane: [
      'Bot sam znajduje kanały 🟢 · online, 👥 · wszyscy, 🤖 · boty i 📊 · statystyki, nawet gdy ich ID nie było zapisane po /rozbuduj-serwer.',
    ],
    usuniete: [],
  },
  {
    id: '2026.12.25-ochrona-logow',
    version: '2026.12.25-ochrona-logow',
    date: '2026-12-25',
    zmienione: [
      'Kanały logów są chronione przed cichym usuwaniem: bot archiwizuje wpisy, odtwarza skasowane wiadomości i zapisuje trwały ślad w PostgreSQL.',
    ],
    dodane: [
      'Automatyczne przywracanie usuniętych logów z oznaczeniem ♻️ Przywrócono usunięty log oraz ponowne przywracanie, gdy ktoś skasuje już odtworzoną wiadomość.',
      'Zapis zdarzeń usunięcia z Audit Log Discorda (kto, kiedy, kanał) oraz alert PV wyłącznie do skonfigurowanych odbiorców, domyślnie 972398414102953994.',
      'Kopia każdego logu i incydentu na kanał zapasowy 1586162826152779826 (zapasz_logi), z wyszukiwaniem po nazwie i niezależnym eksportem NAS.',
      'Sekcja ochrony logów w panelu WWW: przywracanie, kanał zapasowy, odbiorcy PV, webhook NAS i lista ostatnich usunięć.',
    ],
    usuniete: [],
  },
  {
    id: '2026.12.25-poziomy',
    version: '2026.12.25-poziomy',
    date: '2026-12-25',
    zmienione: [
      'Poziomy rosną szybciej: 25 XP za wiadomość co 25 sekund, 10 XP za minutę rozmowy i próg 50 × poziom².',
      'Poziom 1 wymaga 50 XP, poziom 10 wymaga 5 000 XP. Zapisane XP zostaje, więc dotychczasowy poziom nie spada.',
      'Serwery ze starym tempem 15 XP / 60 s / 5 XP dostają nowe wartości. Własne ustawienia panelu zostają.',
    ],
    dodane: [],
    usuniete: [],
  },
  {
    id: '2026.12.25-wlasciciel',
    version: '2026.12.25-wlasciciel',
    date: '2026-12-25',
    zmienione: [
      'Rola WS_Właściciel ma dostęp administracyjny do komend i panelu StrefaBota, także bez uprawnienia Discord Administrator.',
      'Kanał informacja-bot oraz kanały ticketów i statusu bota są widoczne dla roli WS_Właściciel.',
    ],
    dodane: [
      'Bot rozpoznaje rolę WS_Właściciel po nazwie, w tym zapis WS_Wlasciciel i nazwy z emoji.',
    ],
    usuniete: [],
  },
  {
    id: '2026.12.25-aktualizacja',
    version: '2026.12.25-aktualizacja',
    date: '2026-12-25',
    zmienione: [
      'Komenda /aktualizacja zapisuje wpis na stronie /aktualizacje i od razu wysyła embed na kanał informacji bota.',
      'Kanał informacji działa także bez uprawnienia Zarządzanie kanałami, jeśli bot może już pisać na wskazanym kanale.',
    ],
    dodane: [
      'Po każdym wdrożeniu bot ogłasza aktualizację na kanale informacja-bot, nawet gdy lista wersji w repozytorium nie została ręcznie uzupełniona.',
    ],
    usuniete: [],
  },
  {
    id: '2026.12.25-dave',
    version: '2026.12.25-dave',
    date: '2026-12-25',
    zmienione: [
      'Tłumacz głosowy łączy się z kanałem głosowym z szyfrowaniem DAVE wymaganym przez Discord.',
      '/tlumacz-glosowy dolacz sprawdza uprawnienia Zobacz kanał, Połącz i Mów oraz zwraca polski komunikat przy timeoucie albo braku dostępu.',
    ],
    dodane: [
      'Obsługa DAVE: @discordjs/voice 0.19.2 oraz @snazzah/davey, żeby dołączanie do kanału głosowego nie kończyło się timeoutem.',
    ],
    usuniete: [],
  },
  {
    id: '2026.12.25-tlumacz',
    version: '2026.12.25-tlumacz',
    date: '2026-12-25',
    zmienione: [],
    dodane: [
      'Tłumacz tekstu i głosu w 21 językach: /tlumacz, /tlumacz-kanal i /tlumacz-glosowy.',
      'Reakcje z flagą tłumaczą wiadomość na język danej flagi.',
      'W panelu jest sekcja Tłumacz do reguł kanałów, mostków dwujęzycznych i domyślnych ustawień tłumacza głosowego.',
    ],
    usuniete: [],
  },
  {
    id: '2026.12.22-rejestracja',
    version: '2026.12.22-rejestracja',
    date: '2026-12-22',
    zmienione: [
      'Wszystkie komendy slash, w tym /ticket, /ticket-admin i /embed, są rejestrowane na serwerze, więc Discord nie pokazuje duplikatów globalnych i serwerowych.',
      'Start bota i npm run deploy czyszczą przestarzałe komendy globalne i zostawiają istniejącą komendę wejścia Activity.',
      'Panel czyści stary komunikat błędu połączenia, gdy bot znów jest online.',
    ],
    dodane: [
      'Role układu serwera dostają Administrator albo uprawnienia moderacji; role ozdobne zostają bez uprawnień.',
    ],
    usuniete: [],
  },
  {
    id: '2026.12.22-komendy',
    version: '2026.12.22-komendy',
    date: '2026-12-22',
    zmienione: [
      'Komendy slash są widoczne w menu Discorda bez bramki default_member_permissions. Uprawnienia są sprawdzane przy użyciu komendy.',
      'Właściciel serwera może uruchamiać komendy administracyjne także wtedy, gdy Discord nie przekaże memberPermissions.',
      'Link zaproszenia bota prosi o uprawnienie Administrator.',
    ],
    dodane: [],
    usuniete: [],
  },
  {
    id: '2026.12.17-uprawnienia',
    version: '2026.12.17-uprawnienia',
    date: '2026-12-17',
    zmienione: [
      'Kanał informacja-bot powstaje także wtedy, gdy rola obsługi z innego serwera nie jest w pamięci Discorda.',
      'Globalna rejestracja komend zachowuje komendę wejścia Activity i nie przerywa startu błędem 50240.',
    ],
    dodane: [
      'Panel serwera wymienia 20 wariantów /przebuduj-serwer, od prostego układu po Mega All-in-One.',
    ],
    usuniete: [],
  },
  {
    id: '2026.12.17-warianty',
    version: '2026.12.17',
    date: '2026-12-17',
    zmienione: [
      'Opcja wariant komend przebuduj-serwer, rozbuduj-serwer i serwer-przebuduj ma 20 numerowanych układów. Warianty 1–4 i domyślna Rozbudowana społeczność działają jak wcześniej.',
    ],
    dodane: [
      'Układ Obecny styl serwera: kanały emoji｜nazwa, w tym ekonomia, ranking, tickety i strefa głosowa.',
      'Układy Minecraft / BoxPvP, Survival / SMP, Anarchia, E-sport i Turnieje, Streamer / YouTube oraz Roleplay.',
      'Układy Klan / Gildia, Ekonomia i Handel, 4Fun i Mini-gry, Muzyka i Chill, Technologia i Programowanie, Anime i Popkultura, Społeczność VIP / Premium, Nocny / Estetyczny i Mega All-in-One.',
    ],
    usuniete: [],
  },
  {
    id: '2026.12.17-moderacja',
    version: '2026.12.17',
    date: '2026-12-17',
    zmienione: [],
    dodane: [
      'Komendy /mute, /unmute, /ban i /unban. Wyciszenie i ban działają jak dotychczasowe komendy moderacji i trafiają do logów.',
    ],
    usuniete: [],
  },
  {
    id: '2026.11.20-ranking',
    version: '2026.11.20',
    date: '2026-11-20',
    zmienione: [
      'Tabela rankingu w panelu ma cztery kolumny: miejsce, użytkownik, poziom i XP.',
    ],
    dodane: [],
    usuniete: [],
  },
  {
    id: '2026.11.15-czas',
    version: '2026.11.15-czas',
    date: '2026-11-15',
    zmienione: [
      'Stopka ogłoszenia aktualizacji pokazuje godzinę wysłania wiadomości, a nie południe daty wpisu.',
    ],
    dodane: [],
    usuniete: [],
  },
  {
    id: '2026.11.15-level-up-card',
    version: '2026.11.15',
    date: '2026-11-15',
    zmienione: [],
    dodane: [
      'Karta poziomu wysyłana automatycznie przy awansie.',
    ],
    usuniete: [],
  },
  {
    id: '2026.11.14-level-card',
    version: '2026.11.14',
    date: '2026-11-14',
    zmienione: [],
    dodane: [
      'Obrazek karty poziomu z awatarem, /ranking TOP 10, napis Następny poziom, własne tło karty.',
      'Własne tło karty poziomu w panelu (zdjęcie lub generowanie z opisu).',
    ],
    usuniete: [],
  },
  {
    id: '2026.11.12-admin',
    version: '2026.11.12-admin',
    date: '2026-11-12',
    zmienione: [
      'Na głównym serwerze wpisy changelogu trafiają do istniejącego kanału o ID z CHANGELOG_CHANNEL_ID (domyślnie 1570530877379977296), a nie do nowo tworzonego informacja-bot.',
      'Ten kanał jest widoczny tylko dla administracji: @everyone nie widzi kanału, a widzą go role z uprawnieniem Administrator, skonfigurowana rola STAFF i bot.',
    ],
    dodane: [
      'Zmienna CHANGELOG_CHANNEL_ID wskazuje kanał informacji na głównym serwerze. Na pozostałych serwerach bot nadal tworzy kanał informacja-bot.',
    ],
    usuniete: [],
  },
  {
    id: '2026.11.12-11',
    version: '2026.11.12-11',
    date: '2026-11-12',
    zmienione: [
      'Po zalogowaniu przez Discord panel otwiera „Twoje centrum dowodzenia” dla wybranego serwera, a nie siatkę kart serwerów.',
      'Serwerem startowym jest skonfigurowany GUILD_ID, jeśli konto może nim zarządzać i bot jest na tym serwerze. W przeciwnym razie używany jest pierwszy serwer, na którym jest bot i konto ma uprawnienie Zarządzanie serwerem.',
    ],
    dodane: [
      'Przycisk „Zmień serwer” w centrum dowodzenia prowadzi do istniejącej strony /wybor-serwera.',
    ],
    usuniete: [],
  },
  {
    id: '2026.11.12-10',
    version: '2026.11.12-10',
    date: '2026-11-12',
    zmienione: [
      'Karta poziomu używa zapisu „Łącznie” z wielkiej litery.',
      'Usługa panelu na Render wdraża się po zielonym sprawdzeniu CI (checksPass), tak jak worker bota.',
      'Po logowaniu Discord i pod adresem /#server-control widać „Twoje centrum dowodzenia”. Adres #server-dashboard pokazuje ten sam widok.',
    ],
    dodane: [
      'Naprawiono składnię skryptu centrum dowodzenia, więc karty serwerów znowu się ładują.',
    ],
    usuniete: [
      'Stary widok „Centrum serwera” nie jest już stroną, na którą trafia zalogowana osoba.',
    ],
  },
  {
    id: '2026.11.11',
    version: '2026.11.11',
    date: '2026-11-11',
    zmienione: [
      'Ładowanie centrum dowodzenia po zalogowaniu i wyborze serwera zostało poprawione.',
    ],
    dodane: [
      'Neonowe „Twoje centrum dowodzenia” jako strona panelu po logowaniu Discord.',
    ],
    usuniete: [],
  },
  {
    id: '2026.11.10',
    version: '2026.11.10',
    date: '2026-11-10',
    zmienione: [
      'Sekcja serwera i kanałów w panelu dostała neonowy motyw Discord.',
    ],
    dodane: [],
    usuniete: [],
  },
  {
    id: '2026.11.09',
    version: '2026.11.09',
    date: '2026-11-09',
    zmienione: [
      'Karta poziomu pokazuje procent XP i kolejny próg.',
    ],
    dodane: [
      'Strona /aktualizacje oraz komenda /aktualizacja.',
      'Wyszukiwarka, filtry i sortowanie na stronie aktualizacji.',
      'Wybór serwera v3 połączony z Discord OAuth2 i panelem.',
      'Demonstracyjny podgląd poziomów XP w panelu.',
    ],
    usuniete: [],
  },
  {
    id: '2026.11.08',
    version: '2026.11.08',
    date: '2026-11-08',
    zmienione: [
      'Menu panelu jest podzielone na grupy zarządzania, zabawy i moderacji.',
      'Logi i Automatyzacje są w menu pod Weryfikacją.',
      'Komendy administracyjne są oddzielone od komend graczy.',
    ],
    dodane: [
      'Trzy trwałe gry na przyciskach oraz ich opisy w panelu Zabawy.',
      'Komenda ticket-admin.',
    ],
    usuniete: [],
  },
  {
    id: '2026.11.05',
    version: '2026.11.05',
    date: '2026-11-05',
    zmienione: [
      'Odświeżanie liczników pobiera pełniejszą listę członków.',
      'Rejestracja komend przerywa się po utracie dostępu do serwera i nie powtarza tej samej próby.',
    ],
    dodane: [
      'Karta poziomu z avatarem, rankingiem i paskiem XP oraz komenda poziom.',
      'Cztery warianty kanałów, kategorii i ról w przebudowie serwera.',
      'Komendy bezpiecznego dodawania kanałów, kategorii i ról.',
      'Prosta komenda przebuduj-serwer oraz przebudowa z potwierdzeniem identyfikatora serwera.',
      'Odświeżanie pełnej listy serwerów Discord i wybór serwera w panelu.',
    ],
    usuniete: [
      'Zbędne przyciski serwerów zostały usunięte z menu panelu.',
    ],
  },
];

const SECTION_KEYS = ['zmienione', 'dodane', 'usuniete'];

export function parseRelease(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Nieprawidłowy wpis changelogu.');
  const id = String(entry.id ?? '').trim();
  const version = String(entry.version ?? '').trim();
  const date = String(entry.date ?? '').trim();
  if (!/^[a-z0-9][a-z0-9.-]{0,40}$/i.test(id)) throw new Error('Brak poprawnego identyfikatora wpisu.');
  if (!version || version.length > 40) throw new Error('Brak wersji wpisu.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) throw new Error('Data wpisu musi mieć format RRRR-MM-DD.');
  const sections = {};
  for (const key of SECTION_KEYS) {
    const items = entry[key] ?? [];
    if (!Array.isArray(items) || items.some(item => typeof item !== 'string' || !item.trim() || item.length > 300)) throw new Error(`Sekcja ${key} zawiera nieprawidłowy punkt.`);
    sections[key] = items.map(item => item.trim());
  }
  return { id, version, date, ...sections };
}

export function loadReleases(entries = changelogReleases) {
  const seen = new Set();
  return entries.map(parseRelease).map(release => {
    if (seen.has(release.id)) throw new Error(`Powtórzony identyfikator ${release.id}.`);
    seen.add(release.id);
    return release;
  });
}
