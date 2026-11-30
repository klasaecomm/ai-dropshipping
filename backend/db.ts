import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
/** Build tego procesu (APP_GIT_SHA z obrazu, Dockerfile). Każde połączenie niesie go jako app.build: nowa sesja dostaje go domyślnie
 *  (app_sessions.app_build), a przejmowanie z kolejki porównuje go z buildami w app_builds (backend/app-build.ts). */
export const APP_BUILD = String(process.env.APP_GIT_SHA || 'local').replace(/[^\w.-]/g, '').slice(0, 64) || 'local';
// Siatka bezpieczeństwa (transakcja z blokadą wiersza czekająca na zapytanie z innego połączenia razem z migracją
// zatrzymałaby sklepy). Transakcja bezczynna dłużej niż 5 min jest zamykana przez PostgreSQL.
// Transakcje z blokadą nie czekają na Stripe, ffmpeg/ffprobe, zapis dużych plików ani środowisko
// wykonawcze (commerce-builder underBuild, finishCopyJob, wgranie filmu, podgląd roboczy, wybór pary, „Sprawdź ponownie”),
// więc 5 min to wyłącznie siatka bezpieczeństwa.
export const IDLE_IN_TRANSACTION_MS = 300_000;

// Log bazy jako zdarzenia JSON (B-15): jeden wiersz na zdarzenie, osobne pola (pula, zajęte, kolejka, czas czekania,
// kod błędu) zamiast zdań. Treść błędu bez adresów bazy (adres połączenia, IP, host:port) i haseł.
export type Poziom = 'info' | 'warn' | 'error';
export const wpis = (nazwa: string, pola: Record<string, unknown> = {}) => JSON.stringify({zdarzenie: nazwa, ...pola});
export function zdarzenie(poziom: Poziom, nazwa: string, pola: Record<string, unknown> = {}) { console[poziom](wpis(nazwa, pola)); }
const bezAdresow = (s: string) => s
  .replace(/postgres(?:ql)?:\/\/\S+/gi, '<adres bazy>')
  .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '<adres>')
  .replace(/\[[0-9a-f:]+\](?::\d+)?/gi, '<adres>')
  .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)+:\d{2,5}\b/gi, '<adres>')
  .replace(/\b(ENOTFOUND|EAI_AGAIN)\s+\S+/g, '$1 <adres>')
  .replace(/\b(password|passwd|hasło)\b(\s*[:=]\s*)\S+/gi, '$1$2<ukryte>');
/** Kod i treść błędu do logu: bez adresów bazy i haseł (także AggregateError z kilku adresów). */
export function bladBazy(error: unknown): {kod: string | null; blad: string} {
  const e = error as {code?: unknown; message?: unknown; errors?: unknown[]} | null;
  const first = Array.isArray(e?.errors) && e.errors.length ? e.errors[0] as {code?: unknown; message?: unknown} : null;
  const kod = typeof e?.code === 'string' ? e.code : typeof first?.code === 'string' ? first.code : null;
  const raw = typeof e?.message === 'string' && e.message ? e.message : typeof first?.message === 'string' ? first.message : typeof error === 'string' ? error : 'nieznany błąd';
  return {kod, blad: bezAdresow(raw).slice(0, 300)};
}
const ostatnio = new Map<string, number>();
/** true najwyżej raz na `ms` dla danego klucza (powtarzalne ostrzeżenia nie zalewają logu). */
const rzadziej = (klucz: string, ms: number) => { const t = Date.now(); if (t - (ostatnio.get(klucz) ?? -Infinity) < ms) return false; ostatnio.set(klucz, t); return true; };

// Dwie pule połączeń. Do tej pory jedna pula (max 12) obsługiwała wszystko: sklepy, checkout i webhook Stripe, panel,
// workery i narzędzia MCP agentów — bez limitu czekania na wolne połączenie. Teraz:
// - „sklepy”: ruch sklepów (server.ts: strony i pliki sklepów, oferta, checkout, zdarzenia, webhook Stripe); zapytanie trwa najwyżej
//   15 s (statement_timeout, także czekanie na blokadę wiersza), więc nic nie zajmuje puli sklepów bez końca;
// - „zaplecze”: wszystko inne (panel, workery, agenci, start schematu, narzędzia).
// Kolejka do każdej puli ma limit (waitMs): po nim zapytanie kończy się błędem „timeout exceeded when trying to connect”, zamiast
// wisieć — to rozcina też zakleszczenie puli (transakcje, które czekają na drugie połączenie z tej samej, pełnej puli).
// Sklepy pierwsze (druga runda): brak miejsca w bazie (max_connections) trafia wyłącznie w zaplecze, nigdy w sklepy.
// Dotąd pula sklepów otwierała 2 połączenia, a resztę dobierała przy ruchu — przy pełnej bazie (wdrożenia pod rząd, kończące się
// pody) nowy pod przechodził gotowość z 1 połączeniem, dostawał ruch, a dobieranie kończyło się 53300 i sklep zwracał 500. Teraz:
// - pula sklepów ma stały komplet (min = max = 5) otwierany od startu poda przez dobierz() i trzymany (bez zamykania bezczynnych);
// - zapytanie sklepu nigdy nie otwiera nowego połączenia — czeka w kolejce na jedno z otwartych; nowe otwiera tylko dobierz(), więc
//   odmowa bazy (53300) nie trafia w żadne żądanie sklepu, a dobieranie próbuje dalej (co 0,5–5 s);
// - pod jest gotowy (server.ts /readyz, stanSklepow) dopiero, gdy pula sklepów raz miała komplet — przy braku miejsca stary pod dalej
//   obsługuje ruch, a nowy czeka; ubytek po starcie (np. zerwane połączenie) dobierz() uzupełnia w tle.
// Budżet połączeń (max_connections=40, 3 zarezerwowane dla superużytkownika → 37) — pełny rachunek przy budzet() niżej.
// Rozmiary można zmienić bez wydania: DB_POOL_MAX, DB_STORE_POOL_MAX, DB_POOL_SHUTDOWN_MAX.
export type Pula = 'zaplecze' | 'sklepy';
const envInt = (name: string, fallback: number) => { const v = Number(process.env[name]); return Number.isInteger(v) && v > 0 ? v : fallback; };
// Zaplecze 8: pomiar pg_stat_activity pokazał 0–3 aktywne połączenia zaplecza, reszta to bezczynne po szczytach
// (zamykane po 10 s). Workery „jednej kopii” nie trzymają z niej połączeń.
export function poolConfig(name: Pula) {
  if (name === 'sklepy') { const max = envInt('DB_STORE_POOL_MAX', 5); return {max, min: max, waitMs: envInt('DB_STORE_POOL_WAIT_MS', 10_000), statementTimeoutMs: envInt('DB_STORE_STATEMENT_TIMEOUT_MS', 15_000), applicationName: 'dropshipping-ai-sklepy'}; }
  return {max: envInt('DB_POOL_MAX', 8), min: 0, waitMs: envInt('DB_POOL_WAIT_MS', 15_000), statementTimeoutMs: 0, applicationName: 'dropshipping-ai-zaplecze'};
}
// Wyłączający się pod (oddajPolaczenia niżej): po SIGTERM pracuje jeszcze do ~30 min (terminationGracePeriodSeconds
// 1830 — kończy sesje agentów i przebiegi workerów), ale sklepów i panelu już nie obsługuje. Zostaje mu zaplecze do 2 połączeń
// (było 3), zamykanych po 1 s bez użycia; kolejka do niego czeka do 60 s (kończąca się praca poczeka chwilę, zamiast paść na 15 s).
export function shutdownConfig() {
  return {max: envInt('DB_POOL_SHUTDOWN_MAX', 2), idleMs: 1000, waitMs: Math.max(envInt('DB_POOL_SHUTDOWN_WAIT_MS', 60_000), poolConfig('zaplecze').waitMs)};
}
/** Czekanie w kolejce puli, od którego log dostaje ostrzeżenie (pula_czeka). */
const progCzekania = () => envInt('DB_POOL_WARN_MS', 1000);
/** Połączenia dla aplikacji: max_connections=40 minus 3 zarezerwowane dla superużytkownika (infra: apps/dropshipping-ai/postgresql.yaml). */
export const WOLNE_W_BAZIE = 37;
/**
 * Budżet połączeń aplikacji (druga runda). Pod w pracy: zaplecze + sklepy (stały komplet) + blokady 1. Kończący się pod:
 * zaplecze po zamknięciu + blokady 1 (tylko gdy kończy się przebieg workera jednej kopii). Kopia zapasowa (zadanie cykliczne) 1.
 * Najgorszy przypadek przy wdrożeniu: 2 pody w pracy (stary obsługuje ruch, nowy startuje) + kończące się pody z wcześniejszych
 * wdrożeń (każdy do ~30 min) + kopia. Domyślnie 14 na pod w pracy i 3 na kończący się: 2 × 14 + 1 = 29, z 2 kończącymi się 35
 * (zapas 2), z 3 — 38 (brak 1). Brak trafia wyłącznie w zaplecze: sklepy mają stały komplet, a nowy pod bez kompletu nie jest gotowy.
 */
