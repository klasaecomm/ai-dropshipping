// Nazwa produktu w kasie i mailach dla sklepów sprzed zmiany i wznowienie budów, które stanęły na jej braku (agent
// zgłaszał report_blocker, bo kasa i mail miały polską roboczą nazwę z panelu, której nie mógł zmienić). Krok workera sprzedaży (commerce-worker.ts, co minutę pod blokadą doradczą).
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {baza} from './db';
import {assetRoot} from './assets';
import {applyProductName,buildContext,commerce,offerBrand} from './store-runtime';
import {storeMarket} from './store-market';
import {chooseProductName,offerProductName} from './store-product-name';
import {bezDlugichMyslnikowWSklepie} from './store-dashes';
import {REVIEW_LIMIT} from './store-review-repeat';
import {CommerceError} from './commerce-stripe';

/** Powód report_blocker o nazwie produktu w kasie/mailu (tekst agenta, np. „kasa Stripe i mail potwierdzenia pokazują polską nazwę
 *  produktu …”). Rozpoznaje wyłącznie budowy zablokowane przed tą zmianą: nowy kontrakt każe poprawić nazwę w paczce. */
const NAME_BLOCK_SQL=`r.error ~* 'nazw[aęy] produktu' AND r.error ~* '(stripe|checkout|kas[aąeiy])'`;
const SETTLE_LIMIT=10;

/**
 * Jednorazowe wznowienie po wdrożeniu nazwy ze sklepu: pełna budowa „blocked” z powodem o nazwie produktu w kasie lub mailu wraca do
 * swojego kroku Opusa — wynik tej poprawki (paczka z commerce.product_name) przechodzi zwykłą drogą: sprawdzenia serwera, nazwa w kasie
 * i mailach, nowy odbiór. Wybrany jest tylko krok budowy lub poprawki bieżącej rewizji, który nie został jeszcze przetworzony (Opus
 * zgłosił blokadę w jego trakcie), i tylko gdy szkic nie ma innej aktywnej budowy (store_build_active_draft). Odbiór, który oblał na
 * nazwie, nie liczy się do limitu (sale_revision+1, jak przy powtórce odbioru z panelu). Znacznik commerce.product_name_retry
 * sprawia, że budowa wraca najwyżej raz — kolejna blokada z tym samym powodem już jej nie wznowi.
 */
export async function retryCheckoutNameBlock(){
 const {rows}=await baza().query(`WITH pick AS (SELECT DISTINCT ON (r.draft_id) r.id,s.kind FROM store_build_runs r
   JOIN LATERAL(SELECT kind,state FROM store_build_steps x WHERE x.build_id=r.id AND x.revision=r.revision ORDER BY x.created_at DESC LIMIT 1) s ON true
   WHERE r.status='blocked' AND r.deleted_at IS NULL AND r.build_mode='full' AND r.sale_stage='sale' AND r.edit_mode IS NULL AND ${NAME_BLOCK_SQL}
    AND NOT (COALESCE(r.commerce,'{}'::jsonb) ? 'product_name_retry') AND s.kind IN ('build','repair') AND s.state<>'processed'
    AND NOT EXISTS(SELECT 1 FROM store_build_runs a WHERE a.draft_id=r.draft_id AND a.id<>r.id AND a.status NOT IN ('ready','blocked','failed'))
   ORDER BY r.draft_id,r.updated_at DESC)
  UPDATE store_build_runs r SET status=CASE WHEN pick.kind='build' THEN 'building' ELSE 'repairing' END,error=NULL,updated_at=now(),
   sale_revision=CASE WHEN r.revision-COALESCE(r.sale_revision,0)>=$1 THEN COALESCE(r.sale_revision,0)+1 ELSE r.sale_revision END,
   commerce=COALESCE(r.commerce,'{}'::jsonb)||jsonb_build_object('product_name_retry',now())
  FROM pick WHERE r.id=pick.id RETURNING r.id,r.revision`,[REVIEW_LIMIT]);
 for(const r of rows)console.info('[store-product-name] wznowienie budowy zablokowanej na nazwie produktu w kasie',r.id,`rewizja ${r.revision}`);
 return rows.map((r:any)=>String(r.id));
}

/**
 * Nazwa ze strony dla wersji sklepu, której nazwy serwer jeszcze nie ustalił: sklepy sprzed zmiany (z roboczą nazwą
 * produktu zamiast nazwy ze strony) i paczka przyjęta przez starszy pod
 * w trakcie wdrożenia. Źródłem jest index.html tej wersji (og:title, <title>); paczka nowej budowy ustala nazwę sama przy przyjęciu
 * (commerce.product_name). Budowa w trakcie taktu (dzierżawa) czeka na kolejny przebieg. Wersja bez poprawnej nazwy zostaje przy
 * dotychczasowej i nie wraca co takt (zapis z hashem); sklep innego rynku dostanie uwagę przy kolejnej paczce.
 */
