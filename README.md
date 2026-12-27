# Bot Rekrutacyjny PRO 3.0 — Discord

Bot Discord oparty na discord.js: rekrutacja, statystyki, ekonomia, auto kanały, moderacja, Auto Mod, logi, ticketing i weryfikacja.

## Instalacja

1. Zainstaluj **Node.js 24.17.0 lub nowszy**.
2. Skopiuj `.env.example` do `.env` i wpisz token/ID. Nie wysyłaj pliku `.env` innym osobom.
3. Uruchom w katalogu projektu:

   ```bash
   npm install
   npm run deploy
   npm start
   ```

   `npm run deploy` jest wymagane po dodaniu nowych komend. Wszystkie komendy slash, w tym `/ticket`, `/ticket-admin` i `/embed`, rejestrują się na serwerze, więc zmiana jest widoczna od razu po restarcie. Start bota i ręczny deploy czyszczą przestarzałe komendy globalne i zostawiają istniejącą komendę wejścia Activity (`type: 4`), żeby włączone Activities nie kończyły rejestracji błędem `50240`. Każdy payload slash wysyła `default_member_permissions: null`, aby Discord zdjął stare bramki uprawnień.
4. Jako administracja wykonaj `/rekrutacja-panel` na wybranym kanale.
5. Po aktualizacji ze starszej wersji opublikuj **nowy panel** `/rekrutacja-panel`, aby gracze zobaczyli tekst o 15 pytaniach. Stare panele z działającym przyciskiem uruchomią również nowy 3-etapowy proces.

**Uprawnienia bota:** zaproś bota linkiem z panelu, komendą `/zapros` albo trasą `/invite`. Link żąda uprawnienia **Administrator** (`permissions=8`) oraz scope `bot applications.commands`, żeby bot dostał wszystkie uprawnienia Discord. Rola bota musi znajdować się **wyżej** niż `ACCEPTED_ROLE_ID`. Komendy slash są widoczne w pickerze `/`; uprawnienia administracyjne i moderacyjne sprawdza bot w trakcie obsługi, a właściciel serwera zawsze może je uruchomić.

Jeśli włączysz statystyki statusu członków, w Discord Developer Portal → Bot włącz uprzywilejowane **Server Members Intent** i **Presence Intent**. Kod używa tych intencji; Discord może odmówić połączenia, jeśli nie są dozwolone w ustawieniach aplikacji. Tłumacz kanałowy wymaga też **Message Content Intent**, żeby bot widział treść wiadomości do automatycznego tłumaczenia.

## Moduły dodatkowe

- **Statystyki:** `/statystyki` pokazuje liczbę członków, kanałów, podania i obieg monet. Kanał `online` liczy tylko osoby ze statusem online, zaraz wracam albo nie przeszkadzać — boty są pomijane. Kanały `wszyscy` i `boty` oraz `#statystyki` odświeżają się automatycznie po starcie, przy zmianie obecności lub składu serwera i w tle. W logach workera widać linię `📊 Statystyki` z liczbami, znalezionymi kanałami i wynikiem zmiany.
- **Ekonomia:** `/ekonomia-portfel`, `/ekonomia-daily` (100 StrefaCoins co 24 godziny), `/ekonomia-praca` (15–60 monet co godzinę), `/ekonomia-przelej` i `/ekonomia-ranking`.
- **Auto kanały:** `/auto-kanaly-ustaw` ustawia kanał głosowy „dołącz, aby utworzyć pokój”, kategorię i szablon `{name}`. Puste pokoje utworzone przez bota są usuwane. Bot potrzebuje `Manage Channels` i `Move Members`.
- **Moderacja:** `/moderacja-timeout`, `/moderacja-kick`, `/moderacja-ban`, `/moderacja-ostrzegaj`, `/moderacja-ostrzezenia` oraz `/moderacja-slowmode`. Krótkie komendy `/mute` i `/unmute` (Wyciszanie członków) oraz `/ban` i `/unban` (Banowanie członków) używają tych samych sprawdzeń i logów.
- **Auto Mod:** `/auto-mod-fraza operacja:Dodaj|Usuń fraza:...` zarządza natywną regułą Discorda blokującą wskazane słowa. `/auto-mod-lista` pokazuje jej stan. Wymagane są uprawnienia do konfiguracji Auto Moderation.
- **Anty-multikonto:** `/anty-multikonto status|konfiguracja|whitelist|wykrycia|powiaz|ban-alt|bezpieczny` pilnuje zakazu zakładania multikont do omijania kar. Przy wysokiej pewności bot nadaje permanentny ban z powodem `Omijanie kary multikontem — permanentny ban`. Średnie podejrzenie domyślnie wysyła alert z przyciskami. Role `Właściciel` i `WS_Właściciel`, właściciel serwera Discord, administratorzy, boty oraz whitelist nie są sprawdzane, liczone ani karane.
- **Logi:** `/logi-ustaw kanal:#kanał` wybiera kanał logów. Bot zapisuje działania moderacyjne, ticketów, weryfikacji, Auto Mod i zmiany kanałów; treści usuniętych wiadomości z zwykłych kanałów nie są kopiowane. Chronione kanały logów są archiwizowane w PostgreSQL, a usunięty wpis wraca z oznaczeniem `♻️ Przywrócono usunięty log`.
- **Moderowane kanały:** `/moderowane-kanaly` pokazuje slowmode i blokady pisania; slowmode ustawisz przez `/moderacja-slowmode`.
- **Tickets:** `/tickets-panel` publikuje przycisk otwierający prywatny kanał. Zamknięcie archiwizuje kanał i zachowuje historię. Bot potrzebuje `Manage Channels`.
- **Weryfikacja:** `/weryfikacja-panel rola:@rola` publikuje przycisk nadający wybraną rolę. Bot musi mieć `Manage Roles`, a rola musi znajdować się poniżej roli bota. Gdy zapisana rola jest pusta albo nieaktualna, bot szuka roli Zweryfikowany / Członek / Member / Gracz. Jeśli na serwerze jest rola Niezweryfikowany, bot nadaje ją przy wejściu i zdejmuje po kliknięciu przycisku. Nowe osoby widzą kanał weryfikacji, a zwykłe kanały dopiero po roli członka.
- **Uprawnienia ról:** po zalogowaniu bot w tle ustawia uprawnienia, nazwy z ikoną, kolory i wyróżnienie znanych ról. `@everyone` i Niezweryfikowany nie dostają Wyświetlania kanału; role od Członka wzwyż dostają je od razu. Bot zostawia `#weryfikacja` widoczne dla nowych osób. `/uprawnienia-rol` pokazuje podgląd albo ponawia synchronizację. Role botów i nieznane role własne zostają bez zmian.