export function budzet() {
  const pod = poolConfig('zaplecze').max + poolConfig('sklepy').max + 1, konczacy = shutdownConfig().max + 1, kopia = 1;
  const wdrozenie = 2 * pod + kopia, zapas = WOLNE_W_BAZIE - wdrozenie;
  return {pod, konczacy, kopia, wolne: WOLNE_W_BAZIE, normalnie: pod + kopia, wdrozenie,
    zKonczacymi: [0, 1, 2, 3].map(n => ({konczace: n, razem: wdrozenie + n * konczacy, zapas: zapas - n * konczacy})),
    konczaceZZapasem: Math.max(0, Math.floor(zapas / konczacy))};
}

// Przebieg workera jednej kopii (jednaKopia niżej) i jego sygnał przerwania: po utracie blokady każde kolejne wypożyczenie połączenia
// z puli w tym przebiegu kończy się błędem PrzebiegPrzerwany — zanim przebieg zrobi kolejny zapis w bazie.
const przebiegi = new AsyncLocalStorage<AbortSignal>();
export class PrzebiegPrzerwany extends Error {
  constructor(klucz?: string) { super(`Przebieg workera jednej kopii przerwany: blokada${klucz ? ` ${klucz}` : ''} utracona razem z połączeniem blokad.`); this.name = 'PrzebiegPrzerwany'; }
}
const przerwanie = () => { const s = przebiegi.getStore(); return s?.aborted ? (s.reason instanceof Error ? s.reason : new PrzebiegPrzerwany()) : null; };

type PoolCallback = (err: Error | undefined, client: pg.PoolClient | undefined, done: (release?: any) => void) => void;
type Odwolanie = {pula?: PulaBazy};
/** Klient pg, który zgłasza puli wynik nawiązania połączenia, zanim pg-pool zdecyduje, co dalej z kolejką (stała pula sklepów). */
const klientPuli = (ref: Odwolanie) => class KlientPuli extends pg.Client {
  connect(): Promise<pg.Client>;
  connect(callback: (err: Error) => void): void;
  connect(callback?: (err: Error) => void): Promise<pg.Client> | void {
    if (!callback) return super.connect();
    super.connect((err: Error) => { if (err) ref.pula?.nieudane(err); else ref.pula?.udane(); callback(err); });
  }
};
/**
 * Pula z pomiarem czekania w kolejce (ostrzeżenie pula_czeka według czasu, nie samej kolejki) i przerwaniem przebiegu workera jednej
 * kopii po utracie blokady. Stała pula (sklepy): zapytanie nie otwiera nowego połączenia — max = liczba otwartych, więc pg-pool tylko
 * kolejkuje; nowe połączenia otwiera wyłącznie dobierz(), a jego nieudana próba (53300) nie trafia w żadne żądanie.
 */
