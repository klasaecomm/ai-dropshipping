import {baza} from './db';
import {metaBff} from './commerce-meta';
import {CommerceError,UUID} from './commerce-stripe';
import {campaignReport,financialMajor,periodRange,type CampaignSales,type Period} from './commerce-finance';
import {notStoredYet,storedInsights} from './meta-insights';
// Kampanie Meta w panelu: wyniki w jednej tabeli, pauza i wznowienie, budżet dzienny.
// Kreatora nowych kampanii tu nie ma. Budżety w groszach (tak przyjmuje BFF), wyniki Meta w złotych, sprzedaż ze Stripe.
// Kształty z BFF bywają różne (exchange przepuszcza swoje mapy), więc pola czytamy po kilku nazwach, jak stary panel.
type Row=Record<string,any>;
const pick=(row:Row|null|undefined,keys:string[])=>{for(const k of keys){const v=row?.[k];if(v!=null&&String(v).trim())return String(v).trim();}return '';};
const upper=(row:Row|null|undefined,keys:string[])=>pick(row,keys).toUpperCase();
const amount=(v:unknown)=>{if(v==null||v==='')return null;const n=Number(v);return Number.isFinite(n)&&n>=0?n:null;};
const https=(v:string)=>/^https:\/\//i.test(v)?v:null;
export const META_ID=/^\d{5,30}$/;
const LEVELS={campaign:'campaigns',adset:'adsets',ad:'ads'} as const;
export type Level=keyof typeof LEVELS;
const HIDDEN=new Set(['ARCHIVED','DELETED']);
const account=(id:string)=>`/bff/meta/accounts/${id}`;

/** Konta reklamowe; najpierw te, do których są podpięte nasze sklepy. */
export async function metaAccounts(){
 const list=await metaBff('/bff/meta/accounts');
 if(!Array.isArray(list))throw Error('Serwer Meta nie zwrócił listy kont.');
 const linked=new Set((await baza().query('SELECT DISTINCT meta_konto_id::text AS id FROM stores WHERE meta_konto_id IS NOT NULL')).rows.map((r:Row)=>r.id));
 return list.filter((a:Row)=>UUID.test(String(a?.id??''))).map((a:Row)=>({
  id:String(a.id),name:pick(a,['name'])||pick(a,['metaAccountId'])||String(a.id),metaAccountId:pick(a,['metaAccountId'])||null,
  status:upper(a,['status']),currency:upper(a,['currency'])||null,linked:linked.has(String(a.id)),
 })).sort((a,b)=>Number(b.linked)-Number(a.linked)||Number(b.status==='ACTIVE')-Number(a.status==='ACTIVE')||a.name.localeCompare(b.name,'pl'));
}

export type Node={id:string;name:string;status:string;effectiveStatus:string;dailyBudget:number|null};
export type AdNode=Node&{adSetId:string|null;thumbnail:string|null};
/** Zestawy i reklamy kampanii z /hierarchy (zestaw bywa opakowany w {adSet, ads}, reklamy bez zestawu w unassignedAds);
 *  campaign — sama kampania z tej samej odpowiedzi (stan z kopii Meta w exchange, odświeżanej co ok. minutę). */
export function parseHierarchy(h:Row|null|undefined){
 const node=(r:Row):Node=>({id:pick(r,['id']),name:pick(r,['name'])||pick(r,['id']),status:upper(r,['status']),effectiveStatus:upper(r,['effectiveStatus','effective_status']),dailyBudget:amount(r.dailyBudget)});
 const adSets:Node[]=[],ads:AdNode[]=[];
 const ad=(r:Row,adSetId:string|null)=>{const n=node(r);if(!META_ID.test(n.id))return;
  const thumb=pick(r.creative,['thumbnailUrl','thumbnail_url','imageUrl','image_url'])||pick(r,['thumbnailUrl','imageUrl','creativeThumbnailUrl','creativeImageUrl']);
  ads.push({...n,adSetId:pick(r,['adsetId','adSetId'])||adSetId,thumbnail:https(thumb)});};
 for(const g of Array.isArray(h?.adSets)?h!.adSets:[]){
  const set=node((g?.adSet??g) as Row);if(META_ID.test(set.id))adSets.push(set);
  for(const r of Array.isArray(g?.ads)?g.ads:[])ad(r,META_ID.test(set.id)?set.id:null);
 }
 for(const r of Array.isArray(h?.unassignedAds)?h!.unassignedAds:[])ad(r,null);
 const campaign=h?.campaign&&META_ID.test(pick(h.campaign,['id']))?node(h.campaign as Row):null;
 return {adSets,ads,campaign};
}

