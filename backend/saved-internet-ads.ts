import {nameKey} from '../shared/competitor';
/** Public source materials survive an empty later GetHookd download. Never cross competitor identities. */
export function sameInternetSource(a:any,b:any){
 const identity=(p:any)=>JSON.stringify([p?.evidence?.competitor??p?.evidence?.brand??p?.brand_name??null,p?.landing_page??null]);
 // Potwierdzone konto Instagram (screen albo „Szukaj z AI”) to ta sama marka także po wpisaniu nazwy marki do GetHookd.
 const handle=(p:any)=>p?.evidence?.instagram_source?.handle??null;
 // Ta sama marka zapisana inaczej („https://warmhood.example” poprawione na „Warm Hood”, dopisany sklep albo
 // rozpoznane id GetHookd) przy tym samym produkcie: znalezione materiały zostają. Inna marka — nie.
 const keys=(p:any)=>{const ev=p?.evidence??{},t=ev.competitor??ev.brand??{};
  return new Set([t.name,t.query,t.store_url,ev.competitor_identity?.name,ev.competitor_identity?.store_url,ev.competitor||ev.brand?null:p?.brand_name].map(nameKey).filter(k=>k.length>=3));};
 const sameBrand=()=>{const x=keys(a),y=keys(b);return [...x].some(k=>y.has(k));};
 return identity(a)===identity(b)||!!handle(a)&&handle(a)===handle(b)||(a?.landing_page??null)===(b?.landing_page??null)&&sameBrand();
}
export function mergeSavedInternet(base:any,saved:any){
 if(!saved?.internet?.items?.length)return base;
 const ads=new Map<string,any>((saved.ads??[]).filter((a:any)=>a.source==='internet').map((a:any)=>[String(a.id),a]));
 for(const ad of base?.ads??[])ads.set(String(ad.id),ad);
 return {...base,internet:base?.internet?.items?.length?base.internet:saved.internet,ads:[...ads.values()],count:ads.size};
}
/**
 * „Odbierz pobrane pliki” (nie przy 0 plikach i samych linkach): tylko gdy zakończone szukanie
 * ma wyeksportowany plik (media_file), którego aplikacja jeszcze nie odebrała. Znalezione linki to nie pobrane pliki — ponowny odbiór
 * tego samego raportu nic by nie dał.
 */
export function savedInternetReceivable(saved:any){
 return !!saved?.search_complete&&['partial','interrupted','failed','cancelled'].includes(saved.status)
  &&(saved.result?.internet?.items??[]).some((i:any)=>!i?.media_asset_ids?.length&&i.media_exported!==false&&typeof i?.media_file==='string'&&!!i.media_file);
}
/** Linki z wcześniejszego szukania bez pobranego pliku — punkt startu agenta konkurencji (bez ponownego szukania ich od zera). */
export function savedInternetLinks(ads:any):string[]{
 return [...new Set((ads?.internet?.items??[]).filter((i:any)=>!i?.media_asset_ids?.length&&typeof i?.url==='string').map((i:any)=>String(i.url)))].slice(0,20) as string[];
}
export async function savedInternetSession(db:any,productId:string,product:any){
 const {rows}=await db.query(`SELECT s.*,EXISTS(SELECT 1 FROM app_calls c WHERE c.session_id=s.id AND c.tool='internet_ads_step' AND c.status='complete') AS search_complete
 FROM app_sessions s WHERE s.product_id=$1 AND s.stage='ads' AND s.result->'internet'->'items' IS NOT NULL ORDER BY s.created_at DESC`,[productId]);
 return rows.find((s:any)=>s.result?.internet?.items?.length&&sameInternetSource(s.input?.product,product));
}