export class PulaBazy extends pg.Pool {
  private readonly czekajace = new Map<symbol, number>();
  private najdluzej = 0;
  private dobieranie = false;
  private dzwoni = 0;
  private proby = 0;
  private nastepna = 0;
  /** Stała pula miała już komplet połączeń (warunek gotowości poda). */
  bylaPelna = false;
  ostatniBlad: {at: number; kod: string | null; blad: string} | null = null;
  ostatniSukces = 0;
  constructor(readonly nazwa: Pula, readonly cel: number, readonly stala: boolean, config: pg.PoolConfig) {
    super(config);
    if (stala) this.options.max = 0;
  }
  connect(): Promise<pg.PoolClient>;
  connect(callback: PoolCallback): void;
  connect(callback?: PoolCallback): Promise<pg.PoolClient> | void {
    const stop = przerwanie();
    if (stop) { if (callback) { process.nextTick(() => callback(stop, undefined, () => {})); return; } return Promise.reject(stop); }
    if (this.stala) this.options.max = this.totalCount;
    const token = Symbol(), od = performance.now();
    this.czekajace.set(token, od);
    const koniec = () => { this.czekajace.delete(token); const ms = performance.now() - od; if (ms > this.najdluzej) this.najdluzej = ms; };
    if (callback) { super.connect((err, client, done) => { koniec(); callback(err, client, done); }); return; }
    return super.connect().then(c => { koniec(); return c; }, e => { koniec(); throw e; });
  }
  /** Najdłuższe czekanie w kolejce od ostatniego odczytu (także wciąż czekających), w ms; odczyt zeruje zakończone. */
  czekanieMs() {
    const teraz = performance.now();let ms = this.najdluzej;this.najdluzej = 0;
    for (const od of this.czekajace.values()) ms = Math.max(ms, teraz - od);
    return ms;
  }
  /** Otwarte połączenia (bez tego, które dobierz() właśnie nawiązuje). */
  polaczone() { return this.totalCount - this.dzwoni; }
  /** Wypożyczone połączenia (otwarte minus wolne). */
  zajete() { return this.polaczone() - this.idleCount; }
  nieudane(error: Error) {
    // Klient z nieudanym połączeniem jest jeszcze na liście pg-pool: po jego usunięciu pula ma być dalej „pełna”, żeby pg-pool nie
    // otworzył nowego połączenia dla czekającego zapytania sklepu (to byłaby kolejna odmowa — już w żądaniu klienta).
    if (this.stala) this.options.max = Math.max(0, this.totalCount - 1);
    this.ostatniBlad = {at: Date.now(), ...bladBazy(error)};
    if (rzadziej(`polaczenie:${this.nazwa}`, 10_000)) zdarzenie('warn', 'polaczenie_nieudane', {pula: this.nazwa, ...bladBazy(error), otwarte: Math.max(0, this.totalCount - 1), max: this.stala ? this.cel : this.options.max});
  }
  udane() { this.ostatniSukces = Date.now(); }
  /** Stała pula: otwiera brakujące połączenia, jedno po drugim; odmowa bazy — kolejna próba za 0,5, 1, 2, 4, 5 s. */
  async dobierz(): Promise<void> {
    if (!this.stala || this.dobieranie || this.ending) return;
    this.dobieranie = true;
    try {
      while (!this.ending && this.polaczone() < this.cel && Date.now() >= this.nastepna) {
        // Wolne połączenia na chwilę zajęte (bez czekania — są wolne): pg-pool oddaje wolne, zanim otworzy nowe. Zaraz po otwarciu
        // wracają do puli; żądania sklepów w tym czasie czekają najwyżej kilka tyknięć pętli zdarzeń.
        const held: pg.PoolClient[] = [];
        let nowe: Promise<pg.PoolClient> | null = null;
        try {
          while (this.idleCount > 0) held.push(await super.connect());
          if (this.ending) return;
          // Synchronicznie: max o jeden więcej i connect() — pg-pool od razu dopisuje nowego klienta, więc pula znowu jest „pełna”
          // i żadne zapytanie w międzyczasie nie otworzy połączenia samo.
          this.options.max = this.totalCount + 1;
          nowe = super.connect();
          this.dzwoni++;
        } finally { for (const c of held) c.release(); }
        try { (await nowe!).release(); this.proby = 0; }
        catch { this.proby++; this.nastepna = Date.now() + Math.min(5000, 500 * 2 ** Math.min(this.proby - 1, 4)); }
        finally { this.dzwoni--; }
      }
      if (!this.bylaPelna && this.polaczone() >= this.cel) {
        this.bylaPelna = true;
        zdarzenie('info', 'pula_komplet', {pula: this.nazwa, polaczone: this.polaczone(), max: this.cel});
      }
    } catch (error) {
      this.proby++;this.nastepna = Date.now() + 1000;
      if (rzadziej(`dobierz:${this.nazwa}`, 10_000)) zdarzenie('warn', 'pula_dobieranie', {pula: this.nazwa, ...bladBazy(error), polaczone: this.polaczone(), max: this.cel});
    } finally { this.dobieranie = false; }
  }
}
const pools = new Map<Pula, {pool: PulaBazy; timers: ReturnType<typeof setInterval>[]}>();
const scope = new AsyncLocalStorage<Pula>();
/** Pod się wyłącza (oddajPolaczenia): pula sklepów zamknięta, a kontekst sklepów (gdyby coś jeszcze w nim pracowało) bierze zaplecze. */
let oddane = false;
const zamykanePule: Promise<void>[] = [];
/** Pula o danej nazwie (tworzona przy pierwszym użyciu; pula sklepów od razu zaczyna dobierać swój komplet). */
export function pula(name: Pula): pg.Pool {
  if (oddane && name === 'sklepy') name = 'zaplecze';
  const existing = pools.get(name);
  if (existing) return existing.pool;
  const c = poolConfig(name), stala = name === 'sklepy', ref: Odwolanie = {};
  const pool = new PulaBazy(name, c.max, stala, {connectionString: process.env.DATABASE_URL, max: c.max, min: c.min, connectionTimeoutMillis: c.waitMs,
    application_name: c.applicationName, keepAlive: true, Client: klientPuli(ref) as unknown as typeof pg.Client,
    // Stała pula nie zamyka bezczynnych połączeń (komplet ma być gotowy na ruch); zaplecze — po 10 s jak dotąd.
    ...(stala ? {idleTimeoutMillis: 0} : {}),
    options: `-c app.build=${APP_BUILD} -c idle_in_transaction_session_timeout=${IDLE_IN_TRANSACTION_MS}` + (c.statementTimeoutMs ? ` -c statement_timeout=${c.statementTimeoutMs}` : '')});
  ref.pula = pool;
  if (oddane) zmniejsz(pool);
  // Sesja zamknięta przez serwer (idle_in_transaction_session_timeout, pg_terminate_backend, restart bazy) daje zdarzenie 'error'.
  // Bez słuchacza Node kończy cały proces — razem ze sklepami. Wolne połączenie zgłasza je pula (i sama je usuwa), a wypożyczone —
  // samo połączenie (pula zdejmuje z niego swój słuchacz na czas wypożyczenia); kolejne zapytanie na nim kończy się błędem,
  // a po release() pula je odrzuca. Stała pula od razu przestaje liczyć usunięte (bez otwierania nowego przez żądanie) i dobiera.
  const usuniete = () => { if (stala) { pool.options.max = Math.min(pool.options.max, pool.totalCount); void pool.dobierz(); } };
  pool.on('error', error => { usuniete(); if (rzadziej(`zamkniete:${name}`, 10_000)) zdarzenie('warn', 'polaczenie_zamkniete', {pula: name, wolne: true, ...bladBazy(error)}); });
  pool.on('connect', client => client.on('error', error => { if (rzadziej(`zamkniete:${name}`, 10_000)) zdarzenie('warn', 'polaczenie_zamkniete', {pula: name, wolne: false, ...bladBazy(error)}); }));
  pool.on('remove', usuniete);
  // Ślad czekania w logu (najwyżej raz na 10 s): ostrzeżenie dopiero, gdy zapytanie czeka na połączenie dłużej niż próg (domyślnie
  // 1 s) — chwilowa kolejka przy zwykłym ruchu sklepów (strona to kilkanaście plików naraz, każde zapytanie < 10 ms) nie jest problemem.
  const timers = [setInterval(() => {
    const ms = pool.czekanieMs();
    if (ms < progCzekania() || !rzadziej(`czeka:${name}`, 10_000)) return;
    zdarzenie('warn', 'pula_czeka', {pula: name, zajete: pool.totalCount - pool.idleCount, max: stala ? pool.cel : pool.options.max, kolejka: pool.waitingCount, czekanie_ms: Math.round(ms)});
  }, 1000)];
  if (stala) { timers.push(setInterval(() => { void pool.dobierz(); }, 500)); void pool.dobierz(); }
  for (const t of timers) t.unref();
  pools.set(name, {pool, timers});
  return pool;
}
/** Pula bieżącego kontekstu: w obsłudze żądania sklepu (sklepy()) pula sklepów, wszędzie indziej pula zaplecza. */
export function baza(): pg.Pool { return pula(scope.getStore() ?? 'zaplecze'); }
export const db = baza;
/** Praca na puli sklepów: każde baza() w tej funkcji i w tym, co ona wywoła (także asynchronicznie), bierze połączenie ze sklepów. */
export const sklepy = <T>(work: () => T): T => scope.run('sklepy', work);
/** Bieżący kontekst puli (do testów i logów). */
export const biezacaPula = (): Pula => scope.getStore() ?? 'zaplecze';
/** Start poda: pula sklepów zaczyna otwierać swój komplet (w tle, bez czekania; gotowość — stanSklepow). */
export function utrzymujSklepy() { pula('sklepy'); }
/** Jak utrzymujSklepy, ale czeka na komplet (testy i narzędzia); po limicie — błąd z liczbą otwartych. */
export async function rozgrzejSklepy(limitMs = 15_000) {
  const p = pula('sklepy') as PulaBazy, koniec = Date.now() + limitMs;
  while (p.polaczone() < p.cel) {
    if (Date.now() > koniec) throw Error(`Pula sklepów bez kompletu połączeń po ${limitMs / 1000} s: ${p.polaczone()}/${p.cel}.`);
    void p.dobierz();await new Promise(r => setTimeout(r, 20));
  }
}
/**
 * Gotowość sklepów (server.ts /readyz) bez zapytania i bez czekania w kolejce puli: pula sklepów musiała mieć raz komplet połączeń
 * (nowy pod przy pełnej bazie nie dostaje ruchu) i ma teraz co najmniej jedno otwarte. Chwilowo zajęta pula nie zdejmuje poda z ruchu;
 * ubytek po starcie (zerwane połączenie) dobierz() uzupełnia w tle, a jedyny pod zostaje w ruchu — zdjęty dałby 503 wszystkim
 * (panel, webhook Stripe, sklepy).
 */
