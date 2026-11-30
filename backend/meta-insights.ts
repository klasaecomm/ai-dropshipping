import {baza} from './db';
import {metaBff} from './commerce-meta';
import {UUID} from './commerce-stripe';
// Wyniki Meta w bazie.
// Wcześniej każde wejście na Kampanie i na kampanie produktu (oraz odświeżenie co 2 min i każde rozwinięcie kampanii) pytało Meta
// o wyniki na żywo — panel produktu z 5 krajami to kilka odczytów naraz z kilkoma stronami każdy, a aplikacja Meta na poziomie Limited
// i limit exchange'u (30 na minutę, seria 10) zwracały „chwilowo przeciążony”. Teraz pyta tylko ten krok workera: dzienne wiersze
// poziomów kampania / zestaw / reklama trafiają do meta_insight_rows, a tabela kampanii, reklamy kampanii, raport finansowy i automat
// wyłączania czytają bazę. Stan, budżety i struktura kampanii idą jak dotąd z kopii exchange'u (odczyt bez Meta).
type Row=Record<string,any>;
export type InsightLevel='campaign'|'adset'|'ad';
export const INSIGHT_LEVELS:InsightLevel[]=['campaign','ad','adset'];
const META_ID=/^\d{5,30}$/;
const ID_FIELD={campaign:'campaignId',adset:'adsetId',ad:'adId'} as const;
const METRICS=['spend','impressions','clicks','purchases','purchaseValue'];
const MINUTE=60_000;
/**
 * Okna odświeżania (dni wstecz w strefie konta): dziś i wczoraj najczęściej (wydatki rosną na bieżąco), ostatni tydzień co godzinę
 * (Meta dopisuje zakupy z okna atrybucji), reszta 31 dni (automat i „30 dni”) dwa razy na dobę. Okno = jeden odczyt Meta na poziom.
 */
