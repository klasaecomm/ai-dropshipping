// Sesje a wersje aplikacji przy wdrożeniu: w trakcie rolling update stary pod może wziąć z kolejki sesję zapisaną przez nowy
// (np. nowy job „Własnych”), której jego walidacja nie zna — sesja od razu padłaby na ZodError. Zasada: pod nie bierze z kolejki sesji zapisanej przez nowszy,
// działający build — zostawia ją temu buildowi. Dotyczy wszystkich etapów i każdego pola opcji, nie tylko znanych dziś jobów.
//  - app_builds: build (APP_GIT_SHA z obrazu) z chwilą pierwszego zgłoszenia (kolejność wersji) i ostatniego (czy żyje); pod
//    zgłasza się przy starcie, przed pierwszą sesją, i co ~20 s z pętli workera.
//  - app_sessions.app_build: build, który zapisał sesję — domyślnie z ustawienia połączenia app.build (db.ts), więc każda droga
//    INSERT jest objęta; wznowienie (resumeSession) przepisuje go na build wznawiający, chyba że sesja należy do nowszego.
//  - Przejmowanie (workflow.ts, wszystkie tory) i ocena porażek (auto-recovery.ts) pomijają sesję nowszego, żywego buildu.
// Wycofanie wdrożenia: nowszy build przestaje się zgłaszać i po BUILD_ALIVE starszy znów bierze jego sesje. Sesja bez app_build
// (sprzed tej zmiany albo zapisana przez pod bez niej) jest wspólna jak dotąd.
import {APP_BUILD,baza} from './db';

/** Jak długo build bez zgłoszenia uznajemy za działający (pętla workera zgłasza co ~20 s; restart poda trwa zwykle minutę). */
export const BUILD_ALIVE="interval '5 minutes'";
/** SQL: build w kolumnie jest nowszy od buildu tego połączenia i nadal działa — ten pod nie bierze takiej sesji. */
export const NEWER_BUILD_SQL=(kolumna:string)=>`EXISTS(SELECT 1 FROM app_builds nb JOIN app_builds ja ON ja.sha=current_setting('app.build',true)
 WHERE nb.sha=${kolumna} AND nb.sha<>ja.sha AND nb.first_seen_at>ja.first_seen_at AND nb.last_seen_at>now()-${BUILD_ALIVE})`;
/** SQL dla UPDATE app_sessions przy ponownym zakolejkowaniu: build wznawiającego, bez obniżania wersji sesji nowszego buildu. */
export const REQUEUE_BUILD_SQL=`app_build=CASE WHEN ${NEWER_BUILD_SQL('app_sessions.app_build')} THEN app_sessions.app_build ELSE COALESCE(NULLIF(current_setting('app.build',true),''),app_sessions.app_build) END`;

let last=0;
/** Zgłoszenie buildu tego procesu: przy starcie (force) i co ~20 s z pętli workera. */
export async function reportBuild(force=false){
 if(!force&&Date.now()-last<20_000)return;
 last=Date.now();
 await baza().query('INSERT INTO app_builds(sha) VALUES($1) ON CONFLICT(sha) DO UPDATE SET last_seen_at=now()',[APP_BUILD]);
}