export function stanSklepow() {
  const p = oddane ? undefined : pools.get('sklepy')?.pool, cel = poolConfig('sklepy').max;
  if (!p) return {gotowe: false, polaczone: 0, max: cel, zajete: 0, kolejka: 0};
  return {gotowe: p.bylaPelna && p.polaczone() > 0, polaczone: p.polaczone(), max: p.cel, zajete: p.zajete(), kolejka: p.waitingCount};
}
/** Zaplecze (bez wpływu na gotowość): ok=false, gdy ostatnia próba połączenia w ciągu minuty się nie udała, a później żadna nie przeszła. */
export function stanZaplecza() {
  const p = pools.get('zaplecze')?.pool, b = p?.ostatniBlad;
  if (!p || !b || b.at < p.ostatniSukces || Date.now() - b.at > 60_000) return {ok: true as const};
  return {ok: false as const, kod: b.kod, blad: b.blad, otwarte: p.totalCount, max: p.options.max};
}

// Start poda (dwa ostatnie deploye): nowy pod dostawał ECONNREFUSED do bazy w initDb, proces kończył się błędem
// i Kubernetes restartował kontener, a drugi start działał — NetworkPolicy wpuszcza nowy pod do PostgreSQL dopiero po chwili.
// Pierwsze połączenie ponawiamy więc z rosnącym odstępem (do ok. 60 s), tylko przy błędach połączenia; inne błędy — jak dotąd.
// 53300 (too many clients): w trakcie wdrożenia oba pody mają swoje pule — nowy czeka na zwolnienie miejsca, zamiast się restartować.
const CONNECTION_CODES = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', '57P03', '53300']);
// Limit nawiązania połączenia puli (connectionTimeoutMillis): pg-pool przerywa wtedy gniazdo i zgłasza błąd bez kodu.
const CONNECT_TIMEOUT = 'Connection terminated due to connection timeout';
/** Błąd nawiązania połączenia z bazą (także AggregateError z kilku adresów, „the database system is starting up”, brak wolnych
 *  połączeń w bazie i limit czasu nawiązania połączenia). */
export function connectionError(error: unknown): boolean {
  const e = error as {code?: unknown; errors?: unknown[]; message?: unknown} | null;
  if (!e || typeof e !== 'object') return false;
  if (typeof e.code === 'string' && CONNECTION_CODES.has(e.code)) return true;
  if (e.message === CONNECT_TIMEOUT) return true;
  return Array.isArray(e.errors) && e.errors.length > 0 && e.errors.every(connectionError);
}
const DELAYS_MS = [500, 1000, 2000, 4000, 8000, 15000, 15000, 15000];
type RetryOptions = {delays?: number[]; sleep?: (ms: number) => Promise<void>; log?: (line: string) => void; doKiedy?: number; now?: () => number};
/** Pierwsze połączenie z bazą: błąd połączenia — kolejna próba po 0,5, 1, 2, 4, 8 i 3 × 15 s (razem ok. 60 s), z logiem każdej próby.
 *  doKiedy — termin (ms, jak now()): próba, która by go przekroczyła, nie rusza; zostaje ostatni błąd. */
