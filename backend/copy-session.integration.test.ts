// „Kopie konkurencji” jako jedna sesja agenta: cała seria zdjęciowych reklam w jednej sesji
// środowiska — agent woła generate_image aplikacji, sam sprawdza grafikę i zapisuje werdykt record_check (bez osobnego
// modelu oceniającego), braki wracają wiadomością w tej samej sesji, a wynik ma dokładnie dawny kształt. Filmy: samoocena
// w sesji produkcji, poprawka to wiadomość w tej samej sesji; zlecenia sprzed samooceny kończą dawnym odbiorem.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {fakeSrodowisko,type FakeSrodowisko} from './test-fixtures/srodowisko';
import {stageMcp,stageCapability,stageAsset} from './stage-mcp';
import {getSession,workerTick} from './workflow';
import {saveAsset,getAsset} from './assets';
import {VIDEO_REVIEW_AGAIN} from './copy-video';
import {SELF_REVIEW_POLICY} from './copy-video-prompt';
import {OWN_LOOK_POLICY,OWN_LOOK_TASK} from './copy-video-direct';
import {PHONE_AUDIO_POLICY} from './copy-audio';
import {assertReviewedProductAsset} from './product-fidelity';

const enabled=!!process.env.TEST_DATABASE_URL;
const png=(source:string)=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',source,'-frames:v','1','-f','image2pipe','-vcodec','png','-']);
const rpc=(sessionId:string,method:string,params:any={})=>stageMcp(new Request(`https://app.test/api/stage/${sessionId}/mcp`,{method:'POST',headers:{authorization:`Bearer ${stageCapability(sessionId)}`,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),sessionId);
const call=async(sessionId:string,name:string,args:any={})=>{const r=await (await rpc(sessionId,'tools/call',{name,arguments:args})).json();if(r.result?.isError)throw new Error(r.result.content[0].text);return r.result.structuredContent;};
const entry=(id:string,over:any={})=>({source_ad_id:id,pasuje:true,powod:'',
 analiza:{co_sie_dzieje:'Dłoń w rękawicy zbiera sierść z kanapy',uklad:'Zdjęcie na całość, nagłówek u góry, plakietka w rogu',teksty_oryginalu:['Fur gone in seconds'],hook:'Sierść znika od jednego ruchu',obietnica:'Czysta kanapa',cta:'Shop now',kat:'Ulga właściciela kota',dlaczego_dziala:'Pokazuje efekt od razu',nie_przenosimy:['nazwa marki konkurencji']},
 nasza_wersja:{angle:'Kanapa bez sierści od jednego ruchu',slogan:'Futro — z kanapy na rękawicę',teksty_na_grafice:[{tekst:'Sierść znika w minutę',rola:'nagłówek',miejsce:'góra'}],copy_pl:{hook:'Kanapa znowu czysta',headline:'Rękawica, która zbiera sierść',primary_text:'Jeden ruch dłoni — i sierść jest na rękawicy, nie na kanapie.',cta:'Kup teraz'}},...over});
// Samoocena agenta: sprawdzenie listy kontrolnej zapisane narzędziem record_check.
const check=(id:string,asset_id:string,over:any={})=>({source_ad_id:id,asset_id,product_match:true,texts_exact:true,no_competitor_branding:true,layout_readable:true,publication_ready:true,publication_issues:[],observations:['Ta sama rękawica co na zdjęciu SKU, napisy bez błędów.'],...over});
// Manifest filmu zawsze ma pełne qa (kontrakt rezultat w copy-video-contract.ts); odbiór łączy je z samooceną.
const QA={source_watched:true,product_matches:true,brand_matches:true,timeline_matches:true,audio_checked:true,lipsync_checked:true,artifact_checked:true};
const settle=async(id:string)=>{for(let i=0;i<1200;i++){const s=await getSession(id);if(!['queued','running'].includes(s.status))return s;await new Promise(r=>setTimeout(r,50));}throw new Error('Etap nie zakończył się w czasie testu.');};

describe.skipIf(!enabled)('kopie konkurencji jako jedna sesja agenta',()=>{
 let fake:FakeSrodowisko;let dir:string;const generated:Buffer[]=[];
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.APP_SESSION_SECRET='copy-session-test-secret-000000000';process.env.STAGE_AGENT_POLL_MS='50';
  dir=await mkdtemp(path.join(os.tmpdir(),'copy-session-'));process.env.ASSET_DIR=dir;await initDb();fake=await fakeSrodowisko();
  // Każda grafika generatora to inny plik PNG 4:5 (zapis plików deduplikuje identyczne bajty).
  for(const color of ['0x884422','0x228844','0x224488','0x448822','0x882244'])generated.push(png(`color=c=${color}:s=1080x1350`));});
 beforeEach(async()=>{await baza().query('TRUNCATE app_calls,app_assets,app_sessions,ad_copy_jobs,ai_product_search_results,ai_product_search_sessions CASCADE');fake.calls.length=0;fake.autopilot(null);fake.queries(null);fake.images(null);
  fake.capabilities({workers:[{id:'worker-2',agent:'codex',online:true}],models:{ids:['gpt-6.1-sol','gpt-image-2.5-flare','gpt-image-2.5-sunburst']}});
  vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);vi.stubEnv('FLEET_VISION_ENABLED','true');});
 afterEach(()=>{vi.unstubAllEnvs();});
 afterAll(async()=>{await fake.close();await closeDb();await rm(dir,{recursive:true,force:true});});

 async function copySession(ads:(ids:Record<string,string>)=>any[]){
  await baza().query(`INSERT INTO ai_product_search_sessions(request_id,status,target,prompt,settings,message,finished_at) VALUES($1,'complete',5,'test','{}','test',now())`,[randomUUID()]);
  const searchId=(await baza().query('SELECT id FROM ai_product_search_sessions ORDER BY created_at DESC LIMIT 1')).rows[0].id;
  const key=randomUUID();
  const productId=(await baza().query(`INSERT INTO ai_product_search_results(session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check)
   VALUES($1,-nextval('manual_product_seq'),'Rękawica do sierści','Rękawica',$2,$2,'https://glovely.test/glove','',NULL,'Glovely','{}','sierść na kanapie','test','','') RETURNING id`,[searchId,`manual:${key}`])).rows[0].id;
  const s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,budget_usd,max_steps,deadline_at) VALUES($1,$2,'creatives','test','test','{}','completed',40,32,now()+interval '3 hours') RETURNING *",[randomUUID(),productId])).rows[0];
  const save=(name:string,bytes:Buffer,kind:'source'|'generated'='source',mimeType='image/png',metadata:any={})=>saveAsset(productId,s.id,{bytes,name,mimeType,kind,metadata});
  const ids={sku1:(await save('sku-1.png',png('testsrc=s=1080x1350'))).id,sku2:(await save('sku-2.png',png('testsrc2=s=1080x1350'))).id,
   ad1:(await save('ad-801.png',png('color=c=red:s=1080x1350'))).id,ad2:(await save('ad-802.png',png('color=c=blue:s=1080x1350'))).id,ad3:(await save('ad-803.png',png('color=c=yellow:s=1080x1350'))).id,
   logo:(await save('logo.png',png('color=c=white:s=512x512'),'generated','image/png',{purpose:'logo'})).id};
  const input={product:{id:productId,name:'Rękawica do sierści',problem:'sierść na kanapie'},
   previous:{brand:{name:'Vexilo',tone:'ciepły',palette:{primary:'#335533',accent:'#E8B04A'},logo_asset_id:ids.logo},research:{key_facts:{audience:'właściciele kotów',pains:['sierść na kanapie']}},
    supplier:{selected_product:{ready:true,selected_image_asset_id:ids.sku1,assets:[{id:ids.sku1},{id:ids.sku2}]}},ads:{ads:ads(ids)}},
   options:{creative_flow:'copy_v1',agent_flow:'session_v1',copy_ad_ids:[]}};
  await baza().query("UPDATE app_sessions SET input=$2,status='queued' WHERE id=$1",[s.id,input]);
  return {s:{...s,input},ids,productId,save};
 }

 it('seria obrazów: jedna sesja, generate_image i samoocena record_check (bez inspect_media), poprawka po wiadomości w tej samej sesji, dawny kształt wyniku',async()=>{
  const {s,ids}=await copySession(ids=>[
   {id:801,title:'Fur gone',text:'Best glove',media_type:'image',media_asset_ids:[ids.ad1],format:'4:5',share_url:'https://ads.test/801'},
   {id:802,title:'Cat lovers',media_type:'image',media_asset_ids:[ids.ad2],format:'4:5'},
   {id:803,title:'Dog shampoo',media_type:'image',media_asset_ids:[ids.ad3],format:'4:5'}]);
  let image=0;fake.images(()=>({b64:generated[image++].toString('base64')}));
  // Żadnego zapytania do modelu oceniającego: gdyby padło, test to wykaże.
  const asked:any[]=[];fake.queries(body=>{asked.push(body);return {text:'',data:null};});
  const seen:any={};let turn=0;
  fake.autopilot(run=>{run.state='running';const n=++turn;void (async()=>{
   if(n===1){
    const context=await call(s.id,'get_context');seen.context=context.copy_series;
    seen.tools=(await (await rpc(s.id,'tools/list')).json()).result.tools.map((t:any)=>t.name);
    const a1=await call(s.id,'generate_image',{source_ad_id:'801',image_prompt:'Hand in our glove sweeping fur off a sofa, headline at the top, small badge corner',teksty_na_grafice:[{tekst:'Sierść znika w minutę',miejsce:'góra'}],product_photo_ids:[ids.sku2]});
    seen.a1=a1.asset_id;seen.view1=a1;seen.v1=await call(s.id,'record_check',check('801',a1.asset_id));
    // Jedna grafika = jeden werdykt: drugi record_check nie nadpisuje pierwszego.
    seen.v1again=await call(s.id,'record_check',check('801',a1.asset_id,{product_match:false,publication_ready:false,publication_issues:['zmiana zdania']}));
    // Poprawka bez negatywnej oceny jest zablokowana; drugi raz ta sama grafika nie powstaje.
    await expect(call(s.id,'generate_image',{source_ad_id:'801',correction:true})).rejects.toThrow(/przeszła ocenę/);
    expect((await call(s.id,'generate_image',{source_ad_id:'801',image_prompt:'Another composition of the same ad, headline on top'})).asset_id).toBe(a1.asset_id);
    const a2=await call(s.id,'generate_image',{source_ad_id:'802',image_prompt:'Cat on a clean sofa, our glove in the hand, headline bottom',teksty_na_grafice:[{tekst:'Kocia sierść? Już nie',miejsce:'dół'}]});
    seen.a2=a2.asset_id;
    await expect(call(s.id,'generate_image',{source_ad_id:'802',correction:true})).rejects.toThrow(/najpierw record_check/);
    await expect(call(s.id,'record_check',{...check('802',a2.asset_id),observations:[]})).rejects.toThrow(/observations/);
    // Własne sprawdzenie agenta nie przechodzi: literówka w napisie.
    seen.v2=await call(s.id,'record_check',check('802',a2.asset_id,{texts_exact:false,publication_issues:['Literówka w napisie „Sierśc”']}));
    await expect(call(s.id,'record_check',check('801',a2.asset_id))).rejects.toThrow(/nie jest grafiką reklamy 801/);
    // Agent „zapomina” o poprawce 802 — aplikacja odeśle to w kolejnej wiadomości.
    await call(s.id,'finish',{result:{summary:'Seria gotowa.',ads:[entry('801',{asset_id:a1.asset_id}),entry('802',{asset_id:a2.asset_id}),{source_ad_id:'803',pasuje:false,powod:'To szampon dla psa, nie rękawica',analiza:{co_sie_dzieje:'Pies w wannie'}}]}});
   }else{
    const fixed=await call(s.id,'generate_image',{source_ad_id:'802',correction:true});seen.a2b=fixed.asset_id;
    await expect(call(s.id,'generate_image',{source_ad_id:'802',correction:true,issues:['jeszcze raz']})).resolves.toMatchObject({asset_id:fixed.asset_id});
    await call(s.id,'record_check',check('802',fixed.asset_id));
    await call(s.id,'finish',{result:{summary:'Seria gotowa.',ads:[entry('801',{asset_id:seen.a1}),entry('802',{asset_id:fixed.asset_id,nasza_wersja:{...entry('802').nasza_wersja,teksty_na_grafice:[{tekst:'Kocia sierść? Już nie',rola:'nagłówek',miejsce:'dół'}]}}),{source_ad_id:'803',pasuje:false,powod:'To szampon dla psa, nie rękawica',analiza:{co_sie_dzieje:'Pies w wannie'}}]}});
   }
   fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.'});
  })().catch(error=>{seen.error=error;fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.'});});});
  await workerTick();
  const done=await settle(s.id);
  expect(seen.error).toBeUndefined();
  expect(seen.tools.sort()).toEqual(['finish','generate_image','get_context','record_check']);
  expect(seen.view1).toMatchObject({teksty_do_sprawdzenia:['Sierść znika w minutę'],next:expect.stringContaining('record_check')});
  expect(seen.context.ads.map((a:any)=>a.source_ad_id)).toEqual(['801','802','803']);
  expect(seen.context.rules.join('\n')).toMatch(/ZASADA SPRZEDAŻY[\s\S]*Wyłącznie język polski/);expect(seen.context.brand.name).toBe('Vexilo');
  expect(seen.context.product_photos).toEqual([expect.objectContaining({asset_id:ids.sku1,definitive_sku:true}),expect.objectContaining({asset_id:ids.sku2,definitive_sku:false})]);
  const adUrl=new URL(seen.context.ads[0].image.url);expect((await stageAsset(new Request(adUrl),s.id,ids.ad1)).status).toBe(200);
  expect(seen.v1).toMatchObject({publication_ready:true,product_match:true});expect(seen.v1again).toMatchObject({publication_ready:true,product_match:true,message:expect.stringContaining('już zapisane')});
  expect(seen.v2).toMatchObject({publication_ready:false,product_match:true,publication_issues:['Literówka w napisie „Sierśc”','Napisy na grafice nie brzmią dokładnie: „Kocia sierść? Już nie”.'],next:expect.stringContaining('correction')});
  expect(done.result.missing_requirements).toEqual([]);
  expect(done.status).toBe('completed');
  const r=done.result;
  expect(r.creative_flow).toBe('copy_v1');
  expect(r.summary).toBe('Kopie reklam: 2/3 (obrazy i filmy).');
  expect(r.sources).toEqual([{title:'Reklama 801',url:'https://ads.test/801'}]);
  // Dokładnie dawny kształt kopii obrazu (copy-chain.ts → copy-creatives.tsx).
  // (jsonb porządkuje klucze po swojemu, więc porównujemy zbiór pól)
  expect(r.creatives.map((c:any)=>Object.keys(c).sort())).toEqual(Array(2).fill(['source_ad_id','title','format','asset_id','first_asset_id','corrected','angle','slogan','copy_pl','texts','analysis','source_image_asset_id','product_reference_ids','review'].sort()));
  expect(r.creatives[0]).toEqual({source_ad_id:801,title:'Kanapa bez sierści od jednego ruchu',format:'4:5',asset_id:seen.a1,first_asset_id:null,corrected:false,angle:'Kanapa bez sierści od jednego ruchu',
   slogan:'Futro - z kanapy na rękawicę',copy_pl:{hook:'Kanapa znowu czysta',headline:'Rękawica, która zbiera sierść',primary_text:'Jeden ruch dłoni - i sierść jest na rękawicy, nie na kanapie.',cta:'Kup teraz'},texts:['Sierść znika w minutę'],
   analysis:entry('801').analiza,source_image_asset_id:ids.ad1,product_reference_ids:[ids.sku1,ids.sku2],review:{publication_ready:true,product_match:true,issues:[]}});
  expect(r.creatives[1]).toMatchObject({source_ad_id:802,asset_id:seen.a2b,first_asset_id:seen.a2,corrected:true,texts:['Kocia sierść? Już nie'],source_image_asset_id:ids.ad2,product_reference_ids:[ids.sku1],review:{publication_ready:true,product_match:true,issues:[]}});
  expect(r.skipped).toEqual([{source_ad_id:803,reason:'Reklama pokazuje inny produkt: To szampon dla psa, nie rękawica',analysis:{co_sie_dzieje:'Pies w wannie'}}]);
  // Jedna sesja środowiska, braki jako wiadomość w niej; bez osobnych zapytań copy_analysis ani modelu oceniającego.
  const sessions=fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions');
  expect(sessions).toHaveLength(1);expect(sessions[0].body.prompt).toMatch(/SAMOKONTROLA[\s\S]*product_match[\s\S]*texts_exact[\s\S]*no_competitor_branding[\s\S]*nazwa naszej marki to „Vexilo”[\s\S]*layout_readable[\s\S]*record_check/);
  expect(sessions[0].body.prompt).not.toContain('inspect_media');
  const messages=fake.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/messages'));
  expect(messages).toHaveLength(1);expect(messages[0].body.prompt).toContain('Reklama 802: sprawdzenie nie przeszło');
  expect(asked).toEqual([]);expect(fake.calls.filter(c=>c.path.startsWith('/v1/queries'))).toEqual([]);
  const ledger=(await baza().query("SELECT tool,status,arguments FROM app_calls WHERE session_id=$1 ORDER BY created_at",[s.id])).rows;
  expect(ledger.filter((c:any)=>c.tool==='copy_analysis')).toEqual([]);
  expect(ledger.filter((c:any)=>c.tool==='stage_agent').map((c:any)=>c.status)).toEqual(['complete','complete']);
  const renders=ledger.filter((c:any)=>c.tool==='generate_image');
  expect(renders.map((c:any)=>[c.arguments.name,c.arguments.aspect_ratio,c.arguments.purpose])).toEqual([['kopia-801','4:5','creative'],['kopia-802','4:5','creative'],['kopia-802-poprawka','4:5','creative']]);
  // Referencje jak w copy-chain.ts: reklama (układ), definitywne SKU + wybrane, logo; poprawka: pierwsza grafika, SKU, logo.
  expect(renders[0].arguments.reference_asset_ids).toEqual([ids.ad1,ids.sku1,ids.sku2,ids.logo]);
  expect(renders[0].arguments.prompt).toMatch(/Reference image 1: the competitor ad[\s\S]*definitive selected SKU[\s\S]*"Sierść znika w minutę" \(góra\)/);
  expect(renders[2].arguments.reference_asset_ids).toEqual([seen.a2,ids.sku1,ids.logo]);
  expect(renders[2].arguments.prompt).toContain('- Literówka w napisie „Sierśc”');
  // Werdykty to samoocena agenta (bezpłatna, w kształcie inspect_media): cel = grafika, referencje = SKU z renderu i reklama.
  const reviews=(await baza().query("SELECT paid,status,arguments,result FROM app_calls WHERE session_id=$1 AND tool='inspect_media' ORDER BY created_at",[s.id])).rows;
  expect(reviews.map((c:any)=>[c.arguments.target_asset_ids[0],c.arguments.reviewer,c.paid,c.status])).toEqual([[seen.a1,'agent',false,'complete'],[seen.a2,'agent',false,'complete'],[seen.a2b,'agent',false,'complete']]);
  expect(reviews[0].arguments.asset_ids).toEqual([seen.a1,ids.sku1,ids.sku2,ids.ad1]);expect(reviews[2].arguments.asset_ids).toEqual([seen.a2b,ids.sku1,ids.ad2]);
  expect(reviews[1].result).toMatchObject({visual_analysis:'agent_own_view',review_version:'copy-self-check-v1',result:{publication_ready:false,observations:['Ta sama rękawica co na zdjęciu SKU, napisy bez błędów.']}});
  for(const id of [seen.a1,seen.a2b])await expect(assertReviewedProductAsset(await getAsset(id,s.product_id),{productId:s.product_id,getAsset:(ref)=>getAsset(ref,s.product_id)})).resolves.toBeUndefined();
  expect((await getAsset(seen.a2,s.product_id)).metadata.visual_review).toMatchObject({publication_ready:false,reviewer:'agent',coverage:'agent_own_view'});
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/images')).toHaveLength(3);
 },30000);

 it('wynik bez oceny i z cudzym plikiem wraca do agenta; po ostatniej turze zapisuje tylko to, co potwierdza dziennik',async()=>{
  const {s,ids,save}=await copySession(ids=>[{id:811,media_type:'image',media_asset_ids:[ids.ad1],format:'4:5'}]);
  const foreign=await save('obcy.png',generated[4],'generated');
  let image=0;fake.images(()=>({b64:generated[image++].toString('base64')}));
  let turn=0;const asset:any={};
  fake.autopilot(run=>{run.state='running';const n=++turn;void (async()=>{
   if(n===1){asset.id=(await call(s.id,'generate_image',{source_ad_id:'811',image_prompt:'Hand in our glove sweeping fur off a sofa, headline at the top'})).asset_id;await call(s.id,'finish',{result:{summary:'x',ads:[entry('811',{asset_id:foreign.id})]}});}
   else await call(s.id,'finish',{result:{summary:'x',ads:[entry('811',{asset_id:foreign.id})]}});
   fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.'});
  })();});
  await workerTick();
  const done=await settle(s.id);
  const prompts=fake.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/messages')).map(c=>c.body.prompt);
  expect(prompts).toHaveLength(3);
  expect(prompts[0]).toContain(`grafika ${asset.id} nie ma Twojego sprawdzenia`);expect(prompts[0]).toContain('record_check');
  // Plik spoza tej sesji nie staje się kopią; grafika bez samooceny record_check też nie.
  expect(done.result.creatives).toEqual([]);
  expect(done.status).toBe('partial');
  expect(done.result.missing_requirements).toEqual(['Reklama 811: grafika bez zapisanej samooceny (record_check); nie zapisano jej jako kopii.','Brak creatives.']);
 },30000);

 it('wywołanie w toku to nie nieznany wynik: agent słyszy „jeszcze trwa”, a gotowa grafika wraca bez drugiego kosztu',async()=>{
  const {s,ids,save}=await copySession(ids=>[{id:821,media_type:'image',media_asset_ids:[ids.ad1],format:'4:5'}]);
  await baza().query("UPDATE app_sessions SET status='running' WHERE id=$1",[s.id]);
  // Limit czasu narzędzia MCP agenta jest krótszy niż generowanie: wywołanie wciąż biegnie w aplikacji.
  const running=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status) VALUES($1,'generate_image','w-toku',$2,true,'reserved') RETURNING id",
   [s.id,{name:'kopia-821',copy:{session:s.id,source_ad_id:'821',role:'first',texts:[{tekst:'Sierść znika'}],product_reference_ids:[ids.sku1]}}])).rows[0];
  const args={source_ad_id:'821',image_prompt:'Hand in our glove sweeping fur off a sofa, headline at the top'};
  await expect(call(s.id,'generate_image',args)).rejects.toThrow(/jeszcze trwa/);
  const made=await save('kopia-821.png',generated[3],'generated','image/png',{reference_asset_ids:[ids.ad1,ids.sku1]});
  await baza().query("UPDATE app_calls SET status='complete',result=$2 WHERE id=$1",[running.id,{assets:[{id:made.id}]}]);
  expect(await call(s.id,'generate_image',{...args,image_prompt:'A different prompt for the very same competitor ad'})).toMatchObject({asset_id:made.id,message:expect.stringContaining('już powstała')});
  // Osobnej oceny modelem już nie ma: inspect_media nie jest narzędziem tej sesji.
  await expect(call(s.id,'inspect_media',{source_ad_id:'821',asset_id:made.id})).rejects.toThrow(/nie jest dostępne/);
  await baza().query("UPDATE app_calls SET status='uncertain' WHERE id=$1",[running.id]);
  await expect(call(s.id,'generate_image',args)).rejects.toThrow(/Nieznany wynik/);
  expect(fake.calls.filter(c=>c.path==='/v1/images')).toEqual([]);
 });

 it('film zlecony przed samooceną (bez review_policy): dawny odbiór, poprawka odbioru to wiadomość w tej samej sesji odbioru',async()=>{
  const {s,ids,save,productId}=await copySession(ids=>[{id:901,media_type:'video',media_asset_ids:[ids.ad3],format:'9:16'}]);
  const video=async(color:string)=>{const file=path.join(dir,`${randomUUID()}.mp4`);execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=${color}:s=360x640:d=1`,'-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',file]);const bytes=await readFile(file);await rm(file);return bytes;};
  const source=await save('zrodlo.mp4',await video('gray'),'source','video/mp4');
  const ads=[{id:901,media_type:'video',media_asset_ids:[source.id],format:'9:16'}];
  await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{previous,ads,ads}',$2::jsonb) WHERE id=$1",[s.id,JSON.stringify(ads)]);
  const manifest=(bytes:Buffer)=>({version:1,kind:'wideo',source_ad_id:'901',file:'reklama.mp4',sha256:createHash('sha256').update(bytes).digest('hex'),title:'Rękawica w akcji',copy_pl:'Sierść znika z kanapy.',analysis_markdown:'Analiza',aspect_ratio:'9:16',width:360,height:640,source_duration_s:1,duration_s:1,image_job:null,
   scenes:[{start:0,end:1,source_description:'Dłoń zbiera sierść',source_speech:'',speech:'',visual:'Nasza rękawica',on_screen_text:'',speaking_face:false}],qa:QA});
  // Pierwsza wersja filmu już wyprodukowana w sesji produkcji środowiska (tu: zapisana wprost).
  const first=await video('green');const out1=await save('kopia-901.mp4',first,'generated','video/mp4');
  const root=(await baza().query("INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context,status,manifest,output_asset_id) VALUES($1,'901',$2,$3,$4,'produced',$5,$6) RETURNING *",
   [s.id,source.id,{duration_s:1,width:360,height:640},{photo_ids:[ids.sku1,ids.sku2],format:'9:16',supplier:{selected_image_asset_id:ids.sku1,assets:[{id:ids.sku1},{id:ids.sku2}]}},manifest(first),out1.id])).rows[0];
  const production=await (await fetch(`${fake.url}/v1/sessions`,{method:'POST',headers:{authorization:`Bearer ${fake.apiKey}`,'idempotency-key':'produkcja-901','content-type':'application/json'},body:JSON.stringify({agent:'codex',model:'gpt-6.1-sol',effort:'medium',prompt:'produkcja filmu 901'})})).json();
  await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,result,provider_checkpoint,finished_at) VALUES($1,'copy_video_step','seed',$2,true,'complete',$3,$4,now())",
   [s.id,{step:root.id,session:s.id},{odpowiedz:'Gotowe',sesja:production.session_id,przebieg:production.run_id,runtime:'srodowisko'},{runtime:'srodowisko',sesja:production.session_id,przebieg:production.run_id}]);
  fake.calls.length=0;
  const review=(sha:string,ok:boolean)=>JSON.stringify({sha256:sha,full_source_watched:true,full_final_watched:true,audio_checked:true,lipsync_checked:true,product_match:ok,brand_match:true,scenario_match:true,publication_ready:ok,issues:ok?[]:['Duplikat rękawicy w 0,5 s'],evidence:'Obejrzano cały oryginał i cały final klatka po klatce, 0-1 s.'});
  const second=await video('blue');let reviews=0;
  fake.autopilot((run,session)=>{
   if(session.body.prompt.startsWith('Jesteś niezależnym recenzentem')){reviews++;fake.finish(run.run_id,{state:'succeeded',result:review(reviews===1?manifest(first).sha256:manifest(second).sha256,reviews>1)});return;}
   if(session.session_id===production.session_id){run.state='running';void (async()=>{
    const job=(await baza().query("SELECT * FROM ad_copy_jobs WHERE session_id=$1 AND revision=1",[s.id])).rows[0];
    const out2=await saveAsset(productId,s.id,{bytes:second,name:'kopia-901-v2.mp4',mimeType:'video/mp4',kind:'generated',metadata:{}});
    await baza().query("UPDATE ad_copy_jobs SET manifest=$2,output_asset_id=$3,status='produced' WHERE id=$1",[job.id,manifest(second),out2.id]);
    fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.'});
   })();}
  });
  await workerTick();
  const done=await settle(s.id);
  expect(done.result.missing_requirements).toEqual([]);
  expect(done.status).toBe('completed');
  const revision=(await baza().query("SELECT * FROM ad_copy_jobs WHERE session_id=$1 AND revision=1",[s.id])).rows[0];
  expect(done.result.creatives).toEqual([expect.objectContaining({source_ad_id:901,media_type:'video',asset_id:revision.output_asset_id,copy_job_id:revision.id,review:expect.objectContaining({publication_ready:true,coverage:'full_video_and_audio'})})]);
  // Jedna nowa sesja (pierwszy odbiór); poprawka produkcji i drugi odbiór to wiadomości w istniejących sesjach.
  const created=fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions');
  expect(created).toHaveLength(1);expect(created[0].body.prompt).toMatch(/^Jesteś niezależnym recenzentem/);
  const reviewSession=[...fake.sessions.values()].find(x=>x.body.prompt.startsWith('Jesteś niezależnym recenzentem'))!.session_id;
  const messages=fake.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/messages'));
  expect(messages.map(c=>c.path)).toEqual([`/v1/sessions/${production.session_id}/messages`,`/v1/sessions/${reviewSession}/messages`]);
  expect(messages[1].body.prompt.startsWith(VIDEO_REVIEW_AGAIN)).toBe(true);
  expect(messages[1].body.prompt).toContain(revision.id);
  const turns=(await baza().query("SELECT arguments->>'step' AS step,status FROM app_calls WHERE session_id=$1 AND tool='copy_video_review' ORDER BY created_at",[s.id])).rows;
  expect(turns).toEqual([{step:root.id,status:'complete'},{step:revision.id,status:'complete'}]);
 },60000);

 it('film: samoocena w sesji produkcji (bez copy_video_review), negatywna samoocena → jedna poprawka wiadomością w tej samej sesji',async()=>{
  const {s,ids,save,productId}=await copySession(ids=>[{id:901,media_type:'video',media_asset_ids:[ids.ad3],format:'9:16'}]);
  const video=async(color:string)=>{const file=path.join(dir,`${randomUUID()}.mp4`);execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=${color}:s=360x640:d=1`,'-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',file]);const bytes=await readFile(file);await rm(file);return bytes;};
  const source=await save('zrodlo.mp4',await video('gray'),'source','video/mp4');
  await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{previous,ads,ads}',$2::jsonb) WHERE id=$1",[s.id,JSON.stringify([{id:901,media_type:'video',media_asset_ids:[source.id],format:'9:16'}])]);
  const manifest=(bytes:Buffer)=>({version:1,kind:'wideo',source_ad_id:'901',file:'reklama.mp4',sha256:createHash('sha256').update(bytes).digest('hex'),title:'Rękawica w akcji',copy_pl:'Sierść znika z kanapy.',analysis_markdown:'Analiza',aspect_ratio:'9:16',width:360,height:640,source_duration_s:1,duration_s:1,image_job:null,
   scenes:[{start:0,end:1,source_description:'Dłoń zbiera sierść',source_speech:'',speech:'',visual:'Nasza rękawica',on_screen_text:'',speaking_face:false}],qa:QA});
  // Końcowa odpowiedź sesji produkcji niesie jej samoocenę finalu (te same pola co dawny odbiór).
  const selfReview=(sha:string,ok:boolean)=>JSON.stringify({job_id:'x',finished:true,sha256:sha,full_source_watched:true,full_final_watched:true,audio_checked:true,lipsync_checked:true,product_match:ok,brand_match:true,scenario_match:true,publication_ready:ok,issues:ok?[]:['Duplikat rękawicy w 0,5 s'],evidence:'Obejrzano cały oryginał i cały final klatka po klatce, 0-1 s.'});
  // Pierwsza wersja wyprodukowana w sesji produkcji środowiska; jej samoocena jest negatywna.
  const first=await video('green');const out1=await save('kopia-901.mp4',first,'generated','video/mp4');
  const root=(await baza().query("INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context,status,manifest,output_asset_id) VALUES($1,'901',$2,$3,$4,'produced',$5,$6) RETURNING *",
   [s.id,source.id,{duration_s:1,width:360,height:640},{review_policy:SELF_REVIEW_POLICY,photo_ids:[ids.sku1,ids.sku2],format:'9:16',supplier:{selected_image_asset_id:ids.sku1,assets:[{id:ids.sku1},{id:ids.sku2}]}},manifest(first),out1.id])).rows[0];
  const production=await (await fetch(`${fake.url}/v1/sessions`,{method:'POST',headers:{authorization:`Bearer ${fake.apiKey}`,'idempotency-key':'produkcja-901-samoocena','content-type':'application/json'},body:JSON.stringify({agent:'codex',model:'gpt-6.1-sol',effort:'medium',prompt:'produkcja filmu 901'})})).json();
  const step1=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,result,provider_checkpoint,finished_at) VALUES($1,'copy_video_step','seed',$2,true,'complete',$3,$4,now()) RETURNING id",
   [s.id,{step:root.id,session:s.id},{odpowiedz:selfReview(manifest(first).sha256,false),sesja:production.session_id,przebieg:production.run_id,runtime:'srodowisko'},{runtime:'srodowisko',sesja:production.session_id,przebieg:production.run_id}])).rows[0];
  fake.calls.length=0;
  const second=await video('blue');const prompts:string[]=[];
  fake.autopilot((run,session)=>{
   if(session.session_id!==production.session_id){fake.finish(run.run_id,{state:'failed',error:{code:'unexpected',message:'Nieoczekiwana sesja'}});return;}
   prompts.push(run.prompt);run.state='running';void (async()=>{
    // Wiadomość o samoocenę: sesja odbiera swój nowy final i oddaje JSON.
    if(run.prompt.startsWith('Aplikacja nie znalazła')){fake.finish(run.run_id,{state:'succeeded',result:selfReview(manifest(second).sha256,true)});return;}
    const job=(await baza().query("SELECT * FROM ad_copy_jobs WHERE session_id=$1 AND revision=1",[s.id])).rows[0];
    const out2=await saveAsset(productId,s.id,{bytes:second,name:'kopia-901-v2.mp4',mimeType:'video/mp4',kind:'generated',metadata:{}});
    await baza().query("UPDATE ad_copy_jobs SET manifest=$2,output_asset_id=$3,status='produced' WHERE id=$1",[job.id,manifest(second),out2.id]);
    // Poprawka oddana bez JSON-a samooceny — aplikacja dopyta w tej samej sesji.
    fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.'});
   })();
  });
  await workerTick();
  const done=await settle(s.id);
  expect(done.result.missing_requirements).toEqual([]);
  expect(done.status).toBe('completed');
  const revision=(await baza().query("SELECT * FROM ad_copy_jobs WHERE session_id=$1 AND revision=1",[s.id])).rows[0];
  expect(revision.context.review_policy).toBe(SELF_REVIEW_POLICY);
  expect(done.result.creatives).toEqual([expect.objectContaining({source_ad_id:901,media_type:'video',asset_id:revision.output_asset_id,copy_job_id:revision.id,review:expect.objectContaining({publication_ready:true,coverage:'full_video_and_audio'})})]);
  // Żadnej nowej sesji (odbioru): poprawka i dopytanie o samoocenę to wiadomości w sesji produkcji.
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toEqual([]);
  const messages=fake.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/messages'));
  expect(messages.map(c=>c.path)).toEqual(Array(2).fill(`/v1/sessions/${production.session_id}/messages`));
  expect(prompts[0]).toContain(revision.id);expect(prompts[0]).toContain('Duplikat rękawicy w 0,5 s');expect(prompts[0]).toMatch(/POPRAWKA PO SAMOOCENIE[\s\S]*SAMOOCENA FILMU[\s\S]*lip-sync[\s\S]*natural-room-v1[\s\S]*"full_final_watched"/);
  expect(prompts[0]).not.toContain('niezależny odbiór');
  expect(prompts[1]).toContain(manifest(second).sha256);expect(prompts[1]).toContain('SAMOOCENA FILMU');
  const ledger=(await baza().query("SELECT tool,arguments->>'step' AS step,status FROM app_calls WHERE session_id=$1 AND tool LIKE 'copy_video%' ORDER BY created_at",[s.id])).rows;
  expect(ledger).toEqual([{tool:'copy_video_step',step:root.id,status:'complete'},{tool:'copy_video_step',step:revision.id,status:'complete'},{tool:'copy_video_step',step:`${revision.id}-samoocena`,status:'complete'}]);
  expect((await baza().query("SELECT 1 FROM app_calls WHERE session_id=$1 AND tool IN ('copy_video_review','inspect_media')",[s.id])).rowCount).toBe(0);
  // Strażnik publikacji przyjmuje samoocenę z sesji produkcji; pierwsza wersja pozostaje odrzucona.
  const ctx={productId,getAsset:(ref:string)=>getAsset(ref,productId)};
  const final=await getAsset(revision.output_asset_id,productId);
  expect(final.metadata.visual_review).toMatchObject({publication_ready:true,coverage:'full_video_and_audio',reviewer:'agent'});
  await expect(assertReviewedProductAsset(final,ctx)).resolves.toBeUndefined();
  const rejected=await getAsset(out1.id,productId);
  expect(rejected.metadata.visual_review).toMatchObject({publication_ready:false,call_id:step1.id});
  await expect(assertReviewedProductAsset(rejected,ctx)).rejects.toThrow(/odrzuciła zgodność produktu/);
  // Samoocena z tury produkcji innego zlecenia nie potwierdza tego filmu.
  await baza().query("UPDATE app_assets SET metadata=jsonb_set(metadata,'{visual_review,call_id}',to_jsonb($2::text)) WHERE id=$1",[final.id,step1.id]);
  await expect(assertReviewedProductAsset(await getAsset(final.id,productId),ctx)).rejects.toThrow(/pełnego odbioru/);
 },60000);

 it('nowe zlecenie filmu: jedna sesja produkcji z samooceną w poleceniu i w odpowiedzi, bez osobnego odbioru',async()=>{
  const {s,save,productId}=await copySession(ids=>[{id:902,media_type:'video',media_asset_ids:[ids.ad3],format:'9:16'}]);
  const clip=async(color:string)=>{const file=path.join(dir,`${randomUUID()}.mp4`);execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=${color}:s=360x640:d=1`,'-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',file]);const bytes=await readFile(file);await rm(file);return bytes;};
  const source=await save('zrodlo-902.mp4',await clip('gray'),'source','video/mp4');
  await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{previous,ads,ads}',$2::jsonb) WHERE id=$1",[s.id,JSON.stringify([{id:902,media_type:'video',media_asset_ids:[source.id],format:'9:16'}])]);
  const film=await clip('purple');const sha=createHash('sha256').update(film).digest('hex');
  fake.autopilot((run,session)=>{
   if(!session.body.prompt.startsWith(OWN_LOOK_TASK)){fake.finish(run.run_id,{state:'failed',error:{code:'unexpected',message:'Nieoczekiwana sesja'}});return;}
   run.state='running';void (async()=>{
    const job=(await baza().query("SELECT * FROM ad_copy_jobs WHERE session_id=$1 AND revision=0",[s.id])).rows[0];
    const out=await saveAsset(productId,s.id,{bytes:film,name:'kopia-902.mp4',mimeType:'video/mp4',kind:'generated',metadata:{}});
    await baza().query("UPDATE ad_copy_jobs SET manifest=$2,output_asset_id=$3,status='produced' WHERE id=$1",[job.id,{version:1,kind:'wideo',source_ad_id:'902',file:'reklama.mp4',sha256:sha,title:'Rękawica',copy_pl:'Sierść znika.',analysis_markdown:'Analiza',aspect_ratio:'9:16',width:360,height:640,source_duration_s:1,duration_s:1,image_job:null,
     scenes:[{start:0,end:1,source_description:'Dłoń',source_speech:'',speech:'',visual:'Rękawica',on_screen_text:'',speaking_face:false}],qa:QA},out.id]);
    fake.finish(run.run_id,{state:'succeeded',result:`Film gotowy i obejrzany.\n${JSON.stringify({job_id:job.id,finished:true,sha256:sha,full_source_watched:true,full_final_watched:true,audio_checked:true,lipsync_checked:true,product_match:true,brand_match:true,scenario_match:true,look_distinct:true,publication_ready:true,issues:[],evidence:'Cały oryginał i cały final obejrzane klatka po klatce, 0-1 s.'})}`});
   })();
  });
  await workerTick();
  const done=await settle(s.id);
  expect(done.result.missing_requirements).toEqual([]);
  expect(done.status).toBe('completed');
  const job=(await baza().query("SELECT * FROM ad_copy_jobs WHERE session_id=$1",[s.id])).rows;
  expect(job).toHaveLength(1);expect(job[0].context.review_policy).toBe(SELF_REVIEW_POLICY);expect(job[0].status).toBe('reviewed');
  expect(job[0].context.audio_render_policy).toBe(PHONE_AUDIO_POLICY);expect(job[0].context.look_policy).toBe(OWN_LOOK_POLICY);
  const created=fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions');
  expect(created).toHaveLength(1);
  for(const part of ['phone-recording-v1','[curious]','Sound Effects v2','lip-sync','samoocena JSON według review_example','NIE podłączasz go do generatora','look_distinct'])expect(created[0].body.prompt).toContain(part);
  expect(fake.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/messages'))).toEqual([]);
  expect((await baza().query("SELECT tool FROM app_calls WHERE session_id=$1 AND tool LIKE 'copy_video%'",[s.id])).rows.map((r:any)=>r.tool)).toEqual(['copy_video_step']);
  expect(done.result.creatives).toEqual([expect.objectContaining({source_ad_id:902,media_type:'video',asset_id:job[0].output_asset_id,review:expect.objectContaining({publication_ready:true,issues:[]})})]);
 },60000);
});
