// Jeden powód zatrzymania dla całego systemu: ma mówić, gdzie zajrzeć, żeby człowiek mógł usunąć przyczynę i wznowić pracę.
// Z tekstu błędu i kodu błędu środowiska agentów robi:
// kind — renewable: system wznawia sam (limit, przeciążenie, czas, maszyna, sieć, 5xx); human: niezależne od nas, ale samo nie
// przejdzie (logowanie, kredyty, konfiguracja) — człowiek sprawdza wskazane miejsce i wznawia; data: błąd danych albo logiki, ponawianie
// nic nie da. title — krótka kategoria („Limity AI wyczerpane”), detail — konkret z błędu (usługa, HTTP, konto, maszyna, model, kiedy
// minie), hint — gdzie zajrzeć. Bez „filozoficznych” tekstów: nierozpoznany błąd dostaje pierwsze zdanie oryginału jako detail.
export type FailureKind='renewable'|'human'|'data';
export type Failure={kind:FailureKind;category:string;title:string;detail:string;hint:string};

type Rule={category:string;kind:FailureKind;title:string;hint:string};
const R=(category:string,kind:FailureKind,title:string,hint:string):Rule=>({category,kind,title,hint});
const AI_LIMIT=R('ai_limit','renewable','Limity AI wyczerpane','Sprawdź limity kont modelu w bramce modeli albo poczekaj na ich odnowienie.');
const AI_POOL=R('ai_pool','renewable','Bramka modeli bez wolnego konta','Wszystkie konta modelu w bramce są na limicie albo bramka nie odpowiada — sprawdź bramkę modeli.');
const AI_OVERLOAD=R('ai_overload','renewable','Serwery AI przeciążone','Przeciążenie u dostawcy modelu — zwykle mija samo; sprawdź status dostawcy.');
const AI_AUTH=R('ai_auth','renewable','Bramka modeli odrzuca logowanie','Sprawdź konto i klucz modelu w bramce modeli (HTTP 401/403).');
const TIMEOUT=R('timeout','renewable','Przekroczony czas pracy','Agent nie skończył w limicie czasu; kontynuacja liczy czas od nowa.');
const MACHINE=R('machine','renewable','Maszyna środowiska niedostępna','Sprawdź maszyny w środowisku wykonawczym: online, przeglądarka, przerwa serwisowa.');
const AGENT=R('agent','renewable','Proces agenta przerwał się','Sprawdź log przebiegu w środowisku wykonawczym.');
const NO_RESULT=R('no_result','renewable','Agent skończył bez wyniku','Kontynuacja w tej samej sesji prosi agenta o dokończenie.');
const ENVIRONMENT=R('environment','renewable','Środowisko wykonawcze niedostępne','Sprawdź, czy środowisko wykonawcze działa.');
const NETWORK=R('network','renewable','Brak połączenia z usługą','Chwilowy błąd sieci — zwykle mija samo.');
const SERVICE=R('service','renewable','Usługa chwilowo niedostępna','Błąd po stronie usługi (5xx) — zwykle mija samo.');
const RESTART=R('restart','renewable','Aplikacja zrestartowała się w trakcie pracy','Wdrożenie albo restart panelu — praca wraca z zapisanych danych.');
const RESPONSE=R('response','renewable','AI oddało niepełną odpowiedź','Odpowiedź modelu nie miała wymaganego kształtu.');
const VERSION=R('version','renewable','Zlecenie wziął starszy pod w trakcie wdrożenia','Nowa wersja aplikacji wznawia je sama — sprawdź, czy wdrożenie się zakończyło.');
const META=R('meta','renewable','Meta odrzuca','Limit albo chwilowy błąd Meta — sprawdź konto reklamowe w Meta.');
const ALIEXPRESS=R('aliexpress','renewable','AliExpress odrzuca','Limit albo chwilowy błąd API AliExpress.');
const CREDITS=R('credits','human','Skończyły się kredyty','Doładuj konto u dostawcy, potem wznów.');
const LOGIN=R('login','human','Konto wymaga zalogowania','Zaloguj konto w Chrome maszyny, potem wznów.');
const CONFIG=R('config','human','Brak konfiguracji usługi','Uzupełnij konfigurację (sekret, klucz, dostęp) — zgłoś administratorowi.');
const MODEL=R('model','data','Model niedostępny w bramce','Model z zlecenia nie istnieje w bramce modeli — popraw model albo bramkę.');
const CONTEXT=R('context','data','Rozmowa agenta przekroczyła limit kontekstu','Kontynuacja w tej sesji nic nie da — potrzebna nowa sesja (poprawka w panelu).');
const SESSION_GONE=R('session_gone','data','Rozmowa agenta wygasła w środowisku','Kontynuacja tej sesji jest niemożliwa — poprawka w panelu ruszy w nowej sesji.');
const REQUEST=R('request','data','Model odrzucił zlecenie','Zlecenie ma niepoprawne parametry (HTTP 400) — ponawianie nic nie da.');
const UNKNOWN=R('unknown','data','Nie udało się dokończyć','Pełny błąd w szczegółach.');