type Report=Awaited<ReturnType<typeof campaignReport>>;
type ReportRow=Report['rows'][number];
// Przychód = płatności Stripe po zwrotach w walucie konta; inna waluta w środku daje brak kwoty, nie złą sumę.
const revenueOf=(sales:CampaignSales[],currency:string)=>sales.every(s=>s.currency.toUpperCase()===currency.toUpperCase())
 ?sales.reduce((n,s)=>n+financialMajor(s.gross-s.refunded,s.currency),0):null;
const ratio=(a:number|null,b:number|null)=>a!=null&&b!=null&&b>0?a/b:null;
function resultsOf(row:ReportRow|undefined,currency:string){
 if(!row)return null;
 const revenue=row.payments==null?null:revenueOf(row.sales,currency);
 return {spend:row.spend,impressions:row.impressions,clicks:row.clicks,ctr:row.ctr,cpc:row.cpc,purchases:row.purchases,
  payments:row.payments,revenue,cpa:row.cpa,roas:ratio(revenue,row.spend),complete:row.complete};
}
/** Wiersz tabeli na kampanię: stan i budżet z Meta, wyniki z okresu, sprzedaż ze Stripe. */
export function mergeCampaigns(items:Row[],hierarchies:({adSets:Node[];ads:AdNode[]}|null)[],report:Report|null){
 const currency=report?.account.currency??'PLN',results=new Map((report?.rows??[]).map(r=>[r.id,r]));
 const campaigns=items.map((c,i)=>{
  const id=pick(c,['id','metaCampaignId']),h=hierarchies[i]??{adSets:[],ads:[]},live=h.adSets.filter(s=>!HIDDEN.has(s.status));
  const own=amount(c.dailyBudget);
  // Budżet kampanii (CBO) albo suma zestawów; zmiana jednym polem tylko wtedy, gdy jest jedno miejsce budżetu.
  const dailyBudget=own??(live.some(s=>s.dailyBudget!=null)?live.reduce((n,s)=>n+(s.dailyBudget??0),0):null);
  const budget=own!=null?{level:'campaign' as const,id}:live.length===1&&live[0].dailyBudget!=null?{level:'adset' as const,id:live[0].id}:null;
  const binding=c.businessBinding as Row|undefined;
  return {id,name:pick(c,['name','campaignName'])||results.get(id)?.name||id,status:upper(c,['status','campaignStatus']),
   effectiveStatus:upper(c,['effectiveStatus','effective_status']),objective:upper(c,['objective'])||null,
   ours:upper(binding,['status'])==='VERIFIED',productId:pick(binding,['productId'])||null,
   dailyBudget,budget,adSets:h.adSets,ads:h.ads,results:resultsOf(results.get(id),currency),
   /** Hierarchia (zestawy i reklamy) odczytana; false — błąd odczytu, puste listy to brak wiedzy, nie brak reklam (campaign-state.ts). */
   hierarchyRead:hierarchies[i]!=null};
 });
 // Kampania z wydatkami w okresie, której już nie ma na liście (zarchiwizowana) — wydatek nie może zniknąć z sumy.
 const known=new Set(campaigns.map(c=>c.id));
 for(const row of report?.rows??[])if(!known.has(row.id)&&(row.spend??0)>0)campaigns.push({id:row.id,name:row.name,status:'ARCHIVED',effectiveStatus:'',objective:null,
  ours:false,productId:null,dailyBudget:null,budget:null,adSets:[],ads:[],results:resultsOf(row,currency),hierarchyRead:false});
 return campaigns;
}