Komendy administracyjne odpowiadają osobom z `Manage Server`/`Administrator`, skonfigurowaną rolą `STAFF_ROLE_ID` albo rolą `WS_Właściciel`. Rola `WS_Właściciel` działa na każdym serwerze, także gdy nie ma bitu Discord Administrator. Rola dla kandydatów po akceptacji (`ACCEPTED_ROLE_ID`) pozostaje oddzielna od roli przyznawanej podczas weryfikacji.

Salda, ostrzeżenia i konfiguracja modułów zapisują się w `features.json` obok bazy podań. Zmienna `STREFA_BOT_DATA_DIR` pozwala wskazać lokalny katalog danych; na Windows warto użyć lokalnego folderu poza OneDrive, aby uniknąć blokad synchronizacji.

## Formularz: 15 pytań, 3 etapy

W jednym standardowym modalu Discord można użyć maksymalnie pięciu pól; dlatego formularz ma trzy kolejne okienka. Po zapisaniu etapu bot wyśle **prywatny przycisk** „Otwórz etap 2/3”, potem „Otwórz etap 3/3”. Dopiero po wysłaniu 3. etapu kompletne podanie trafia do administracji.

**Etap 1: podstawy** — stanowisko, wiek, doświadczenie, czas dostępności, motywacja.

**Etap 2: wiedza i sytuacje** — stosowanie regulaminu, reakcja na łamanie zasad, konflikt między graczami, nadużycia władzy, narzędzia/komendy moderacyjne.

**Etap 3: współpraca** — praca zespołowa, mocne strony, obszary do poprawy, pomysły na rozwój serwera, dodatkowe informacje (opcjonalne).

Przerwa między etapami może wynosić do **30 minut od ostatniej aktywności**; formularz jest przechowywany w pamięci bota do wysłania. **Restart bota przerywa niedokończone formularze** (kandydat może zacząć ponownie). Odpowiedzi wysłane w pełnym podaniu trafiają do `data/applications.json` i jako 3 embedy na kanał administracji.

## Komendy

| Komenda | Uprawnienia | Funkcja |
| --- | --- | --- |
| `/rekrutacja-panel` | staff | Publikuje publiczny panel rekrutacyjny |
| `/rekrutacja-akceptuj id:... [uwagi]` | staff | Akceptuje, nadaje rolę o ID `ACCEPTED_ROLE_ID`, wysyła DM |
| `/rekrutacja-odrzuc id:... powod:...` | staff | Odrzuca podanie z uzasadnieniem |
| `/rekrutacja-zamknij id:... [powod]` | staff | Kończy rekrutację bez akceptacji |
| `/rekrutacja-lista [status]` | staff | Wyświetla podania |
| `/rekrutacja-statystyki` | staff | Statystyki zgłoszeń |
| `/rekrutacja-status [id]` | każdy | Ostatnie własne podanie lub wskazane ID (cudze tylko staff) |
| `/rekrutacja-moje` | każdy | Historia własnych podań |
| `/rekrutacja-pomoc` | każdy | Instrukcja |
| **`/rekrutacja-usun id:... [wiadomosc]`** | **Administrator / Manage Server** | Usuwa **jedno zakończone** podanie po potwierdzeniu |
| **`/rekrutacja-wyczysc [status] [wiadomosci]`** | **Administrator / Manage Server** | Usuwa wszystkie zakończone lub wybrany status po potwierdzeniu |

### Usuwanie ukończonych rekrutacji

`/rekrutacja-wyczysc` domyślnie obejmuje **zaakceptowane, odrzucone i zamknięte** zgłoszenia. Opcja `status` pozwala usunąć wyłącznie jedną grupę. `pending` (oczekujące) **nigdy nie są usuwane** tą komendą.

Przykłady:

- `/rekrutacja-wyczysc` — wszystkie zakończone.
- `/rekrutacja-wyczysc status:Odrzucone` — tylko odrzucone.
- `/rekrutacja-usun id:ABC12345` — jedno rozpatrzone zgłoszenie.

Bot pokaże liczbę podań i przyciski **Potwierdź usunięcie / Anuluj**. Potwierdzenie wygasa po **2 minutach** i działa tylko dla osoby, która wywołała komendę. Po zatwierdzeniu:

1. Tworzona jest **kopia całej bazy sprzed usunięcia** w `data/backups/applications-before-delete-*.json`.
2. Z bazy aktywnej usuwane są wyłącznie zakończone podania.
3. Domyślnie bot próbuje skasować ich wiadomości na kanale podań. Parametr `wiadomosci:false` / `wiadomosc:false` pozwala je zachować.
4. Bot wysyła informację do kanału logów, jeśli skonfigurowano `LOG_CHANNEL_ID`.

**Ważne:** przyznanych wcześniej ról nie odbiera. Kopie bezpieczeństwa nadal zawierają dane usuniętych podań; można je usunąć osobno po upewnieniu się, że nie są już potrzebne. Również logi lub DM wysłane wcześniej nie są usuwane. Po usunięciu zaakceptowanego podania system traci informację o tej akceptacji, więc ta osoba może znów składać podanie. Przed wdrożeniem sprawdź własną politykę retencji danych.

Jeżeli wiadomość nie zostanie usunięta (np. z powodu uprawnień), bot poda liczbę nieudanych operacji; wiadomość może wymagać ręcznego usunięcia.

## `ACCEPTED_ROLE_ID` — ID, a nie nazwa

Ustaw w `.env`:

```env
ACCEPTED_ROLE_ID=123456789012345678
```

W Discordzie włącz tryb deweloperski, kliknij PPM rolę i skopiuj jej ID. Upewnij się, że rola bota jest wyżej w hierarchii.

