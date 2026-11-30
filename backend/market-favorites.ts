// Ulubione między krajami: kreacja polubiona na rynku głównym jest od razu polubiona także w jej odpowiednikach na innych rynkach. Odpowiednik = ta sama reklama w innym kraju, rozpoznana bez zgadywania:
// kopia reklamy konkurencji z tej samej pracy (klucz pracy krajów jak w product-market-fill.ts: market_group, nowa wersja po zgubionej
// odpowiedzi — klucz poprzedniej, praca z rozdziału — identyfikator marketRequestId), tej samej reklamy źródłowej (source_ad_id) i
// formatu. „Własne”: odpowiednikiem jest tłumaczenie 1:1 kreacji rynku głównego (own_creatives.source_creative_id,
// own/translate.ts) — oryginał i jego tłumaczenia w każdym kraju to jedna reklama; serduszko idzie za kreacją (own_creatives.ulubiona).
// „Własne” napisane w kraju od zera (bez powiązania) nie mają odpowiedników i ich serduszko zostaje w kraju.
// Zasady: (1) kreacja kraju, która powstała, gdy jej odpowiednik w innym kraju jest ulubiony, dostaje serduszko sama — raz (wpis
// market_favorite_marks; tłumaczenie — gdy jest gotowe); (2) kliknięcie serduszka (i jego zdjęcie) przy kreacji ustawia to samo na jej
// odpowiednikach w pozostałych krajach — zdjęcie w rynku głównym zdejmuje je z tłumaczeń, bez usuwania plików; (3) kreacja z wpisem
// nie jest dziedziczona drugi raz, więc ręczna zmiana nie wraca sama. Kampania kraju dalej bierze tylko
// kreacje gotowe do reklam swojego kraju (readyCreatives) — serduszko nie omija kontroli jakości kreacji kraju.
import {baza} from './db';
import {LEGACY_MARKET_ID} from './markets';
import {marketRequestId} from './market-request';

type Row=Record<string,any>;
type Session={id:string;request_id:string;market_id:string;options:any};
/** Kopia reklamy konkurencji z tożsamością odpowiedników (klucz pracy | reklama źródłowa | format). key — klucz pracy krajów, session —
 *  sesja, która wygenerowała plik, ready — gotowa do reklam w którejś sesji swojego kraju (review.publication_ready, ten sam warunek
 *  co kampania, readyCreatives), job — zlecenie filmu (ad_copy_jobs), video — plik wideo. */
export type CopyMember={asset:string;market:string;identity:string;at:number;key:string;ad:string;format:string;session:string;ready:boolean;job:string|null;video:boolean};
/** Uczestnik grupy odpowiedników: kopia (klucz = plik, copy_favorites) albo „Własna” z tłumaczeniem (klucz = kreacja, ulubiona). */
type Member={kind:'copy'|'own';key:string;market:string;identity:string;at:number;
 /** Tłumaczenie gotowe (own) — dopiero ono dziedziczy; kopia jest gotowa, gdy ma plik. */ ready:boolean;
 /** Dziedziczyć może kopia i tłumaczenie, nigdy oryginał rynku głównego. */ heir:boolean};
const LIMIT=200;

/** Klucz pracy krajów sesji kopii (ten sam co uzupełnianie krajów): market_group, nowa wersja — klucz poprzedniej, rozdział na kraje —
 *  klucz pracy, z której marketRequestId powstał identyfikator; inaczej identyfikator sesji. */
function workKey(s:Session,byId:Map<string,Session>,derived:Map<string,string>,depth=0):string{
 const o=s.options??{};
 if(typeof o.market_group==='string')return o.market_group;
 const previous=typeof o.recovery_session_id==='string'?byId.get(o.recovery_session_id):undefined;
 if(previous&&depth<10)return workKey(previous,byId,derived,depth+1);
 return derived.get(`${s.market_id}|${s.request_id}`)??s.request_id;
}
/** Kopie produktu z tożsamością reklamy: klucz pracy, reklama źródłowa i format. Plik ma sesję, która go wygenerowała (kolejne sesje
 *  tej samej pracy przenoszą gotowe pozycje); w kraju zostaje najnowszy plik danej tożsamości. Wspólny odczyt odpowiedników kopii
 *  w krajach (copy-counterparts.ts). */
