# Światło — prywatny czat internetowy

Aplikacja do rozmów w czasie rzeczywistym: konta z hasłem, rozmowy 1-na-1 i grupowe,
dodawanie osób po nazwie użytkownika, wysyłanie zdjęć i krótkich filmów. Frontend
(HTML/CSS/JS, bez etapu budowania) + backend (Node.js/Express/Socket.IO/SQLite),
dzięki czemu dwie osoby w dowolnych miejscach na świecie mogą rozmawiać ze sobą
na żywo.

## Co jest w środku

```
chatapp/
├── server.js         # serwer: REST API + logowanie/rejestracja + WebSockety
├── db.js             # schemat bazy danych SQLite (tworzy się automatycznie)
├── package.json
├── .env.example       # przykładowa konfiguracja (skopiuj do .env)
└── public/
    ├── index.html     # cała aplikacja jednostronicowa
    ├── style.css
    ├── app.js
    └── uploads/       # tu trafiają przesłane zdjęcia i filmy
```

## Uruchomienie lokalne (do testów)

Wymagany [Node.js](https://nodejs.org) w wersji 18 lub nowszej.

```bash
cd chatapp
npm install
npm start
```

Otwórz `http://localhost:3000` w przeglądarce. Aby przetestować rozmowę między
dwiema osobami, otwórz stronę w dwóch różnych oknach (np. jedno zwykłe, jedno
incognito) i zarejestruj dwa różne konta.

**To uruchomienie działa tylko na Twoim komputerze.** Żeby dwie osoby z różnych
krańców świata mogły ze sobą pisać, serwer musi być wystawiony publicznie w
internecie — zobacz sekcję "Wdrożenie" poniżej.

## Jak używać aplikacji

1. **Załóż konto** — nazwa użytkownika (3-20 znaków) i hasło (min. 6 znaków).
2. Kliknij **„Nowa rozmowa”**, wpisz nazwę użytkownika osoby, z którą chcesz
   pisać, i wybierz ją z listy. Możesz dodać więcej niż jedną osobę — wtedy
   powstanie czat grupowy, dla którego można nadać nazwę.
3. Jeśli to ktoś inny doda Ciebie po nazwie użytkownika, rozmowa pojawi się
   automatycznie na Twojej liście — wystarczy być zalogowanym (lub zalogować
   się później, historia rozmowy zostaje zapisana).
4. Wiadomości wysyłają się natychmiast do wszystkich uczestników dzięki
   połączeniu WebSocket (Socket.IO) — bez odświeżania strony.
5. Ikona spinacza (📎) pozwala wysłać zdjęcie lub krótki film (limit 50 MB na
   plik). Kliknięcie w miniaturkę otwiera podgląd na pełnym ekranie.

## Wdrożenie w internecie (żeby działało dla dwóch końców świata)

To jest aplikacja z prawdziwym backendem i bazą danych — **nie da się jej po
prostu "otworzyć jako plik HTML"**. Potrzebuje działającego, ciągle
uruchomionego serwera Node.js z obsługą WebSocketów. Najprostsze opcje:

### Opcja A — Render.com / Railway.app (najłatwiejsze, darmowy start)

1. Załóż darmowe konto na [Render](https://render.com) lub
   [Railway](https://railway.app).
2. Wrzuć ten folder do repozytorium na GitHubie.
3. Utwórz nową usługę typu "Web Service" i wskaż to repozytorium.
4. Ustawienia budowania: `npm install`, uruchamianie: `npm start`.
5. W zakładce zmiennych środowiskowych ustaw `JWT_SECRET` na własny, losowy,
   długi ciąg znaków (patrz `.env.example` — jest tam gotowa komenda do jego
   wygenerowania).
6. Po wdrożeniu dostaniesz publiczny adres (np. `https://twoja-nazwa.onrender.com`)
   — wyślij go znajomym, aby mogli się zalogować z dowolnego miejsca na świecie.

**Uwaga:** na darmowych planach dysk bywa "efemeryczny" (czyszczony przy każdym
restarcie usługi), co oznacza, że przesłane zdjęcia/filmy oraz baza danych mogą
zniknąć po restarcie serwera. Do stałego, produkcyjnego użytku dokup trwały
dysk (tzw. "persistent disk"/"volume") w panelu usługi, albo:

### Opcja B — Własny serwer VPS (pełna kontrola, dane trwałe)

1. Wynajmij tani VPS (np. Hetzner, DigitalOcean, OVH) z Ubuntu.
2. Zainstaluj Node.js 18+, skopiuj folder `chatapp` na serwer.
3. `npm install`, ustaw `.env` z bezpiecznym `JWT_SECRET`.
4. Uruchom serwer trwale, np. przez `pm2`:
   ```bash
   npm install -g pm2
   pm2 start server.js --name swiatlo-chat
   pm2 save
   ```
5. Skonfiguruj nginx jako reverse proxy z certyfikatem HTTPS (np. przez
   Certbot/Let's Encrypt) — WebSockety i przesyłanie plików wymagają
   dodatkowej konfiguracji `proxy_set_header Upgrade` w nginx (dostępne w
   standardowych poradnikach "nginx websocket reverse proxy").
6. Wskaż domenę na adres IP serwera (rekord A w DNS).

W obu przypadkach: po wdrożeniu strona jest dostępna pod publicznym adresem
HTTPS, więc dwie osoby w dowolnych krajach po prostu otwierają ten sam link,
zakładają konta i piszą do siebie w czasie rzeczywistym.

## Bezpieczeństwo — na co zwrócić uwagę przed udostępnieniem innym

- **Koniecznie zmień `JWT_SECRET`** na losowy, długi ciąg znaków przed
  wystawieniem serwera publicznie — domyślna wartość służy tylko do testów
  lokalnych.
- Aplikacja zawsze uruchamiaj przez **HTTPS** w produkcji (Render/Railway
  robią to automatycznie; na własnym VPS ustaw to przez nginx + Let's Encrypt),
  żeby hasła i wiadomości nie były przesyłane jawnym tekstem.
- Hasła są haszowane (bcrypt) — nikt, kto ma dostęp do bazy danych, nie zobaczy
  ich w postaci jawnej.
- Rozważ dodanie limitu prób logowania (rate limiting), jeśli aplikacja ma być
  szerzej dostępna — obecna wersja skupia się na komplecie podstawowych funkcji
  czatu i nie zawiera zaawansowanej ochrony przed atakami brute-force.
- Pliki są ograniczone do zdjęć (jpg/png/gif/webp) i filmów (mp4/webm/mov) oraz
  limitu 50 MB — możesz zmienić te wartości w `server.js` (stałe `ALLOWED_MIME`
  i `limits.fileSize`).

## Możliwe rozszerzenia na przyszłość

- Powiadomienia push / dźwiękowe o nowej wiadomości.
- Status „przeczytane” i licznik nieprzeczytanych wiadomości.
- Edycja/usuwanie wysłanych wiadomości.
- Kompresja/miniaturki wideo po stronie serwera (np. ffmpeg) dla szybszego
  ładowania na słabszym łączu.
- Przechowywanie plików w zewnętrznym magazynie (np. S3-kompatybilnym), jeśli
  ruch/ilość zdjęć znacznie wzrośnie.

## Stos technologiczny

Backend: Node.js, Express, Socket.IO, SQLite (better-sqlite3), bcryptjs (hasła),
jsonwebtoken (sesje), multer (upload plików).
Frontend: czysty HTML/CSS/JavaScript (bez frameworka i bez etapu budowania),
Socket.IO client, fonty Space Grotesk / Inter / JetBrains Mono.