## Aktualizacja z wersji 2.0

1. **Zatrzymaj poprzednią instancję bota.** Uruchamiaj tylko jeden proces na jednym pliku danych.
2. Wykonaj własną kopię `data/applications.json`.
3. Rozpakuj nową wersję, zachowaj dotychczasowe `.env` (z `ACCEPTED_ROLE_ID`) i `data/applications.json`.
4. Uruchom `npm install`, **`npm run deploy`**, `npm start`.
5. Uruchom `/rekrutacja-panel` do opublikowania nowego panelu; stare, już złożone podania i przyciski pozostają obsługiwane.

## Testy

```bash
npm run check
```

Sprawdzane są m.in. blokady przed podwójnym podaniem, stara baza JSON, formularz 15 pytań, sesje wieloetapowe, tworzenie kopii, brak możliwości usunięcia pending i równoczesne czyszczenie. Testy jednostkowe nie zastępują prawdziwego sprawdzenia bota na serwerze Discord.

## Pterodactyl / VPS

- Uruchom proces `node src/bot.js`.
- Na stałym wolumenie dyskowym trzymaj `data/` i kopie w `data/backups/`.
- Token zapisuj w prywatnym `.env` / zmiennych środowiskowych panelu.
- Zarejestruj slash commands **`npm run deploy`** po zmianie projektu.

## Nowy system ticketów PRO

Zarejestruj komendy przez `npm run deploy`, a potem użyj `/ticket-admin panel`. Panel możesz opublikować na kanale tekstowym, nadać mu tytuł i opis oraz wskazać kategorię kanałów i rolę obsługi. `/ticket-admin panel-edytuj` aktualizuje istniejącą wiadomość, a `/ticket-admin panel-usun` ją wyłącza. Konfiguracja, przyciski, formularze i zadania automatyczne są zapisane w magazynie, więc działają po restarcie.

Po kliknięciu użytkownik wybiera kategorię (jeśli skonfigurowano więcej niż jedną) i wypełnia formularz. `/ticket-admin kategoria` tworzy, edytuje lub usuwa kategorię, jej pytania (do pięciu), rolę obsługi i kategorię kanałów Discord; `/ticket-admin kategorie` wyświetla konfigurację. `/ticket-admin administrator` ustawia dodatkowe role uprawnione do obsługi ticketów. `/ticket-admin konfiguracja` ustawia kanał logów, domyślną rolę obsługi, limit zgłoszeń na osobę, przypomnienie o bezczynności, alarm o braku opiekuna oraz opcjonalne automatyczne zamknięcie. Autozamykanie jest domyślnie wyłączone i pozostaje wyłączone, gdy nie ustawisz dodatniej liczby godzin.

Bot sprawdza limit otwartych zgłoszeń i czarną listę, tworzy prywatny kanał, zapisuje odpowiedzi i publikuje panel obsługi. Obsługa może przejąć lub przekazać zgłoszenie, dodać/usunąć uczestnika, zmienić nazwę, zamknąć, otworzyć ponownie i pobrać transkrypt HTML (do 1000 ostatnich wiadomości). Autor może ocenić zamknięte zgłoszenie od 1 do 5. Log działań jest utrzymywany w konfiguracji funkcji i wysyłany na wybrany kanał.

`/ticket-admin raport okres:dzien` i `okres:miesiac` tworzy raport z liczby ticketów, statusów, ocen i aktywności opiekunów. `/ticket-admin eksport` pobiera CSV historii. `/ticket historia` wyświetla zgłoszenia własne lub wskazanej osoby. Przypomnienia i alarmy wymagają działającego procesu bota; harmonogram jest sprawdzany co minutę. Automatyczne zamykanie można włączyć przez `/ticket-admin konfiguracja auto_zamknij_h:...` i wyłączyć wartością `0`.

Najważniejsze komendy:

- `/ticket-admin panel` — tworzy panel zgłoszeń.
- `/ticket-admin panel-edytuj`, `/ticket-admin panel-usun` — edytuje lub wyłącza istniejący panel.
- `/ticket-admin kategoria`, `/ticket-admin kategorie`, `/ticket-admin administrator` — konfiguruje kategorie, pytania, role i obsługę.
- `/ticket-admin konfiguracja` — ustawia limit, role, kanał logów, przypomnienia, alarmy i opcjonalne autozamykanie.
- `/ticket-admin statystyki`, `/ticket-admin raport`, `/ticket-admin eksport`, `/ticket-admin lista`, `/ticket historia` — zestawienia, raporty, CSV i historia.
- `/ticket-admin przejmij`, `/ticket-admin przekaz`, `/ticket-admin dodaj`, `/ticket-admin usun-uzytkownika` — przypisanie i uczestnicy.
- `/ticket zamknij`, `/ticket-admin otworz-ponownie`, `/ticket transcript`, `/ticket ocena`, `/ticket-admin usun` — obsługa zgłoszenia.
- `/ticket-admin blacklist` — blokuje lub odblokowuje osobę.

Bot wymaga uprawnienia Zarządzanie kanałami, a kanały ticketów muszą mieścić się w limitach Discorda. Transkrypt obejmuje maksymalnie 1000 ostatnich wiadomości z kanału i jest zapisywany w rekordzie ticketu; załączniki są odnośnikami do Discord CDN.

## Kreator embedów

`/embed kreator kanal:#kanał` otwiera formularz z podglądem; formularze rozszerzone pozwalają edytować autora, URL, ikonę, miniaturę, stopkę, treść wiadomości i znacznik czasu. `/embed edytuj` zachowuje poprzednie wersje, `/embed cofnij` przywraca wybraną, `/embed pole` dodaje pole inline lub zwykłe, a `/embed import` i `/embed eksport` obsługują JSON. W wiadomości można opublikować wiele embedów (do limitu Discorda). `/embed szablon` zapisuje, używa lub usuwa własne szablony. `/embed akcja` dodaje przycisk do nadania/odebrania roli, otwarcia ticketu lub przekazania formularza na kanał; `/embed menu-role` ustawia wybór ról z dozwolonej listy. Zmienne obejmują m.in. `{server_name}`, `{member_count}`, `{user_name}`, `{user_mention}`, `{channel_name}` i `{bot_name}`.