export async function copyMembers(productId:string):Promise<CopyMember[]>{
 const {rows}=await baza().query(`SELECT id,request_id,COALESCE(market_id,'${LEGACY_MARKET_ID}') AS market_id,input->'options' AS options,
   CASE WHEN jsonb_typeof(result->'creatives')='array' THEN result->'creatives' ELSE '[]'::jsonb END AS creatives
  FROM app_sessions WHERE product_id=$1 AND stage='creatives' ORDER BY created_at,id`,[productId]);
 const sessions:Session[]=rows.map((r:Row)=>({id:String(r.id),request_id:String(r.request_id),market_id:String(r.market_id),options:r.options??{}}));
 const byId=new Map(sessions.map(s=>[s.id,s]));
 const markets=[...new Set(sessions.map(s=>s.market_id))];
 // Identyfikator sesji kraju z rozdziału pracy (marketRequestId) wskazuje pracę, z której powstał — bez porównywania czasu.
 const derived=new Map<string,string>();
 for(const s of sessions)for(const m of markets)if(m!==s.market_id)derived.set(`${m}|${marketRequestId(s.request_id,m)}`,s.request_id);
 const items=new Map<string,{asset:string;ad:string;format:string;session:Session;ready:boolean;job:string|null}>();
 rows.forEach((r:Row,i:number)=>{for(const x of Array.isArray(r.creatives)?r.creatives:[]){
  if(typeof x?.asset_id!=='string'||x.source_ad_id==null||String(x.source_ad_id)==='')continue;
  const known=items.get(x.asset_id),ready=x.review?.publication_ready===true;
  if(!known)items.set(x.asset_id,{asset:x.asset_id,ad:String(x.source_ad_id),format:String(x.format??''),session:sessions[i],ready,job:typeof x.copy_job_id==='string'?x.copy_job_id:null});
  else if(ready)known.ready=true;
 }});
 if(!items.size)return [] as CopyMember[];
 const assets=new Map((await baza().query('SELECT id,session_id,created_at,mime_type FROM app_assets WHERE product_id=$1 AND id=ANY($2::uuid[])',[productId,[...items.keys()]])).rows.map((a:Row)=>[String(a.id),a]));
 const out:CopyMember[]=[];
 for(const item of items.values()){
  const a=assets.get(item.asset);if(!a)continue;
  // Sesja, która wygenerowała plik (ten sam kraj); bez niej — pierwsza sesja z tą pozycją.
  const origin=byId.get(String(a.session_id));const session=origin&&origin.market_id===item.session.market_id?origin:item.session;
  const key=workKey(session,byId,derived);
  out.push({asset:item.asset,market:session.market_id,identity:`${key}|${item.ad}|${item.format}`,at:new Date(a.created_at).getTime(),key,ad:item.ad,format:item.format,
   session:session.id,ready:item.ready,job:item.job,video:String(a.mime_type??'').startsWith('video/')});
 }
 return out;
}
/** „Własne” z tłumaczeniami: oryginał rynku głównego i jego tłumaczenia (jedno na kraj — indeks own_creatives_translation). */
async function ownMembers(productId:string):Promise<Member[]>{
 const {rows}=await baza().query(`SELECT oc.id,COALESCE(oc.source_creative_id,oc.id) AS root,COALESCE(oc.market_id,'${LEGACY_MARKET_ID}') AS market,oc.updated_at,
   oc.source_creative_id IS NOT NULL AS heir,oc.status='done' AND oc.asset_id IS NOT NULL AS ready
  FROM own_creatives oc WHERE oc.product_id=$1 AND (oc.source_creative_id IS NOT NULL OR EXISTS(SELECT 1 FROM own_creatives t WHERE t.product_id=oc.product_id AND t.source_creative_id=oc.id))`,[productId]);
 return rows.map((r:Row)=>({kind:'own' as const,key:String(r.id),market:String(r.market),identity:`own:${r.root}`,at:new Date(r.updated_at).getTime(),ready:r.ready===true,heir:r.heir===true}));
}
/** Odpowiedniki: tożsamość → kraj → najnowszy uczestnik; indeks klucza (także starszego pliku tej samej reklamy) → uczestnik. */
async function counterpartIndex(productId:string){
 const [list,own]=await Promise.all([copyMembers(productId),ownMembers(productId)]);
 const members:Member[]=[...list.map(c=>({kind:'copy' as const,key:c.asset,market:c.market,identity:c.identity,at:c.at,ready:true,heir:true})),...own];
 const groups=new Map<string,Map<string,Member>>(),byKey=new Map<string,Member>();
 for(const c of members){
  byKey.set(c.key,c);
  const g=groups.get(c.identity)??new Map<string,Member>();groups.set(c.identity,g);
  const prior=g.get(c.market);if(!prior||c.at>prior.at||c.at===prior.at&&c.key>prior.key)g.set(c.market,c);
 }
 return {groups,byKey};
}
const setCopy=(productId:string,assetId:string,value:boolean)=>value
 ?baza().query('INSERT INTO copy_favorites(product_id,asset_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[productId,assetId])
 :baza().query('DELETE FROM copy_favorites WHERE product_id=$1 AND asset_id=$2',[productId,assetId]);
const setOwn=(productId:string,creativeId:string,value:boolean)=>baza().query('UPDATE own_creatives SET ulubiona=$3 WHERE product_id=$1 AND id=$2',[productId,creativeId,value]);
const setMember=(productId:string,m:Member,value:boolean)=>m.kind==='own'?setOwn(productId,m.key,value):setCopy(productId,m.key,value);
/** Wpis decyzji: asset_id to plik kopii albo (kind='own') kreacja własna — serduszko „Własnej” idzie za kreacją przez kolejne wersje. */
const mark=(productId:string,m:Pick<Member,'kind'|'key'>,source:'inherited'|'click',from:string|null,favorite:boolean)=>baza().query(`INSERT INTO market_favorite_marks(product_id,asset_id,source,from_asset_id,favorite,kind)
 VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(product_id,asset_id) DO UPDATE SET source=EXCLUDED.source,from_asset_id=EXCLUDED.from_asset_id,favorite=EXCLUDED.favorite,kind=EXCLUDED.kind,updated_at=now()`,[productId,m.key,source,from,favorite,m.kind]);

/**
 * Kliknięcie serduszka przy kopii (po zapisie samej kopii): to samo na najnowszym odpowiedniku w każdym innym kraju; wszystkie
 * dostają wpis, więc dziedziczenie przy powstaniu ich nie zmieni. Zwraca kreacje odpowiedników, które dostały decyzję.
 */
export async function propagateFavorite(productId:string,assetId:string,value:boolean){
 return propagate(productId,assetId,value);
}
/** Kliknięcie serduszka przy „Własnej” (po zapisie samej kreacji): oryginał i jego tłumaczenia we wszystkich krajach dostają to samo
 *  (zdjęcie w rynku głównym zdejmuje serduszko z tłumaczeń; pliki zostają). Kreacja bez tłumaczeń — nic więcej. */
export async function propagateOwnFavorite(productId:string,creativeId:string,value:boolean){
 return propagate(productId,creativeId,value);
}
async function propagate(productId:string,key:string,value:boolean){
 const {groups,byKey}=await counterpartIndex(productId);
 const clicked=byKey.get(key);if(!clicked)return [] as string[];
 const others=[...groups.get(clicked.identity)!.values()].filter(c=>c.market!==clicked.market);
 await mark(productId,clicked,'click',null,value);
 for(const c of others){await setMember(productId,c,value);await mark(productId,c,'click',key,value);}
 if(others.length)console.log('[market-favorites]',JSON.stringify({product:productId,click:key,value,markets:others.map(c=>c.market)}));
 return others.map(c=>c.key);
}
/**
 * Dziedziczenie przy powstaniu: kopia bez wpisu, której odpowiednik w innym kraju już jest, dostaje serduszko, gdy któryś odpowiednik
 * jest ulubiony, i wpis (z serduszkiem albo bez) — raz. Kopia bez żadnego odpowiednika czeka (np. rynek główny jeszcze ją robi).
 */
export async function inheritFavorites(productId:string){
 const {groups}=await counterpartIndex(productId);
 const multi=[...groups.values()].filter(g=>g.size>1);if(!multi.length)return [] as string[];
 const [favorites,marked]=await Promise.all([
  Promise.all([baza().query('SELECT asset_id AS key FROM copy_favorites WHERE product_id=$1',[productId]),baza().query('SELECT id AS key FROM own_creatives WHERE product_id=$1 AND ulubiona',[productId])])
   .then(([a,b])=>new Set([...a.rows,...b.rows].map((x:Row)=>String(x.key)))),
  baza().query('SELECT asset_id FROM market_favorite_marks WHERE product_id=$1',[productId]).then(r=>new Set(r.rows.map((x:Row)=>String(x.asset_id)))),
 ]);
 const inherited:string[]=[];
 for(const g of multi)for(const c of g.values()){
  // Oryginał „Własnej” niczego nie dziedziczy; tłumaczenie — dopiero gotowe (bieżący wybór w chwili, gdy powstało).
  if(marked.has(c.key)||!c.heir||!c.ready)continue;
  const others=[...g.values()].filter(x=>x.market!==c.market);
  const from=others.find(x=>favorites.has(x.key))??null;
  if(from&&!favorites.has(c.key)){await setMember(productId,c,true);favorites.add(c.key);inherited.push(c.key);}
  await mark(productId,c,'inherited',(from??others[0]).key,favorites.has(c.key));marked.add(c.key);
 }
 if(inherited.length)console.log('[market-favorites]',JSON.stringify({product:productId,inherited}));
 return inherited;
}
/** Krok market_favorites workera sprzedaży (po market_fill, przed product_finale — kampania kraju widzi odziedziczone serduszka):
 *  produkty z kopiami w co najmniej dwóch krajach, w których kopie zmieniały się w ostatnich 7 dniach, i produkty z tłumaczeniami
 *  „Własnych” zmienianymi w tym czasie. */
export async function marketFavoritesTick(){
 const {rows}=await baza().query(`SELECT x.product_id FROM (SELECT s.product_id,max(s.updated_at) AS at FROM app_sessions s WHERE s.stage='creatives' AND jsonb_typeof(s.result->'creatives')='array' GROUP BY s.product_id
   HAVING count(DISTINCT COALESCE(s.market_id,'${LEGACY_MARKET_ID}'))>1 AND max(s.updated_at)>now()-interval '7 days'
  UNION ALL SELECT oc.product_id,max(oc.updated_at) FROM own_creatives oc WHERE oc.source_creative_id IS NOT NULL GROUP BY oc.product_id HAVING max(oc.updated_at)>now()-interval '7 days') x
  JOIN ai_product_search_results p ON p.id=x.product_id AND p.deleted_at IS NULL GROUP BY x.product_id ORDER BY max(x.at) DESC LIMIT ${LIMIT}`);
 const out={inherited:0},errors:string[]=[];
 for(const r of rows){
  try{out.inherited+=(await inheritFavorites(String(r.product_id))).length;}
  catch(e){errors.push(`${String(r.product_id).slice(0,8)}: ${e instanceof Error?e.message:String(e)}`);}
 }
 if(errors.length)throw new Error(errors.join(' · '));
 return out;
}