export async function connectWithRetry<T>(connect: () => Promise<T>, o: RetryOptions = {}): Promise<T> {
  const delays = o.delays ?? DELAYS_MS, sleep = o.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms))), log = o.log ?? ((line: string) => console.warn(line)), now = o.now ?? Date.now;
  for (let attempt = 1; ; attempt++) {
    try { return await connect(); }
    catch (error) {
      const wait = delays[attempt - 1];
      if (!connectionError(error) || wait === undefined || (o.doKiedy !== undefined && now() + wait > o.doKiedy)) throw error;
      log(wpis('polaczenie_ponowienie', {proba: attempt, z: delays.length + 1, ...bladBazy(error), za_ms: wait}));
      await sleep(wait);
    }
  }
}
// Start schematu bez zatrzymywania sklepów (inaczej 503 przez kilka minut). Schemat to jedna transakcja
// z ~165 ALTER TABLE: każdy bierze ACCESS EXCLUSIVE, także gdy kolumna już jest. Migracja czekała na transakcję starego poda
// (versionPriceTick z blokadą wiersza), a jej żądanie blokady w kolejce zatrzymało każdy późniejszy odczyt tabeli — także ten,
// na który czekała tamta transakcja. Dlatego:
// - schemat biegnie tylko po zmianie pliku (suma SHA-256 w app_schema_state) — zwykłe wdrożenie nie bierze żadnej blokady tabel;
// - każda blokada czeka najwyżej SCHEMA_LOCK_TIMEOUT; po lock_timeout albo zakleszczeniu (40P01, np. przy drugim starcie poda)
//   cała transakcja się wycofuje, kolejka puszcza ruch, a próba wraca po chwili — do SCHEMA_DEADLINE_MS (startupProbe
//   daje podowi 60 × 5 s); potem błąd i restart kontenera, a stary pod dalej obsługuje ruch;
// - limit SCHEMA_DEADLINE_MS obejmuje cały start schematu (druga runda: czekanie na blokadę doradczą (982771,1) nie
//   miało limitu): ponawianie pierwszego połączenia, czekanie na blokadę doradczą, która szereguje start podów (lock_timeout działa
//   też na blokady doradcze), i zapytania schematu (statement_timeout do końca limitu).
export const SCHEMA_LOCK_TIMEOUT = '2s';
export const SCHEMA_DEADLINE_MS = 180_000;
const SCHEMA_DELAYS_MS = [1000, 2000, 3000, 5000, 8000, 10000];
const SCHEMA_RETRY_CODES = new Set(['55P03', '40P01']);
export const schemaChecksum = (sql: string) => createHash('sha256').update(sql).digest('hex');
type SchemaOptions = {force?: boolean; lockTimeout?: string; deadlineMs?: number; delays?: number[]; connectDelays?: number[]; sleep?: (ms: number) => Promise<void>; log?: (line: string) => void; now?: () => number};
/** Start schematu przekroczył SCHEMA_DEADLINE_MS (kod i treść ostatniego błędu w cause). */
export class LimitStartuSchematu extends Error {
  /** Kod ostatniego błędu (55P03 lock_timeout, 40P01, 57014 statement_timeout schematu, 53300…). */
  readonly code: string | null;
  constructor(readonly limitMs: number, cause: unknown) { super(`Start schematu przekroczył limit ${limitMs / 1000} s (${bladBazy(cause).kod ?? 'bez kodu'}: ${bladBazy(cause).blad}).`, {cause}); this.name = 'LimitStartuSchematu'; this.code = bladBazy(cause).kod; }
}
/** Schemat bazy przy starcie. applied=false — plik bez zmian od ostatniego zastosowania (bez blokad tabel). force — schemat
 *  także bez zmiany pliku (testy migracji na bazie cofniętej do starszego stanu). */
export async function initDb(o: SchemaOptions = {}): Promise<{applied: boolean; attempts: number}> {
  const lockTimeout = o.lockTimeout ?? SCHEMA_LOCK_TIMEOUT, deadline = o.deadlineMs ?? SCHEMA_DEADLINE_MS, delays = o.delays ?? SCHEMA_DELAYS_MS;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms))), log = o.log ?? ((line: string) => console.warn(line)), now = o.now ?? Date.now;
  if (!/^\d+(ms|s)$/.test(lockTimeout)) throw Error('Nieprawidłowy lock_timeout schematu: ' + lockTimeout);
  const sql = await readFile(process.env.DB_SCHEMA_PATH ?? 'backend/schema.sql', 'utf8'), checksum = schemaChecksum(sql), started = now(), koniec = started + deadline;
  const zostalo = () => Math.max(1, Math.floor(koniec - now()));
  for (let attempt = 1; ; attempt++) {
    const client = await connectWithRetry(() => baza().connect(), {doKiedy: koniec, now, log, ...(o.connectDelays ? {delays: o.connectDelays} : {}), ...(o.sleep ? {sleep: o.sleep} : {})});
    let error: unknown;
    try {
      await client.query('BEGIN');
      // Czekanie na start schematu innego poda — w limicie startu (dotąd bez limitu).
      await client.query(`SET LOCAL lock_timeout='${zostalo()}ms'`);
      await client.query('SELECT pg_advisory_xact_lock(982771,1)');
      await client.query(`SET LOCAL lock_timeout='${lockTimeout}'`);
      await client.query(`SET LOCAL statement_timeout='${zostalo()}ms'`);
      await client.query('CREATE TABLE IF NOT EXISTS app_schema_state (name text PRIMARY KEY, checksum text NOT NULL, app_build text, applied_at timestamptz NOT NULL DEFAULT now())');
      const applied = (await client.query("SELECT checksum FROM app_schema_state WHERE name='schema.sql'")).rows[0]?.checksum;
      if (applied === checksum && !o.force) { await client.query('COMMIT'); log(wpis('schemat_bez_zmian', {proba: attempt})); return {applied: false, attempts: attempt}; }
      await client.query(sql);
      await client.query(`INSERT INTO app_schema_state(name,checksum,app_build) VALUES('schema.sql',$1,$2)
        ON CONFLICT(name) DO UPDATE SET checksum=EXCLUDED.checksum,app_build=EXCLUDED.app_build,applied_at=now()`, [checksum, APP_BUILD]);
      await client.query('COMMIT');
      log(wpis('schemat_zastosowany', {proba: attempt}));
      return {applied: true, attempts: attempt};
    } catch (e) { error = e; await client.query('ROLLBACK').catch(() => {}); }
    finally { client.release(); }
    const code = (error as {code?: unknown} | null)?.code, wait = delays[Math.min(attempt - 1, delays.length - 1)] ?? 1000;
    // Koniec limitu: lock_timeout na blokadzie doradczej albo statement_timeout schematu (57014) — błąd z limitem zamiast czekania dalej.
    if (now() >= koniec - 100 && typeof code === 'string' && (SCHEMA_RETRY_CODES.has(code) || code === '57014')) throw new LimitStartuSchematu(deadline, error);
    if (typeof code !== 'string' || !SCHEMA_RETRY_CODES.has(code)) throw error;
    if (now() - started + wait > deadline) throw new LimitStartuSchematu(deadline, error);
    log(wpis('schemat_czeka', {proba: attempt, ...bladBazy(error), za_ms: wait}));
    await sleep(wait);
  }
}
// Jedna kopia workera na całą bazę (połączenia przy wdrożeniach pod rząd). Do tej pory każdy worker „jednej kopii”
// (sprzedaż, start sklepów i domeny, poczta sklepów, autopilot, kolejka odnowień Własnych, odbiór kopii i analiz, karta budowy
// produktu) brał z puli zaplecza osobne połączenie z sesyjną blokadą doradczą i trzymał je przez cały przebieg — także w trakcie
// Stripe, Meta, Cloudflare i AI — tylko po to, żeby blokada żyła. Teraz blokady wszystkich tych workerów trzyma jedno połączenie
// poda („dropshipping-ai-blokady”), a praca bierze z puli zwykłe, krótkie połączenia.
// Te same sesyjne blokady doradcze na serwerze (te same klucze), więc drugi pod — także ze starszym kodem, z osobnym połączeniem
// na blokadę, w trakcie nakładania się podów przy wdrożeniu — nie wejdzie, dopóki ten nie skończy.
// Utrata połączenia blokad (druga runda; restart bazy, pg_terminate_backend, sieć): serwer od razu zwalnia wszystkie
// jego blokady, a dotąd trwające przebiegi leciały dalej — drugi pod mógł zacząć ten sam worker obok (maxConcurrent 2). Teraz:
// - każdy przebieg ma też znacznik w bazie (app_jedna_kopia: klucz, właściciel, odnowiono), który przeżywa utratę połączenia:
//   sesja odnawia go co 5 s (po utracie — przez nowe połączenie), a zdejmuje dopiero koniec przebiegu; inny proces po wzięciu
//   blokady doradczej nie rusza, dopóki znacznik jest świeży (DB_LOCK_MARKER_TTL_S, domyślnie 30 s bez odnowienia — np. pod padł);
// - utrata blokady przerywa trwający przebieg w bezpiecznym miejscu: sygnał przerwania od razu, a każde kolejne wypożyczenie
//   połączenia z puli w tym przebiegu i sprawdzenie w pętli workera (sygnal.throwIfAborted()) kończy go błędem PrzebiegPrzerwany —
//   przed kolejnym zapisem i kolejnym wywołaniem zewnętrznym. Wywołanie w toku (np. Stripe) kończy się normalnie; drugi pod czeka
//   na znacznik, więc w tym czasie nie zaczyna.
// Granica: pod sprzed tej zmiany nie zna znaczników — w trakcie nakładania się podów przy tym jednym wdrożeniu chroni tylko
// blokada doradcza, jak dotąd.
// Zwalnia tylko to, co sama wzięła — bez „you don't own a lock of type ExclusiveLock” w logu bazy.
export type Klucz = readonly [number, number | string];
/** Blokada workera jednej kopii: klucz — własny; dawne — klucze, które starszy kod tego workera dzielił z innym (do usunięcia, gdy
 *  żaden pod nie ma starszego kodu — wtedy wystarczy własny klucz). Drugi element tekstowy idzie przez hashtext(). */