`/embed zaplanuj` planuje publikację na określony czas, opcjonalnie codzienną, tygodniową lub miesięczną. `/embed harmonogram` pokazuje zadania, `anuluj` je wyłącza, a `ponow` ręcznie ponawia zakończoną błędem próbę. Po restarcie niezakończone zadania wracają z magazynu. Przerwane zadanie jest oznaczane jako nieudane; przed ponowieniem sprawdź kanał, by nie opublikować duplikatu.

## PostgreSQL i zachowanie danych

Jeśli ustawisz `DATABASE_URL`, bot i osobny panel WWW używają wspólnej tabeli `strefa_documents`. Migracja `001_json_documents.sql` zachowuje istniejące dokumenty JSONB. Migracja `002_ticket_embed_relations.sql` tworzy dodatkowe tabele ticketów, uczestników, zdarzeń, ocen, logów i obiektów embedów, a bezpieczne zasilenie tych tabel odbywa się z zachowanych dokumentów. Migracja `003_translator.sql` dodaje reguły tłumacza. Migracja `004_protected_logs.sql` tworzy archiwum chronionych logów (`protected_log_messages`) oraz niezmienny ślad usunięć (`log_deletion_events`). Migracja `005_anti_alt.sql` tworzy tabele ochrony anty-multikonto: ustawienia serwera, kary, wejścia, powiązania kont i wykrycia. Dokumenty JSON pozostają źródłem konfiguracji i są synchronizowane transakcyjnie z relacyjnymi projekcjami. Migracje są oznaczane w `strefa_schema_migrations`; nie ma operacji resetu, `DROP`, `TRUNCATE` ani kasowania rekordów. Przy pierwszym uruchomieniu istniejący `applications.json` lub `features.json` może zainicjować pusty rekord. Bez `DATABASE_URL` bot zachowuje dotychczasowy atomowy zapis JSON, a archiwum logów trafia do `protected-logs.json`.

Lokalnie można przetestować migrację, ustawiając w `.env` `DATABASE_URL` i uruchamiając:

```bash
npm run db:migrate
npm run check
```

Następnie uruchom ponownie `npm start`. Przy bazie PostgreSQL bot odświeża wspólną konfigurację co 5 sekund. Rekordy całej konfiguracji modułów i podań są przechowywane jako JSONB, więc migracja nie zmienia dotychczasowego kształtu danych.

## GitHub Actions i Render

Workflow `.github/workflows/ci.yml` uruchamia `npm ci`, sprawdzenie składni, testy oraz kontrolę plików dla pushy i pull requestów do `main`. Repozytorium wskazane w rozmowie (`TEST2213121221/desktop-tutorial`) zawiera przykładową stronę GitHub Pages, a nie ten bot; nie zostało zmienione. Utwórz prywatne repozytorium bota i dopiero wtedy ustaw jego adres jako `origin` — nie należy publikować sekretów ani lokalnych danych.

`render.yaml` przygotowuje:

1. PostgreSQL w regionie Frankfurt.
2. Background Worker dla Gateway Discorda (jedna instancja).
3. Osobny Web Service dla panelu WWW, który komunikuje się z Discordem przez REST. Obie usługi mają ten sam magazyn PostgreSQL, sprawdzanie zdrowia panelu i wdrażanie po zaliczeniu kontroli CI.
4. Automatyczne wdrożenie dopiero po przejściu kontroli CI.

### Status procesu i diagnostyka

Panel WWW (`npm run panel`) korzysta z REST i nie uruchamia drugiego połączenia Gateway. Przy starcie pobiera tożsamość bota, sprawdza jej zgodność z `CLIENT_ID` oraz wczytuje członkostwo i uprawnienia na serwerze. Zapobiega to błędom `client.user === null` przy odczycie kanałów i uprawnień.

Worker zapisuje swój stan co 15 sekund w osobnym dokumencie `runtime:bot:<GUILD_ID>:<CLIENT_ID>` we wspólnej bazie PostgreSQL. Panel odczytuje go przez `/health` i `/api/session`; `botReady: true` z `botStatus: online` oznacza aktualne połączenie workera z serwerem. `offline` oznacza zapisane rozłączenie, a `stale` brak sygnału przez co najmniej 45 sekund. `unknown` oznacza brak sygnału lub wspólnej bazy; `unavailable` awarię odczytu; `configuration_mismatch` niezgodną tożsamość. Pole `botLastSeen` zawiera czas ostatniego sygnału. Samo `discordReady: true` potwierdza dostęp REST panelu, a nie stan workera. Odczyt stanu ma limit 2 sekund i nie blokuje zdrowia całego panelu przy awarii bazy.

**Obie usługi muszą używać tej samej bazy `DATABASE_URL`, tego samego `CLIENT_ID` i `GUILD_ID` oraz tokenu tej samej aplikacji.** `render.yaml` łączy je z jedną bazą przez `fromDatabase`. Status nie wymaga otwarcia portu workera ani dodatkowego sekretu. Interfejs odświeża status i listę podań co 10 sekund, a panel pobiera aktualne dane przed autoryzowanymi operacjami. Istniejące dane i migracje pozostają zachowane; dokument stanu nie zawiera tokenów i nie zmienia danych rekrutacji.

Po błędzie logowania worker zamyka HTTP, klienta Discord i bazę, a następnie kończy się kodem 1, zamiast pozostawać pozornie aktywnym procesem. Planowane zamknięcie zapisuje `offline`; zakończona instancja nie może oznaczyć nowego procesu jako wyłączony. Zapisy stanu nie blokują inicjalizacji ani zamykania dłużej niż 2 sekundy. Jeżeli odświeżenie danych w bazie nie odpowie w tym czasie, chronione API zwraca kontrolowane 503 zamiast zawieszać żądanie.

Po zalogowaniu bot tworzy prywatny kanał `status-bota` i wysyła **BOT ONLINE**. Kanał jest przeznaczony dla Administratorów, bota i opcjonalnej roli `STAFF_ROLE_ID`. Bot potrzebuje uprawnienia **Zarządzanie kanałami**, aby go utworzyć. Istniejący prywatny kanał o tej nazwie zostanie wykorzystany ponownie. Można też ustawić `BOT_STATUS_CHANNEL_ID` na ID własnego kanału tekstowego na tym samym serwerze; wtedy obowiązują uprawnienia wybranego kanału.

