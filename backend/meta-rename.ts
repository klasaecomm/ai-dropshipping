import {baza} from './db';
import {metaBff} from './commerce-meta';
import {parseHierarchy} from './meta-ads';
import {LEGACY_MARKET_ID,marketProfile} from './markets';
import {marketTag,ourBrand,storeOf} from './meta-launch';
import {adName,adSetMedia,adSetName,campaignName,creativeDna,uniqueNames} from './meta-naming';
import {classifyFailure} from '../shared/failure-reason';
// Przepisanie nazw istniejących kampanii aplikacji na konwencję DNA kreacji (meta-naming.ts, docs/kampanie-nazewnictwo.md).
// Uruchamia człowiek narzędziem tools/rename-campaigns.ts: bez --apply tylko podgląd (same odczyty), z --apply zmiana nazw w Meta przez
// BFF: kampania PATCH /bff/meta/accounts/{id}/campaigns/{id} {name}, reklama PATCH …/ads/{id} {name} (exchange: MetaCampaignManagement
// Controller, pole name). Zestawów BFF nie przepisuje (nie ma PATCH …/adsets/{id}, tylko …/budget z samym budżetem) — zostają ze starą
// nazwą i są wypisane jako „unsupported”. Idempotentne: nazwa równa docelowej jest pomijana. Między zapisami odstęp (gapMs, domyślnie
// 2 s) pod limity Meta, a pierwszy błąd limitu zatrzymuje przebieg (reszta „pending”, kolejne uruchomienie dokończy). Po każdej
// zmianie zlecenie w bazie dostaje nową nazwę (meta_launches.payload, meta_adset_appends.payload), żeby uzgadnianie startu
// i „Uruchom kampanię” dalej rozpoznawały obiekty po nazwach.
type Row=Record<string,any>;
export type RenameItem={id:string;from:string;to:string;status:'same'|'planned'|'renamed'|'error'|'pending'|'unknown'|'unsupported';error?:string};
export type RenamePlan={launchId:string;productId:string;accountId:string;campaignId:string;campaign:RenameItem;adSets:RenameItem[];ads:RenameItem[]};
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const day=(v:unknown)=>new Date(String(v)).toLocaleDateString('sv-SE',{timeZone:'Europe/Warsaw'});
const stampOf=(v:unknown)=>new Date(String(v)).toLocaleString('sv-SE',{timeZone:'Europe/Warsaw'}).slice(0,16).replace(':','');