export type Blokada = {readonly klucz: Klucz; readonly dawne?: readonly Klucz[]};
const kluczId = (k: Klucz) => `${k[0]}:${typeof k[1] === 'string' ? 't:' : ''}${k[1]}`;
const kluczSql = (fn: 'pg_try_advisory_lock' | 'pg_advisory_unlock', k: Klucz) =>
  ({text: `SELECT ${fn}($1::int,${typeof k[1] === 'string' ? 'hashtext($2)' : '$2::int'}) AS ok`, values: [k[0], k[1]]});
const klucze = (b: Blokada) => [b.klucz, ...(b.dawne ?? [])].filter((k, i, all) => all.findIndex(o => kluczId(o) === kluczId(k)) === i);
const ODNOWIENIE_MS = 5000;
const waznoscZnacznika = () => envInt('DB_LOCK_MARKER_TTL_S', 30);
// Znacznik bierze się tylko wtedy, gdy go nie ma, jest nasz albo nie był odnawiany dłużej niż ważność (właściciel padł).
const ZNACZNIK_SQL = `INSERT INTO app_jedna_kopia(klucz,wlasciciel,odnowiono) VALUES($1,$2,clock_timestamp())
 ON CONFLICT(klucz) DO UPDATE SET wlasciciel=EXCLUDED.wlasciciel,odnowiono=EXCLUDED.odnowiono
 WHERE app_jedna_kopia.wlasciciel=EXCLUDED.wlasciciel OR app_jedna_kopia.odnowiono<clock_timestamp()-make_interval(secs=>$3::int)
 RETURNING 1`;
