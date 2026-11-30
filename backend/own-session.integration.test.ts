// „Własne kreacje” jako jedna sesja agenta: każde zlecenie poza odczytem screenów to jedna sesja
// środowiska — agent sam czyta research i SKU, pisze teksty, rysuje, SAM ocenia obraz (record_review, bez osobnego modelu)
// i poprawia w tej samej sesji; aplikacja zapisuje te same rekordy co łańcuch. Bez briefu i bez pytania o opis zdjęcia.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {fakeSrodowisko,type FakeRun,type FakeSrodowisko} from './test-fixtures/srodowisko';
import {stageAsset,stageMcp} from './stage-mcp';
import {createStage,getSession,workerTick,resumeSession} from './workflow';
import {saveAsset} from './assets';
import {researchProductBasis} from './research-source';
import {addRule,ownView,ownStore} from './own/store';
import {CUSTOMER_COPY_POLICY} from './own/customer-copy';
import {OWN_ARGUMENT_POLICY,assertCurrentAngle} from './own/arguments';
import {OWN_FAST_POLICY,fastOwnJob} from './own/fast';
import {OWN_VISUAL_POLICY} from './own/visual-direction';

// Obrazy reklam z GetHookd pobiera fetchPublic (blokada sieci prywatnych): w teście oddajemy PNG.
vi.mock('./network',async(original)=>{const real:any=await original();return {...real,fetchPublic:vi.fn(async(url:string,options:any)=>{
  if(String(url).startsWith('https://cdn.test/')){const {execFileSync}=await import('node:child_process');const bytes=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=0x${(String(url).length*99999%0xffffff).toString(16).padStart(6,'0')}:s=96x120`,'-frames:v','1','-f','image2pipe','-vcodec','png','-']);
    return {url:String(url),bytes,mimeType:'image/png',status:200,headers:{'content-type':'image/png'}};}
  return real.fetchPublic(url,options);})};});

const enabled=!!process.env.TEST_DATABASE_URL;
const productId='00000000-0000-4000-8000-0000000000c1';
const searchId='00000000-0000-4000-8000-0000000000c2';
let colour=0;
const png=(source:string)=>execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',source,'-frames:v','1','-f','image2pipe','-vcodec','png','-']);
/** Każdy „wygenerowany” obraz jest inny — pliki produktu są unikalne po treści. */
const nextImage=()=>png(`color=c=0x${(0x203040+(++colour)*0x010305).toString(16).padStart(6,'0')}:s=64x80`).toString('base64');
const provider=(data:any,cost=0)=>Response.json({result:{content:[{type:'text',text:JSON.stringify({data,used_credits:cost,remaining_credits:50})}]}});
const gethookdAd=(id:number,brand:string,type='image')=>({id,status:'active',days_active:40,performance_score:90-id%10,brand:{id:id*7,name:brand},title:`Ad ${id}`,body:`Body ${id}`,share_url:`https://app.gethookd.ai/share/${id}`,
  primary_media:{url:`https://cdn.test/${id}.${type==='video'?'mp4':'png'}`,type}});
type Agent=(run:FakeRun,call:(name:string,args?:any)=>Promise<any>)=>Promise<void>;

describe.skipIf(!enabled)('Własne kreacje jako jedna sesja agenta',()=>{
  let fake:FakeSrodowisko;let assetDir='';const asked:string[]=[];let agentErrors:unknown[]=[];const realFetch=globalThis.fetch;const hookd:any[]=[];
  beforeAll(async()=>{
    process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.APP_SESSION_SECRET='own-session-test-secret-000000000000';process.env.STAGE_AGENT_POLL_MS='40';process.env.GETHOOKD_AI_TOKEN='test';
    assetDir=await mkdtemp(path.join(os.tmpdir(),'own-session-'));process.env.ASSET_DIR=assetDir;await initDb();fake=await fakeSrodowisko();
  });
  beforeEach(async()=>{
    await baza().query('TRUNCATE own_inspirations,own_results,own_kpi,own_settings,own_creatives,own_concepts,own_series,own_rules,own_product_facts,own_session_facts,own_ad_briefs,own_angles,app_assets,app_calls,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
    fake.calls.length=0;asked.length=0;agentErrors=[];hookd.length=0;fake.autopilot(null);
    vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);vi.stubEnv('FLEET_VISION_ENABLED','true');
    fake.capabilities({workers:[{id:'worker-2',agent:'codex',online:true}],models:{ids:['gpt-6.1-sol','gpt-image-2.5-flare','gpt-image-2.5-sunburst']}});
    fake.images(()=>({b64:nextImage()}));
    // Jedyne szybkie pytanie zleceń „Własnych” to odczyt screena; brief, opis zdjęcia i ocena obrazu innym modelem — już nie.
    fake.queries(body=>{
      const label=String(body.metadata?.label??'');asked.push(label);
      if(label==='Odczyt screena do researchu')return {text:'{}',data:{rodzaj:'opinie klientów',streszczenie:'Sierść wraca na kanapę.',cytaty:[],bole:['sierść na kanapie'],pragnienia:[],fakty:[],jezyk_klientow:['znowu cała w sierści']}};
      return {state:'failed',text:null,error:{code:'model_rejected',status:400,message:`nieoczekiwane pytanie: ${label}`,retryable:false}};
    });
    // GetHookd (biblioteka inspiracji) — reszta ruchu (środowisko) idzie do prawdziwego serwera testowego.
    vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{
      if(String(url).startsWith('https://app.gethookd.ai/')){const body=JSON.parse(init.body);hookd.push(body.params);
        if(body.params.name==='list_niches')return provider([{id:51,name:'Pets',children:[{id:511,name:'Grooming'}]},{id:52,name:'Cleaning'}]);
        if(body.params.name==='search_ads')return provider([gethookdAd(901,'Furbo'),gethookdAd(902,'Furbo'),gethookdAd(903,'Furbo'),gethookdAd(904,'Lintie','video'),gethookdAd(905,'Pawsy')],0.3);
      }
      return realFetch(url,init);
    }));
    await seed();
  });
  afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
  afterAll(async()=>{await fake.close();await closeDb();await rm(assetDir,{recursive:true,force:true});});

  async function session(stage:string,input:any,result:any){
    return (await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,result,finished_at) VALUES($1,$2,$3,'t','t',$4,'completed',$5,now()) RETURNING id",[randomUUID(),productId,stage,input,result])).rows[0].id;
  }
  async function seed(){
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,1,'Rękawica do sierści','r','r','example.com/r','https://example.com/r','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
    const supplier=await session('supplier',{},{summary:'s'});
    const photo=await saveAsset(productId,supplier,{bytes:png('testsrc2=s=640x640'),name:'sku.png',mimeType:'image/png',kind:'source',metadata:{}});
    const gallery=await saveAsset(productId,supplier,{bytes:png('testsrc2=s=600x600'),name:'sku-2.png',mimeType:'image/png',kind:'source',metadata:{}});
    const selected={ready:true,product_id:'1005001',sku_id:'sku-1',selected_image_asset_id:photo.id,assets:[{id:photo.id},{id:gallery.id}],variant:{label:'Szara'},
      details:{title:'Pet grooming glove',properties:[{name:'Materiał',value:'Guma'}],descriptionHtml:'<p>Rękawica z gumowymi wypustkami.</p>'}};
    await baza().query("UPDATE app_sessions SET result=$2 WHERE id=$1",[supplier,{summary:'s',selected_product:selected}]);
    const research=await session('research',{previous:{supplier:{selected_product:selected}}},{summary:'r'});
    const doc=async(name:string,text:string)=>(await saveAsset(productId,research,{bytes:text,name,mimeType:'text/markdown; charset=utf-8',kind:'document'})).id;
    await baza().query('UPDATE app_sessions SET result=$2 WHERE id=$1',[research,{summary:'r',product_basis:researchProductBasis(selected),key_facts:{audience:'właściciele kotów'},
      documents:{raport_asset_id:await doc('raport.md','RAPORT-SUROWY: właściciele kotów walczą z sierścią.'),awatar_asset_id:await doc('awatar.md','Ania, dwa koty.'),oferta_asset_id:await doc('oferta.md','Rękawica 59 zł.'),przekonania_asset_id:await doc('przekonania.md','Taśma nie działa.')}}]);
    const brand=await session('brand',{},{summary:'b'});
    const logo=await saveAsset(productId,brand,{bytes:png('color=c=0x1F3A5F:s=120x120'),name:'logo.png',mimeType:'image/png',kind:'generated',metadata:{purpose:'logo'}});
    await baza().query('UPDATE app_sessions SET result=$2 WHERE id=$1',[brand,{summary:'b',brand_flow:'research_v2',name:'Vexilo',palette:{primary:'#1F3A5F',accent:'#E0A458'},logo_asset_id:logo.id,approval:{status:'approved'}}]);
    // Dwa screeny operatorki: jeden przeczytany, drugi czeka na odczyt (czytanie zostaje szybkim pytaniem, przed sesją).
    for(const [i,scan] of [[1,{rodzaj:'opinie',streszczenie:'Koty linieją.',cytaty:[],bole:['linienie'],pragnienia:[],fakty:[],jezyk_klientow:[]}],[2,null]] as const)
      await saveAsset(productId,brand,{bytes:png(`color=c=0x${i}0${i}0${i}0:s=90x90`),name:`screen-${i}.png`,mimeType:'image/png',kind:'source',metadata:{purpose:'research_screen',note:`screen ${i}`,...(scan?{scan}:{})}});
  }
  /** Udawany agent: woła serwer narzędzi pod adresem i kluczem z faktycznego zlecenia sesji (jak Codex w środowisku). */
  function agent(handler:Agent){
    fake.autopilot(run=>{run.state='running';const server=fake.sessions.get(run.session_id)!.body.mcp.servers[0];
      const id=new URL(server.url).pathname.split('/')[3];
      const call=async(name:string,args:any={})=>{
        const r=await (await stageMcp(new Request(server.url,{method:'POST',headers:{authorization:server.headers.Authorization,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})}),id)).json();
        if(r.result?.isError)throw new Error(r.result.content[0].text);return r.result.structuredContent;};
      void handler(run,call).then(()=>{fake.finish(run.run_id,{state:'succeeded',result:'Gotowe.'});},e=>{agentErrors.push(e);fake.finish(run.run_id,{state:'failed',error:{code:'agent_error',message:String(e)}});});
    });
  }
  async function run(own:any,portfolio=false,fast=false,catalog:boolean|string=false){
    const {id}=await createStage(productId,'own',{request_id:randomUUID(),own});
    if(typeof catalog==='string')await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{options,own_visual_policy}',to_jsonb($2::text)) WHERE id=$1",[id,catalog]);
    if(fast&&!catalog)await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{options,own_visual_policy}',to_jsonb('independent-art-v1'::text)) WHERE id=$1",[id]);
    // Existing cases finish the agent contract pinned before the fast-path rollout.
    if(!fast&&fastOwnJob(own))await baza().query("UPDATE app_sessions SET input=jsonb_set(input #- '{options,own_fast_policy}','{options}',((input->'options') - 'own_fast_policy' - 'own_writing_policy' - 'own_angle_policy')||$2::jsonb) WHERE id=$1",[id,{agent_flow:'session_v1',own_portfolio_policy:'portfolio-v1',own_execution_policy:'physical-native-v2',own_marketing_policy:CUSTOMER_COPY_POLICY}]);
    // Existing cases verify compatibility of in-flight v2 sessions; the v3 case below uses the newly pinned policy.
    if(!portfolio)await baza().query("UPDATE app_sessions SET input=input #- '{options,own_portfolio_policy}' WHERE id=$1",[id]);
    await workerTick();
    for(let i=0;i<400;i++){const s=await getSession(id);if(!['queued','running'].includes(s.status))return s;await new Promise(r=>setTimeout(r,50));}
    throw new Error('Zlecenie nie skończyło się w czasie testu.');
  }
  const kreacja=(key:string,headline:string,asset:string,extra:any={})=>({key,angle:`Sierść na kanapie (${key})`,slogan:headline,copy_pl:{headline,benefits:[],cta:'',badge:''},
    image_prompt:'Kobieta przeciąga rękawicę po jasnej kanapie, nagłówek u góry, produkt w dłoni w świetle sceny.',visible_text:[headline],asset_id:asset,corrected:false,editorial_reason:'Jasny problem i pożytek.',...extra});
  /** Samoocena agenta po obejrzeniu obrazu obok zdjęcia SKU (lista KONTROLA). */
  const zaliczona=(call:(name:string,args?:any)=>Promise<any>,key:string,asset:string,napisy?:string[])=>call('record_review',{key,asset_id:asset,...(napisy?{visible_text:napisy}:{}),
    product_match:true,text_exact:true,rules_respected:true,nothing_invented:true,issues:[],observations:['Ten sam produkt co na zdjęciu SKU, napisy co do litery.']});
  const paidTools=async(id:string)=>(await baza().query("SELECT tool,count(*)::int AS n FROM app_calls WHERE session_id=$1 AND paid GROUP BY tool ORDER BY tool",[id])).rows;
  const benefit='Zbierz sierść rękawicą z gumowymi wypustkami.';
  const marketing=(headline:string)=>({argument_id:'a1',source:{source:'report',quote:'właściciele kotów walczą z sierścią'},problem_span:headline,benefit_span:benefit,purchase_reason:'Właściciel kota chce usunąć sierść z tkaniny przed wyjściem lub odpoczynkiem.',alternatives:[{hook:'Czystość pod kontrolą.',why_weaker:'Ogólny slogan nie wskazuje sierści ani sytuacji właściciela kota.'}],why_this_hook:`Zdanie „${headline}” nazywa konkretną tkaninę i irytację przed użyciem produktu.`});
  const noBrand={logo_asset_id:null,logo_matches:true,palette_respected:true,observation:'Brak dodanego znaku i palety marki, zgodnie z zaplanowanym none.'};

  const visualIdentity={image_treatment:'wycięcie fotograficzne',typography:'gruby bezszeryfowy skład',color_direction:'ciemny fiolet z białym tekstem',composition:'duży produkt na środku i mały tekst z boku'};
  const identity={description:'Szara rękawica z gumowymi wypustkami.',components:['Rękawica']};
  const fastReply=(body:any,ads:any[])=>{
    const product=body.schema?.required?.includes('product')?{product:identity}:{};
    if(body.metadata?.label==='Tożsamość SKU do gotowych tekstów')return {data:product};
    if(body.metadata?.label==='Teksty reklam przed kompozycjami')return {data:{...product,copy:ads.map((a,i)=>({id:`c${i+1}`,angle:a.angle,voice:a.branding==='none'?'casual':'direct',visible_text:a.visible_text,primary_text:a.primary_text}))}};
    const m=String(body.metadata?.label??'').match(/k(\d+)(?:-k(\d+))?$/);const from=Number(m?.[1]??1)-1,to=Number(m?.[2]??m?.[1]??1);
    return {data:{ads:ads.slice(from,to).map((a,i)=>({copy_id:`c${from+i+1}`,image_prompt:a.image_prompt,execution:a.execution,...(body.schema?.properties?.ads?.items?.required?.includes('visual_identity')?{visual_identity:visualIdentity}:{})}))}};
  };
  const fastCopy=(headline:string)=>({angle:'Sierść na ubraniu przed wyjściem',visible_text:[headline,'Zbieraj sierść rękawicą zamiast zużywać kolejne wkłady.'],primary_text:'',image_prompt:'Naturalne zdjęcie przedpokoju. Rękawica na swetrze, duży czytelny tekst w spokojnej części kadru.',branding:'logo',execution:'zdjęcie przed wyjściem'});
  it('autor Opus sam zastępuje odrzuconą scenę w tej samej reklamie i zachowuje decyzję po wznowieniu',async()=>{
    const initial='An adult hand using the actual gray grooming glove on a fabric sofa in a bright room, complete coherent product and anatomy.';
    const alternative='Dry gray grooming glove with its rubber bristles resting on a folded sweater on an ordinary hallway table, no person present.';
    const headline='Sweter znów cały w sierści?';const body='Vexilo zbiera sierść gumowymi wypustkami.';const cta='Sprawdź rękawicę Vexilo →';
    let authorRecoveries=0;
    fake.queries(q=>{
      const label=q.metadata?.label;
      if(label==='Autor: tożsamość SKU i logo')return {data:{sku_identity:'Match reference 1: one gray pet grooming glove with rubber bristles, unchanged shape, scale, fabric and visible seams. No added parts, prints or product claims.',logo_description:'Exact original Vexilo logo from reference 2, with the original navy and warm orange colors.'}};
      if(label==='Autor: research → sytuacje')return {data:{situations:[{id:'c1',voice:'direct',source:'Raport: sierść na tkaninach',motivation:'Usunięcie sierści przed wyjściem.',moment:'Sweter znów w sierści.'}]}};
      if(label==='Autor: sytuacje → zamknięte słowa')return {data:{cta,drafts:[{id:'c1',voice:'direct',source:'Raport: sierść na tkaninach',motivation:'Usunięcie sierści przed wyjściem.',headline,body,rejected:[]}]}};
      if(label==='Autor: zamknięte słowa → oprawy i sceny')return {data:{placements:[{slot:'k1',copy_id:'c1',art:'editorial',context:initial}]}};
      if(label==='Autor: inna scena po odmowie'){authorRecoveries++;expect(q.prompt).toContain('safety system');expect(q.prompt).toContain(headline);return {data:{status:'replace_scene',reason:'A dry product-only scene removes the rejected human situation and preserves the selling argument.',context:alternative}};}
      if(label==='Autor ogląda render k1'){expect(q.prompt).toContain(alternative);return {data:{defect:null}};}
      return {data:{rodzaj:'opinie',streszczenie:'Sierść na ubraniach.',cytaty:[],bole:[],pragnienia:[],fakty:[],jezyk_klientow:[]}};
    });
    let images=0;fake.images(q=>{
      images++;
      if(q.prompt.includes(initial))return {state:'failed',error:{code:'model_rejected',status:400,message:'Your request was rejected by the safety system. safety_violations=[sexual].',retryable:false}};
      expect(q.prompt).toContain(alternative);for(const t of [headline,body,cta])expect(q.prompt).toContain(t);expect(q.images).toHaveLength(2);
      return {b64:nextImage()};
    });
    const {id}=await createStage(productId,'own',{request_id:randomUUID(),own:{job:'concepts',source:'research',count:1,render:true}});
    expect((await getSession(id)).input.options.own_scene_recovery_policy).toBe('author-scene-v1');
    expect((await getSession(id)).input.options).toMatchObject({own_review_policy:'whole-scene-v1',own_story_policy:'friend-post-v1'});
    await workerTick();await vi.waitFor(async()=>expect((await getSession(id)).status).toBe('completed'),{timeout:10000});
    const before=await ownView(productId);expect(before.creatives).toHaveLength(1);expect(before.concepts).toHaveLength(1);expect(before.creatives[0].status).toBe('done');
    expect(before.concepts[0].visible_text).toEqual([headline,body,cta]);expect(before.concepts[0].editorial.opus.scene_recovery.context).toBe(alternative);expect(before.concepts[0].editorial.opus.scene_recovery.original_context).toBe(initial);
    expect(images).toBe(2);expect(authorRecoveries).toBe(1);
    // Replay from the persisted refusal, simulating a restart immediately before saving the decision.
    const savedAsset=before.creatives[0].asset_id;
    await baza().query("UPDATE own_creatives SET status='queued' WHERE product_id=$1",[productId]);
    await baza().query("UPDATE own_concepts SET editorial=editorial #- '{opus,scene_recovery}' WHERE product_id=$1",[productId]);
    await baza().query("UPDATE app_sessions SET status='partial' WHERE id=$1",[id]);
    await resumeSession(id);await workerTick();await vi.waitFor(async()=>expect((await getSession(id)).status).toBe('completed'),{timeout:10000});
    const after=await ownView(productId);expect(after.creatives).toHaveLength(1);expect(after.creatives[0].asset_id).toBe(savedAsset);expect(after.concepts[0].editorial.opus.scene_recovery.context).toBe(alternative);
    expect(images).toBe(2);expect(authorRecoveries).toBe(1);
  });
  it('nowa metoda: pełny kontekst, najpierw copy, potem oprawy i równoległe rendery bez agenta i ocen',async()=>{
    fake.queries(body=>{expect(body.model).toBe('gpt-6.1-sol');expect(body.effort).toBe(body.metadata?.label==='Teksty reklam przed kompozycjami'?'medium':'low');
      expect(body.instructions).toContain(body.metadata?.label==='Teksty reklam przed kompozycjami'?'Na tym etapie zajmujesz się tylko tekstami':'Nie jesteś teraz copywriterem');
      for(const text of ['RAPORT-SUROWY','Ania, dwa koty','Rękawica 59 zł','Taśma nie działa','screen 2','Vexilo','#1F3A5F'])expect(body.prompt).toContain(text);
      expect(body.images).toHaveLength(3);return fastReply(body,[fastCopy('Sweter znów w sierści?'),fastCopy('Rolka znowu się kończy?'),fastCopy('Zbierasz sierść przed wyjściem?')]);});
    const s=await run({job:'concepts',source:'research',count:3,render:true},false,true);
    expect(s.status).toBe('completed');expect(s.input.options.own_fast_policy).toBe(OWN_FAST_POLICY);expect(s.input.options.own_copy_finish_policy).toBe('natural-voice-v1');expect(s.input.options.own_visual_policy).toBe('independent-art-v1');expect(s.input.options.agent_flow).toBeUndefined();
    expect(fake.calls.filter(c=>c.path==='/v1/queries')).toHaveLength(2);expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/images')).toHaveLength(3);
    expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(0);
    const v=await ownView(productId);expect(v.creatives).toHaveLength(3);expect(v.creatives.every(c=>c.status==='done'&&c.asset_id&&c.review===null)).toBe(true);
    expect(v.concepts.every(c=>c.generation_method===OWN_FAST_POLICY)).toBe(true);
    expect((await paidTools(s.id)).some(x=>['stage_agent','inspect_media'].includes(x.tool))).toBe(false);
    for(const call of fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/images')){expect(call.body.prompt).toContain(JSON.stringify(visualIdentity));expect(call.body.prompt).not.toContain('Palette accents:');expect(call.body.model).toBe('gpt-image-2.5-sunburst');expect(call.body.quality).toBe('high');expect(call.body.images).toHaveLength(2);}
  });
  it.each(['catalog-brand-v1','catalog-brand-v2'])('Mix wiąże formaty i zachowuje markę, copy oraz kontrakt wznowienia %s',async(catalogPolicy)=>{
    const texts=[fastCopy('Sweter znów w sierści?'),fastCopy('Rolka znowu się kończy?')];
    fake.queries(body=>{
      if(body.metadata.label==='Teksty i formaty z biblioteki'){
        expect(body.effort).toBe('medium');expect(body.prompt).toContain('RAPORT-SUROWY');
        expect(body.prompt).toContain('hot-girl-ig-stories');
        return {data:{product:identity,copy:texts.map((a,i)=>({id:`c${i+1}`,angle:a.angle,voice:'direct',visible_text:a.visible_text,primary_text:''})),
          placements:[{slot:'k1',copy_id:'c1',format_id:'headline-ads'},{slot:'k2',copy_id:'c2',format_id:'ugly-post-it-ads'}]}};
      }
      expect(body.effort).toBe('low');expect(body.prompt).not.toContain('RAPORT-SUROWY');
      expect(body.prompt).toContain('#1F3A5F');expect(body.prompt).toContain('headline-ads');expect(body.prompt).toContain('ugly-post-it-ads');
      return {data:{ads:['k2','k1'].map(slot=>({slot,image_prompt:'Rękawica i tekst w kompozycji przypisanego formatu.',...(body.schema.properties.ads.items.required.includes('visual_identity')?{visual_identity:visualIdentity}:{})}))}};
    });
    let renders=0;fake.images(()=>++renders===2?{state:'failed',error:{code:'model_rejected',status:400,message:'testowa odmowa',retryable:false}}:{b64:nextImage()});
    const s=await run({job:'concepts',source:'research',count:2,render:true},false,true,catalogPolicy);
    expect(s.status).toBe('partial');
    const saved=(await ownView(productId)).creatives.find(c=>c.status==='done')!.asset_id;
    await resumeSession(s.id);await workerTick();
    await vi.waitFor(async()=>expect((await getSession(s.id)).status).toBe('completed'),{timeout:8000});
    expect((await ownView(productId)).creatives.some(c=>c.asset_id===saved)).toBe(true);
    expect(renders).toBe(3);expect(s.input.options.own_visual_policy).toBe(catalogPolicy);
    const view=await ownView(productId);
    expect(view.concepts.map(c=>c.format_id).sort()).toEqual(['headline-ads','ugly-post-it-ads']);
    expect(view.concepts.map(c=>c.visible_text)).toEqual(expect.arrayContaining(texts.map(t=>t.visible_text)));
    for(const c of fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/images')){
      expect(c.body.prompt).toContain('approved palette');expect(c.body.prompt).toContain('#1F3A5F');
      expect(c.body.prompt).not.toContain('Brand colors may be accents, never');expect(c.body.images).toHaveLength(2);
    }
    expect(fake.calls.filter(c=>c.path==='/v1/queries')).toHaveLength(2);
    expect((await paidTools(s.id)).some(x=>['stage_agent','inspect_media'].includes(x.tool))).toBe(false);
  });
  it('jawny format relacji wiąże; cała osobista historia idzie na zdjęcie bez logo',async()=>{
    const story=['umyję kubek i znowu krople przy kranie','mam tu teraz matę, żeby nie wycierać co chwilę'];
    // Jawne „Z formatu” pisze autor studia (OWN_CATALOG_POLICY=STUDIO_POLICY): tekst i oprawa w jednej odpowiedzi.
    fake.queries(body=>{expect(body.metadata.label).toBe('Teksty i projekty reklam z researchu');
      return {data:{product:identity,copy:[{id:'c1',angle:'Wycieranie blatu',voice:'casual',visible_text:story,primary_text:''}],
        placements:[{slot:'k1',copy_id:'c1',format_id:'hot-girl-ig-stories',execution:'Relacja z telefonu przy kranie',image_prompt:'Zdjęcie z telefonu, naturalny domowy kadr i proste regularne napisy.'}]}};});
    const s=await run({job:'concepts',source:'format',format_id:'hot-girl-ig-stories',count:1,render:true},false,true,true);
    expect(s.status).toBe('completed');
    const view=await ownView(productId);expect(view.concepts[0].format_id).toBe('hot-girl-ig-stories');
    const image=fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/images')!.body;
    expect(image.images).toHaveLength(1);expect(image.prompt).toContain(JSON.stringify(story));expect(image.prompt).toContain('No designed brand palette, added logo');
  });
  it('Mix nie czyta starej biblioteki; zamknięty komplet SKU przechodzi do opraw i renderera',async()=>{
    const old=await session('own',{options:{}},{summary:'stare'});
    await ownStore.addAngles(productId,old,[{nazwa:'STARY-ANGLE',bol:'STARY-PROBLEM',obietnica:'STARA-OBIETNICA',hook:'',dla_kogo:''}]);
    const bundle={description:'Poduszka prostokątna i osobny wałek.',components:['Poduszka prostokątna','Osobny wałek']};
    const lookup=vi.spyOn(ownStore,'angle');
    fake.queries(body=>{
      expect(body.prompt).not.toContain('STARY-ANGLE');expect(body.prompt).not.toContain('STARA-OBIETNICA');
      if(body.metadata?.label==='Teksty reklam przed kompozycjami'){
        expect(body.instructions).not.toContain('w łagodnej formie:');
        expect(body.instructions).toContain('nie styl tekstu');
        return {data:{...fastReply(body,[fastCopy('Znowu szukasz ładowarki po ciemku?')]).data,product:bundle}};
      }
      expect(body.prompt).toContain(JSON.stringify(bundle));
      return fastReply(body,[fastCopy('Znowu szukasz ładowarki po ciemku?')]);
    });
    try{
      const s=await run({job:'concepts',source:'research',count:1,render:true},false,true);
      expect(s.status).toBe('completed');expect(lookup).not.toHaveBeenCalled();
      const image=fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/images')!;
      expect(image.body.prompt).toContain(JSON.stringify(bundle));
      expect((await ownView(productId)).concepts[0].editorial.fast.product).toEqual(bundle);
    }finally{lookup.mockRestore();}
  });
  it('nowe propozycje: jedno pytanie z pełnym researchem i SKU, bez obrazu/agenta; stare ID odrzucone przed kosztem',async()=>{
    const proposal={nazwa:'Sweter przed wyjściem',bol:'Sweter znowu cały w sierści.',obietnica:'Zbierasz sierść gumowymi wypustkami.',hook:'Sweter znów w sierści?',dla_kogo:'Właściciele kotów',z_opinii:false};
    fake.queries(body=>{
      expect(body.effort).toBe('medium');expect(body.images).toHaveLength(3);
      for(const part of ['RAPORT-SUROWY','Ania, dwa koty','Rękawica 59 zł','Taśma nie działa','Pet grooming glove','Vexilo','screen 2'])expect(body.prompt).toContain(part);
      expect(body.instructions).not.toContain('w łagodnej formie:');
      return {data:{product:identity,angle:[proposal]}};
    });
    const s=await run({job:'angles',count:3},false,true);
    expect(s.status).toBe('completed');expect(s.input.options.own_angle_policy).toBe(OWN_ARGUMENT_POLICY);
    expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/queries')).toHaveLength(1);
    expect(fake.calls.filter(c=>c.method==='POST'&&['/v1/images','/v1/sessions'].includes(c.path))).toHaveLength(0);
    const [a]=(await ownView(productId)).angles;expect(a.nazwa).toBe(proposal.nazwa);
    const start=()=>createStage(productId,'own',{request_id:randomUUID(),own:{job:'concepts',source:'research',angle_id:a.id,count:1,render:true}});
    const n=(await baza().query('SELECT count(*)::int n FROM app_sessions')).rows[0].n;
    // Exact product ownership, method, current research, and retirement are admission checks.
    await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{options,own_angle_policy}',to_jsonb('old'::text)) WHERE id=$1",[s.id]);
    await expect(start()).rejects.toThrow('wycofany');
    await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{options,own_angle_policy}',to_jsonb($2::text)) WHERE id=$1",[s.id,OWN_ARGUMENT_POLICY]);
    await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{previous_sessions,research}',to_jsonb($2::text)) WHERE id=$1",[s.id,randomUUID()]);
    await expect(start()).rejects.toThrow('starszego researchu');
    await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{previous_sessions,research}',to_jsonb($2::text)) WHERE id=$1",[s.id,s.input.previous_sessions.research]);
    await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{previous,supplier,selected_product,sku_id}',to_jsonb('foreign-sku'::text)) WHERE id=$1",[s.id]);
    await expect(start()).rejects.toThrow('SKU');
    await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{previous,supplier,selected_product,sku_id}',to_jsonb('sku-1'::text)) WHERE id=$1",[s.id]);
    await expect(assertCurrentAngle(baza(),randomUUID(),a.id)).rejects.toThrow('wycofany');
    await expect(assertCurrentAngle(baza(),productId,randomUUID())).rejects.toThrow('wycofany');
    await baza().query('UPDATE own_angles SET excluded=true WHERE id=$1',[a.id]);await expect(start()).rejects.toThrow('wycofany');
    expect((await baza().query('SELECT count(*)::int n FROM app_sessions')).rows[0].n).toBe(n);
    expect(fake.calls.filter(c=>c.path==='/v1/queries')).toHaveLength(1);
    expect((await ownView(productId)).angles).toEqual([]);
    expect(await ownStore.angle(a.id,productId)).toMatchObject({id:a.id}); // historical resume still resolves the original.
  });
  it('propozycje rozpoczęte bez wskazówek funkcji oferty zachowują dokładnie dawny kontrakt',async()=>{
    const {id}=await createStage(productId,'own',{request_id:randomUUID(),own:{job:'angles',count:3}});
    await baza().query("UPDATE app_sessions SET input=input #- '{options,own_offer_policy}' #- '{options,own_copy_finish_policy}' WHERE id=$1",[id]);
    fake.queries(body=>{
      expect(body.instructions).not.toContain('Funkcja z oferty i konstrukcja produktu wystarczają');
      expect(body.instructions).not.toContain('Pole voice określa FORMĘ');
      return {data:{product:identity,angle:[{nazwa:'Sweter przed wyjściem',bol:'Sweter znowu cały w sierści.',obietnica:'Zbierasz sierść wypustkami.',hook:'Sweter w sierści?',dla_kogo:'Właściciele kotów',z_opinii:false}]}};
    });
    await workerTick();await vi.waitFor(async()=>expect((await getSession(id)).status).toBe('completed'),{timeout:8000});
    expect(fake.calls.filter(c=>c.path==='/v1/queries')).toHaveLength(1);
    expect((await ownView(productId)).angles).toHaveLength(1);
  });
  it('v5 sprzed poprawki zachowuje dawny schema i klucz pisania po wznowieniu',async()=>{
    const {id}=await createStage(productId,'own',{request_id:randomUUID(),own:{job:'concepts',source:'research',count:1,render:true}});
    await baza().query("UPDATE app_sessions SET input=input #- '{options,own_writing_policy}' #- '{options,own_visual_policy}' WHERE id=$1",[id]);
    fake.queries(body=>{expect(body.schema.required).not.toContain('product');return fastReply(body,[fastCopy('Sweter znów w sierści?')]);});
    await workerTick();
    await vi.waitFor(async()=>expect((await getSession(id)).status).toBe('completed'),{timeout:8000});
    const steps=(await baza().query("SELECT arguments->>'step' AS step FROM app_calls WHERE session_id=$1 AND tool='own_step'",[id])).rows;
    expect(steps.some(c=>c.step==='copywriting-v5')).toBe(true);
  });
  it('jeden napisany tekst może dostać kilka opraw; obraz dostaje wyłącznie zamknięte copy',async()=>{
    const text=fastCopy('Sweter znów w sierści?');
    fake.queries(body=>body.metadata?.label==='Teksty reklam przed kompozycjami'?fastReply(body,[text]):{data:{ads:[
      {copy_id:'c1',visual_identity:visualIdentity,image_prompt:'Rękawica na swetrze przy drzwiach, pełne naturalne zdjęcie.',execution:'zdjęcie przed wyjściem'},
      {copy_id:'c1',visual_identity:visualIdentity,image_prompt:'Duża rękawica na jednolitym ciemnym tle, napis obok.',execution:'plakat produktowy'}]}});
    const s=await run({job:'concepts',source:'research',count:2,render:true},false,true);
    expect(s.status).toBe('completed');const view=await ownView(productId);
    expect(view.concepts.map(c=>c.visible_text)).toEqual([text.visible_text,text.visible_text]);
    expect(view.concepts.every(c=>c.editorial.fast.copy_id==='c1')).toBe(true);
    for(const c of fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/images'))expect(c.body.prompt).toContain(JSON.stringify(text.visible_text));
  });
  it('wznowienie zapisanego v4 zachowuje jego metodę pisania i klucz kroku',async()=>{
    fake.queries(body=>{
      if(body.metadata?.label==='Teksty reklam przed kompozycjami')expect(body.instructions).toContain('Nie projektujesz jeszcze grafik.');
      return fastReply(body,[fastCopy('Sweter znów w sierści?')]);});
    const {id}=await createStage(productId,'own',{request_id:randomUUID(),own:{job:'concepts',source:'research',count:1,render:true}});
    // Sesja z ery v4 miała niezależną oprawę (independent-art-v1); bieżący „research” pinuje autora Opus, którego v4 nie znała.
    await baza().query("UPDATE app_sessions SET input=jsonb_set(jsonb_set(input,'{options,own_fast_policy}',to_jsonb('copy-then-art-v4'::text)),'{options,own_visual_policy}',to_jsonb($2::text)) WHERE id=$1",[id,OWN_VISUAL_POLICY]);
    await workerTick();
    for(let i=0;i<200;i++){if(!['queued','running'].includes((await getSession(id)).status))break;await new Promise(r=>setTimeout(r,25));}
    expect((await getSession(id)).status).toBe('completed');
    const calls=(await baza().query("SELECT arguments->>'step' AS step FROM app_calls WHERE session_id=$1 AND tool='own_step'",[id])).rows;
    expect(calls.some(c=>c.step==='copywriting-v4')).toBe(true);
  });
  it('błąd jednego renderu zachowuje gotowe; jawne wznowienie nie powtarza copy ani pozostałych obrazów',async()=>{
    fake.queries(body=>fastReply(body,[fastCopy('Sierść na swetrze?'),fastCopy('Kolejny wkład?'),fastCopy('Wychodzisz z sierścią?')]));
    let images=0;fake.images(()=>++images===2?{state:'failed',error:{code:'model_rejected',status:400,message:'testowa odmowa',retryable:false}}:{b64:nextImage()});
    const s=await run({job:'concepts',source:'research',count:3,render:true},false,true);expect(s.status).toBe('partial');
    const saved=(await ownView(productId)).creatives.filter(c=>c.status==='done').map(c=>c.asset_id);expect(saved).toHaveLength(2);
    await resumeSession(s.id);await workerTick();
    for(let i=0;i<200;i++){if(!['queued','running'].includes((await getSession(s.id)).status))break;await new Promise(r=>setTimeout(r,25));}
    expect((await getSession(s.id)).status).toBe('completed');expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/queries')).toHaveLength(2);expect(images).toBe(4);
    expect((await ownView(productId)).creatives.map(c=>c.asset_id)).toEqual(expect.arrayContaining(saved));
  });
  it('render pierwszej grupy nie czeka na kompozycje kolejnej; pusty tekst posta może być null',async()=>{
    const events:string[]=[];let release!:()=>void;const gate=new Promise<void>(r=>release=r);
    const transport=globalThis.fetch;
    vi.stubGlobal('fetch',async(url:any,init:any)=>{
      if(String(url)===fake.url+'/v1/queries'&&JSON.parse(init.body).metadata?.label==='Kompozycje k4-k4'){await gate;events.push('copy-k4');}
      return transport(url,init);
    });
    fake.queries(body=>{
      if(body.metadata?.label==='Kompozycje k4-k4')expect(body.prompt).toContain('JUŻ ZAPLANOWANE OPRAWY TEJ SERII:\n[{"execution":');
      return fastReply(body,[{...fastCopy('Sweter znowu w sierści?'),primary_text:null},fastCopy('Rolka znowu się kończy?'),fastCopy('Sierść na spodniach?'),fastCopy('Wychodzisz z sierścią?')]);});
    fake.images(()=>{events.push('image');release();return {b64:nextImage()};});
    const s=await run({job:'concepts',source:'research',count:4,render:true},false,true);
    expect(s.status).toBe('completed');expect(events.indexOf('image')).toBeLessThan(events.indexOf('copy-k4'));
    expect((await ownView(productId)).concepts.every(c=>typeof c.copy_pl.primary_text==='string')).toBe(true);
  });
  it('historia na zdjęciu jest kreacją tej samej metody i renderuje całe copy bez dodawanego logo',async()=>{
    const story=['znowu sweter cały w sierści','przed wyjściem zbieram ją tą rękawicą'];
    fake.queries(body=>{expect(body.prompt).toContain('"executions":["reel-story"]');return fastReply(body,[{...fastCopy(story[0]),visible_text:story,branding:'none',execution:'relacja przed wyjściem'}]);});
    const s=await run({job:'concepts',source:'research',count:1,render:true,aspect:'9:16',portfolio:{mode:'selected',executions:['reel-story'],notes:''}},false,true);
    expect(s.status).toBe('completed');expect(s.input.options.own_fast_policy).toBe(OWN_FAST_POLICY);
    const image=fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/images')!.body;
    expect(image.images).toHaveLength(1);expect(image.prompt).toContain(JSON.stringify(story));
    expect(image.prompt).toContain('aspect ratio 9:16');expect(image.prompt).not.toContain('Make the hook visually dominant');
    const view=await ownView(productId);expect(view.creatives).toHaveLength(1);expect(view.concepts[0].generation_method).toBe(OWN_FAST_POLICY);
  });
  it('poprawka grafiki zachowuje dokładne copy i poprzedni obraz w historii',async()=>{
    fake.queries(body=>fastReply(body,[fastCopy('Sweter znów w sierści?')]));
    await run({job:'concepts',source:'research',count:1,render:true},false,true);const before=(await ownView(productId)).creatives[0];
    fake.queries(body=>fastReply(body,[{...fastCopy('Model nie powinien zmienić tego tekstu'),image_prompt:'Ciemna reklama studyjna, duża rękawica na tle grafitowej powierzchni i jasny tekst po prawej.'}]));
    const s=await run({job:'correct',creative_id:before.id,scope:'graphic',text:'Zmień na ciemną reklamę studyjną'},false,true);expect(s.status).toBe('completed');
    expect(s.input.options.own_base_image_policy).toBe('correction-v1');
    const corrected=(await baza().query("SELECT arguments FROM app_calls WHERE session_id=$1 AND tool='generate_image'",[s.id])).rows[0].arguments;
    expect(corrected.reference_asset_ids[0]).toBe(before.asset_id);expect(corrected.reference_asset_ids).toHaveLength(3);
    expect(corrected.prompt).toContain('original creative to edit; preserve all elements outside the requested correction');
    const art=fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/queries').at(-1)!.body;
    expect(art.images).toHaveLength(4);expect(art.prompt).toContain('oryginalna kreacja do poprawienia');
    const view=await ownView(productId);expect(view.creatives).toHaveLength(1);expect(view.creatives[0].asset_id).not.toBe(before.asset_id);
    expect(view.creatives[0].versions.some(v=>v.asset_id===before.asset_id)).toBe(true);
    expect(view.concepts.find(c=>c.id===view.creatives[0].concept_id)?.visible_text?.[0]).toBe('Sweter znów w sierści?');
  });

  it.each(['creatives','concepts','images'])('nowa seria: plan, copy i dokładny odbiór całości; równoważna lista finish %s',async(field)=>{
    agent(async(_run,call)=>{
      const ctx=await call('get_context');expect(ctx.portfolio_options.mode).toBe('mix');
      await call('record_portfolio',{arguments:[{id:'a1',audience:'właściciele kotów',context:'przed wyjściem z domu',annoyance:'sierść na ubraniach',stakes:'znowu trzeba czyścić sweter',mechanism:'gumowe wypustki zbierają sierść',benefit:'zbieranie sierści z tkaniny',sources:[{source:'report',quote:'właściciele kotów walczą z sierścią'}]}],
        slots:[{key:'k1',argument_id:'a1',execution:'typographic',copy_form:'direct',composition:'wielki napis i mały produkt',text_placement:'lewa połowa kadru',product_scale:'ćwierć wysokości zdjęcia',negative_space:'pusta prawa połowa',camera:'produkt sfotografowany z góry',lighting:'miękkie boczne światło',branding:'none',cta:'none',copy_reuse_from:null,physical_use:{in_use:false,setup:'Rękawica pokazana poza użyciem jako sam produkt.',checks:['Nie pokazuje zbierania sierści poza tkaniną.']}}]});
      const headline='Sweter znowu w sierści przed wyjściem?';
      await call('lock_copy',{key:'k1',angle:'sierść na swetrze przed wyjściem',slogan:headline,copy_pl:{headline,primary_text:benefit},image_prompt:'Plakat z dużą typografią po lewej i rękawicą po prawej.',visible_text:[headline,benefit],review:{relevant:true,natural:true,grounded:true,reason:'Konkretna irytacja właściciela kota i zastosowanie gumowej rękawicy.',marketing:marketing(headline)}});
      const img=await call('render_creative',{key:'k1'});
      await call('record_review',{key:'k1',asset_id:img.asset_id,visible_text:[headline,benefit],product_match:true,text_exact:true,rules_respected:true,nothing_invented:true,anatomy_correct:true,mobile_readable:true,art_direction:true,use_correct:true,brand_review:noBrand,issues:[],observations:['Produkt ma zgodne kształty i części SKU.','Nie ma postaci ani błędów anatomii.','Nagłówek jest zgodny co do litery.','Duży tekst da się odczytać na telefonie.','Realizacja ma duży napis po lewej i mały produkt.','Packshot: nie sugeruje użycia rękawicy poza tkaniną.']});
      await call('record_portfolio_review',{images:[{key:'k1',asset_id:img.asset_id}],diverse:true,copy_effective:true,marketing_issues:[],observations:[{key:'k1',what:'Plakat z dużym napisem i małą rękawicą obok niego.'}],comparisons:[],issues:[]});
      await call('finish',{result:{summary:'Gotowa reklama.',[field]:[{key:'k1',...(field==='concepts'?{image:{asset_id:img.asset_id}}:{asset_id:img.asset_id})}]}});
    });
    const result=await run({job:'concepts',source:'research',count:1,render:true,inspire:false},true);
    expect(agentErrors).toEqual([]);expect(result.status).toBe('completed');expect(result.result.rendered).toBe(1);
    expect(result.input.options.own_portfolio_policy).toBe('portfolio-v1');
    expect(result.input.options.own_marketing_policy).toBe(CUSTOMER_COPY_POLICY);
    const view=await ownView(productId);expect(view.concepts[0].editorial.portfolio).toMatchObject({policy:'portfolio-v1',execution:{execution:'typographic'},copy_review:{natural:true}});
    const calls=await paidTools(result.id);expect(calls.filter(x=>x.tool==='generate_image')).toEqual([{tool:'generate_image',n:1}]);expect(calls.filter(x=>['inspect_media','ad_brief'].includes(x.tool))).toEqual([]);
    expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(1);
  });

  it('niezaliczona seria zachowuje gotowe pozycje i wadliwy obraz do poprawki, bez ogłoszenia kompletu ani ponownych renderów',async()=>{
    let items:any[]=[];
    agent(async(_run,call)=>{
      if(!items.length){
        await call('get_context');
        await call('record_portfolio',{arguments:[{id:'a1',audience:'właściciele kotów',context:'przed wyjściem z domu',annoyance:'sierść na ubraniach',stakes:'czyszczenie swetra przed wyjściem',mechanism:'gumowe wypustki zbierają sierść',benefit:'zbieranie sierści z tkaniny',sources:[{source:'report',quote:'właściciele kotów walczą z sierścią'}]}],slots:[1,2].map(i=>({key:`k${i}`,argument_id:'a1',execution:'product-sketch',copy_form:'direct',composition:i===1?'duży napis i mały produkt':'duży produkt i mały napis',text_placement:i===1?'lewa połowa kadru':'prawy dolny róg',product_scale:'ćwierć wysokości zdjęcia',negative_space:'pusta prawa połowa',camera:'produkt sfotografowany z góry',lighting:'miękkie boczne światło',branding:'none',cta:'none',copy_reuse_from:null,physical_use:{in_use:false,setup:'Rękawica pokazana poza użyciem jako sam produkt.',checks:['Nie pokazuje zbierania sierści poza tkaniną.']}}))});
        for(const [i,headline] of [[1,'Sweter znowu w sierści przed wyjściem?'],[2,'Kanapa pełna sierści po drzemce kota?']] as const){
          const key=`k${i}`;
          await call('lock_copy',{key,angle:'sierść na tkaninach w domu',slogan:headline,copy_pl:{headline,primary_text:benefit},image_prompt:'Plakat z rękawicą i dużym napisem obok.',visible_text:[headline,benefit],review:{relevant:true,natural:true,grounded:true,reason:'Irytacja właściciela kota i zastosowanie produktu.',marketing:marketing(headline)}});
          const img=await call('render_creative',{key});
          await call('record_review',{key,asset_id:img.asset_id,visible_text:[headline,benefit],product_match:i===1,text_exact:true,rules_respected:true,nothing_invented:true,anatomy_correct:true,mobile_readable:true,art_direction:true,use_correct:true,brand_review:noBrand,issues:i===1?[]:['Rękawica ma inną konstrukcję niż SKU.'],observations:['Kształt rękawicy porównano ze zdjęciem SKU.','Brak ludzi i problemów anatomii.','Napis zgodny i czytelny na telefonie.','Produkt poza użyciem, zgodnie z planem.']});
          items.push({key,asset_id:img.asset_id});
        }
      }
      await call('finish',{result:{creatives:items}});
    });
    const s=await run({job:'concepts',source:'research',count:2,render:true,inspire:false},true);
    expect(agentErrors).toEqual([]);expect(s.status).toBe('partial');expect(s.result).toMatchObject({concepts_created:2,rendered:1,incomplete:true,portfolio_ready:false});
    expect(s.result.summary).toContain('wymaga jeszcze odbioru');
    const view=await ownView(productId);expect(view.creatives).toHaveLength(2);
    expect(view.creatives.filter(c=>c.status==='done')).toHaveLength(1);
    expect(view.creatives.find(c=>c.status==='error')).toMatchObject({asset_id:items[1].asset_id,review:{ready:false}});
    expect((await paidTools(s.id)).filter(x=>x.tool==='generate_image')).toEqual([{tool:'generate_image',n:2}]);
    await workerTick();expect((await paidTools(s.id)).filter(x=>x.tool==='generate_image')).toEqual([{tool:'generate_image',n:2}]);
  });

  it('kreacje z researchu: bez briefu, opisu zdjęcia i osobnej oceny — agent czyta surowy research, sam ocenia obraz; „Popraw” to kolejna wiadomość w tej samej sesji',async()=>{
    let context:any=null;let raport='';
    agent(async(_run,call)=>{
      context=await call('get_context');
      // Agent pobiera surowy dokument researchu pod podpisanym adresem.
      const doc=context.research.documents.find((x:any)=>x.rodzaj==='raport');const u=new URL(doc.url);
      raport=await (await stageAsset(new Request(doc.url),u.pathname.split('/')[3],doc.asset_id)).text();
      const items=[];
      for(const [n,p] of context.positions.entries()){
        const headline=n?'Sweter bez sierści w minutę':'Kanapa znowu w sierści?';
        const img=await call('render_creative',{key:p.key,image_prompt:'Kobieta przeciąga rękawicę po jasnej kanapie, nagłówek u góry.',visible_text:[headline]});
        expect(await zaliczona(call,p.key,img.asset_id,[headline])).toMatchObject({ready:true,issues:[]});
        // Agent bywa, że oddaje produkcję jako obiekt: aplikacja zapisuje ją jako tekst bez dodatkowej tury.
        items.push(kreacja(p.key,headline,img.asset_id,p.key==='k1'?{produkcja:{scena:'Kanapa w świetle dnia',warianty:['Bliżej dłoni','Szerszy kadr']}}:{}));
      }
      await call('finish',{result:{summary:'Dwie kreacje.',warnings:[],creatives:items}});
    });
    const first=await run({job:'concepts',source:'research',count:2,aspect:'4:5',medium:'obraz',render:true,inspire:true});
    expect(agentErrors).toEqual([]);
    expect(first.input.options.agent_flow).toBe('session_v1');
    expect([first.status,first.error]).toEqual(["completed",null]);
    expect(first.result).toMatchObject({own_job:'concepts',concepts_created:2,rendered:2,incomplete:false,summary:'Powstało 2 pomysłów. Narysowano 2 z 2 kreacji.'});
    // Kontekst sesji: surowy research (kluczowe fakty i dokumenty pod url), oferta i zdjęcia SKU, logo, wszystkie screeny — bez briefu.
    expect(context.positions.map((p:any)=>p.key)).toEqual(['k1','k2']);
    expect(context.brief).toBeUndefined();
    expect(context.research.key_facts).toEqual({audience:'właściciele kotów'});
    expect(context.research.documents.map((x:any)=>x.rodzaj)).toEqual(['raport','awatar','oferta','przekonania']);
    expect(raport).toContain('RAPORT-SUROWY');
    expect(context.sku).toMatchObject({title:'Pet grooming glove',variant:'Szara',sku_id:'sku-1',properties:[{name:'Materiał',value:'Guma'}],description:'Rękawica z gumowymi wypustkami.'});
    expect(context.sku.photos.map((p:any)=>p.selected)).toEqual([true,false]);expect(context.product.photo.asset_id).toBe(context.sku.photos[0].asset_id);
    expect(context.research_screens).toHaveLength(2);expect(context.research_screens.every((x:any)=>x.odczyt&&x.url.includes(`/api/stage/${first.id}/asset/`))).toBe(true);
    expect(context.brand.logo).not.toBeNull();
    const post=fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions');
    expect(post).toHaveLength(1);
    expect(post[0].body.mcp.servers[0].url).toContain(`/api/stage/${first.id}/mcp`);
    expect(post[0].body.prompt).toContain('Pozycja k1');expect(post[0].body.prompt).toContain('record_review');expect(post[0].body.prompt).not.toContain('check_creative');
    expect(post[0].body.prompt).not.toContain('RAPORT-SUROWY');expect(post[0].body.prompt).not.toContain('BRIEF REKLAMOWY');expect(post[0].body.prompt).not.toContain('briefem SKU');
    expect(post[0].body.prompt).toContain('zgodność z researchem i ofertą SKU');expect(post[0].body.prompt).toContain('czytasz je sam');
    // Żadnych pytań przygotowawczych (brief, opis zdjęcia) ani oceny obrazu osobnym modelem — tylko odczyt nieprzeczytanego screena.
    expect(asked).toEqual(['Odczyt screena do researchu']);
    expect(await paidTools(first.id)).toEqual([{tool:'generate_image',n:2},{tool:'own_step',n:1},{tool:'stage_agent',n:1}]);
    const steps=(await baza().query("SELECT arguments->>'step' AS step FROM app_calls WHERE session_id=$1 AND tool='own_step'",[first.id])).rows.map((r:any)=>r.step);
    expect(steps.every((x:string)=>x.startsWith('ekran-'))).toBe(true);
    const reviews=(await baza().query("SELECT paid,arguments,result FROM app_calls WHERE session_id=$1 AND tool='inspect_media'",[first.id])).rows;
    expect(reviews.map((r:any)=>[r.paid,r.arguments.reviewer,r.result.visual_analysis,r.result.result.publication_ready])).toEqual([[false,'agent','agent_own_view',true],[false,'agent','agent_own_view',true]]);
    const view=await ownView(productId);
    expect(view.concepts.map((c:any)=>[c.source,c.slogan,c.editorial?.approved,c.visible_text?.length,!!c.brief_key,!!c.typ,!!c.visual_style])).toEqual([
      ['research','Sweter bez sierści w minutę',true,1,true,true,true],['research','Kanapa znowu w sierści?',true,1,true,true,true]]);
    expect(view.creatives.map((c:any)=>[c.numer,c.status,!!c.asset_id,c.versions.length,c.review])).toEqual([[2,'done',true,1,{ready:true,product_match:true,issues:[]}],[1,'done',true,1,{ready:true,product_match:true,issues:[]}]]);
    // Samoocena na pliku jak dawna ocena (strażnicy publikacji): visual_review od agenta.
    const meta=(await baza().query('SELECT metadata FROM app_assets WHERE id=$1',[view.creatives[0].asset_id])).rows[0].metadata;
    expect(meta.visual_review).toMatchObject({product_match:true,publication_ready:true,reviewer:'agent',session_id:first.id});
    // Fakty sesji bez opisu wyglądu z pytania: zdjęcie to definitywne zdjęcie SKU.
    expect((await baza().query('SELECT facts FROM own_session_facts WHERE session_id=$1',[first.id])).rows[0].facts).toMatchObject({photo_asset_id:context.sku.photos[0].asset_id,wyglad:null});
    const c1=view.creatives.find((c:any)=>c.numer===1)!;
    expect((await baza().query("SELECT produkcja FROM own_concepts WHERE session_id=$1 AND produkcja IS NOT NULL",[first.id])).rows.map((r:any)=>r.produkcja)).toEqual(['scena: Kanapa w świetle dnia\nwarianty: Bliżej dłoni\nSzerszy kadr']);
    const gen=(await baza().query("SELECT arguments FROM app_calls WHERE session_id=$1 AND tool='generate_image' ORDER BY created_at LIMIT 1",[first.id])).rows[0].arguments;
    expect(gen.reference_asset_ids).toContain(context.product.photo.asset_id);expect(gen.prompt).toContain('„Kanapa znowu w sierści?”');expect(gen.name).toContain(String(first.id).slice(0,8));

    // „Popraw” przy kreacji 1: ta sama sesja środowiska, narzędzia pod pierwotnym adresem działają dla nowego zlecenia.
    let follow:any=null;
    agent(async(run,call)=>{
      expect(run.kind).toBe('message');
      follow=await call('get_context');
      const headline='Kanapa znowu w sierści?';
      const img=await call('render_creative',{key:'k1',image_prompt:'Ten sam układ, większy nagłówek nad kanapą, rękawica w dłoni.',visible_text:[headline]});
      await zaliczona(call,'k1',img.asset_id,[headline]);
      await call('finish',{result:{summary:'Poprawione.',creatives:[kreacja('k1',headline,img.asset_id)]}});
    });
    const second=await run({job:'correct',creative_id:c1.id,text:'Większy nagłówek'});
    expect(agentErrors).toEqual([]);
    expect(second.status).toBe('completed');
    expect(second.result).toMatchObject({own_job:'correct',incomplete:false,summary:expect.stringContaining('Poprawka gotowa')});
    expect(second.input.options.agent_conversation).toBe(first.id);
    expect(follow.own_job).toBe('correct');
    expect(follow.positions[0].images.map((i:any)=>i.rola)).toContain('Kreacja wyjściowa (ta, którą zmieniamy)');
    expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(1);
    const e1=(await baza().query("SELECT provider_checkpoint->>'sesja' AS sesja FROM app_calls WHERE session_id=$1 AND tool='stage_agent'",[first.id])).rows[0].sesja;
    expect((await baza().query("SELECT provider_checkpoint->>'sesja' AS sesja FROM app_calls WHERE session_id=$1 AND tool='stage_agent'",[second.id])).rows[0].sesja).toBe(e1);
    const messages=fake.calls.filter(c=>c.method==='POST'&&c.path===`/v1/sessions/${e1}/messages`);
    expect(messages).toHaveLength(1);expect(messages[0].body.prompt).toContain('NOWE ZLECENIE OPERATORKI W TEJ SAMEJ ROZMOWIE');
    const after=await ownView(productId);const fixed=after.creatives.find((c:any)=>c.id===c1.id)!;
    expect([fixed.numer,fixed.status,fixed.versions.length,fixed.concept_id===c1.concept_id]).toEqual([1,'done',2,false]);
    expect(after.concepts.find((c:any)=>c.id===fixed.concept_id)).toMatchObject({source:'idea',parent_creative_id:c1.id,pattern_asset_id:c1.asset_id});
    expect(asked).toEqual(['Odczyt screena do researchu']);
    // Narzędzia zamkniętego zlecenia nie działają, gdy nic go nie kontynuuje.
    const server=fake.sessions.get(e1)!.body.mcp.servers[0];
    const closed=await (await stageMcp(new Request(server.url,{method:'POST',headers:{authorization:server.headers.Authorization},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'get_context',arguments:{}}})}),first.id)).json();
    expect(closed.result.isError).toBe(true);
  });

  it('niezaliczona samoocena: aplikacja odsyła obraz agentowi w tej samej sesji, poprawka zapisuje się w tej samej kreacji',async()=>{
    let turn=0;let bad:any=null;const headline='Kanapa znowu w sierści?';
    agent(async(_run,call)=>{
      turn++;
      if(turn===1){
        const img=await call('render_creative',{key:'k1',image_prompt:'Kobieta przeciąga rękawicę po jasnej kanapie, nagłówek u góry.',visible_text:[headline]});
        // Agent widzi literówkę na swoim obrazie i zapisuje to — ale (błędnie) oddaje ten obraz.
        bad=await call('record_review',{key:'k1',asset_id:img.asset_id,visible_text:[headline],product_match:true,text_exact:false,rules_respected:true,nothing_invented:true,
          issues:['Nagłówek ma literówkę: „Sierśc” zamiast „Sierść”.'],observations:['Produkt zgodny.']});
        await expect(call('record_review',{key:'k1',asset_id:img.asset_id,visible_text:[headline],product_match:true,issues:[]})).rejects.toThrow(/każdy punkt listy KONTROLA/);
        await call('finish',{result:{summary:'Gotowe.',creatives:[kreacja('k1',headline,img.asset_id)]}});
        return;
      }
      const prior=(await baza().query("SELECT result->'assets'->0->>'id' AS id FROM app_calls WHERE tool='generate_image' ORDER BY created_at DESC LIMIT 1")).rows[0].id;
      const fixed=await call('render_creative',{key:'k1',fix:'Popraw literówkę w nagłówku.',base_asset_id:prior,visible_text:[headline]});
      expect(await zaliczona(call,'k1',fixed.asset_id,[headline])).toMatchObject({ready:true});
      await call('finish',{result:{summary:'Poprawione.',creatives:[kreacja('k1',headline,fixed.asset_id,{corrected:true})]}});
    });
    const s=await run({job:'concepts',source:'idea',idea:'Kot śpi na czystej kanapie, obok rękawica pełna sierści.',count:1,aspect:'1:1',medium:'obraz',render:true});
    expect(agentErrors).toEqual([]);
    expect(bad).toMatchObject({ready:false,issues:['Nagłówek ma literówkę: „Sierśc” zamiast „Sierść”.']});
    expect(s.status).toBe('completed');expect(s.result).toMatchObject({concepts_created:1,rendered:1,incomplete:false});
    const messages=fake.calls.filter(c=>c.method==='POST'&&/\/v1\/sessions\/[^/]+\/messages$/.test(c.path));
    expect(messages).toHaveLength(1);expect(messages[0].body.prompt).toMatch(/ocena obrazu nie przeszła: Nagłówek ma literówkę/);
    expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(1);
    const view=await ownView(productId);
    expect(view.creatives).toHaveLength(1);
    expect(view.creatives[0]).toMatchObject({status:'done',review:{ready:true}});
    expect(view.creatives[0].versions).toEqual([expect.objectContaining({auto_fixed:true,review:expect.objectContaining({ready:true})})]);
    expect(view.concepts[0]).toMatchObject({source:'idea',aspect:'1:1',visible_text:['Kanapa znowu w sierści?']});
    const fixCall=(await baza().query("SELECT arguments FROM app_calls WHERE session_id=$1 AND tool='generate_image' ORDER BY created_at DESC LIMIT 1",[s.id])).rows[0].arguments;
    expect(fixCall.reference_asset_ids[0]).not.toBe(view.creatives[0].asset_id);expect(fixCall.prompt).toContain('Popraw literówkę');
    // Niezaliczona ocena zostaje w księdze i na pliku; żadnej oceny osobnym modelem.
    expect(asked.filter(x=>x!=='Odczyt screena do researchu')).toEqual([]);
    expect((await baza().query("SELECT count(*)::int AS n FROM app_calls WHERE session_id=$1 AND tool='inspect_media' AND (paid OR arguments->>'reviewer' IS DISTINCT FROM 'agent')",[s.id])).rows[0].n).toBe(0);
  });

  /** Agent, który każdą pozycję pisze, rysuje i sam ocenia. */
  const pelnyAgent=(headlines:string[],seen?:any[])=>agent(async(_run,call)=>{
    const ctx=await call('get_context');seen?.push(ctx);const items=[];
    for(const [n,p] of ctx.positions.entries()){
      const headline=headlines[n%headlines.length];
      const img=await call('render_creative',{key:p.key,image_prompt:'Kobieta przeciąga rękawicę po jasnej kanapie, nagłówek u góry.',visible_text:[headline]});
      await zaliczona(call,p.key,img.asset_id,[headline]);
      items.push(kreacja(p.key,headline,img.asset_id));
    }
    await call('finish',{result:{summary:'Gotowe.',creatives:items}});
  });

  it('„Podobne” i „Narysuj ponownie” kontynuują sesję, w której powstała kreacja; regeneracja zachowuje numer i wersje',async()=>{
    pelnyAgent(['Kanapa znowu w sierści?','Sweter bez sierści w minutę','Sierść z fotela w minutę']);
    const first=await run({job:'concepts',source:'research',count:1,aspect:'4:5',medium:'obraz',render:true,inspire:false});
    expect(first.status).toBe('completed');
    const c1=(await ownView(productId)).creatives[0];
    pelnyAgent(['Sweter bez sierści w minutę','Sierść z fotela w minutę']);
    const similar=await run({job:'variations',creative_id:c1.id,mode:'blisko',count:2});
    expect(agentErrors).toEqual([]);
    expect(similar.result).toMatchObject({own_job:'variations',concepts_created:2,rendered:2,incomplete:false});
    let view=await ownView(productId);
    expect(view.creatives.map((c:any)=>[c.numer,c.status])).toEqual([[3,'done'],[2,'done'],[1,'done']]);
    expect(view.concepts.filter((c:any)=>c.parent_creative_id===c1.id).map((c:any)=>c.pattern_asset_id)).toEqual([c1.asset_id,c1.asset_id]);
    const redo=await run({job:'rerender',creative_id:c1.id});
    expect(redo.result).toMatchObject({own_job:'rerender',regenerated:1,total:1,incomplete:false});
    view=await ownView(productId);const again=view.creatives.find((c:any)=>c.id===c1.id)!;
    expect([again.numer,again.status,again.versions.length,again.versions[0].asset_id,again.versions[1].regeneration_session_id]).toEqual([1,'done',2,c1.asset_id,redo.id]);
    expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(1);
    expect(fake.calls.filter(c=>c.method==='POST'&&/\/messages$/.test(c.path))).toHaveLength(2);
    expect([similar.input.options.agent_conversation,redo.input.options.agent_conversation]).toEqual([first.id,first.id]);
    expect(asked).toEqual(['Odczyt screena do researchu']);
  });

  it('rozmowy nieznanej już środowisku (404) nie wznawiamy: „Popraw” idzie nową sesją z kreacją wyjściową w poleceniu',async()=>{
    pelnyAgent(['Kanapa znowu w sierści?']);
    const first=await run({job:'concepts',source:'research',count:1,aspect:'4:5',medium:'obraz',render:true,inspire:false});
    const c1=(await ownView(productId)).creatives[0];
    const e1=(await baza().query("SELECT provider_checkpoint->>'sesja' AS sesja FROM app_calls WHERE session_id=$1 AND tool='stage_agent'",[first.id])).rows[0].sesja;
    fake.sessions.delete(e1);
    const fixed=await run({job:'correct',creative_id:c1.id,text:'Jaśniejsze tło'});
    expect(agentErrors).toEqual([]);
    expect([fixed.status,fixed.input.options.agent_conversation]).toEqual(['completed',undefined]);
    const posts=fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions');
    expect(posts).toHaveLength(2);expect(posts[1].body.prompt).toContain('KREACJA WYJŚCIOWA');expect(posts[1].body.mcp.servers[0].url).toContain(`/api/stage/${fixed.id}/mcp`);
    expect((await baza().query("SELECT fingerprint,status FROM app_calls WHERE session_id=$1 AND tool='stage_agent' ORDER BY created_at",[fixed.id])).rows.map((r:any)=>r.status)).toEqual(['failed','complete']);
    expect((await ownView(productId)).creatives.find((c:any)=>c.id===c1.id)).toMatchObject({status:'done',versions:[expect.anything(),expect.anything()]});
  });

  it('pomysł bez obrazu, potem „Narysuj” i wycięcie na białe tło — każde jako jedna sesja z samooceną',async()=>{
    agent(async(_run,call)=>{const ctx=await call('get_context');
      await call('finish',{result:{creatives:ctx.positions.map((p:any)=>kreacja(p.key,'Kanapa znowu w sierści?',undefined as any,{asset_id:null}))}});});
    const ideas=await run({job:'concepts',source:'research',count:1,aspect:'4:5',medium:'obraz',render:false,inspire:false});
    expect(ideas.result).toMatchObject({concepts_created:1,rendered:0,incomplete:false});
    const concept=(await ownView(productId)).concepts[0];expect((await ownView(productId)).creatives).toEqual([]);
    agent(async(_run,call)=>{const ctx=await call('get_context');const k=ctx.positions[0].key;
      const img=await call('render_creative',{key:k});await zaliczona(call,k,img.asset_id);
      await call('finish',{result:{creatives:[{key:k,asset_id:img.asset_id,corrected:false}]}});});
    const drawn=await run({job:'render',concept_ids:[concept.id]});
    expect(agentErrors).toEqual([]);
    expect(drawn.result).toMatchObject({own_job:'render',summary:'Wyrenderowano 1 z 1 kreacji.',incomplete:false});
    expect((await ownView(productId)).creatives.map((c:any)=>[c.concept_id,c.status,c.review?.ready])).toEqual([[concept.id,'done',true]]);
    const photo=(await baza().query("SELECT result->'selected_product'->>'selected_image_asset_id' AS id FROM app_sessions WHERE stage='supplier'")).rows[0].id;
    agent(async(_run,call)=>{const img=await call('render_creative',{key:'k1'});
      expect(await call('record_review',{key:'k1',asset_id:img.asset_id,product_match:true,issues:[],observations:['Ten sam produkt, czysta biel.']})).toMatchObject({ready:true});
      await call('finish',{result:{summary:'Białe tło.',cutout_asset_id:img.asset_id}});});
    const cut=await run({job:'cutout',asset_id:photo});
    expect(cut.result).toMatchObject({own_job:'cutout',cutout_ok:true,issues:[]});
    const gen=(await baza().query("SELECT arguments FROM app_calls WHERE session_id=$1 AND tool='generate_image'",[cut.id])).rows[0].arguments;
    expect([gen.purpose,gen.reference_asset_ids,gen.aspect_ratio]).toEqual(['product',[photo],'1:1']);
    expect((await ownView(productId)).facts).toMatchObject({photo_asset_id:cut.result.cutout_asset_id,photo_manual:true});
    expect(asked).toEqual(['Odczyt screena do researchu']);
  });

  it('angle i rada do zasady jako sesja; odczyt screenów zostaje szybkimi pytaniami',async()=>{
    agent(async(_run,call)=>{
      const ctx=await call('get_context');expect(ctx.research_screens).toHaveLength(2);expect(ctx.research.documents).toHaveLength(4);
      await call('finish',{result:{summary:'Angle.',angles:[{nazwa:'Kanapa bez sierści',bol:'Sierść wraca na kanapę codziennie.',obietnica:'Zbierasz ją w minutę.',hook:'Kanapa znowu w sierści?',dla_kogo:'Właściciele kotów'},
        {nazwa:'Sweter do wyjścia',bol:'Sierść na swetrze przed wyjściem.',obietnica:'Czysty sweter od ręki.',hook:'Sierść na swetrze?',dla_kogo:'Pracujący z kotem w domu'}]}});
    });
    const angles=await run({job:'angles',count:3});
    expect(agentErrors).toEqual([]);
    expect(angles.status).toBe('completed');expect(angles.result).toMatchObject({own_job:'angles',angles:expect.any(Array),screens_used:2});
    expect((await ownView(productId)).angles).toEqual([]); // Legacy jobs finish, but cannot repopulate the active library.
    agent(async(_run,call)=>{await call('finish',{result:{summary:'Rada.',rada:{ok:false,uwagi:'Warunek wyklucza sceny, o które chodzi.',tresc:'Kanapa przed i po ma ten sam kolor i splot.',kiedy:'',powtarza:null}}});});
    const advice=await run({job:'rule_advice',tresc:'kanapa taka sama',kiedy:'scena z kanapą'});
    expect(advice.result).toMatchObject({own_job:'rule_advice',rada:{ok:false,tresc:'Kanapa przed i po ma ten sam kolor i splot.',kiedy:''}});
    // Kolejna rada kontynuuje rozmowę doradcy, a odczyt screenów idzie dalej szybkimi pytaniami, bez sesji agenta.
    agent(async(_run,call)=>{await call('finish',{result:{rada:{ok:true,uwagi:'',tresc:'kanapa taka sama',kiedy:'',powtarza:null}}});});
    const again=await run({job:'rule_advice',tresc:'kanapa taka sama',kiedy:''});
    expect(again.input.options.agent_flow).toBe('session_v1');expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(2);
    const screens=await run({job:'screens',again:true});
    expect(screens.input.options.agent_flow).toBeUndefined();expect(screens.result).toMatchObject({own_job:'screens',screens_read:2});
    expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(2);
  });

  it('zasady na gotowych kreacjach: sprawdzenie, „Popraw zaznaczone” i „Zastosuj do wszystkich” jako sesje — agent ocenia, rysuje od nowa i sam sprawdza',async()=>{
    pelnyAgent(['Kanapa znowu w sierści?','Sweter bez sierści w minutę']);
    await run({job:'concepts',source:'research',count:2,aspect:'4:5',medium:'obraz',render:true,inspire:false});
    await addRule(productId,'Kanapa przed i po ma ten sam kolor i splot.','');
    const [c2,c1]=(await ownView(productId)).creatives;expect([c1.numer,c2.numer]).toEqual([1,2]);
    const ocena=(zlamana:boolean)=>[{numer:1,dotyczy:true,zlamana,co:zlamana?'Po lewej szara tkanina, po prawej brązowa.':''}];
    const numer=(p:any)=>Number(String(p.label).match(/nr (\d+)/)![1]);
    // 1. Sprawdzenie: agent ogląda każdą kreację i zapisuje ocenę każdej zasady; nic nie rysuje.
    let ctx:any=null;
    agent(async(_run,call)=>{ctx=await call('get_context');
      for(const p of ctx.positions){const current=p.images[0].asset_id;await call('record_rules',{key:p.key,asset_id:current,zasady:ocena(numer(p)===2)});}
      await expect(call('render_creative',{key:ctx.positions[0].key})).rejects.toThrow(/tylko oceniasz pod zasady/);
      await call('finish',{result:{summary:'Sprawdzone.'}});});
    const check=await run({job:'rules_check'});
    expect(agentErrors).toEqual([]);
    expect(check.input.options.agent_flow).toBe('session_v1');
    expect(check.result).toMatchObject({own_job:'rules_check',summary:'Zasady łamie 1 z 2 kreacji. Zaznacz je i kliknij „Popraw zaznaczone”.'});
    expect(ctx.rules).toEqual([{numer:1,tresc:'Kanapa przed i po ma ten sam kolor i splot.',kiedy:''}]);
    expect(ctx.positions.map((p:any)=>[numer(p),p.images.map((i:any)=>i.rola)])).toEqual([[2,['Obecna kreacja — oceń ją pod zasady',expect.stringContaining('Zdjęcie produktu SKU')]],[1,['Obecna kreacja — oceń ją pod zasady',expect.stringContaining('Zdjęcie produktu SKU')]]]);
    let view=await ownView(productId);
    expect(view.creatives.map((c:any)=>[c.numer,c.rules_result?.do_poprawy,c.rules_result?.zasady])).toEqual([[2,true,[{numer:1,dotyczy:true,zlamana:true,co:'Po lewej szara tkanina, po prawej brązowa.'}]],[1,false,[{numer:1,dotyczy:true,zlamana:false,co:''}]]]);
    // 2. „Popraw zaznaczone”: zapisana ocena wystarcza; render od nowa z naruszeniem w poleceniu, samoocena i ocena zasad nowego obrazu.
    agent(async(_run,call)=>{const c=await call('get_context');const p=c.positions[0];
      const img=await call('render_creative',{key:p.key});
      await zaliczona(call,p.key,img.asset_id);
      await call('record_rules',{key:p.key,asset_id:img.asset_id,zasady:ocena(false)});
      await call('finish',{result:{summary:'Poprawione.',creatives:[{key:p.key,asset_id:img.asset_id,corrected:false}]}});});
    const fix=await run({job:'rules_fix',creative_ids:[c2.id,c1.id]});
    expect(agentErrors).toEqual([]);
    expect(fix.result).toMatchObject({own_job:'rules_fix',summary:'Poprawiono 1 kreacji pod zasady.',warnings:['Kreacja 1 nie łamie zasad — pominięta.']});
    const gen=(await baza().query("SELECT arguments FROM app_calls WHERE session_id=$1 AND tool='generate_image'",[fix.id])).rows[0].arguments;
    expect(gen.prompt).toContain('THE PREVIOUS RENDER OF THIS CREATIVE BROKE THE RULES');expect(gen.prompt).toContain('Po lewej szara tkanina, po prawej brązowa.');expect(gen.prompt).toContain('„Sweter bez sierści w minutę”');
    view=await ownView(productId);const fixed=view.creatives.find((c:any)=>c.id===c2.id)!;
    expect([fixed.numer,fixed.status,fixed.versions.length,fixed.concept_id,fixed.review?.ready,fixed.rules_result?.do_poprawy]).toEqual([2,'done',2,c2.concept_id,true,false]);
    // 3. „Zastosuj do wszystkich”: agent ocenia obie, jedna łamie po zmianie zasady — rysuje ją od nowa; pierwsza próba nie oddana → odesłanie.
    await addRule(productId,'Rękawica jest w dłoni kobiety.','');
    let turn=0;
    agent(async(_run,call)=>{turn++;const c=await call('get_context');
      if(turn===1){for(const p of c.positions)await call('record_rules',{key:p.key,asset_id:p.images[0].asset_id,zasady:[...ocena(false),{numer:2,dotyczy:true,zlamana:numer(p)===1,co:numer(p)===1?'Rękawica leży na stole.':''}]});
        await call('finish',{result:{summary:'Ocenione.'}});return;}
      const p=c.positions.find((x:any)=>numer(x)===1);const img=await call('render_creative',{key:p.key});
      await zaliczona(call,p.key,img.asset_id);await call('record_rules',{key:p.key,asset_id:img.asset_id,zasady:[...ocena(false),{numer:2,dotyczy:true,zlamana:false,co:''}]});
      await call('finish',{result:{summary:'Poprawione.',creatives:[{key:p.key,asset_id:img.asset_id}]}});});
    const apply=await run({job:'rules_apply'});
    expect(agentErrors).toEqual([]);
    expect(apply.result).toMatchObject({own_job:'rules_apply',summary:'Sprawdzono 2 kreacji: 1 łamało zasady, poprawiono i sprawdzono 1. Poprzednie wersje można przywrócić „Cofnij”.'});
    const messages=fake.calls.filter(c=>c.method==='POST'&&/\/messages$/.test(c.path));
    expect(messages.at(-1)!.body.prompt).toMatch(/kreacja łamie zasadę — narysuj ją od nowa/);
    view=await ownView(productId);
    expect(view.creatives.map((c:any)=>[c.numer,c.status,c.versions.length,c.rules_result?.do_poprawy])).toEqual([[2,'done',2,false],[1,'done',2,false]]);
    // Bez pytań do osobnego modelu: zasady i obraz ocenia agent.
    expect(asked).toEqual(['Odczyt screena do researchu']);
    expect((await baza().query("SELECT count(*)::int AS n FROM app_calls WHERE tool='own_step' AND arguments->>'step' LIKE 'zasady-%'")).rows[0].n).toBe(0);
  });

  it('zasady: kreacja sprzed aktualnego researchu, która łamie zasadę, jest pisana od nowa (nowy tekst, scena i obraz), jak w łańcuchu',async()=>{
    pelnyAgent(['Kanapa znowu w sierści?']);
    await run({job:'concepts',source:'research',count:1,aspect:'4:5',medium:'obraz',render:true,inspire:false});
    const [c1]=(await ownView(productId)).creatives;
    await baza().query("UPDATE own_concepts SET brief_key='starszy-research' WHERE id=$1",[c1.concept_id]);
    await addRule(productId,'Rękawica jest w dłoni kobiety.','');
    let ctx:any=null;const headline='Sierść z kanapy w minutę';
    agent(async(_run,call)=>{ctx=await call('get_context');const p=ctx.positions[0];
      await call('record_rules',{key:p.key,asset_id:c1.asset_id,zasady:[{numer:1,dotyczy:true,zlamana:true,co:'Rękawica leży na stole.'}]});
      await expect(call('render_creative',{key:p.key})).rejects.toThrow(/image_prompt/);
      const img=await call('render_creative',{key:p.key,image_prompt:'Kobieta w rękawicy przeciąga dłonią po kanapie, nagłówek u góry.',visible_text:[headline]});
      await zaliczona(call,p.key,img.asset_id,[headline]);
      await call('record_rules',{key:p.key,asset_id:img.asset_id,zasady:[{numer:1,dotyczy:true,zlamana:false,co:''}]});
      await call('finish',{result:{summary:'Od nowa.',creatives:[kreacja(p.key,headline,img.asset_id)]}});});
    const apply=await run({job:'rules_apply'});
    expect(agentErrors).toEqual([]);
    expect(apply.result).toMatchObject({own_job:'rules_apply',summary:'Sprawdzono 1 kreacji: 1 łamało zasady, poprawiono i sprawdzono 1. Poprzednie wersje można przywrócić „Cofnij”.'});
    expect(ctx.positions[0].images.map((i:any)=>i.rola)).toEqual(['Obecna kreacja — oceń ją pod zasady',expect.stringContaining('Zdjęcie produktu SKU')]);
    const prompt=fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions').at(-1)!.body.prompt;
    expect(prompt).toContain('sprzed aktualnego researchu');expect(prompt).toContain('=== REDAKCJA ===');
    const gen=(await baza().query("SELECT arguments FROM app_calls WHERE session_id=$1 AND tool='generate_image'",[apply.id])).rows[0].arguments;
    expect(gen.prompt).toContain('Rękawica leży na stole.');expect(gen.prompt).toContain(`„${headline}”`);
    const view=await ownView(productId);const again=view.creatives.find((c:any)=>c.id===c1.id)!;
    expect([again.numer,again.status,again.versions.length,again.concept_id===c1.concept_id,again.versions[1].regeneration_session_id,again.rules_result?.do_poprawy]).toEqual([1,'done',2,false,apply.id,false]);
    expect(view.concepts.find((c:any)=>c.id===again.concept_id)).toMatchObject({slogan:headline,editorial:{approved:true},visible_text:[headline]});
  });

  it('tekst do Meta jako sesja: agent ogląda kreację i czyta research sam; propozycje zapisane przy kreacji jak w łańcuchu',async()=>{
    pelnyAgent(['Kanapa znowu w sierści?']);
    const first=await run({job:'concepts',source:'research',count:1,aspect:'4:5',medium:'obraz',render:true,inspire:false});
    const c1=(await ownView(productId)).creatives[0];let ctx:any=null;
    agent(async(run,call)=>{expect(run.kind).toBe('message');ctx=await call('get_context');
      await call('finish',{result:{summary:'Teksty.',propozycje:[{chwyt:'czarny_charakter',hook:'Kanapa znowu w sierści?',tekst:'Kanapa znowu w sierści? Rękawica zbiera ją w minutę.\n\nSprawdź.',dlaczego:'Ból z researchu.'}]}});});
    const meta=await run({job:'meta_text',creative_id:c1.id,count:1});
    expect(agentErrors).toEqual([]);
    expect(meta.input.options.agent_flow).toBe('session_v1');expect(meta.input.options.agent_conversation).toBe(first.id);
    expect(meta.result).toMatchObject({own_job:'meta_text',summary:'Tekst reklamy gotowy.'});
    expect(ctx.creative).toMatchObject({numer:1,slogan:'Kanapa znowu w sierści?',url:expect.stringContaining('/asset/')});
    expect(ctx.research.documents).toHaveLength(4);expect(ctx.chwyty.map((x:any)=>x.id)).toContain('czarny_charakter');
    const prompt=fake.calls.filter(c=>c.method==='POST'&&/\/messages$/.test(c.path)).at(-1)!.body.prompt;
    expect(prompt).toContain('TEKST GŁÓWNY');expect(prompt).not.toContain('RAPORT-SUROWY');
    const saved=(await ownView(productId)).creatives[0].meta_text;
    expect(saved.propozycje).toEqual([expect.objectContaining({chwyt:'czarny_charakter',nazwa:'Czarny charakter i wybawca',hook:'Kanapa znowu w sierści?'})]);
    expect(asked).toEqual(['Odczyt screena do researchu']);
  });

  it('biblioteka inspiracji jako sesja: agent dobiera niszę i reklamy przez GetHookd w twardym budżecie 5 kredytów; zapis w dawnym kształcie',async()=>{
    let ctx:any=null;let niches:any=null;let found:any=null;let saved:any=null;
    agent(async(_run,call)=>{ctx=await call('get_context');niches=await call('gethookd_niches');
      found=await call('inspiration_search',{niche:'51',page:1,limit:15});
      saved=await call('save_inspirations',{niche_ids:['51'],niche_name:'Zwierzęta',queries:['pet hair remover'],ad_ids:['901','902','903','904','905','999']});
      await call('finish',{result:{summary:'Biblioteka.'}});});
    const s=await run({job:'inspirations'});
    expect(agentErrors).toEqual([]);
    expect(s.input.options.agent_flow).toBe('session_v1');
    expect(ctx).toMatchObject({own_job:'inspirations',niche:null,niche_fixed:false,library_size:0,gethookd_credits_left:5});
    expect(niches.niches).toEqual(expect.arrayContaining([{id:'51',name:'Pets'},{id:'511',name:'Pets › Grooming'}]));
    expect(found.ads.map((a:any)=>[a.id,a.brand,a.media_type])).toEqual([['901','Furbo','image'],['902','Furbo','image'],['903','Furbo','image'],['904','Lintie','video'],['905','Pawsy','image']]);
    // Te same reguły co w łańcuchu: bez filmów, najwyżej 2 reklamy jednej marki, tylko z wyników tego zlecenia.
    expect(saved).toMatchObject({niche:{key:'51',name:'Zwierzęta',queries:['pet hair remover']},added:3,in_library:3});
    expect(saved.skipped).toEqual(expect.arrayContaining([expect.stringMatching(/^999: nie ma jej/),expect.stringMatching(/^903: film, powtórka/),expect.stringMatching(/^904: film, powtórka/)]));
    expect(s.result).toMatchObject({own_job:'inspirations',niche:{key:'51',name:'Zwierzęta'},inspirations:3,added:3,summary:'Do biblioteki niszy „Zwierzęta” dodano 3 reklam 2 marek. Razem: 3.'});
    const view=await ownView(productId);
    expect(view.inspiration.niche).toEqual({key:'51',name:'Zwierzęta',queries:['pet hair remover']});
    expect(view.inspiration.items.map((i:any)=>[i.ad_id,i.brand_name,!!i.asset_id])).toEqual(expect.arrayContaining([['901','Furbo',true],['902','Furbo',true],['905','Pawsy',true]]));
    const row=await getSession(s.id);
    expect([row.budget_gethookd_units,row.used_gethookd_units]).toEqual([500,30]);
    expect(hookd.map(p=>p.name)).toEqual(['list_niches','search_ads']);
    expect(asked).toEqual([]);
    // Pełna biblioteka bez „więcej” nic nie kupuje i nie zaczyna sesji.
    for(let i=0;i<9;i++)await baza().query("INSERT INTO own_inspirations(niche_key,niche_name,ad_id,brand_name,media_url) VALUES('51','Zwierzęta',$1,'X','https://cdn.test/x.png')",[`x${i}`]);
    const full=await run({job:'inspirations'});
    expect(full.result).toMatchObject({own_job:'inspirations',added:0,inspirations:12,summary:'Biblioteka niszy „Zwierzęta” ma już 12 reklam — nowe kreacje z researchu biorą z niej układy.'});
    expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/sessions')).toHaveLength(1);
  });

  it('„10 z marki”, seria wariacji z formatu i scenariusz wideo — każde jako jedna sesja, w dawnym kształcie wyniku',async()=>{
    // Reklamy marki źródłowej z etapu „Reklamy konkurencji”: dwie zdjęciowe i film.
    const ads=await session('ads',{},{summary:'a'});
    const media=async(n:number)=>(await saveAsset(productId,ads,{bytes:png(`color=c=0x${n}${n}4466:s=80x100`),name:`ad-${n}.png`,mimeType:'image/png',kind:'source'})).id;
    await baza().query('UPDATE app_sessions SET result=$2 WHERE id=$1',[ads,{summary:'a',ads:[{id:71,media_type:'image',media_asset_ids:[await media(1)],title:'Glove ad',brand:{name:'Src'}},
      {id:72,media_type:'video',media_asset_ids:[],title:'Video ad'},{id:73,media_type:'image',media_asset_ids:[await media(2)],title:'Second ad',brand:{name:'Src'}}]}]);
    const seen:any[]=[];
    pelnyAgent(['Kanapa znowu w sierści?','Sweter bez sierści w minutę'],seen);
    const auto=await run({job:'auto_source'});
    expect(agentErrors).toEqual([]);
    expect(auto.input.options.agent_flow).toBe('session_v1');
    expect(auto.result).toMatchObject({own_job:'auto_source',concepts_created:2,rendered:2,incomplete:false,series_id:expect.any(String)});
    expect(seen[0].positions.map((p:any)=>p.images.map((i:any)=>i.rola))).toEqual([[expect.stringContaining('Zdjęcie produktu SKU'),expect.stringContaining('Wzór z innej skutecznej reklamy')],[expect.stringContaining('Zdjęcie produktu SKU'),expect.stringContaining('Wzór z innej skutecznej reklamy')]]);
    let view=await ownView(productId);
    expect(view.series.map((x:any)=>[x.tryb,x.id])).toEqual([['odwzorowanie',auto.result.series_id]]);
    expect(view.concepts.map((c:any)=>[c.source,c.pattern_ad_id,c.seria_id])).toEqual([['pattern','73',auto.result.series_id],['pattern','71',auto.result.series_id]]);
    const parent=view.creatives.find((c:any)=>c.numer===1)!;
    // Seria „wariacje” z formatu biblioteki: kreacja wyjściowa jako obraz pozycji, format wybrany przez operatorkę.
    seen.length=0;
    agent(async(_run,call)=>{const ctx=await call('get_context');seen.push(ctx);const p=ctx.positions[0];
      expect((await call('format_instruction',{format_id:'grid-style-statics'})).format_id).toBe('grid-style-statics');
      const img=await call('render_creative',{key:p.key,image_prompt:'Siatka czterech kadrów: kanapa, sweter, fotel, auto — rękawica w każdym.',visible_text:['Sierść wszędzie? Nie dziś.']});
      await zaliczona(call,p.key,img.asset_id,['Sierść wszędzie? Nie dziś.']);
      await call('finish',{result:{creatives:[kreacja(p.key,'Sierść wszędzie? Nie dziś.',img.asset_id,{image_prompt:'Siatka czterech kadrów: kanapa, sweter, fotel, auto — rękawica w każdym.',format_id:'grid-style-statics',
        format_uzasadnienie:{powod:'Ten sam argument w czterech sytuacjach.',warunki:'Mamy zdjęcie SKU i sytuacje z researchu.',zrodla:[]}})]}});});
    const series=await run({job:'concepts',source:'format',count:1,format_id:'grid-style-statics',render:true,seria:{tryb:'wariacje',parent_creative_id:parent.id}});
    expect(agentErrors).toEqual([]);
    expect(series.result).toMatchObject({own_job:'concepts',concepts_created:1,rendered:1,series_id:expect.any(String)});
    expect(seen[0].positions[0].images.map((i:any)=>i.rola)).toContain('Kreacja wyjściowa serii — rozwijasz ją według formatu');
    expect(seen[0].formats.every((f:any)=>f.medium==='obraz')).toBe(true);
    view=await ownView(productId);
    expect(view.series.find((x:any)=>x.id===series.result.series_id)).toMatchObject({tryb:'wariacje',parent_creative_id:parent.id,format_id:'grid-style-statics'});
    expect(view.concepts.find((c:any)=>c.seria_id===series.result.series_id)).toMatchObject({source:'format',format_id:'grid-style-statics',parent_creative_id:parent.id,medium:'obraz'});
    // Scenariusz wideo z formatu: bez renderu, scenariusz w polu produkcja.
    agent(async(_run,call)=>{const ctx=await call('get_context');seen.push(ctx);const p=ctx.positions[0];expect(p.render).toBe(false);
      await expect(call('render_creative',{key:p.key,image_prompt:'Kadr okładki filmu z rękawicą na kanapie.',visible_text:['Test']})).rejects.toThrow(/bez obrazu/);
      await call('finish',{result:{creatives:[kreacja(p.key,'Sprawdziłam tę rękawicę na kanapie',undefined as any,{asset_id:null,image_prompt:'Kadr okładki: dłoń w rękawicy na kanapie pełnej sierści.',format_id:'amateur-investigation-ads',
        produkcja:['Scena 1: zbliżenie na sierść na kanapie.','Scena 2: jedno pociągnięcie rękawicą.'],format_uzasadnienie:{powod:'Śledztwo amatorskie pasuje do bólu.',warunki:'Nagrywa operatorka.',zrodla:[]}})]}});});
    const video=await run({job:'concepts',source:'format',medium:'wideo',format_id:'amateur-investigation-ads',count:1,render:true});
    expect(agentErrors).toEqual([]);
    expect(video.result).toMatchObject({own_job:'concepts',summary:'Powstało 1 scenariusz.',concepts_created:1,rendered:0,incomplete:false});
    expect(seen.at(-1).formats.every((f:any)=>f.medium==='wideo')).toBe(true);
    const scen=(await ownView(productId)).concepts.find((c:any)=>c.medium==='wideo');
    expect(scen).toMatchObject({source:'format',format_id:'amateur-investigation-ads',produkcja:'Scena 1: zbliżenie na sierść na kanapie.\nScena 2: jedno pociągnięcie rękawicą.'});
    expect((await baza().query("SELECT count(*)::int AS n FROM app_calls WHERE session_id=$1 AND tool='generate_image'",[video.id])).rows[0].n).toBe(0);
    expect(asked).toEqual(['Odczyt screena do researchu']);
  });
});