Na kanał trafiają wykryte błędy obsługi i połączenia oraz komunikat o planowanym wyłączeniu. Raporty pomijają sekrety i pełne stosy błędów, a powtarzające się błędy są ograniczane. Brak dostępu do kanału nie zatrzymuje rekrutacji. Przy błędzie tokenu, braku połączenia z Discordem albo nagłym zatrzymaniu hostingu bot nie może wysłać wiadomości — szczegóły należy wtedy sprawdzić w logach workera. Ostatnia wiadomość **BOT ONLINE** potwierdza udany start w podanej godzinie, a nie bieżący monitoring po nagłym wyłączeniu.

W Render utwórz Blueprint z `render.yaml`, wypełnij wymagane wartości sekretów (`DISCORD_TOKEN`, `CLIENT_ID`, `GUILD_ID`, `APPLICATION_CHANNEL_ID`, `ACCEPTED_ROLE_ID`, `CLIENT_SECRET`) dla obu usług, a potem sprawdź logi migracji i uruchomienia. W Discord Developer Portal dodaj OAuth2 Redirect URI:

```text
https://strefa-bot-panel.onrender.com/auth/discord/callback
```

Po skonfigurowaniu środowiska uruchom komendy Discord z lokalnego komputera (`npm run deploy`) z tym samym `.env`. Panel WWW będzie dostępny pod adresem usługi Web Service. Render Worker i PostgreSQL wymagają płatnych planów; Blueprint celowo nie używa darmowego hostingu ani sztucznych pingów.

### Migracja dotychczasowych danych

Przed pierwszym uruchomieniem usług na produkcji trzeba przenieść istniejące `applications.json` i `features.json` do środowiska z `DATABASE_URL`, zanim pierwszy proces utworzy puste rekordy. Na razie aplikacja nie ma polecenia importu już działającej bazy: najbezpieczniej wykonać eksport/backup i jednorazowo uruchomić bot z istniejącymi plikami JSON oraz docelowym `DATABASE_URL`, a dopiero potem podłączyć usługi Render. Nigdy nie uruchamiaj importu na istniejącej bazie bez kopii zapasowej.

## Zakres i weryfikacja

`npm run check` sprawdza składnię oraz testy automatyczne modułów, formularzy, migracji, plików wdrożeniowych, ticketów, embedów, planowania i dotychczasowej rekrutacji. Testy jednostkowe nie zastępują testu Discord API na serwerze ani sprawdzenia połączenia z prawdziwą bazą PostgreSQL. Wdrożenie Render, rejestracja komend Discord, OAuth2 i produkcyjna migracja danych nie zostały wykonane. Wymagają podłączenia właściwego repozytorium, sekretów, docelowej bazy i konfiguracji Discord Developer Portal.

Bot obsługuje wiele serwerów. `GUILD_ID` wskazuje główny serwer z dotychczasowymi danymi; kolejne mają oddzielną ekonomię, moderację, logi, weryfikację, auto kanały, statystyki i rekrutację. Rozszerzony system ticketów i zapisanych embedów rozróżnia serwery. Kreator embedów obsługuje teraz tytuł, opis, kolor, stopkę, obraz, podgląd, publikację, edycję istniejącej wiadomości, listę i usuwanie; szablony, przyciski użytkownika, import/export, harmonogram i cofanie wersji nie są jeszcze dostępne. W ticketach działają formularz 3 pól, limity, blacklist, przypisanie, transfer, uczestnicy, zamykanie/wznawianie, transkrypt do 1000 wiadomości, oceny, historia i podstawowe statystyki; edytor wielu kategorii/formularzy, przypomnienia, automatyczne zamykanie, CSV i raporty dzienne nie są jeszcze dostępne.

## Panel rekrutacji na Windows

Projekt udostępnia panel pod `http://localhost:3000` i odczytuje statystyki z tej samej bazy podań co bot.

1. W Discord Developer Portal → aplikacja bota → OAuth2 dodaj redirect URI: `http://localhost:3000/auth/discord/callback`.
2. W lokalnym `.env` wstaw `CLIENT_SECRET` z OAuth2 aplikacji. Nie używaj tu tokena bota i nie publikuj pliku `.env`.
3. Uruchom bot ponownie (`start-windows.bat` albo `npm start`), następnie otwórz `http://localhost:3000` i zaloguj się kontem z uprawnieniem Administrator lub Zarządzanie serwerem.

Panel pokazuje liczniki i listę ostatnich podań bez odpowiedzi kandydatów; decyzje nadal obsługują komendy bota. `localhost` działa tylko na komputerze, na którym działa bot. Publiczny link wymaga oddzielnego hostingu albo tunelu HTTPS.


## Usuwanie wiadomości

`/wyczysc liczba:50` usuwa ostatnie wiadomości na bieżącym kanale; opcjonalne `kanal` pozwala wybrać inny kanał tekstowy. Zakres to 1–100 wiadomości. Bot pomija wiadomości starsze niż 14 dni, pokazuje faktyczną liczbę usuniętych i zapisuje zbiorczy log moderacyjny. Użytkownik i bot muszą mieć na wybranym kanale uprawnienia Wyświetlanie kanału, Czytanie historii i Zarządzanie wiadomościami. Odpowiedź komendy jest prywatna. Komenda rejestruje się po uruchomieniu bota.

## Ochrona logów, przywracanie i kopia zapasowa

Kanały logów bota oraz kanał zapasowy są chronione przed cichym usuwaniem. Każda wiadomość na tych kanałach trafia do PostgreSQL (`protected_log_messages`) z treścią, embedami, załącznikami, autorem, serwerem, kanałem, ID wiadomości i czasem. Po `messageDelete` albo `messageDeleteBulk` bot:

1. Pomija własne usunięcia techniczne.
2. Sprawdza Audit Log (`MessageDelete` / `MessageBulkDelete`). Brak uprawnienia **Wyświetlanie dziennika zdarzeń** nie zatrzymuje bota; wtedy sprawca jest opisany jako `Nieznany / sam autor / brak uprawnień Audit Log`.
3. Zapisuje incydent w `log_deletion_events`.
4. Wysyła alert PV **wyłącznie** do ID z panelu albo z `LOG_ALERT_DM_USER_IDS` (domyślnie `972398414102953994`). Zamknięte PV są pomijane.
5. Przywraca oryginalną treść, embedy i linki załączników z nagłówkiem `♻️ Przywrócono usunięty log`, a potem śledzi nowe ID, więc ponowne skasowanie znów uruchamia przywracanie. Limit przywróceń chroni przed pętlą spamu.
6. Wysyła kopię logu i incydentu na kanał zapasowy. Domyślne ID to `1586162826152779826` (`zapasz_logi`); panel może ustawić inny kanał, a gdy domyślnego nie ma na serwerze, bot szuka nazwy `zapasz_logi`, `zapas_logi`, `zapasz-logi` albo `zapas-logi`. Kanał może być też na innym serwerze, na którym jest bot.

Niezależna kopia na NAS:

- `NAS_LOG_BACKUP_WEBHOOK_URL` (oraz opcjonalny `NAS_LOG_BACKUP_TOKEN` jako Bearer) dostaje asynchroniczny POST JSON. Timeout nie blokuje Discorda.
- Panel `strefa-bot-panel` udostępnia `GET /api/logs/backup?since=...` (JSON albo NDJSON). Dostęp: sesja panelu albo nagłówek `Authorization: Bearer` z `NAS_LOG_BACKUP_TOKEN`. Dzięki temu skrypt na NAS może ściągać kopię bez przekierowania portów.

W panelu, w module **Logi**, ustawisz przywracanie, ID kanału zapasowego, odbiorców PV, webhook NAS i zobaczysz ostatnie usunięcia.

## Tłumacz kanałowy i głosowy

Moduł **Translator kanałowy i głosowy** obsługuje 21 języków: polski, holenderski, rosyjski, niemiecki, węgierski, rumuński, tajski, wietnamski, koreański, turecki, czeski, chiński uproszczony, hiszpański, włoski, chiński tradycyjny, francuski, ukraiński, szwedzki, portugalski brazylijski, angielski (USA) i japoński.

- `/tlumacz tekst: jezyk:` tłumaczy dowolny tekst i sam wykrywa język źródłowy. Opcja `zrodlo` pozwala wskazać język ręcznie.
- `/tlumacz-kanal wlacz|wylacz|lista|mostek` zapisuje automatyczne tłumaczenie kanału albo dwukierunkowy mostek dwóch kanałów we wspólnej bazie PostgreSQL.
- Reakcja z flagą języka tłumaczy wskazaną wiadomość, jeśli ta funkcja jest włączona.
- `/tlumacz-glosowy dolacz|mow|kanal|zatrzymaj|status` dołącza do kanału głosowego i odczytuje tłumaczenia kolejką, bez nakładania wypowiedzi. Bot potrzebuje na tym kanale uprawnień **Zobacz kanał**, **Połącz** i **Mów**. Połączenie głosowe korzysta z `@discordjs/voice` 0.19 i biblioteki DAVE `@snazzah/davey`.

Tłumaczenie tekstu i synteza mowy działają bez płatnych kluczy. Opcjonalnie możesz ustawić `DEEPL_API_KEY` albo `OPENAI_API_KEY`. Rozpoznawanie mowy na żywo wymaga `OPENAI_API_KEY` albo `GROQ_API_KEY`; bez nich bot działa dalej i pokazuje polską informację. W Discord Developer Portal włącz **Message Content Intent**, aby bot widział treść wiadomości na kanałach z automatycznym tłumaczeniem.

Panel WWW ma sekcję **Tłumacz**: lista reguł, dodawanie i usuwanie kanałów oraz domyślny język i kanał tłumacza głosowego. Konfiguracja jest w dokumencie `features` oraz w tabelach `translator_channel_rules` i `translator_voice_defaults`.

## Poziomy aktywności

Moduł Poziomy przyznaje domyślnie 25 XP za wiadomość (raz na 25 sekund) i 10 XP za pełną minutę rozmowy. Rozmowa wymaga co najmniej dwóch aktywnych osób; boty, AFK, wyciszenie i ogłuszenie są pomijane. Poziom wyznacza próg `50 × poziom²` (poziom 1: 50 XP, poziom 2: 200 XP, poziom 5: 1 250 XP, poziom 10: 5 000 XP). Czas offline nie jest doliczany. Zapisane XP użytkowników zostaje bez zmian; po zmianie progu poziom może tylko wzrosnąć albo zostać ten sam. Serwery, które nadal miały stare tempo 15 XP / 60 s / 5 XP, dostają nowe wartości domyślne. Własne ustawienia z panelu zostają.

Komendy `/level [uzytkownik]`, `/ranking` i administracyjna `/poziomy-ustaw wlaczone` rejestrują się przy uruchomieniu bota. Panel `#module-poziomy` pozwala włączać źródła XP, zmieniać tempo oraz definiować maksymalnie 20 ról nagród. Bot wymaga Zarządzania rolami i wyższej roli niż nagroda. Role otrzymuje się przy następnej nagrodzie XP; wyłączenie modułu zachowuje postęp. Dane są przechowywane we wspólnym dokumencie features PostgreSQL, oddzielnie dla serwera.


## Kilka serwerów Discord