export const INSIGHT_WINDOWS=[
 {name:'hot',back:1,upTo:0,everyMin:()=>Math.max(2,Number(process.env.META_INSIGHTS_HOT_MIN??5)||5)},
 {name:'week',back:7,upTo:2,everyMin:()=>60},
 {name:'month',back:30,upTo:8,everyMin:()=>12*60},
] as const;
/** W czasie startu kampanii (zapisy w Meta mają pierwszeństwo) dziś/wczoraj rzadziej, starsze okna czekają. */
const HOT_DURING_START_MIN=15;
const KEEP_DAYS=45;
export const dayIn=(timezone:string,d:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
export const shiftDay=(day:string,days:number)=>{const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
const isDay=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const message=(e:unknown)=>(e instanceof Error?e.message:String(e)).slice(0,1000);

/** Odpowiedź exchange'u dla okna: lista dziennych wierszy poziomu z dniem w oknie, bez powtórzeń i z poprawnymi liczbami — inaczej okno się nie zapisze. */
export function checkInsightRows(rows:unknown,level:InsightLevel,from:string,to:string):Row[]{
 if(!Array.isArray(rows))throw Error('Meta nie zwróciła listy wyników.');
 const seen=new Set<string>();
 return rows.map((r:Row)=>{
  const day=r?.dateStart,id=String(r?.[ID_FIELD[level]]??'').trim(),campaign=String(r?.campaignId??'').trim();
  if(!isDay(day)||r.dateStop!==day)throw Error('Dane Meta nie zawierają jednoznacznych dziennych wyników.');
  if(day<from||day>to)throw Error('Wyniki Meta są spoza odczytywanego okresu.');
  if(!META_ID.test(id)||!META_ID.test(campaign))throw Error('Meta zwróciła wiersz wyników bez identyfikatora.');
  const key=`${id}:${day}`;if(seen.has(key))throw Error('Meta zwróciła powtórzone wyniki.');seen.add(key);
  for(const f of METRICS){const v=r[f];
   if(v==null||v==='')continue;
   const ok=typeof v==='number'?Number.isFinite(v)&&v>=0:typeof v==='string'&&/^\d+(\.\d+)?$/.test(v.trim());
   if(!ok)throw Error(`Meta zwróciła nieprawidłową wartość: ${f}.`);}
  return r;
 });
}

/** Jeden odczyt okna: wiersze poziomu z dni okna zastępują poprzednie w całości (dzień bez wierszy = brak emisji), dni okna dostają czas odczytu. */
export async function syncInsightWindow(accountId:string,level:InsightLevel,from:string,to:string,now=new Date()){
 const rows=checkInsightRows(await metaBff(`/bff/meta/accounts/${accountId}/campaign-insights?from=${from}&to=${to}&level=${level}`),level,from,to);
 const c=await baza().connect();
 try{
  await c.query('BEGIN');
  await c.query('DELETE FROM meta_insight_rows WHERE account_id=$1 AND level=$2 AND day BETWEEN $3 AND $4',[accountId,level,from,to]);
  if(rows.length)await c.query(`INSERT INTO meta_insight_rows(account_id,level,day,object_id,campaign_id,adset_id,row,fetched_at)
   SELECT $1,$2,(r->>'dateStart')::date,trim(r->>$3),trim(r->>'campaignId'),NULLIF(trim(r->>'adsetId'),''),r,$4 FROM jsonb_array_elements($5::jsonb) r`,
   [accountId,level,ID_FIELD[level],now,JSON.stringify(rows)]);
  await c.query(`INSERT INTO meta_insight_days(account_id,level,day,synced_at) SELECT $1,$2,g::date,$5 FROM generate_series($3::date,$4::date,interval '1 day') g
   ON CONFLICT(account_id,level,day) DO UPDATE SET synced_at=EXCLUDED.synced_at`,[accountId,level,from,to,now]);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
 finally{c.release();}
 return rows.length;
}

/** Konta do odświeżania: konta kampanii z panelu z ostatnich 60 dni i konta, które ekran (Kampanie, raport) pokazywał w ostatnich 7 dniach.
 *  Bez kampanii i bez oglądania krok nie woła nawet exchange'u. */
async function accountsToSync(){
 return (await baza().query(`SELECT account_id::text AS id FROM meta_insight_sync WHERE requested_at>now()-interval '7 days'
  UNION SELECT DISTINCT account_id::text FROM meta_launches WHERE meta_campaign_id IS NOT NULL AND created_at>now()-interval '60 days'`)).rows.map((r:Row)=>String(r.id)).filter((id:string)=>UUID.test(id));
}
/** Ekran pytający o konto spoza listy dopisuje je do odświeżania (najwyżej raz na godzinę zapis). */
export async function requestInsights(accountId:string){
 await baza().query(`INSERT INTO meta_insight_sync(account_id,requested_at) VALUES($1,now())
  ON CONFLICT(account_id) DO UPDATE SET requested_at=now() WHERE meta_insight_sync.requested_at IS NULL OR meta_insight_sync.requested_at<now()-interval '1 hour'`,[accountId]);
}
async function failed(accountId:string,error:string,now:Date){
 // Po błędzie (zwykle przerwa Meta po limicie) konto czeka 2, 4, 8, potem 15 min — exchange w czasie blokady i tak nie zapyta Meta.
 await baza().query(`INSERT INTO meta_insight_sync(account_id,error_count,last_error,error_at,error_since,retry_at) VALUES($1,1,$2,$3,$3,$3::timestamptz+interval '2 minutes')
  ON CONFLICT(account_id) DO UPDATE SET error_count=meta_insight_sync.error_count+1,last_error=$2,error_at=$3,error_since=COALESCE(meta_insight_sync.error_since,$3),
   retry_at=$3::timestamptz+make_interval(mins=>LEAST(15,2*power(2,LEAST(meta_insight_sync.error_count,4))::int))`,[accountId,error,now]);
}
async function succeeded(accountId:string,timezone:string,now:Date){
 await baza().query(`INSERT INTO meta_insight_sync(account_id,timezone,last_ok_at) VALUES($1,$2,$3)
  ON CONFLICT(account_id) DO UPDATE SET timezone=$2,last_ok_at=$3,error_count=0,last_error=NULL,error_at=NULL,error_since=NULL,retry_at=NULL`,[accountId,timezone,now]);
}

type Due={accountId:string;level:InsightLevel;window:number;from:string;to:string;oldest:number};
/**
 * Krok workera sprzedaży (co minutę): najwyżej `budget` odczytów Meta na przebieg — najpierw dziś/wczoraj wszystkich poziomów, potem
 * tydzień, potem miesiąc, w oknie najdawniej odczytane. Błąd konta wstrzymuje jego dalsze odczyty w tym przebiegu i odsuwa następne.
 */
export async function metaInsightsTick({now=new Date(),budget=Number(process.env.META_INSIGHTS_REQUESTS_PER_TICK??3)}:{now?:Date;budget?:number}={}){
 const out={accounts:0,fetched:0,rows:0,waiting:0,errors:[] as string[]};
 const ids=await accountsToSync();if(!ids.length)return out;
 const state=new Map((await baza().query('SELECT * FROM meta_insight_sync WHERE account_id=ANY($1::uuid[])',[ids])).rows.map((r:Row)=>[String(r.account_id),r]));
 const starting=new Set((await baza().query(`SELECT DISTINCT account_id::text AS id FROM meta_launches WHERE start_request->>'state'='waiting'
  AND COALESCE((start_request->>'nextAt')::timestamptz,'-infinity')<now()+interval '10 minutes'`)).rows.map((r:Row)=>r.id));
 const due:Due[]=[],reachable=new Map<string,{timezone:string;today:string}>();
 for(const accountId of ids){
  const s=state.get(accountId);
  if(s?.retry_at&&new Date(s.retry_at).getTime()>now.getTime()){out.waiting++;continue;}
  let timezone:string;
  try{const a=await metaBff(`/bff/meta/accounts/${accountId}`);timezone=String(a?.timezone??'');if(String(a?.id??'')!==accountId||!timezone)throw Error('Konto Meta nie ma strefy czasowej.');dayIn(timezone,now);}
  catch(e){const error=message(e);out.errors.push(`${accountId}: ${error}`);await failed(accountId,error,now);continue;}
  const today=dayIn(timezone,now),synced=new Map<string,number>();
  out.accounts++;reachable.set(accountId,{timezone,today});
  for(const r of (await baza().query(`SELECT level,day::text AS day,synced_at FROM meta_insight_days WHERE account_id=$1 AND day>=$2::date`,[accountId,shiftDay(today,-INSIGHT_WINDOWS[2].back)])).rows)
   synced.set(`${r.level}:${r.day}`,new Date(r.synced_at).getTime());
  INSIGHT_WINDOWS.forEach((w,window)=>{
   if(starting.has(accountId)&&window>0)return;
   const every=(starting.has(accountId)?HOT_DURING_START_MIN:w.everyMin())*MINUTE,from=shiftDay(today,-w.back),to=shiftDay(today,-w.upTo);
   for(const level of INSIGHT_LEVELS){
    let oldest=Infinity;for(let d=from;d<=to;d=shiftDay(d,1))oldest=Math.min(oldest,synced.get(`${level}:${d}`)??-Infinity);
    if(now.getTime()-oldest>=every)due.push({accountId,level,window,from,to,oldest});
   }
  });
 }
 due.sort((a,b)=>a.window-b.window||a.oldest-b.oldest||INSIGHT_LEVELS.indexOf(a.level)-INSIGHT_LEVELS.indexOf(b.level));
 const broken=new Set<string>();
 for(const d of due){
  if(out.fetched>=budget)break;
  if(broken.has(d.accountId))continue;
  out.fetched++;
  try{out.rows+=await syncInsightWindow(d.accountId,d.level,d.from,d.to,now);}
  catch(e){const error=message(e);broken.add(d.accountId);out.errors.push(`${d.accountId} ${d.level} ${d.from}…${d.to}: ${error}`);await failed(d.accountId,error,now);}
 }
 for(const [accountId,{timezone,today}] of reachable){
  // Konto bez błędu w tym przebiegu (odczytane albo bez zaległych okien) kasuje wcześniejszy błąd i odsunięcie.
  if(!broken.has(accountId))await succeeded(accountId,timezone,now);
  // Dni starsze niż 45 nie są potrzebne żadnemu okresowi ani automatowi.
  await baza().query('DELETE FROM meta_insight_rows WHERE account_id=$1 AND day<$2::date',[accountId,shiftDay(today,-KEEP_DAYS)]);
  await baza().query('DELETE FROM meta_insight_days WHERE account_id=$1 AND day<$2::date',[accountId,shiftDay(today,-KEEP_DAYS)]);
 }
 if(out.errors.length)console.log('[meta-insights]',JSON.stringify(out));
 return out;
}

export type StoredInsights={rows:Row[];complete:boolean;asOf:string|null;error:string|null;errorSince:string|null};
/**
 * Wiersze poziomu z bazy dla dni od `from` do `to` (włącznie), opcjonalnie tylko wybranych kampanii. complete — każdy dzień okresu
 * był już odczytany; asOf — kiedy odczytano ostatni dzień okresu; error — trwający błąd odświeżania (pokazujemy wtedy ostatnie dane).
 */
export async function storedInsights(accountId:string,level:InsightLevel,from:string,to:string,campaignIds?:string[]):Promise<StoredInsights>{
 await requestInsights(accountId);
 const [rows,days,sync]=await Promise.all([
  baza().query(`SELECT row FROM meta_insight_rows WHERE account_id=$1 AND level=$2 AND day BETWEEN $3::date AND $4::date AND ($5::text[] IS NULL OR campaign_id=ANY($5)) ORDER BY day,object_id`,
   [accountId,level,from,to,campaignIds?.length?campaignIds:null]),
  baza().query(`SELECT count(*)::int AS n,max(synced_at) FILTER(WHERE day=$4::date) AS last FROM meta_insight_days WHERE account_id=$1 AND level=$2 AND day BETWEEN $3::date AND $4::date`,[accountId,level,from,to]),
  baza().query('SELECT last_error,error_since FROM meta_insight_sync WHERE account_id=$1',[accountId]),
 ]);
 const expected=Math.round((Date.parse(to)-Date.parse(from))/86_400_000)+1,s=sync.rows[0];
 return {rows:rows.rows.map((r:Row)=>r.row),complete:days.rows[0].n>=expected,asOf:days.rows[0].last?new Date(days.rows[0].last).toISOString():null,
  error:s?.last_error??null,errorSince:s?.error_since?new Date(s.error_since).toISOString():null};
}
/** Komunikat, gdy okresu jeszcze nie ma w bazie (pierwszy odczyt po starcie albo trwała przerwa Meta). */
export const notStoredYet=(s:StoredInsights)=>s.error?`Wyników Meta z tego okresu nie ma jeszcze w bazie — odświeżanie stoi: ${s.error}`
 :'Wyniki Meta z tego okresu wczytują się w tle — będą w ciągu kilku minut.';