export async function settleProductNames(limit=SETTLE_LIMIT){
 const {rows}=await baza().query(`SELECT r.id,r.candidate_hash FROM store_build_runs r
  WHERE r.deleted_at IS NULL AND r.build_mode='full' AND r.sale_stage='sale' AND r.edit_mode IS DISTINCT FROM 'visual' AND r.candidate_hash IS NOT NULL AND r.status<>'failed'
   AND r.offer ? 'offer' AND r.offer ? 'commerce' AND (r.offer->'product_name'->>'hash') IS DISTINCT FROM r.candidate_hash
   AND (r.lease_until IS NULL OR r.lease_until<now())
  ORDER BY r.updated_at DESC LIMIT $1`,[limit]);
 const out={named:[] as string[],kept:[] as string[]},errors:string[]=[];
 for(const r of rows){
  try{
   const ctx=await buildContext(r.id),market=storeMarket(ctx.spec),brand=offerBrand(ctx);
   const html=await readFile(path.join(assetRoot(),'store-builds',r.id,r.candidate_hash,'index.html'),'utf8').catch(()=>null);
   const choice=chooseProductName({given:undefined,html,brand,market,working:ctx.spec.product_snapshot?.product?.name??null});
   let problem='problem' in choice?choice.problem:null;
   if('name' in choice){
    // Odmowa commerce (np. sklep bez oferty w tej bazie) nie wraca co takt; chwilowy błąd Stripe — tak (kolejny przebieg).
    try{await applyProductName(r.id,choice,r.candidate_hash,brand);out.named.push(r.id);continue;}
    catch(e){if(!(e instanceof CommerceError))throw e;problem=`Commerce odrzuciło nazwę „${choice.name}”: ${e.message}`;}
   }
   // Dotychczasowa nazwa zostaje (wcześniejsza paczka albo robocza z panelu); zapis wersji zamyka sprawdzanie tej wersji.
   await baza().query(`UPDATE store_build_runs SET offer=jsonb_set(offer,'{product_name}',COALESCE(offer->'product_name','{}'::jsonb)||jsonb_build_object('hash',$2::text,'checked_at',now(),'problem',$3::text)) WHERE id=$1`,
    [r.id,r.candidate_hash,String(problem).slice(0,1000)]);
   out.kept.push(r.id);
  }catch(e){errors.push(`${r.id}: ${e instanceof Error?e.message:String(e)}`);}
 }
 // Błąd jednej budowy nie zatrzymuje pozostałych; krok zgłasza go po przebiegu (commerce_worker_steps → „Wymaga uwagi”).
 if(errors.length)throw new Error('Nazwa produktu w kasie: '+errors.join(' · '));
 return out;
}

/**
 * Nazwy w kasie Stripe bez długich myślników: oferty zapisane przed zmianą miały linię „marka — nazwa” (offerLineName)
 * i nazwy ze stron z „–”. Oferta z „—” albo „–” w nazwie dostaje zwykły „-” w commerce (produkty Stripe testowy i live) i w zapisie budowy.
 * Odmowa commerce zostawia znacznik dashes_problem, żeby nie wracać co takt; chwilowy błąd Stripe — kolejny przebieg.
 */
export async function cleanDashedOfferNames(limit=SETTLE_LIMIT){
 const {rows}=await baza().query(`SELECT r.id,r.offer FROM store_build_runs r
  WHERE r.deleted_at IS NULL AND jsonb_typeof(r.offer->'offer')='object' AND jsonb_typeof(r.offer->'commerce')='object' AND NOT (r.offer ? 'dashes_problem')
   AND (r.offer->'offer'->>'name' ~ '[—–]' OR r.offer->'offer'->>'product_name' ~ '[—–]' OR r.offer->'product_name'->>'name' ~ '[—–]')
   AND (r.lease_until IS NULL OR r.lease_until<now())
  ORDER BY r.updated_at DESC LIMIT $1`,[limit]);
 const cleaned:string[]=[],errors:string[]=[];
 for(const r of rows){
  try{
   const offer=r.offer.offer,name=bezDlugichMyslnikowWSklepie(String(offer.name??'')).slice(0,200);
   const own=offerProductName(offer,offerBrand(await buildContext(r.id)))??offer.name;
   const product=bezDlugichMyslnikowWSklepie(String(own??'')).slice(0,200);
   try{await commerce({action:'name',build_id:r.id,name,product_name:product});}
   catch(e){if(!(e instanceof CommerceError))throw e;
    await baza().query(`UPDATE store_build_runs SET offer=offer||jsonb_build_object('dashes_problem',$2::text) WHERE id=$1`,[r.id,e.message.slice(0,500)]);continue;}
   await baza().query(`UPDATE store_build_runs SET offer=jsonb_set(jsonb_set(offer,'{offer,name}',to_jsonb($2::text)),'{offer,product_name}',to_jsonb($3::text))
     ||CASE WHEN jsonb_typeof(offer->'product_name')='object' THEN jsonb_build_object('product_name',(offer->'product_name')||jsonb_build_object('name',$3::text)) ELSE '{}'::jsonb END
    WHERE id=$1`,[r.id,name,product]);
   cleaned.push(r.id);
  }catch(e){errors.push(`${r.id}: ${e instanceof Error?e.message:String(e)}`);}
 }
 if(errors.length)throw new Error('Myślniki w nazwie kasy: '+errors.join(' · '));
 return cleaned;
}

export async function storeProductNameTick(){
 const resumed=await retryCheckoutNameBlock();
 const settled=await settleProductNames();
 const dashes=await cleanDashedOfferNames();
 return {resumed,...settled,dashes};
}