/** Plan nazw jednej kampanii (same odczyty: baza, kampania i hierarchia z exchange'u). */
async function planFor(l:Row,appends:Row[]):Promise<RenamePlan>{
 const market=marketProfile(l.market_id??LEGACY_MARKET_ID)!,tag=marketTag(market);
 const store=await storeOf(l.product_id,market.id),brand=(await ourBrand(l.product_id,store?.brand))??String(l.payload?.name??'').split(/ — |_/)[0];
 const base=`/bff/meta/accounts/${l.account_id}/campaigns/${l.meta_campaign_id}`;
 const [campaign,h]=await Promise.all([metaBff(base),metaBff(`${base}/hierarchy`).then(parseHierarchy)]);
 // Nazwa reklamy w Meta → plik kreacji: zlecenie startu (reklama → kreacja → assetId) i dodane zestawy (libraryCreativeId).
 const assetOf=new Map<string,string>(),setOf=new Map<string,Row>();
 const creatives=new Map((Array.isArray(l.payload?.creatives)?l.payload.creatives:[]).map((c:Row)=>[String(c.name),c]));
 for(const a of Array.isArray(l.payload?.ads)?l.payload.ads:[]){const c=creatives.get(String(a.creativeName??a.name)) as Row|undefined;if(c?.assetId)assetOf.set(String(a.name),String(c.assetId));}
 for(const ap of appends){setOf.set(String(ap.name),ap);for(const a of Array.isArray(ap.payload?.ads)?ap.payload.ads:[])if(a?.creative?.libraryCreativeId)assetOf.set(String(a.name),String(a.creative.libraryCreativeId));}
 const dna=await creativeDna(l.product_id,[...assetOf.values()]);
 const known=h.ads.filter(a=>assetOf.has(a.name)&&dna.has(assetOf.get(a.name)!));
 const targets=uniqueNames(known.map(a=>adName({brand,tag,dna:dna.get(assetOf.get(a.name)!)!})),h.ads.filter(a=>!known.includes(a)).map(a=>a.name));
 const to=new Map(known.map((a,i)=>[a.id,targets[i]]));
 const item=(id:string,from:string,target:string|undefined):RenameItem=>target?{id,from,to:target,status:from===target?'same':'planned'}:{id,from,to:from,status:'unknown'};
 const setTarget=(name:string)=>{const ap=setOf.get(name);if(ap){const kinds=new Set((ap.payload?.ads??[]).map((a:Row)=>a?.creative?.format));
   return adSetName({brand,tag,media:kinds.size>1?'mixed':kinds.has('SINGLE_VIDEO')?'video':'image',stamp:stampOf(ap.created_at)});}
  const m=adSetMedia(name);return m?adSetName({brand,tag,media:m}):undefined;};
 return {launchId:l.id,productId:l.product_id,accountId:l.account_id,campaignId:l.meta_campaign_id,
  campaign:item(l.meta_campaign_id,String(campaign?.name??l.payload?.name??''),campaignName({brand,tag,day:day(l.created_at)})),
  adSets:h.adSets.map(s=>{const t=setTarget(s.name);return t&&t!==s.name?{id:s.id,from:s.name,to:t,status:'unsupported' as const}:item(s.id,s.name,t);}),
  ads:h.ads.map(a=>item(a.id,a.name,to.get(a.id)))};
}
/** Nowa nazwa w zleceniach w bazie (kampania albo reklama), żeby obiekty dalej dało się rozpoznać po nazwie. */
async function remember(l:Row,kind:'campaign'|'ad',from:string,to:string){
 if(kind==='campaign'){await baza().query(`UPDATE meta_launches SET payload=jsonb_set(payload,'{name}',to_jsonb($2::text)),updated_at=now() WHERE id=$1`,[l.id,to]);return;}
 const swap=(v:unknown)=>v===from?to:v;
 const p=(await baza().query('SELECT payload FROM meta_launches WHERE id=$1',[l.id])).rows[0]?.payload;
 if(p){const next={...p,ads:(p.ads??[]).map((a:Row)=>({...a,name:swap(a.name),creativeName:swap(a.creativeName)})),creatives:(p.creatives??[]).map((c:Row)=>({...c,name:swap(c.name)}))};
  await baza().query('UPDATE meta_launches SET payload=$2,updated_at=now() WHERE id=$1',[l.id,next]);}
 for(const ap of (await baza().query('SELECT id,payload FROM meta_adset_appends WHERE meta_campaign_id=$1',[l.meta_campaign_id])).rows)
  if((ap.payload?.ads??[]).some((a:Row)=>a.name===from))await baza().query('UPDATE meta_adset_appends SET payload=$2,updated_at=now() WHERE id=$1',
   [ap.id,{...ap.payload,ads:ap.payload.ads.map((a:Row)=>a.name===from?{...a,name:to,creative:{...a.creative,name:to}}:a)}]);
}
/** Podgląd albo zastosowanie nazw dla kampanii z panelu (wszystkich albo jednego startu). */
export async function renameCampaigns(o:{apply?:boolean;launchId?:string;gapMs?:number}={}){
 const gap=Number.isFinite(o.gapMs)&&o.gapMs!>=0?o.gapMs!:2000;
 const launches=(await baza().query(`SELECT DISTINCT ON(meta_campaign_id) * FROM meta_launches WHERE meta_campaign_id IS NOT NULL AND status IN ('completed','failed')
  AND ($1::uuid IS NULL OR id=$1) ORDER BY meta_campaign_id,created_at`,[o.launchId??null])).rows;
 const out={apply:!!o.apply,campaigns:[] as RenamePlan[],renamed:0,errors:0,stopped:null as string|null};
 for(const l of launches){
  const appends=(await baza().query("SELECT name,payload,created_at FROM meta_adset_appends WHERE meta_campaign_id=$1 AND meta_adset_id IS NOT NULL",[l.meta_campaign_id])).rows;
  let plan:RenamePlan;
  try{plan=await planFor(l,appends);}catch(e){out.errors++;out.campaigns.push({launchId:l.id,productId:l.product_id,accountId:l.account_id,campaignId:l.meta_campaign_id,
   campaign:{id:l.meta_campaign_id,from:String(l.payload?.name??''),to:'',status:'error',error:e instanceof Error?e.message:String(e)},adSets:[],ads:[]});continue;}
  out.campaigns.push(plan);
  if(!o.apply)continue;
  const writes:[RenameItem,'campaign'|'ad'][]=[[plan.campaign,'campaign'],...plan.ads.map(a=>[a,'ad'] as [RenameItem,'ad'])];
  for(const [it,kind] of writes){
   if(it.status!=='planned')continue;
   if(out.stopped){it.status='pending';continue;}
   try{
    await metaBff(`/bff/meta/accounts/${l.account_id}/${kind==='campaign'?'campaigns':'ads'}/${it.id}`,{name:it.to},'PATCH');
    it.status='renamed';out.renamed++;
    await remember(l,kind,it.from,it.to);
   }catch(e){
    it.status='error';it.error=e instanceof Error?e.message:String(e);out.errors++;
    // Limit Meta: dalsze zapisy tylko pogłębiają blokadę konta — przerwij, następne uruchomienie dokończy (idempotentnie).
    const f=classifyFailure(it.error);if(f.kind==='renewable')out.stopped=`${f.title}${f.detail?` (${f.detail})`:''}`;
   }
   if(gap)await sleep(gap);
  }
 }
 console.log('[meta-rename]',JSON.stringify({apply:out.apply,campaigns:out.campaigns.length,renamed:out.renamed,errors:out.errors,stopped:out.stopped}));
 return out;
}
