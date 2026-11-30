import {ensureVersionDir} from './store-object-files';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import {baza} from './db';
import {assetRoot} from './assets';
import {buildContext,validCapability,commerce,operatorNotes,catalogFulfillment} from './store-runtime';
import {generateStoreImage,STORE_IMAGE_ESTIMATE_USD} from './store-images';
const STORE_IMAGE_TOOL='panel.generate_product_image';
import {KnownToolError} from './types';
import {saveWorkingPreview,workingPreviewOpen} from './store-working-preview';
import {notesDelivered} from './store-edits';
import {inboxTick} from './store-inbox';
import {bundleFiles,translationSourceDir,STORE_TRANSLATION_IMAGE_LIMIT} from './store-translation';
const auth=z.object({build_id:z.string().uuid(),capability:z.string().min(32)});
const stable=(value:any):string=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const tools=[
 {name:'get_context',description:'Get immutable product/brand/reference snapshot, signed input URLs, build state and execution contract.',schema:auth},
 {name:'configure_commerce',description:'Prepare idempotent source-product/store mapping in existing Dropshipping commerce.',schema:auth},
 // Cenę liczy serwer: narzędzie tylko odczytuje ofertę; pole offer istnieje wyłącznie po to, by
 // odrzucić cenę agenta jasnym komunikatem zamiast ogólnego błędu walidacji.
 {name:'configure_offer',description:'READ-ONLY. Returns the server-authoritative offer: price = AliExpress price × 3 + AliExpress shipping in PLN rounded up to x,99, approved by the operator, regular price for the −20% promotion, free shipping (0 PLN). The agent never sets or changes the price; any offer/unit_amount argument is rejected. The storefront reads prices at runtime from GET ./offer.',schema:auth.extend({offer:z.unknown().optional()})},
 {name:'configure_fulfillment',description:'Configure and verify an AliExpress source for this mapped product and automatic live fulfillment. Pins the page SKU (and each colour SKU) to its supplier source, so checkout orders use FORCE_SOURCE with that source; the server repeats this before every sale review. Optional original brand is applied to checkout and transactional emails; test orders stay manual.',schema:auth.extend({mapping:z.object({aliExpressProductId:z.string().regex(/^[0-9]+$/),aliExpressSkuId:z.string().min(1)}).optional(),brand:z.object({name:z.string().min(1).max(200),logo_url:z.string().url().optional(),palette:z.record(z.unknown()).optional()}).optional()})},
 {name:'commerce_status',description:'Read this build\'s sandbox orders and facts: per order webhook (outcome accepted|rejected|failed|dead_letter|pending|ignored|not_received, the Stripe event, livemode, processing and deliveries), source_preference, source_id and source_sku_id (SKU pinned to that source), quantity and items (shared-cart lines: variant_sku_id, variant_name, quantity, source_id, source_preference, source_sku_id per colour), fulfillment_sources (SKU → source pins), email deliveries, inbox_receipts and integration readiness.',schema:auth},
 {name:'reserve_operation',description:'Persist intent and reserve provider budget BEFORE any paid MCP call. Existing operation_key returns original reservation; uncertain/pending operations must reconcile, never repeat.',schema:auth.extend({operation_key:z.string().min(1).max(120),tool:z.string().min(1).max(200),arguments:z.record(z.unknown()),reserved_usd:z.number().positive().max(35)})},
 {name:'finish_operation',description:'Save provider job ID immediately (pending), reconcile result and actual cost (complete), or mark uncertain/failed. Never turn an unknown result into a new generation. After report_blocker or during review only the saved job can be settled (same provider_id, complete with cost_usd or failed).',schema:auth.extend({operation_key:z.string().max(120),status:z.enum(['pending','complete','uncertain','failed']),provider_id:z.string().max(300).optional(),cost_usd:z.number().nonnegative().optional(),result:z.record(z.unknown()).optional()})},
 {name:'report_blocker',description:'Persist a concrete missing input or unavailable integration. Do not claim a sale-ready store.',schema:auth.extend({reason:z.string().min(10).max(4000)})},
 {name:'generate_product_image',description:'Zdjęcie/grafika naszego produktu: gpt-image-2.5 przez bramkę panelu z komplem zdjęć faktycznego SKU jako referencją i zapis w paczce budowy; zwraca plik, adres, wymiary i referencje, bez pola fidelity i bez oceny innym modelem. Rezerwuje i rozlicza koszt sama (operation_key). Zgodność sprawdzasz sam: obejrzyj wynik (url) obok zdjęć SKU; jeśli to nie jest dokładnie ten sam produkt (geometria, konstrukcja, kolory, części) albo ma artefakty lub napisy, nie używaj go i wygeneruj ponownie z lepszym opisem.',schema:auth.extend({operation_key:z.string().min(1).max(120),name:z.string().min(1).max(80),prompt:z.string().min(20).max(6000),aspect_ratio:z.enum(['1:1','4:5','9:16','16:9','3:2']).default('1:1'),reference_asset_ids:z.array(z.string().uuid()).max(4).optional()})},
];
// Explicit JSON schemas keep the MCP catalog independent of private zod internals.
const properties:Record<string,unknown>={build_id:{type:'string',format:'uuid'},capability:{type:'string'},operation_key:{type:'string'},tool:{type:'string'},arguments:{type:'object',additionalProperties:true},reserved_usd:{type:'number'},status:{type:'string',enum:['pending','complete','uncertain','failed']},provider_id:{type:'string'},cost_usd:{type:'number'},result:{type:'object',additionalProperties:true},reason:{type:'string'}};
properties.mapping={type:'object',properties:{aliExpressProductId:{type:'string'},aliExpressSkuId:{type:'string'}},required:['aliExpressProductId','aliExpressSkuId'],additionalProperties:false};
properties.name={type:'string',maxLength:80};properties.prompt={type:'string',maxLength:6000};properties.aspect_ratio={type:'string',enum:['1:1','4:5','9:16','16:9','3:2']};properties.reference_asset_ids={type:'array',items:{type:'string',format:'uuid'},maxItems:4};
properties.brand={type:'object',properties:{name:{type:'string'},logo_url:{type:'string'},palette:{type:'object',additionalProperties:true}},required:['name'],additionalProperties:false};
const toolFields:Record<string,string[]>={get_context:[],configure_commerce:[],commerce_status:[],configure_offer:[],configure_fulfillment:['mapping','brand'],reserve_operation:['operation_key','tool','arguments','reserved_usd'],finish_operation:['operation_key','status','provider_id','cost_usd','result'],report_blocker:['reason'],generate_product_image:['operation_key','name','prompt','aspect_ratio','reference_asset_ids']};
const receipts=async(buildId:string)=>(await baza().query("SELECT verified_order_id,provider_id,sender,recipient,subject,headers,left(body,20000) AS body,created_at FROM store_inbox_messages WHERE COALESCE(order_build_id,build_id)=$1 AND direction='in' AND verified_order_id IS NOT NULL ORDER BY created_at",[buildId])).rows;
// Poczta odbiera maile w pętli co 30 s, a delivered bywa wcześniej, więc odbiór mógłby oblać email_delivery
// przed nadejściem potwierdzenia do Poczty. Świeżo dostarczone potwierdzenie bez odbioru dociągamy od razu (do ~30 s).
async function commerceStatus(buildId:string){
 const status=await commerce({action:'status',build_id:buildId});let inbox=await receipts(buildId);
 const missing=()=>(status.emails??[]).some((e:any)=>e.kind==='confirmation'&&e.provider_last_event==='delivered'&&Date.now()-Date.parse(e.verified_at)<120_000&&!inbox.some((r:any)=>r.verified_order_id===e.store_order_id));
 for(let i=0;i<6&&missing();i++){if(i)await new Promise(r=>setTimeout(r,5000));await inboxTick();inbox=await receipts(buildId);}
 return {...status,inbox_receipts:inbox};
}
async function call(name:string,args:unknown){
 const tool=tools.find(t=>t.name===name);if(!tool)throw Error('Nieznane narzędzie');const p=tool.schema.strict().parse(args) as any;
 if(!validCapability(p.build_id,p.capability))throw Error('Brak uprawnień do budowy');
 const ctx=await buildContext(p.build_id);
 if(ctx.build_mode==='visual_preview'&&['configure_commerce','configure_offer','configure_fulfillment'].includes(name))throw Error('Podgląd wizualny nie konfiguruje sprzedaży');
 if(ctx.build_mode==='visual_preview'&&name==='commerce_status')return {mode:'visual_preview',sale_ready:false,orders:[],emails:[]};
 // Uwagi operatora odczytane przez pracującego agenta (podczas odbioru get_context woła odbiorca) — w panelu „przekazana agentowi”.
 if(name==='get_context'&&workingPreviewOpen(ctx.status))await notesDelivered(p.build_id,JSON.stringify(ctx.operator_notes));
 // Potwierdzenia w Poczcie z tematem, nagłówkami From/Reply-To i treścią: dowód store_mail_identity bez dostępu do skrzynki.
 if(['get_context','commerce_status'].includes(name))return name==='get_context'?ctx:await commerceStatus(p.build_id);
 if(name==='configure_offer'){
  if(p.offer!==undefined)throw Error('Cenę ustala serwer (cena AliExpress × 3 + dostawa AliExpress, w PLN) i zatwierdza operatorka, w górę do x,99 zł, z ceną regularną do promocji −20% i darmową dostawą. Agent nie ustala ani nie zmienia ceny — wywołaj configure_offer bez argumentu offer i pokazuj ceny wyłącznie z GET ./offer.');
  const offer=ctx.offer;if(!offer)throw Error('Oferta serwera jeszcze nie powstała; budowa tworzy ją po przygotowaniu commerce. Sprawdź ponownie get_context.');
  return {offer,read_only:true};
 }
 // Rozliczenie zlecenia już wysłanego do dostawcy (finish_operation z zapisanym job ID) nie jest zmianą budowy: działa też po
 // report_blocker i w odbiorze — inaczej opłacone klipy zostają „pending”, a bramka publikacji czeka.
 const settling=name==='finish_operation';
 if(!settling&&!['building','repairing','queued'].includes(ctx.status))throw Error('Budowa nie przyjmuje zmian agenta');
 if(name==='configure_commerce'){
  if(ctx.spec.source==='ai'&&!ctx.catalog_product)throw Error('Najpierw pobierz rzeczywisty produkt AliExpress i komplet multimediów.');
  return commerce({action:'prepare',build_id:p.build_id,source:ctx.spec.source,source_product_id:ctx.spec.product_id,snapshot:{...ctx.spec.product_snapshot,...(ctx.catalog_product?{catalog_product:ctx.catalog_product}: {})}});
 }
 if(name==='configure_fulfillment'){
  const selected=ctx.catalog_product;
  if(ctx.spec.source==='ai'&&!selected)throw Error('Brak wybranego rzeczywistego produktu AliExpress.');
  if(selected&&p.mapping&&(p.mapping.aliExpressProductId!==selected.product_id||p.mapping.aliExpressSkuId!==selected.sku_id))throw Error('Dostawca musi wskazywać faktyczny produkt/SKU użyty na stronie.');
  // Kolory produktu: każdy kolor dostaje źródło w BFF, a zakup idzie pod kolor z zamówienia; jeden SKU — pod SKU strony.
  return commerce({action:'fulfillment',build_id:p.build_id,...(selected?catalogFulfillment(selected):p.mapping?{mapping:p.mapping}:{}),...(p.brand?{brand:p.brand}:{})});
 }
 if(name==='report_blocker'){await baza().query("UPDATE store_build_runs SET status='blocked',error=$2,updated_at=now() WHERE id=$1",[p.build_id,p.reason]);return {recorded:true};}
 if(name==='generate_product_image'){
  // Rezerwacja i rozliczenie idą tą samą drogą co operacje Higgsfield, więc budżet budowy jest jeden.
  const intent={name:p.name,prompt:p.prompt,aspect_ratio:p.aspect_ratio,reference_asset_ids:p.reference_asset_ids??null};
  const reservation:any=await call('reserve_operation',{build_id:p.build_id,capability:p.capability,operation_key:p.operation_key,tool:'panel.generate_product_image',arguments:intent,reserved_usd:STORE_IMAGE_ESTIMATE_USD});
  if(!reservation.submit_allowed){if(reservation.status==='complete'&&reservation.result)return reservation.result;throw Error('Ta operacja była już zlecona; użyj nowego operation_key albo uzgodnij poprzednią.');}
  try{
   const result=await generateStoreImage(ctx,intent);
   await call('finish_operation',{build_id:p.build_id,capability:p.capability,operation_key:p.operation_key,status:'complete',provider_id:'cliproxy:'+result.file,cost_usd:STORE_IMAGE_ESTIMATE_USD,result});
   return result;
  }catch(e){
   const known=e instanceof KnownToolError;
   await call('finish_operation',{build_id:p.build_id,capability:p.capability,operation_key:p.operation_key,status:known?'failed':'uncertain',provider_id:'cliproxy:'+p.operation_key,...(known?{cost_usd:0}:{}),result:{error:e instanceof Error?e.message:String(e)}});
   throw e;
  }
 }
 const c=await baza().connect();try{await c.query('BEGIN');const row=(await c.query('SELECT * FROM store_build_runs WHERE id=$1 FOR UPDATE',[p.build_id])).rows[0];
 const old=(await c.query('SELECT * FROM store_build_operations WHERE build_id=$1 AND operation_key=$2',[p.build_id,p.operation_key])).rows[0];
 if(name==='reserve_operation'){
  if(!['building','repairing','queued'].includes(row.status))throw Error('Budowa nie przyjmuje nowych operacji agenta');
  if(old){if(old.tool!==p.tool||stable(old.arguments)!==stable(p.arguments))throw Error('Klucz operacji dotyczy innego zamiaru');await c.query('COMMIT');return {...old,submit_allowed:false};}
  if(ctx.spec.source==='ai'&&!ctx.catalog_product)throw Error('Najpierw pobierz rzeczywisty produkt AliExpress; nie generuj materiałów na podstawie innego produktu.');
  // Wersja językowa: bez Higgsfielda i innych płatnych narzędzi; tylko ograniczona wymiana obrazu z napisem.
  if(row.translation_of&&p.tool!==STORE_IMAGE_TOOL)throw Error('Wersja językowa nie używa Higgsfielda ani innych płatnych narzędzi: zachowaj materiały źródła, a obraz z napisem wymień przez generate_product_image.');
  if(row.translation_of&&p.tool===STORE_IMAGE_TOOL&&Number((await c.query("SELECT count(*) AS n FROM store_build_operations WHERE build_id=$1 AND tool=$2 AND status<>'failed'",[p.build_id,STORE_IMAGE_TOOL])).rows[0].n)>=STORE_TRANSLATION_IMAGE_LIMIT)throw Error(`Wersja językowa wymienia najwyżej ${STORE_TRANSLATION_IMAGE_LIMIT} obrazów z napisem; pozostałe zachowaj ze źródła.`);
  // budget_usd to realne pieniądze, czyli Higgsfield (kredyty z auto-doładowaniem). Zdjęcia gpt-image-2.5 idą
  // z abonamentu przez bramkę — bez limitu, limit tylko tam, gdzie płacimy.
  const cost=(await c.query("SELECT COALESCE(sum(CASE WHEN status='complete' AND cost_usd IS NOT NULL THEN cost_usd WHEN status='failed' THEN COALESCE(cost_usd,0) ELSE reserved_usd END) FILTER(WHERE tool<>$2),0) AS used, count(*) FILTER(WHERE status='uncertain') AS uncertain FROM store_build_operations WHERE build_id=$1",[p.build_id,STORE_IMAGE_TOOL])).rows[0];
  if(Number(cost.uncertain)>0)throw Error('Najpierw uzgodnij nieznany wynik dostawcy');
  if(p.tool!==STORE_IMAGE_TOOL&&Number(cost.used)+p.reserved_usd>Number(row.budget_usd))throw Error('Przekroczony budżet Higgsfield tej budowy');
  const result=(await c.query('INSERT INTO store_build_operations(id,build_id,operation_key,tool,arguments,reserved_usd) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[randomUUID(),p.build_id,p.operation_key,p.tool,p.arguments,p.reserved_usd])).rows[0];await c.query('COMMIT');return {...result,submit_allowed:true};
 }
 if(!old)throw Error('Brak rezerwacji operacji');
 if(old.status==='complete'){await c.query('COMMIT');return old;}
 // Poza pracą agenta tylko wynik istniejącego zlecenia: ten sam job ID, komplet z faktycznym kosztem albo porażka. Bez nowego
 // zlecenia, bez zmiany job ID i bez zostawiania operacji w zawieszeniu.
 if(!['building','repairing','queued'].includes(row.status)&&!(old.provider_id&&['pending','uncertain'].includes(old.status)&&p.provider_id===old.provider_id&&(p.status==='failed'||(p.status==='complete'&&p.cost_usd!==undefined))))
  throw Error('Budowa nie przyjmuje zmian agenta; po jej zatrzymaniu rozliczysz tylko zapisane zlecenie dostawcy: ten sam provider_id, status complete z cost_usd albo failed');
 if(old.provider_id&&p.provider_id&&old.provider_id!==p.provider_id)throw Error('Nie można zmienić zlecenia dostawcy');
 if(p.status==='pending'&&!p.provider_id&&!old.provider_id)throw Error('Zapisz identyfikator zlecenia');
 const status=p.status==='complete'&&p.cost_usd===undefined?'uncertain':p.status;
 const result=(await c.query('UPDATE store_build_operations SET status=$3,provider_id=COALESCE($4,provider_id),cost_usd=COALESCE($5,cost_usd),result=COALESCE($6,result),updated_at=now() WHERE build_id=$1 AND operation_key=$2 RETURNING *',[p.build_id,p.operation_key,status,p.provider_id??null,p.cost_usd??null,p.result??null])).rows[0];await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function storeMcp(req:Request){
 if(req.method==='GET')return new Response(null,{status:405});if(req.method!=='POST')return new Response(null,{status:405});
 const body=await req.json();const id=body.id??null;
 const reply=(result:unknown)=>Response.json({jsonrpc:'2.0',id,result});
 if(body.method==='notifications/initialized'||body.method==='notifications/cancelled')return new Response(null,{status:202});
 if(body.method==='initialize')return reply({protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'store-builder',version:'1.0.0'}});
 if(body.method==='ping')return reply({});
 if(body.method==='tools/list')return reply({tools:tools.map(t=>{const fields=['build_id','capability',...toolFields[t.name]];return {name:t.name,description:t.description,inputSchema:{type:'object',properties:Object.fromEntries(fields.map(f=>[f,properties[f]])),required:fields.filter(f=>!['provider_id','cost_usd','result','mapping','brand','aspect_ratio','reference_asset_ids'].includes(f)),additionalProperties:false},annotations:{readOnlyHint:['get_context','commerce_status'].includes(t.name),destructiveHint:false,idempotentHint:true,openWorldHint:false}};})});
 if(body.method==='tools/call')try{const result=await call(body.params?.name,body.params?.arguments);return reply({content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result,isError:false});}catch(e){return reply({content:[{type:'text',text:e instanceof Error?e.message:'Błąd narzędzia'}],isError:true});}
 return Response.json({jsonrpc:'2.0',id,error:{code:-32601,message:'Method not found'}});
}
export async function storeInput(req:Request,id:string,file:string){
 if(!validCapability(id,new URL(req.url).searchParams.get('capability')||''))return Response.json({error:'Brak dostępu'},{status:401});
 if(file==='preview-sync')return new Response(req.method==='HEAD'?null:await readFile('backend/store-preview-sync.py'),{headers:{'content-type':'text/x-python; charset=utf-8','cache-control':'no-store'}});
 if(file==='preview-state'){
  const row=(await baza().query('SELECT status,candidate_hash FROM store_build_runs WHERE id=$1',[id])).rows[0];
  if(!row||!workingPreviewOpen(row.status))return Response.json({open:false},{headers:{'cache-control':'no-store'}});
  // Czekające uwagi operatora: synchronizator zapisuje je agentowi w .agent/operator-notes.json.
  const operator_notes=await operatorNotes(id,row.candidate_hash);await notesDelivered(id,JSON.stringify(operator_notes));
  return Response.json({open:true,operator_notes},{headers:{'cache-control':'no-store'}});
 }
 if(file==='edit-source'){
  const edit=(await baza().query('SELECT e.base_hash FROM store_build_runs r JOIN store_build_edits e ON e.id=r.edit_id WHERE r.id=$1',[id])).rows[0];
  if(!edit)return new Response(null,{status:404});
  return Response.json({version:1,files:await bundleFiles(await ensureVersionDir(id,edit.base_hash))},{headers:{'cache-control':'private,no-store'}});
 }
 // Wersja językowa: zaakceptowana paczka sklepu źródłowego (dokładny hash zapisany przy zleceniu) jako baza tłumaczenia.
 if(file==='translation-source'){
  const run=(await baza().query('SELECT translation_of,translation_source_hash FROM store_build_runs WHERE id=$1',[id])).rows[0];
  if(!run?.translation_of)return new Response(null,{status:404});
  await ensureVersionDir(run.translation_of,run.translation_source_hash);
  return Response.json({version:1,files:await bundleFiles(translationSourceDir(run))},{headers:{'cache-control':'private,no-store'}});
 }
 const row=(await baza().query('SELECT d.spec FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1',[id])).rows[0];if(!row)return new Response(null,{status:404});
 if(/^generated-[a-z0-9-]+-[a-f0-9]{12}$/.test(file)){
  try{return new Response(await readFile(path.join(assetRoot(),'store-builds',id,'generated',file+'.png')),{headers:{'content-type':'image/png','cache-control':'private,no-store'}});}catch{return new Response(null,{status:404});}
 }
 if(['reference-video','reference-poster','reference-mobile-video','reference-mobile-poster'].includes(file)){
  const t=row.spec.template,filename=({'reference-video':t.video_file,'reference-poster':t.poster_file,'reference-mobile-video':t.mobile_video_file,'reference-mobile-poster':t.mobile_poster_file} as Record<string,string|undefined>)[file];
  if(!filename)return new Response(null,{status:404});
  if(!/^[a-zA-Z0-9.-]+$/.test(filename))return new Response(null,{status:404});
  const bytes=await readFile(path.join(process.env.STORE_REFERENCE_DIR||'reference-media',filename)).catch(()=>null);if(!bytes)return new Response(null,{status:404});
  return new Response(bytes,{headers:{'content-type':file.endsWith('video')?'video/mp4':'image/jpeg','cache-control':'private,no-store'}});
 }
 const asset=(await baza().query('SELECT * FROM app_assets WHERE id::text=$1 AND product_id=$2',[file,row.spec.product_id])).rows[0];if(!asset||row.spec.source!=='ai')return new Response(null,{status:404});
 return new Response(await readFile(path.join(assetRoot(),asset.storage_key)),{headers:{'content-type':asset.mime_type,'cache-control':'private,no-store'}});
}

export function workingPreviewUploadAuthorized(req:Request,id:string){return validCapability(id,new URL(req.url).searchParams.get('capability')||'');}
export async function storeWorkingPreviewUpload(req:Request,id:string){
 if(!workingPreviewUploadAuthorized(req,id))return Response.json({error:'Brak dostępu'},{status:401});
 if(req.method!=='POST')return new Response(null,{status:405});
 try{
  const result=await saveWorkingPreview(id,await req.json(),new URL(req.url).searchParams.get('capability')!);
  return result?Response.json(result):Response.json({error:'Budowa nie przyjmuje już podglądu roboczego'},{status:409});
 }catch(e){return Response.json({error:e instanceof Error?e.message:'Nie udało się zapisać podglądu'},{status:422});}
}