/** Kody błędów środowiska agentów → reguła. */
const CODES:Record<string,Rule>={rate_limit:AI_LIMIT,model_pool_unavailable:AI_POOL,model_overloaded:AI_OVERLOAD,auth:AI_AUTH,timeout:TIMEOUT,
 worker_lost:MACHINE,machine_unavailable:MACHINE,setup_failed:MACHINE,agent_crashed:AGENT,no_result:NO_RESULT,model_not_found:MODEL,
 context_overflow:CONTEXT,context_unavailable:SESSION_GONE,invalid_request:REQUEST};
// Kolejność: konkretniejsze najpierw (odmowa puli niesie też 429/503, kredyty bywają przy 402/429).
const TEXT:[RegExp,Rule][]=[
 // Walidacja starego poda nie znała joba zapisanego przez nowszą wersję (rolling update, backend/app-build.ts).
 [/"invalid_union_discriminator"[\s\S]{0,2000}?"path":\s*\[[^\]]*"job"\s*\]/,VERSION],
 [/No conversation found with session ID|no rollout found|nie ma już rozmowy tej sesji/i,SESSION_GONE],
 [/\bpool_unavailable\b|no available server|all credentials\b.{0,200}?\bcooling down|odmow\w* puli/i,AI_POOL],
 [/out of credits|insufficient credits|niewystarczaj\w* saldo|kredyt\w* (?:Higgsfield|dostawcy)/i,CREDITS],
 [/refresh token expired|reauthorize|login_required|wymaga zalogowania|nie jest zalogowan|checkpoint|2FA|weryfikacj\w* konta/i,LOGIN],
 [/Brak konfiguracji|not_configured|nie jest skonfigurowan|may not use worker/i,CONFIG],
 [/Środowisko wykonawcze (?:nieosiągalne|HTTP (?:429|5\d\d))|srodowisko.{0,20}(?:ECONN|HTTP 5)/i,ENVIRONMENT],
 [/Meta API|graph\.facebook|\bact_\d+|OAuthException|\bMeta\b.{0,40}(?:limit|odrzuc|HTTP)/i,META],
 [/AliExpress.{0,80}(?:ApiCallLimit|frequency|HTTP 5\d\d|rejected)/i,ALIEXPRESS],
 [/usage.?limit|rate.?limit|too many requests|HTTP 429|quota exceeded|limit reached|cooling down|limicie modelu|limit zapytań|ogranicza\w* zapyta|ApiCallLimit|frequency exceeds/i,AI_LIMIT],
 [/overloaded|at capacity|temporarily unavailable|przeciąż/i,AI_OVERLOAD],
 [/HTTP 40[13]\b|invalid[ _-]?api[ _-]?key|unauthori[sz]ed|authentication failed/i,AI_AUTH],
 [/model[ _-]not[ _-]found|unknown model/i,MODEL],
 [/prompt is too long|context (?:length|window)|maximum context/i,CONTEXT],
 [/Aplikacja została zrestartowana|Proces został przerwany|kontynuacja po aktualizacji aplikacji|wdrożeni/i,RESTART],
 [/limit czasu|timed? ?out|timeout|ETIMEDOUT|aborted due to timeout|przekroczono czas|nie odpowiedział\w* w limicie/i,TIMEOUT],
 [/utracie maszyny|worker_lost|maszyn\w* (?:offline|niedostępn)|browser has been closed|przeglądark\w* środowiska/i,MACHINE],
 [/HTTP 5\d\d|\b50[0234]\b|Unexpected error while processing|Service Unavailable|Bad Gateway/i,SERVICE],
 [/fetch failed|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ENOTFOUND|socket hang up|other side closed|UND_ERR|terminated|stream (?:error|disconnected)|network/i,NETWORK],
 [/złym kształcie|niepełnym kształcie|nie zawiera poprawnych danych|poprawnego (?:obiektu )?JSON|kompletnej odpowiedzi/i,RESPONSE],
];

/** Usługi spoza AI: ich limit i awaria to nie „Limity AI”. */
const NOT_AI=new Set(['Higgsfield','ElevenLabs','GetHookd','AliExpress','Meta','Stripe','Cloudflare']);
const SERVICES:[RegExp,string][]=[[/CLIProxy|bramk\w* modeli|\bbramk/i,'bramka modeli'],[/\bBFF\b/,'BFF'],[/Higgsfield/i,'Higgsfield'],[/ElevenLabs/i,'ElevenLabs'],[/GetHookd/i,'GetHookd'],
 [/AliExpress/i,'AliExpress'],[/Meta API|graph\.facebook|\bMeta\b/i,'Meta'],[/Stripe/i,'Stripe'],[/Cloudflare/i,'Cloudflare'],[/Anthropic|\bclaude\b/i,'Claude'],
 [/OpenAI|\bcodex\b/i,'OpenAI'],[/Środowisk\w* wykonawcz|srodowisko/i,'środowisko wykonawcze']];