type LogBlokad = (nazwa: string, pola: Record<string, unknown>) => void;
export class SesjaBlokad {
  private client: pg.Client | null = null;
  /** Klucze wzięte w procesie (licznik trwających przebiegów, które go używają). */
  private readonly held = new Map<string, {klucz: Klucz; n: number}>();
  /** Trwające przebiegi: własny klucz → sygnał przerwania. */
  private readonly runs = new Map<string, AbortController>();
  /** Klucze, które obecne połączenie ma na serwerze. */
  private readonly server = new Set<string>();
  private chain: Promise<unknown> = Promise.resolve();
  private draining = false;
  private closed = false;
  private odnowienie: ReturnType<typeof setInterval> | null = null;
  /** Właściciel znaczników przebiegów tej sesji w bazie. */
  readonly id = `${APP_BUILD}:${process.pid}:${randomUUID()}`;
  constructor(private readonly url = () => process.env.DATABASE_URL, private readonly log: LogBlokad = (nazwa, pola) => zdarzenie('warn', nazwa, pola)) {}
  /** Otwarte połączenia tej sesji z bazą (0 albo 1). */
  get polaczenia() { return this.client ? 1 : 0; }
  /** Klucze trwających przebiegów w procesie (do testów i logów). */
  get trwajace() { return [...this.runs.keys()]; }
  // Wszystkie operacje po kolei: licznik w procesie i stan na serwerze zmieniają się razem (bez podwójnego wzięcia na serwerze).
  private kolejno<T>(work: () => Promise<T>): Promise<T> { const run = this.chain.then(work, work); this.chain = run.catch(() => {}); return run; }
  private async polaczenie(): Promise<pg.Client> {
    if (this.client) return this.client;
    const c = new pg.Client({connectionString: this.url(), application_name: 'dropshipping-ai-blokady', keepAlive: true, connectionTimeoutMillis: 10_000,
      options: `-c app.build=${APP_BUILD} -c statement_timeout=10000`});
    c.on('error', error => { this.log('blokady_polaczenie_zamkniete', {...bladBazy(error), trwajace: this.trwajace}); this.utracone(c); });
    c.on('end', () => this.utracone(c));
    c.on('notice', notice => this.log('blokady_ostrzezenie_bazy', {blad: bezAdresow(String(notice.message ?? ''))}));
    try { await c.connect(); }
    catch (error) { c.end().catch(() => {}); throw error; }
    if (this.closed) { c.end().catch(() => {}); throw Error('Sesja blokad zamknięta.'); }
    this.client = c;
    return c;
  }
  private utracone(c: pg.Client) {
    if (this.client !== c) return;
    this.client = null; this.server.clear();
    this.przerwij('połączenie blokad zamknięte');
  }
  /** Blokady zwolnione na serwerze: trwające przebiegi dostają sygnał przerwania (znaczniki zostają do ich końca). */
  private przerwij(powod: string) {
    for (const [id, ac] of this.runs) if (!ac.signal.aborted) { ac.abort(new PrzebiegPrzerwany(id)); this.log('przebieg_przerwany', {klucz: id, powod}); }
  }
  /** Zamyka połączenie po błędzie zapytania (serwer zwalnia wszystkie jego blokady) i przerywa trwające przebiegi. */
  private rozlacz() {
    const c = this.client;
    if (!c) return;
    this.client = null; this.server.clear();
    c.end().catch(() => {});
    this.przerwij('błąd zapytania na połączeniu blokad');
  }
  private async zwolnijNaSerwerze(keys: Klucz[]) {
    const c = this.client;
    for (const k of keys) {
      const id = kluczId(k);
      if (!this.server.delete(id) || !c) continue;
      try { if (!(await c.query(kluczSql('pg_advisory_unlock', k))).rows[0].ok) this.log('blokady_zwolnienie', {klucz: id, blad: 'klucz nie był wzięty na serwerze'}); }
      catch (error) { this.log('blokady_zwolnienie', {klucz: id, ...bladBazy(error)}); this.rozlacz(); return; }
    }
  }
  private async zamknijGdyWolna() {
    if (!this.draining || this.held.size || this.runs.size || !this.client) return;
    const c = this.client;
    this.client = null; this.server.clear();
    await c.end().catch(() => {});
  }
  private planujOdnowienie() {
    if (this.odnowienie) return;
    this.odnowienie = setInterval(() => { void this.kolejno(() => this.odnow()); }, ODNOWIENIE_MS);
    this.odnowienie.unref();
  }
  private zatrzymajOdnowienie() { if (this.odnowienie) { clearInterval(this.odnowienie); this.odnowienie = null; } }
  /** Odnowienie znaczników trwających przebiegów (także po utracie połączenia — przez nowe); znacznik przejęty — przerwanie. */
  private async odnow() {
    if (!this.runs.size || this.closed) return;
    const ids = [...this.runs.keys()];
    try {
      const c = await this.polaczenie();
      const r = await c.query('UPDATE app_jedna_kopia SET odnowiono=clock_timestamp() WHERE wlasciciel=$1 AND klucz=ANY($2::text[]) RETURNING klucz', [this.id, ids]);
      const ok = new Set(r.rows.map(row => String(row.klucz)));
      for (const id of ids) {
        const ac = this.runs.get(id);
        if (ok.has(id) || !ac || ac.signal.aborted) continue;
        ac.abort(new PrzebiegPrzerwany(id));this.log('przebieg_przerwany', {klucz: id, powod: 'znacznik przebiegu przejął inny proces'});
      }
    } catch (error) { this.log('blokady_odnowienie', bladBazy(error)); this.rozlacz(); }
  }
  /** Bierze blokadę (bez czekania): sygnał przerwania przebiegu albo null — trwa przebieg tego workera w tym procesie, blokadę ma inny
   *  proces albo inny proces jeszcze kończy przebieg, któremu połączenie blokad zerwało się w trakcie (świeży znacznik). */
  wez(b: Blokada): Promise<AbortSignal | null> {
    return this.kolejno(async () => {
      if (this.closed) throw Error('Sesja blokad zamknięta.');
      const own = kluczId(b.klucz);
      if (this.runs.has(own)) return null;
      const keys = klucze(b), need = keys.filter(k => !this.server.has(kluczId(k)));
      const c = await this.polaczenie(), taken: Klucz[] = [];
      try {
        for (const k of need) {
          if (!(await c.query(kluczSql('pg_try_advisory_lock', k))).rows[0].ok) break;
          this.server.add(kluczId(k)); taken.push(k);
        }
        const free = taken.length === need.length && (await c.query(ZNACZNIK_SQL, [own, this.id, waznoscZnacznika()])).rowCount === 1;
        if (!free) {
          await this.zwolnijNaSerwerze(taken.filter(k => !this.held.has(kluczId(k))));
          await this.zamknijGdyWolna();
          return null;
        }
      } catch (error) { this.rozlacz(); throw error; }
      for (const k of keys) { const id = kluczId(k), h = this.held.get(id); if (h) h.n++; else this.held.set(id, {klucz: k, n: 1}); }
      const ac = new AbortController();
      this.runs.set(own, ac);
      this.planujOdnowienie();
      return ac.signal;
    });
  }
  /** Koniec przebiegu wziętego przez wez(): zdejmuje znacznik (od tej chwili inny proces może zacząć), a klucz na serwerze zwalnia
   *  ostatni przebieg, który go używa. */
  oddaj(b: Blokada): Promise<void> {
    return this.kolejno(async () => {
      const own = kluczId(b.klucz);
      if (!this.runs.delete(own)) return;
      if (!this.runs.size) this.zatrzymajOdnowienie();
      try { const c = await this.polaczenie(); await c.query('DELETE FROM app_jedna_kopia WHERE klucz=$1 AND wlasciciel=$2', [own, this.id]); }
      catch (error) { this.log('blokady_znacznik', {klucz: own, ...bladBazy(error)}); this.rozlacz(); }
      const free: Klucz[] = [];
      for (const k of klucze(b)) {
        const id = kluczId(k), h = this.held.get(id);
        if (!h || --h.n > 0) continue;
        this.held.delete(id); free.push(k);
      }
      await this.zwolnijNaSerwerze(free);
      await this.zamknijGdyWolna();
    });
  }
  /** Pod się wyłącza: połączenie blokad zamyka się, gdy żaden przebieg go nie potrzebuje (i otwiera ponownie tylko na czas
   *  przebiegu, np. karty budowy wołanej przez kończącą się sesję). */
  trybZamykania(): Promise<void> { this.draining = true; return this.kolejno(() => this.zamknijGdyWolna()); }
  /** Koniec procesu: przebiegi i tak giną razem z nim — znaczniki zdjęte od razu, żeby inny pod nie czekał na ich ważność. */
  async zamknij() {
    this.closed = true;
    this.zatrzymajOdnowienie();
    await this.kolejno(async () => {
      const c = this.client, trwaly = this.runs.size > 0;
      for (const ac of this.runs.values()) ac.abort(new PrzebiegPrzerwany());
      this.client = null; this.server.clear(); this.held.clear(); this.runs.clear();
      if (c && trwaly) await c.query('DELETE FROM app_jedna_kopia WHERE wlasciciel=$1', [this.id]).catch(() => {});
      await c?.end().catch(() => {});
    });
  }
}
let sesjaBlokad: SesjaBlokad | null = null;
/** Sesja blokad tego procesu (tworzona przy pierwszym użyciu; po oddajPolaczenia od razu w trybie zamykania). */
export function blokady() {
  if (!sesjaBlokad) { sesjaBlokad = new SesjaBlokad(); if (oddane) void sesjaBlokad.trybZamykania(); }
  return sesjaBlokad;
}
/** Praca workera jednej kopii: ran=false — inny przebieg (w tym albo innym podzie) właśnie trwa; nic nie zostało zrobione; przerwany —
 *  przebieg zatrzymał się po utracie blokady (część pracy mogła się wykonać, jak przy restarcie poda; kolejny przebieg ją dokończy).
 *  work dostaje sygnał przerwania: pętla workera sprawdza go przed każdym kolejnym elementem (sygnal.throwIfAborted()). */