async function limited<T,R>(items:T[],n:number,fn:(item:T)=>Promise<R>){
 const out:R[]=new Array(items.length);let next=0;
 await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{while(next<items.length){const k=next++;out[k]=await fn(items[k]);}}));
 return out;
}
/** Kampanie konta z wynikami okresu. Gdy wyniki zawiodą, lista i sterowanie zostają, a powód idzie w resultsError.
 *  `only` (panel kampanii produktu): tylko te kampanie — hierarchie i wiersze wyników pozostałych nie są potrzebne. */
export async function campaignOverview(accountId:string,preset:Period,only?:Set<string>){
 const [page,report]=await Promise.allSettled([metaBff(`${account(accountId)}/command-center/campaigns?page=0&size=100`),campaignReport(accountId,preset)]);
 if(page.status==='rejected')throw page.reason;
 const items:Row[]=(Array.isArray(page.value?.items)?page.value.items:Array.isArray(page.value)?page.value:[])
  .filter((c:Row)=>META_ID.test(pick(c,['id','metaCampaignId']))&&!HIDDEN.has(upper(c,['status','campaignStatus']))&&(!only||only.has(pick(c,['id','metaCampaignId']))));
 const hierarchies=await limited(items,4,c=>metaBff(`${account(accountId)}/campaigns/${pick(c,['id','metaCampaignId'])}/hierarchy`).then(parseHierarchy,()=>null));
 const full=report.status==='fulfilled'?report.value:null,r=full&&only?{...full,rows:full.rows.filter(x=>only.has(x.id))}:full;
 const unmatched=r?r.unmatched.reduce((t,s)=>({count:t.count+s.count,revenue:s.currency.toUpperCase()===r.account.currency.toUpperCase()?t.revenue+financialMajor(s.gross-s.refunded,s.currency):t.revenue}),{count:0,revenue:0}):null;
 return {campaigns:mergeCampaigns(items,hierarchies,r),
  // metaAsOf / metaError: wyniki Meta są z bazy — kiedy odczytane i czy odświeżanie stoi (wtedy widać ostatnie dane).
  results:r?{period:r.period,currency:r.account.currency,timezone:r.account.timezone,storeCount:r.storeCount,unvalidated:r.unvalidated,unmatched,asOf:r.asOf,
   metaAsOf:r.meta.asOf,metaError:r.meta.error}:null,
  resultsError:report.status==='rejected'?(report.reason instanceof Error?report.reason.message:'Wyniki Meta są niedostępne.'):null};
}

type AdResult={spend:number;impressions:number;clicks:number;purchases:number;purchaseValue:number;ctr:number|null;cpc:number|null;cpa:number|null};
/** Dzienne wiersze level=ad z całego konta → suma okresu na reklamę jednej kampanii. */
export function aggregateAds(rows:Row[],campaignId:string){
 const out:Record<string,AdResult>={};
 for(const r of rows){
  if(pick(r,['campaignId'])!==campaignId)continue;const id=pick(r,['adId']);if(!META_ID.test(id))continue;
  const t=out[id]??={spend:0,impressions:0,clicks:0,purchases:0,purchaseValue:0,ctr:null,cpc:null,cpa:null};
  for(const f of ['spend','impressions','clicks','purchases','purchaseValue'] as const)t[f]+=amount(r[f])??0;
 }
 for(const t of Object.values(out)){t.ctr=ratio(t.clicks,t.impressions);t.cpc=ratio(t.spend,t.clicks);t.cpa=ratio(t.spend,t.purchases);}
 return out;
}
export async function campaignAdResults(accountId:string,campaignId:string,preset:Period){
 // Ten sam okres co tabela kampanii (periodRange w strefie konta, „7 dni” razem z dziś); wiersze reklam z bazy (meta-insights.ts),
 // nie z Meta — panel produktu rozwija kampanię każdego kraju naraz.
 const meta=await metaBff(account(accountId));
 if(!meta?.timezone)throw Error('Konto Meta nie ma strefy czasowej.');
 const period=periodRange(preset,meta.timezone),stored=await storedInsights(accountId,'ad',period.from,period.to,[campaignId]);
 // Okresu jeszcze nie ma w bazie: powód zamiast błędu bramy (ekran pokazałby ogólne „serwer nie odpowiedział”).
 if(!stored.complete)return {ads:null,asOf:null,pending:notStoredYet(stored)};
 return {ads:aggregateAds(stored.rows,campaignId),asOf:stored.asOf,pending:null};
}