const clean=(v:unknown)=>String(v??'').replace(/\s+/g,' ').trim();
/** Konkret z błędu: usługa, HTTP, konto, maszyna, model i kiedy minie. Pusty, gdy tekst nic takiego nie mówi. */
export function failureDetail(text:unknown):string{
 const t=clean(text);if(!t)return '';
 const parts:string[]=[];
 const service=SERVICES.find(([re])=>re.test(t))?.[1];if(service)parts.push(service);
 const status=/\bHTTP(?:\/\d(?:\.\d)?)?\s+(\d{3})\b|\bstatus(?:\s+code)?\s*[:=]?\s*(\d{3})\b|\bAPI Error:?\s*(\d{3})\b|\((\d{3})\)/i.exec(t);
 const code=status?.slice(1).find(Boolean);if(code)parts.push(`HTTP ${code}`);
 const account=/\b(act_\d+)\b/.exec(t)?.[1]??/\b([\w.+-]+@[\w-]+\.[\w.-]+)\b/.exec(t)?.[1]??/\b(?:account|konto|konta|credential)\s+[„"']?([\w.@+-]{3,60})/i.exec(t)?.[1];
 if(account&&!/^(?:is|has|the|for|was|reklamowe|modelu)$/i.test(account))parts.push(`konto ${account}`);
 const machine=/\b((?:worker|linux|windows|mac|mac-mini)-[\w-]+|ai-vm-v\d+)\b/i.exec(t)?.[1];if(machine)parts.push(`maszyna ${machine}`);
 const model=/\b(gpt-[\w.-]+|claude-[\w.-]+|gemini-[\w.-]+)\b/i.exec(t)?.[1];if(model)parts.push(model);
 const after=/retry after (\d+) ?(?:s|sec|seconds)\b/i.exec(t);const resets=/\b(?:resets?|try again)\s+(?:at|in)\s+([^.;,)]{2,40})/i.exec(t);
 const unix=/usage limit reached\|(\d{10})\b/i.exec(t);
 if(after)parts.push(`odnowienie za ok. ${Math.max(1,Math.round(Number(after[1])/60))} min`);
 else if(unix)parts.push(`odnowienie ${new Intl.DateTimeFormat('pl-PL',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Warsaw'}).format(new Date(Number(unix[1])*1000))}`);
 else if(resets)parts.push(`odnowienie ${resets[1].trim()}`);
 return [...new Set(parts)].join(', ');
}
/** Pierwsze zdanie oryginału (najwyżej 140 znaków) — gdy błąd nie podaje konkretów ani nie pasuje do kategorii. */
const firstSentence=(text:string)=>{const t=clean(text),end=t.search(/[.!?](\s|$)/),s=end>=0?t.slice(0,end):t;return s.length>140?`${s.slice(0,139).trimEnd()}…`:s;};
/**
 * Klasyfikacja błędu: kod środowiska ma pierwszeństwo przed tekstem (środowisko klasyfikuje błąd CLI, nie wyniki narzędzi).
 * Nierozpoznany tekst to „data” z pierwszym zdaniem oryginału — nigdy pętla ponowień na nieznanym błędzie.
 */
export function classifyFailure(text:unknown,code?:string|null):Failure{
 const t=clean(text);
 // Proces agenta zabity z zewnątrz (brak pamięci, restart usługi) to utrata maszyny, nie błąd agenta.
 const rule=(code==='agent_crashed'&&/signal:SIG(KILL|TERM)\b/.test(t)?MACHINE:code?CODES[code]:undefined)??TEXT.find(([re])=>re.test(t))?.[1]??UNKNOWN;
 const detail=failureDetail(t)||(rule===UNKNOWN||rule===AGENT?firstSentence(t):'');
 const service=SERVICES.find(([re])=>re.test(t))?.[1];
 // To, co już mówi tytuł (usługa), nie powtarza się w konkrecie.
 const rest=(title:string)=>detail.split(', ').filter(p=>p&&!title.toLowerCase().includes(p.toLowerCase())).join(', ');
 const out=(category:string,title:string,hint:string,kind:FailureKind=rule.kind):Failure=>({kind,category,title,detail:rest(title),hint});
 if(rule===AI_LIMIT&&service&&NOT_AI.has(service))return out('service_limit',`Limit zapytań: ${service}`,`${service} chwilowo ogranicza zapytania — zwykle mija samo.`,'renewable');
 if(rule===SERVICE&&service)return out('service',`${service}: usługa chwilowo niedostępna`,rule.hint);
 return out(rule.category,rule.title,rule.hint);
}
/** Powód w jednej linii: „Limity AI wyczerpane (bramka modeli, HTTP 429, konto x)”. */
export const failureLine=(f:Pick<Failure,'title'|'detail'>)=>f.detail?`${f.title} (${f.detail})`:f.title;
/** Błąd przebiegu środowiska ({error_code,error} z stanLancucha). */
export const environmentFailure=(blad:{error_code?:string|null;error?:string|null}|null|undefined)=>classifyFailure(blad?.error??'',blad?.error_code??null);