export async function jednaKopia<T>(b: Blokada, work: (sygnal: AbortSignal) => Promise<T>, sesja: SesjaBlokad = blokady()): Promise<{ran: false; przerwany?: true} | {ran: true; value: T}> {
  const sygnal = await sesja.wez(b);
  if (!sygnal) return {ran: false};
  const nadrzedny = przebiegi.getStore(), wspolny = nadrzedny ? AbortSignal.any([nadrzedny, sygnal]) : sygnal;
  try { return {ran: true, value: await przebiegi.run(wspolny, () => work(wspolny))}; }
  catch (error) { if (sygnal.aborted) return {ran: false, przerwany: true}; throw error; }
  finally { await sesja.oddaj(b).catch(error => zdarzenie('error', 'blokady_zwolnienie', {klucz: kluczId(b.klucz), ...bladBazy(error)})); }
}
/** Jak jednaKopia, ale czeka na swoją kolej (sprawdza co `co` ms) — zamiast pg_advisory_lock na osobnym połączeniu z puli. */
export async function poKolei<T>(b: Blokada, work: (sygnal: AbortSignal) => Promise<T>, o: {co?: number; sesja?: SesjaBlokad} = {}): Promise<T> {
  for (;;) {
    const r = await jednaKopia(b, work, o.sesja);
    if (r.ran) return r.value;
    await new Promise(resolve => setTimeout(resolve, o.co ?? 1000));
  }
}

/** Wyłączający się pod (server.ts: po SIGTERM, gdy serwer HTTP skończył trwające żądania): zamyka pulę sklepów, zmniejsza zaplecze
 *  do shutdownConfig().max połączeń (zamykanych po 1 s bez użycia, kolejka do 60 s) i zamyka połączenie blokad, gdy nie jest potrzebne.
 *  Trwająca praca nie pada: wypożyczone połączenia wracają normalnie (nadmiarowe zamykają się po oddaniu, gdy nikt na nie nie czeka),
 *  nowe zapytania czekają na wolne miejsce, a kontekst sklepów (gdyby coś w nim jeszcze pracowało) bierze zaplecze. */
export async function oddajPolaczenia() {
  if (oddane) return;
  oddane = true;
  const sklepyPula = pools.get('sklepy');
  if (sklepyPula) {
    pools.delete('sklepy'); for (const t of sklepyPula.timers) clearInterval(t);
    // end(): wolne połączenia od razu, wypożyczone po oddaniu; nowe zapytania sklepów idą już na zaplecze (pula() wyżej).
    zamykanePule.push(sklepyPula.pool.end().catch(error => zdarzenie('error', 'pula_zamkniecie', {pula: 'sklepy', ...bladBazy(error)})));
  }
  const z = pools.get('zaplecze')?.pool;
  if (z) {
    zmniejsz(z);
    // Wolne połączenia mają jeszcze stary czas bezczynności (10 s) — zamykamy je od razu. Wszystkie connect() idą synchronicznie,
    // więc każde dostaje jedno z wolnych (bez nowych połączeń); gdy ktoś czeka w kolejce, wolnych i tak nie ma.
    const idle = z.waitingCount ? 0 : z.idleCount;
    const taken = await Promise.allSettled(Array.from({length: idle}, () => z.connect()));
    for (const r of taken) if (r.status === 'fulfilled') r.value.release(true);
  }
  await sesjaBlokad?.trybZamykania();
}
/** Rozmiar zaplecza wyłączającego się poda. pg-pool czyta max, idleTimeoutMillis i connectionTimeoutMillis przy każdym
 *  wypożyczeniu i oddaniu, więc zmiana działa od razu, bez nowej puli (a ta sama pula zostaje w rękach trwającej pracy). */
function zmniejsz(pool: pg.Pool) {
  const s = shutdownConfig();
  pool.options.max = Math.min(pool.options.max ?? s.max, s.max);
  pool.options.idleTimeoutMillis = s.idleMs;
  pool.options.connectionTimeoutMillis = s.waitMs;
  // Twardy limit: połączenie oddane, gdy pula ma ich więcej niż max, jest zamykane zamiast wracać do wolnych (inaczej przy ciągłej
  // pracy nadmiarowe byłyby brane ponownie, zanim minie 1 s bezczynności, i nigdy by się nie zamknęły). pg-pool zgłasza 'release'
  // przed sprawdzeniem maxUses, więc maxUses=1 dokładnie dla tego oddania usuwa połączenie; czekający dostają kolejne oddane, gdy
  // pula zejdzie do max.
  pool.on('release', () => { pool.options.maxUses = pool.totalCount > (pool.options.max ?? s.max) ? 1 : Infinity; });
}
/** Połączenia aplikacji otwarte w tym procesie: pule (wypożyczone i wolne) i sesja blokad. */
export function otwartePolaczenia() {
  const z = pools.get('zaplecze')?.pool, s = pools.get('sklepy')?.pool;
  return {zaplecze: z?.totalCount ?? 0, sklepy: s?.totalCount ?? 0, blokady: sesjaBlokad?.polaczenia ?? 0};
}
export async function closeDb() {
  const open = [...pools.values()];pools.clear();
  for (const {timers} of open) for (const t of timers) clearInterval(t);
  const sesja = sesjaBlokad;sesjaBlokad = null;
  await Promise.all([...open.map(({pool}) => pool.end()), ...zamykanePule.splice(0), sesja?.zamknij()]);
  oddane = false;
}