const call=(path:string)=>metaBff(path,undefined,'POST');
/** Pauza albo wznowienie kampanii, zestawu lub reklamy — kliknięcie zalogowanego operatora panelu (pauzę wołają też automaty:
 *  wyłączanie zestawów i ochrona nieudanego startu; nigdy wznowienie). campaignId zestawu pozwala obudzić jego reklamy. */
export async function setStatus(accountId:string,level:Level,id:string,action:'pause'|'activate',campaignId?:string|null){
 await call(`${account(accountId)}/${LEVELS[level]}/${id}/${action}`);
 const woken={adSets:0,ads:0};
 // Kampania z panelu powstaje wstrzymana w całości (domyślnie), więc przy pierwszym wznowieniu budzimy też zestawy
 // i reklamy. Gdy jakiś zestaw już działa, resztę ktoś wstrzymał świadomie — zostaje wstrzymana.
 if(level==='campaign'&&action==='activate'){
  const h=parseHierarchy(await metaBff(`${account(accountId)}/campaigns/${id}/hierarchy`)),live=h.adSets.filter(s=>!HIDDEN.has(s.status));
  if(live.length&&!live.some(s=>s.status==='ACTIVE')){
   for(const s of live)if(s.status==='PAUSED'){await call(`${account(accountId)}/adsets/${s.id}/activate`);woken.adSets++;}
   for(const a of h.ads)if(a.status==='PAUSED'&&(!a.adSetId||live.some(s=>s.id===a.adSetId))){await call(`${account(accountId)}/ads/${a.id}/activate`);woken.ads++;}
  }
  // Pierwsze „Wznów” kampanii z panelu to jej start: ekran kampanii i ścieżka produktu przestają pokazywać „czeka na start”.
  // Meta już przyjęła wznowienie, więc błąd zapisu nie może go zgłosić jako nieudanego.
  await baza().query('UPDATE meta_launches SET started_at=now(),updated_at=now() WHERE meta_campaign_id=$1 AND started_at IS NULL',[id]).catch(e=>console.error('[meta]','started_at',e instanceof Error?e.message:String(e)));
 }
 // „Nowy zestaw” z panelu też powstaje wstrzymany razem z reklamami: wznowienie zestawu budzi jego reklamy, gdy żadna nie działa.
 if(level==='adset'&&action==='activate'&&campaignId){
  const mine=parseHierarchy(await metaBff(`${account(accountId)}/campaigns/${campaignId}/hierarchy`)).ads.filter(a=>a.adSetId===id);
  if(!mine.some(a=>a.status==='ACTIVE'))for(const a of mine)if(a.status==='PAUSED'){await call(`${account(accountId)}/ads/${a.id}/activate`);woken.ads++;}
 }
 console.log('[meta]',JSON.stringify({action,level,id,accountId,woken}));
 return {ok:true,woken};
}
export const MIN_BUDGET=370,MAX_BUDGET=2_000_000;
/** Budżet dzienny w groszach: kampanii (CBO) albo zestawu. Od 3,70 zł (minimum Meta) do 20 000 zł. */
export async function setBudget(accountId:string,level:'campaign'|'adset',id:string,dailyBudget:number){
 if(!Number.isSafeInteger(dailyBudget)||dailyBudget<MIN_BUDGET||dailyBudget>MAX_BUDGET)throw new CommerceError('Budżet dzienny musi wynosić od 3,70 zł do 20 000 zł.',400);
 if(level==='campaign')await metaBff(`${account(accountId)}/campaigns/${id}`,{dailyBudget},'PATCH');
 else await metaBff(`${account(accountId)}/adsets/${id}/budget`,{dailyBudget});
 console.log('[meta]',JSON.stringify({action:'budget',level,id,accountId,dailyBudget}));
 return {ok:true,dailyBudget};
}
