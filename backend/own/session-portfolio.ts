import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {baza} from '../db';
import {KnownToolError} from '../types';
import {stageAssetUrl} from '../stage-mcp';
import {docs,type OwnDeps} from './chain';
import {Portfolio,LegacyPortfolio,PortfolioOptions,LockedCopy,digest,validatePortfolio,validateCopy,type PortfolioPlan,type CopyContract,type ExecutionContract} from './portfolio';
import {customerCopyFlow,validateMarketingCopy} from './customer-copy';
import {sessionMarketId} from '../markets';

export const portfolioFlow=(plan:any)=>[3,4].includes(plan?.version)&&plan.kind==='creatives';
export async function journal<T=any>(s:any,tool:string,fingerprint='current'):Promise<T|null>{
  return (await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool=$2 AND fingerprint=$3 AND status='complete'",[s.id,tool,fingerprint])).rows[0]?.result??null;
}
export async function writeJournal(s:any,tool:string,result:any,fingerprint='current'){
  await baza().query(`INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,result,finished_at) VALUES($1,$2,$3,'{}',false,'complete',$4,now())
    ON CONFLICT(session_id,tool,fingerprint) DO UPDATE SET result=EXCLUDED.result,finished_at=now()`,[s.id,tool,fingerprint,result]);
}
export async function portfolioState(s:any){
  const plan=await journal<{hash:string;plan:PortfolioPlan}>(s,'own_portfolio');
  const copies=(await baza().query("SELECT fingerprint AS key,result FROM app_calls WHERE session_id=$1 AND tool='own_locked_copy' AND status='complete'",[s.id])).rows;
  const renders=(await baza().query("SELECT result FROM app_calls WHERE session_id=$1 AND tool='own_render_contract' AND status='complete' ORDER BY finished_at",[s.id])).rows;
  return {portfolio:plan,copies:copies.map(r=>({key:r.key,...r.result})),renders:renders.map(r=>r.result),review:await journal(s,'own_portfolio_review')};
}
export async function recordPortfolio(s:any,d:OwnDeps,plan:any,args:any){
  if(!portfolioFlow(plan))throw new KnownToolError('Plan portfolio dotyczy nowych zleceń reklam.');
  const p=(plan.version===4?Portfolio:LegacyPortfolio).parse(args);const material=await docs(s,d);const screens=await d.store.researchScreens(s.product_id);
  const sources:Record<string,string>={report:material.report,avatar:material.avatar,offer:material.offer,beliefs:material.beliefs,key_facts:JSON.stringify(material.facts),sku:JSON.stringify(s.input.previous?.supplier?.selected_product??{})};
  for(const screen of screens)sources[`screen:${screen.id}`]=JSON.stringify(screen.scan??{});
  validatePortfolio(p,plan.slots.map((x:any)=>x.key),PortfolioOptions.parse(s.input.options?.own?.portfolio??{}),sources,plan.version===4);
  if(customerCopyFlow(s)&&p.arguments.some(a=>!a.sources.some(source=>source.source!=='sku')))throw new KnownToolError('Argument zakupu wymaga także cytatu z researchu lub materiału klienta. Sam parametr SKU nie jest źródłem problemu odbiorcy.');
  if(plan.version===4&&p.slots.some(x=>!x.physical_use))throw new KnownToolError('Każda pozycja wymaga physical_use:{in_use,setup,checks} z konkretnymi punktami użycia tego SKU.');
  if(plan.edit?.scope==='graphic'){
    if(p.slots.some(x=>x.copy_reuse_from!==`creative:${plan.edit.creative_id}`))throw new KnownToolError('Zmiana grafiki zachowuje copy: każda pozycja musi wskazać copy_reuse_from=creative:ID kreacji wyjściowej.');
  }
  if(plan.edit?.scope==='copy'&&plan.edit.execution){
    const {physical_use:_,...direction}=p.slots[0];const {physical_use:__,...original}=plan.edit.execution;
    const a={...direction,key:'',argument_id:'',copy_reuse_from:null};const b={...original,key:'',argument_id:'',copy_reuse_from:null};
    if(digest(a)!==digest(b))throw new KnownToolError('Poprawka tekstu zachowuje zaakceptowany kontrakt graficzny.');
  }
  const hash=digest(p);await writeJournal(s,'own_portfolio',{hash,plan:p});await writeJournal(s,'own_portfolio_history',{hash,plan:p},hash);
  return {saved:true,hash,next:'Zredaguj i zapisz lock_copy każdej pozycji. Render jest zablokowany do tego kroku.'};
}
export async function lockedSlot(s:any,key:string){
  const p=await journal<{hash:string;plan:PortfolioPlan}>(s,'own_portfolio');
  const slot=p?.plan.slots.find(x=>x.key===key);if(!p||!slot)throw new KnownToolError('Najpierw record_portfolio z planem WSZYSTKICH pozycji.');
  const copy=await journal<{hash:string;portfolio_hash:string;copy:CopyContract}>(s,'own_locked_copy',key);
  if(!copy||copy.portfolio_hash!==p.hash)throw new KnownToolError(`${key}: najpierw lock_copy dla aktualnego planu.`);
  return {portfolio:p,slot,copy};
}
const core=(c:any)=>({angle:c.angle,slogan:c.slogan,copy_pl:c.copy_pl,visible_text:c.visible_text});
export async function lockCopy(s:any,d:OwnDeps,plan:any,args:any){
  if(!portfolioFlow(plan))throw new KnownToolError('Zamknięte copy dotyczy nowych zleceń reklam.');
  const c=LockedCopy.parse(args);const p=await journal<{hash:string;plan:PortfolioPlan}>(s,'own_portfolio');const slot=p?.plan.slots.find(x=>x.key===c.key);
  if(!p||!slot)throw new KnownToolError('Najpierw zapisz pełny record_portfolio.');
  validateCopy(c,slot,plan.version===4);
  if(customerCopyFlow(s))validateMarketingCopy(c,slot,p.plan);
  let reused:any=null;
  if(slot.copy_reuse_from?.startsWith('creative:')){
    const source=await d.store.creative(slot.copy_reuse_from.slice(9),s.product_id);reused=source&&await d.store.concept(source.concept_id,s.product_id);
    const correctingLockedCopy=plan.edit?.creative_id===source?.id&&plan.edit?.scope==='graphic'&&reused?.editorial?.approved===true&&reused?.editorial?.portfolio?.copy_review?.relevant===true&&reused?.editorial?.portfolio?.copy_review?.natural===true&&reused?.editorial?.portfolio?.copy_review?.grounded===true;
    if(!source||!reused||(source.review?.ready!==true&&!correctingLockedCopy))throw new KnownToolError('Źródłem copy musi być zaakceptowana kreacja lub zredagowane, zamknięte copy tej kreacji przy poprawce jej grafiki.');
  }else if(slot.copy_reuse_from){reused=(await lockedSlot(s,slot.copy_reuse_from)).copy.copy;}
  if(reused&&digest(core(reused))!==digest(core(c)))throw new KnownToolError('Celowy wariant graficzny musi zachować dosłownie slogan, copy_pl i visible_text źródła.');
  if(plan.edit?.scope==='copy'&&c.image_prompt!==plan.edit.image_prompt)throw new KnownToolError('Poprawka copy zachowuje image_prompt zaakceptowanej sceny. Nowe napisy wynikają z visible_text.');
  if(!reused&&slot.copy_form!=='post'){
    const all=await d.store.concepts(s.product_id,sessionMarketId(s));const same=all.find(x=>x.slogan.toLocaleLowerCase('pl-PL')===c.slogan.toLocaleLowerCase('pl-PL'));
    if(same&&!plan.edit)throw new KnownToolError('Przypadkowo powtórzony nagłówek. Ustaw jawnie copy_reuse_from dla celowego wariantu albo napisz nowy hak.');
    const state=await portfolioState(s);const dupe=state.copies.find(x=>x.key!==c.key&&x.portfolio_hash===p.hash&&x.copy.slogan===c.slogan);
    if(dupe)throw new KnownToolError(`Copy powtarza ${dupe.key}. Jawnie zaplanuj wariant copy_reuse_from, nie przypadkowy duplikat.`);
  }
  const hash=digest({portfolio_hash:p.hash,slot,copy:c});const record={hash,portfolio_hash:p.hash,copy:c};
  await writeJournal(s,'own_locked_copy',record,c.key);await writeJournal(s,'own_copy_history',record,hash);
  return {locked:true,key:c.key,hash,next:'render_creative {key}, następnie obejrzyj wynik i record_review.'};
}
export const DIMENSIONS=['composition','text_placement','product_scale','negative_space','camera','lighting'] as const;
export const PortfolioReview=z.object({images:z.array(z.object({key:z.string(),asset_id:z.string().uuid()})).min(1).max(30),diverse:z.boolean(),
  observations:z.array(z.object({key:z.string(),what:z.string().trim().min(20).max(1000)})).min(1).max(30),
  comparisons:z.array(z.object({a:z.string(),b:z.string(),differences:z.array(z.enum(DIMENSIONS)).max(6),reason:z.string().trim().min(20).max(1000)})).max(60),
  issues:z.array(z.string().trim().min(1).max(1000)).max(30),copy_effective:z.boolean().optional(),marketing_issues:z.array(z.object({key:z.string(),what:z.string().trim().min(12).max(1000)})).max(30).optional()});
export function validatePortfolioReview(a:z.infer<typeof PortfolioReview>,keys:string[],flexible=false){
  if(a.images.length!==keys.length||new Set(a.images.map(x=>x.key)).size!==keys.length||keys.some(k=>!a.images.some(x=>x.key===k)))throw new KnownToolError('Oceń dokładnie wszystkie aktualne pozycje serii, każdą raz.');
  if(keys.some(k=>!a.observations.some(x=>x.key===k)))throw new KnownToolError('Zapisz konkretną obserwację wyglądu dla każdej pozycji.');
  if(a.diverse&&new Set(a.images.map(x=>x.asset_id)).size!==a.images.length)throw new KnownToolError('Seria powtarza ten sam obraz. To nie jest różnorodność graficzna.');
  for(const c of a.comparisons){
    if(c.a===c.b||!keys.includes(c.a)||!keys.includes(c.b))throw new KnownToolError('Porównuj dwie różne pozycje bieżącej serii.');
    if(a.diverse&&!flexible&&new Set(c.differences).size<3)throw new KnownToolError('Podobna para różni się w mniej niż 3 wymiarach: popraw grafikę albo zapisz diverse=false.');
    if(a.diverse&&flexible&&!c.differences.length)throw new KnownToolError('Wskaż widoczną różnicę tej pary albo zapisz diverse=false.');
  }
  if(keys.length>1&&keys.some(k=>!a.comparisons.some(x=>x.a===k||x.b===k)))throw new KnownToolError('Porównaj każdą pozycję z najpodobniejszą w serii, nie tylko wybrane pary.');
}
export async function renderBinding(s:any,key:string,assetId:string){
  const current=await lockedSlot(s,key);
  const bound=(await portfolioState(s)).renders.find(r=>r.asset_id===assetId&&r.key===key&&r.copy_hash===current.copy.hash);
  if(!bound)throw new KnownToolError('Obraz nie odpowiada aktualnemu zamkniętemu copy i wykonaniu tej pozycji. Narysuj i oceń aktualną wersję.');
  return {...current,bound};
}
export async function recordPortfolioReview(s:any,plan:any,args:any){
  if(!portfolioFlow(plan))throw new KnownToolError('Kontrola serii dotyczy nowych zleceń reklam.');
  const a=PortfolioReview.parse(args);const keys=plan.slots.filter((x:any)=>x.render).map((x:any)=>x.key);validatePortfolioReview(a,keys,plan.version===4);
  if(customerCopyFlow(s)&&(a.copy_effective===undefined||!a.marketing_issues))throw new KnownToolError('Przeczytaj też teksty całej serii: podaj copy_effective i marketing_issues. Sama różnorodność grafik nie potwierdza jakości treści.');
  if(a.marketing_issues?.some(i=>!keys.includes(i.key)))throw new KnownToolError('Uwagi marketingowe muszą dotyczyć pozycji tej serii.');
  const hashes:Record<string,string>={};
  for(const image of a.images){
    const b=await renderBinding(s,image.key,image.asset_id);hashes[image.key]=b.copy.hash;
    const row=(await baza().query("SELECT arguments,result FROM app_calls WHERE session_id=$1 AND tool='inspect_media' AND arguments->>'reviewer'='agent' AND arguments->'target_asset_ids' @> jsonb_build_array($2::text) ORDER BY created_at DESC LIMIT 1",[s.id,image.asset_id])).rows[0];
    if(!row||row.result?.result?.publication_ready!==true||digest(row.arguments.visible_text??[])!==digest(b.copy.copy.visible_text))throw new KnownToolError(`${image.key}: najpierw zaliczona record_review dokładnie tego obrazu i napisów.`);
  }
  const ready=a.diverse&&!a.issues.length&&(!customerCopyFlow(s)||a.copy_effective===true&&!a.marketing_issues?.length);const r={...a,hashes,ready};await writeJournal(s,'own_portfolio_review',r);await writeJournal(s,'own_portfolio_review_history',r,randomUUID());
  return {ready,issues:a.issues,...(customerCopyFlow(s)?{copy_effective:a.copy_effective,marketing_issues:a.marketing_issues}:{}),next:ready?'finish z tym dokładnym kompletem obrazów.':customerCopyFlow(s)&&(!a.copy_effective||a.marketing_issues?.length)?'Popraw wskazane słabe copy przez lock_copy, narysuj zmienione pozycje, oceń je i ponownie cały zestaw. Dobre pozycje zachowaj.':'Popraw podobne obrazy, oceń je i ponownie obejrzyj całą serię obok siebie.'};
}
export async function getPortfolio(s:any,plan:any){
  const state=await portfolioState(s);
  return {...state,positions:plan.slots.map((x:any)=>{const c=state.copies.find(c=>c.key===x.key);const renders=state.renders.filter(r=>r.key===x.key&&r.copy_hash===c?.hash);
    return {key:x.key,copy:c?.copy??null,execution:state.portfolio?.plan.slots.find(slot=>slot.key===x.key),images:renders.map(r=>({...r,url:stageAssetUrl(s.id,r.asset_id)}))};}),
    next:'Pobierz aktualne oryginały, obejrzyj wszystkie obok siebie oraz każdy w rozmiarze telefonu. record_portfolio_review wiąże ocenę z dokładnymi asset_id i wersjami tekstów.'};
}
export async function assertPortfolioReady(s:any,plan:any,items:any[]){
  const check=await journal(s,'own_portfolio_review');
  if(!check?.ready)throw new KnownToolError('Brak zaliczonej oceny całej serii obok siebie (get_portfolio → record_portfolio_review).');
  for(const slot of plan.slots.filter((x:any)=>x.render)){
    const item=items.find(x=>x?.key===slot.key);const reviewed=check.images.find((x:any)=>x.key===slot.key);const current=await lockedSlot(s,slot.key);
    if(!item?.asset_id||reviewed?.asset_id!==item.asset_id||check.hashes[slot.key]!==current.copy.hash)throw new KnownToolError(`${slot.key}: ocena serii dotyczy innych obrazów/tekstów. Oceń aktualny komplet.`);
    await renderBinding(s,slot.key,item.asset_id);
  }
}
export function editScope(job:any){
  if(job.job==='variations')return job.mode==='inna_grafika'?'graphic':job.mode==='inny_angle'?'angle':'all';
  if(job.scope)return job.scope;
  if(/tekst|napis|hasł|hook|copy/i.test(job.text??'')&&!/grafik|kadr|tło|tla|układ|scen/i.test(job.text??''))return 'copy';
  if(/grafik|kadr|tło|tla|układ|scen/i.test(job.text??'')&&!/tekst|napis|hasł|hook|copy/i.test(job.text??''))return 'graphic';
  return 'all';
}