- Link `/invite` w panelu oraz komenda `/zapros` pozwalają dodać albo ponownie autoryzować bota. `/zapros` dokłada `guild_id` bieżącego serwera i żąda uprawnienia Administrator (`permissions=8`).
- Przy dołączeniu i po restarcie bot rejestruje wszystkie komendy slash na serwerze i czyści zduplikowane komendy globalne. Każdy serwer ma własną instancję obsługi XP, formularzy, powitań i logów. Tickety i embedy nadal identyfikują dane przez `guildId`.
- Nowe moduły serwerów zapisują się w `features.serverModules[ID]`. Główny serwer korzysta ze starych pól bez kopiowania ani kasowania danych. Poziomy, powitania i pomysły zachowują dotychczasowe mapy `guilds`.
- Podania głównego serwera pozostają w dokumencie `applications`; inne serwery zapisują je w `applications:ID` i osobnych plikach `data/servers/ID/applications.json` przy pracy bez PostgreSQL. Nie należy udostępniać katalogu danych przez WWW.
- Na nowym serwerze użyj `/rekrutacja-ustaw kanal:... rola:...` (opcjonalnie `obsluga` i `logi`), następnie `/rekrutacja-panel`. Formularze i potwierdzenia usuwania są oddzielne dla każdego serwera.
- Po logowaniu w panelu wybierz serwer w menu po lewej. Lista zawiera tylko serwery z uprawnieniem Zarządzanie serwerem. Przy serwerach bez bota widoczna jest opcja dodania go. Po zmianie ról lub dołączeniu do nowego serwera zaloguj się ponownie, aby odświeżyć listę OAuth.
- Każda operacja sprawdza aktualne uprawnienia na wybranym serwerze. Zmiana serwera w innej karcie wymaga odświeżenia starszej karty przed zapisem. Bot musi mieć własną rolę wyżej niż role, które nadaje lub moderuje.
- W Discord Developer Portal aplikacja musi obsługiwać Guild Install. Jeżeli inne osoby mają zapraszać bota, właściciel aplikacji musi włączyć Public Bot. GUILD_ID i pozostałe dotychczasowe zmienne pozostają zgodne ze starszą konfiguracją.


## Milionerzy w module Zabawy

Komenda `/zabawa milionerzy` rozpoczyna publiczną grę jednego gracza. Jest 12 pytań z odpowiedziami A–D i rosnącą trudnością, losowanych bez powtórzeń z 36 autorskich pytań. Drabinka wynosi 500, 1 000, 2 000, 5 000, 10 000, 20 000, 40 000, 75 000, 125 000, 250 000, 500 000 i 1 000 000 punktów. Progi gwarantowane to 1 000 i 40 000 punktów. Błąd lub upływ czasu zostawia gwarantowaną wygraną; przycisk Zakończ pozwala odejść z aktualną wygraną. Wynik gry nie zmienia salda ekonomii.

Koła 50:50 i Zmiana pytania działają po jednym razie na grę. Zmiana zachowuje poziom trudności; jeżeli na bieżącym pytaniu użyto 50:50, nowe pytanie też ma dwie aktywne odpowiedzi. Na pytanie jest 5 minut. Koła rozpoczynają nowy czas na odpowiedź. Bot sprawdza wygasłe gry co minutę oraz po restarcie. Przyciski działają tylko dla autora, kanału i wiadomości danej gry, z kontrolą wersji przeciw wielokrotnemu klikaniu.

Stan pytań, kół i wyniku jest trwale zapisany w `community.guilds[ID].millionaires`, osobno dla każdego serwera. Limit to jedna aktywna gra na osobę i 50 równoległych gier na serwerze. Zachowywanych jest do 200 ostatnich zakończonych gier obok aktywnych. Panel Zabawy pozwala wyłączyć Milionerów i pokazuje liczbę rozpoczętych gier, aktywnych rozgrywek oraz zdobytych milionów. Endpoint panelu zwraca tylko podsumowanie, bez poprawnych odpowiedzi.


### Odświeżanie listy serwerów

Lista „Serwery” pokazuje serwery, których zalogowany użytkownik jest właścicielem lub ma uprawnienie Administrator/Zarządzanie serwerem. Odświeżenie pobiera aktualne dane konta Discord i pełną listę instalacji bota, również przy ponad 200 serwerach. Powrót do karty panelu aktualizuje listę; dane konta są buforowane najwyżej minutę. Token dostępu OAuth jest przechowywany wyłącznie w pamięci sesji serwera i nie jest wysyłany do przeglądarki. Gdy sesja wygaśnie, zaloguj się ponownie ze strony głównej panelu.


## Dodawanie kanałów, kategorii i ról

- `/rozbuduj-serwer` uzupełnia wybrany układ. Bez opcji `wariant` powstaje domyślna Rozbudowana społeczność: 10 kategorii i 41 kanałów. Wykonuje go właściciel serwera. Istniejące elementy o pasujących nazwach są używane ponownie; kolejne wywołanie nie duplikuje utworzonego układu.
- `/kategoria-dodaj nazwa:Zabawy` tworzy jedną kategorię.
- `/kanal-dodaj nazwa:milionerzy kategoria:Zabawy typ:Tekstowy` tworzy jeden kanał; kategoria jest opcjonalna, typ domyślnie tekstowy.
- `/rola-dodaj nazwa:VIP kolor:#F1C40F` tworzy jedną rolę. Kolor jest opcjonalny.

Role domyślne: Właściciel, Administrator, Moderator, VIP, Gracz, Gość, Bot i REKRUTACYJNY. Są tworzone bez globalnych uprawnień Administratora lub moderacji i nie są automatycznie nadawane członkom. Rola o nazwie Właściciel nie zmienia właściciela Discorda. Uprawnienia ról można dostosować w ustawieniach Discorda. Nowe prywatne kanały administracji i logów otrzymują dostęp dla ról Administrator i Moderator.

Żadna z tych komend nie usuwa, nie przenosi i nie zmienia istniejących kanałów ani ról. Nie zmienia też konfiguracji innych modułów, sald, XP i podań. Uprawnienia istniejących elementów pozostają bez zmian. W przypadku błędu wykonana część dodawania zostaje zachowana, a następne wywołanie pomija już istniejące elementy.

Starsze nazwy `/przebuduj-serwer` i `/serwer-przebuduj` również oznaczają teraz wyłącznie dodawanie brakujących elementów. Opcje usuwania nie są rejestrowane, a dawne przyciski i formularze przebudowy są odrzucane. Moduł dawnej destrukcyjnej przebudowy nie jest podłączony do bota ani rejestru komend. Wdrożenie nie wykonuje komend na serwerze automatycznie.

### Dwadzieścia wariantów układu

W `/przebuduj-serwer` (także `/rozbuduj-serwer` i `/serwer-przebuduj`) wybierz opcję `wariant`. Bez wyboru zostaje **3. Rozbudowana społeczność**.

