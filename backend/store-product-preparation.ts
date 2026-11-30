import {createHash} from 'node:crypto';
import {baza} from './db';
import {validateResult,brandApproved} from './workflow';

// Multimedia naszej marki nie są już etapem panelu: kreator sklepu sam generuje to, czego potrzebuje szablon.
const required=['ads','store','supplier','research','brand'];
// Reklamy konkurencji nie blokują sklepu: kreator
// dostaje ich media tylko jako opcjonalną inspirację kadrów. Zostają w odcisku (identity) — gotowe reklamy dają ten sam
// odcisk co wcześniej, więc istniejące sklepy nie dostają „produkt się zmienił”.
const gating=required.filter(stage=>stage!=='ads');
const labels:Record<string,string>={ads:'reklamy konkurencji',store:'sklep konkurencji',supplier:'AliExpress',research:'research',brand:'marka i logo'};

/** The product workspace, rather than the store agent, owns these prerequisites. */
export async function preparedStoreProduct(productId:string){
 const sessions=(await baza().query('SELECT * FROM app_sessions WHERE product_id=$1 AND stage=ANY($2) ORDER BY stage,created_at DESC,id DESC',[productId,required])).rows;
 // Research robimy raz na produkt: późniejsza przerwana próba nie unieważnia gotowego researchu.
 const byStage:Record<string,any>={};
 // Dostawca: ostatni gotowy wybór (najnowsze szukanie bez wyboru, np. same linki bez wysyłki do kraju, nie kasuje dotychczasowej
 // oferty). Ten sam wybór co
 // selectedOffer i kontekst budowy sklepu.
 const ready=(s:any)=>s?.status==='completed'&&s?.result?.selected_product?.ready===true;
 for(const s of sessions)if(!byStage[s.stage]||s.stage==='research'&&byStage.research.status!=='completed'&&s.status==='completed'||s.stage==='supplier'&&!ready(byStage.supplier)&&ready(s))byStage[s.stage]=s;
 const missing=gating.filter(key=>byStage[key]?.status!=='completed'||!byStage[key]?.result||byStage[key].result.missing_requirements?.length).map(key=>{
  if(key!=='store'||!byStage.store?.result)return labels[key];
  const r=byStage.store.result;
  const detail=r.source_mode==='download_v1'&&(!r.rendered_preview_asset_id||r.render_error)?'brak gotowego podglądu strony':'nieukończone pobieranie materiałów';
  return `sklep konkurencji: ${detail}. W zakładce „Konkurencja → Sklep” sprawdź zapisane materiały lub wznów pobieranie`;
 });
 const brand=byStage.brand,supplier=byStage.supplier;
 if(brand?.result&&!brandApproved(brand.result))missing.push('zatwierdzenie marki');
 if(supplier?.result?.selected_product?.ready!==true)missing.push('pełne dane faktycznego SKU AliExpress');
 if(!missing.length)for(const key of ['research','brand']){
  try{const checked=await validateResult(byStage[key],structuredClone(byStage[key].result));if(checked.status!=='completed')missing.push(...(Array.isArray(checked.result.missing_requirements)?checked.result.missing_requirements:[]).map((m:any)=>`${labels[key]}: ${String(m)}`),`${labels[key]}: niekompletny wynik`);}
  catch{missing.push(`${labels[key]}: nie można zweryfikować zapisanych plików`);}
 }
 if(missing.length)return {ready:false,missing:[...new Set(missing)],product:null};
 const assets=(await baza().query('SELECT id,name,mime_type,kind,metadata,sha256 FROM app_assets WHERE product_id=$1 ORDER BY id',[productId])).rows;
 const generatedIds=new Set([brand.result.logo_mark_asset_id,brand.result.logo_asset_id]);
 const generated=assets.filter(a=>generatedIds.has(a.id));
 // Odrzucone linki operatorki (link_checks, workflow.ts keepSupplierForOperatorLink) nie zmieniają produktu — bez nich w odcisku sklep
 // w budowie nie wraca do poprawki po wklejeniu złego linku. Dawny operator_check kopii dostawcy z pierwszej wersji zostaje w odcisku
 // jak dotąd i nikt go już nie nadpisuje, więc ani wdrożenie, ani kolejny zły link nie zmieniają odcisku trwającej budowy.
 const forIdentity=(stage:string,result:any)=>stage==='supplier'&&result&&typeof result==='object'&&'link_checks' in result?(({link_checks:_,...rest})=>rest)(result):result;
 const identity={product_id:productId,sessions:required.map(stage=>({stage,id:byStage[stage]?.id??null,result:forIdentity(stage,byStage[stage]?.result??null)})),assets:generated.map(a=>({id:a.id,sha256:a.sha256}))};
 return {ready:true,missing:[],product:{product_id:productId,sessions:identity.sessions.filter(s=>['research','brand'].includes(s.stage)),fingerprint:createHash('sha256').update(JSON.stringify(identity)).digest('hex'),brand:brand.result,research:byStage.research.result,assets:generated.map(({sha256,...a})=>a)}};
}