1. **Prosty i czytelny** — start, społeczność, rozmowy i pomoc.
2. **Gamingowy** — gry, szukanie ekipy, zabawy i pokoje zespołów.
3. **Rozbudowana społeczność** — domyślny pełny układ z rekrutacją i logami.
4. **Strefa z wydarzeniami** — turnieje, zapisy, drużyny, wyniki i konkursy.
5. **Obecny styl serwera** — układ Strefy Gry i Rozrywki. Kanały mają postać `emoji｜nazwa`, na przykład `💰｜ekonomia`. Obejmuje informacje i regulamin, społeczność, ekonomię, poziomy i ranking, rekrutację, tickety, strefę głosową z kanałem `➕｜utwórz-pokój`, wydarzenia i konkursy oraz prywatną administrację i logi. Nazwy odpowiadają domyślnym kanałom bota.
6. **Minecraft / BoxPvP** — IP, tryby, ranking PvP, skyblock i arena.
7. **Survival / SMP** — sezon, mapa, bazy, handel i wyprawy.
8. **Anarchia** — sojusze, wojny, bounty i arena.
9. **E-sport i Turnieje** — drabinka, scrimy, casterzy i taktyki.
10. **Streamer / YouTube** — harmonogram, VOD, premiery i studio.
11. **Roleplay** — lore, frakcje, miasto i sceny.
12. **Klan / Gildia** — skład, rekrutacja klanu, strategie i sztab.
13. **Ekonomia i Handel** — portfel, bank, aukcje i wymiana.
14. **4Fun i Mini-gry** — Milionerzy, quizy, losowania i impreza.
15. **Muzyka i Chill** — playlisty, koncerty, lo-fi i karaoke.
16. **Technologia i Programowanie** — projekty, code review, nauka i standup.
17. **Anime i Popkultura** — sezon, recenzje, fanart i seans.
18. **Społeczność VIP / Premium** — przywileje, nagrody i salon VIP.
19. **Nocny / Estetyczny** — nocne rozmowy, palety, cytaty i ambient.
20. **Mega All-in-One** — pełna społeczność oraz targ, ligi i scena.

Każdy wariant dodaje własne role bez automatycznego przypisywania ich członkom. Istniejące elementy o pasujących nazwach są używane ponownie, a pozostałe kanały i role pozostają. Zmiana wariantu uzupełnia serwer; nie usuwa poprzedniego układu. Kategorie administracji i logów są prywatne. Konfiguracja modułów bota pozostaje bez zmian.

Przykład: `/przebuduj-serwer wariant:Gamingowy` albo `/przebuduj-serwer wariant:Obecny styl serwera`. Cały układ może uruchomić właściciel serwera. Te same 20 wariantów są opisane w panelu, w sekcji „Serwer i kanały”.

Na każdym serwerze bot tworzy prywatny kanał `informacja-bot`. Uprawnienia dostają tylko role obecne na tym serwerze (w tym role z uprawnieniem Administrator) oraz sam bot. Rola `STAFF_ROLE_ID` z głównego serwera nie jest kopiowana na obce serwery, bo Discord odrzuca wtedy nieznany identyfikator.

### Karta poziomu

`/level` oraz `/poziom` pokazują kartę z avatarem, nazwą serwerową, miejscem w rankingu, paskiem XP i liczbą XP do następnego poziomu. Opcja `uzytkownik` pozwala sprawdzić inną osobę. Postęp na pasku jest liczony od początku bieżącego poziomu, a suma XP pozostaje osobną wartością. Brak wpisu w rankingu oznaczamy kreską. Karta nie zmienia istniejących XP ani zasad naliczania.

### Rozdzielenie komend dla administracji i graczy

Komendy konfiguracji modułów, moderacji i obsługi rekrutacji są domyślnie widoczne tylko dla osób z **Zarządzanie serwerem** lub **Administrator**. Komendy `/kategoria-dodaj`, `/kanal-dodaj`, `/rola-dodaj` i `/wyczysc` zachowują własne wymagania zarządzania kanałami, rolami lub wiadomościami. Komendy całego układu serwera nadal wykonuje wyłącznie właściciel.

- **Gracze:** ekonomia, `/zabawa`, `/pomysl`, `/level`, `/poziom`, `/ranking`, `/statystyki`, `/rekrutacja-status`, `/rekrutacja-moje`, `/rekrutacja-pomoc`.
- **Własny ticket:** `/ticket historia`, `/ticket zamknij`, `/ticket transcript`, `/ticket ocena`. Kontrola właściciela zgłoszenia nadal obowiązuje.
- **Administracja ticketów:** `/ticket-admin panel`, `konfiguracja`, `kategoria`, `lista`, `przejmij`, `przekaz`, `raport` i pozostałe operacje obsługi.
- **Kreator wiadomości:** `/embed` jest domyślnie administracyjny.

Bot nie nadaje ról ani nie zmienia ich uprawnień. Własne, już skonfigurowane role obsługi nadal są sprawdzane podczas wykonywania komend i interakcji. Jeżeli chcesz delegować komendę roli bez Zarządzania serwerem, jej widoczność ustawisz w Discordzie: Ustawienia serwera → Integracje → StrefaBot → wybrana komenda → Role i członkowie. Przy moderacji przypisz też dozwoloną rolę w panelu Moderacja; sama widoczność nie daje prawa wykonania. Indywidualne nadpisania Discorda mogą mieć pierwszeństwo przed domyślną widocznością.

### Nowe gry z botem

- `/zabawa kolko-krzyzyk` — plansza przycisków 3 × 3; gracz X, bot O.
- `/zabawa kamien-papier-nozyce` — do dwóch zwycięstw, maksymalnie pięć rund.
- `/zabawa zgadnij-liczbe` — liczba 1–10, trzy próby, podpowiedzi większa/mniejsza.

W panelu **Zaangażowanie i zabawa → Zabawy** znajdziesz opisy komend i wspólny przełącznik zabaw. Jedna aktywna minigra na osobę i maksymalnie 100 na serwer. Stan jest zapisywany w dotychczasowym magazynie, przyciski wiążemy z autorem, serwerem, kanałem, wiadomością i numerem ruchu. Gra wygasa po 10 minutach. Gry nie pobierają stawek, nie wypłacają waluty i nie zmieniają XP. Quiz, losowanie i Milionerzy pozostają dostępne.
