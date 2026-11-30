import {beforeAll,beforeEach,afterAll,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {baza,initDb,closeDb} from '../db';
import {saveAsset} from '../assets';
import {ownSessionPlugin} from './session';
import {writeJournal,journal,lockedSlot,renderBinding,assertPortfolioReady} from './session-portfolio';
import {digest} from './portfolio';
import {CUSTOMER_COPY_POLICY} from './customer-copy';

let photo:string,logo:string,assetDir:string;let s:any;let plan:any;let generated=0;let deps:any;
vi.mock('./chain',async()=>{const actual=await vi.importActual<any>('./chain');return {...actual,renderCtx:async()=>({facts:{photo_asset_id:photo},logo,brand:{name:'Vesora'},rules:[]})};});
const enabled=!!process.env.TEST_DATABASE_URL;const pid='00000000-0000-4000-8000-0000000000c1';const search='00000000-0000-4000-8000-0000000000c2';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6yPAAAAAASUVORK5CYII=','base64');
const argument={id:'a1',audience:'osoby pakujące walizkę',context:'pakowanie przed lotem w domu',annoyance:'niepewna masa walizki',stakes:'wyciąganie rzeczy przy odprawie',mechanism:'waga na uchwycie bagażu',benefit:'pomiar przed podróżą',sources:[{source:'report',quote:'walizka jest za ciężka'}]};
const execution={key:'k1',argument_id:'a1',execution:'typographic',copy_form:'direct',composition:'duży napis po lewej i mały produkt po prawej',text_placement:'lewy pionowy pas',product_scale:'25 procent wysokości kadru',negative_space:'pusta dolna połowa',camera:'studyjne ujęcie z góry',lighting:'jedna miękka lampa z boku',branding:'none',cta:'none',copy_reuse_from:null};
const copy={key:'k1',angle:'ważenie bagażu jeszcze w domu',slogan:'Za ciężka walizka przy odprawie?',copy_pl:{hook:'Za ciężka walizka przy odprawie?'},image_prompt:'Plakat z wagą bagażową i zamkniętą walizką, tekst po lewej.',visible_text:['Za ciężka walizka przy odprawie?'],review:{relevant:true,natural:true,grounded:true,reason:'Konkretna irytacja przed lotem i zwykłe zastosowanie produktu.'}};
const currentCopy=()=>({...copy,copy_pl:{hook:copy.slogan,primary_text:'Zważ bagaż jeszcze w domu, zanim wyjdziesz na lotnisko.'},visible_text:[copy.slogan,'Zważ bagaż jeszcze w domu, zanim wyjdziesz na lotnisko.'],review:{...copy.review,marketing:{argument_id:'a1',source:argument.sources[0],problem_span:'Za ciężka walizka przy odprawie',benefit_span:'Zważ bagaż jeszcze w domu',purchase_reason:'Podróżny chce uniknąć wyciągania rzeczy z walizki przy odprawie.',alternatives:[{hook:'Walizka zna ciężar podróży.',why_weaker:'Personifikacja bagażu nie nazywa ryzyka przekroczenia limitu przy odprawie.'}],why_this_hook:'Pytanie o ciężką walizkę przy odprawie od razu wskazuje irytującą sytuację podróżnego.'}}});
const call=(name:string,args:any)=>ownSessionPlugin(deps).handle(s,name,args);
const check=(assetId:string,ok=true)=>call('record_review',{key:'k1',asset_id:assetId,visible_text:copy.visible_text,product_match:true,text_exact:true,rules_respected:true,nothing_invented:true,anatomy_correct:ok,mobile_readable:true,art_direction:true,issues:[],observations:['Waga ma zgodne części i kolory SKU.','Brak postaci, anatomia nie ma usterek.','Nagłówek odczytany dokładnie jak lista.','Duże litery czytelne w podglądzie telefonu.','Asymetryczny plakat realizuje plan.']});
describe.skipIf(!enabled)('Portfolio — PostgreSQL, narzędzia i wznowienia',()=>{
  beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.APP_SESSION_SECRET='test';assetDir=await mkdtemp(join(tmpdir(),'portfolio-assets-'));process.env.ASSET_DIR=assetDir;await initDb();});
  beforeEach(async()=>{
    await baza().query('TRUNCATE ai_product_search_sessions CASCADE');
    await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[search,randomUUID()]);
    await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,1,'Waga','w','w','example.com/w','https://example.com/w','',30,'Src','{}','P','R','R','N')",[pid,search]);
    const input={options:{own_portfolio_policy:'portfolio-v1',own:{job:'concepts',source:'research',count:1}},previous:{research:{documents:{raport_asset_id:'r'}}}};
    s=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'own','t','t',$3,'running') RETURNING *",[randomUUID(),pid,input])).rows[0];
    photo=(await saveAsset(pid,s.id,{bytes:png,name:'sku.png',mimeType:'image/png',kind:'source'})).id;
    logo=(await saveAsset(pid,s.id,{bytes:Buffer.concat([png,Buffer.from([1])]),name:'logo.png',mimeType:'image/png',kind:'generated'})).id;
    plan={version:3,kind:'creatives',slots:[{key:'k1',render:true,mode:'new',plan:{typ:'portfolio',patternAsset:null},aspect:'4:5'}]};
    await writeJournal(s,'own_plan',plan,'plan');generated=0;
    deps={store:{researchScreens:async()=>[],concepts:async()=>[]},readAssetText:async()=> 'Nie wiadomo czy walizka jest za ciężka.',progress:async()=>{},toolCall:async(_s:any,name:string,req:any)=>{
      generated++;const asset=await saveAsset(pid,s.id,{bytes:png,name:`generated-${generated}.png`,mimeType:'image/png',kind:'generated'});
      await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,result,finished_at) VALUES($1,$2,$3,$4,true,'complete',$5,now())",[s.id,name,digest(req),req,{assets:[asset]}]);return {assets:[asset]};}};
  });
  afterAll(async()=>{await closeDb();await rm(assetDir,{recursive:true,force:true});});
  it('plan i copy blokują obraz; ponowne wywołanie po wznowieniu nie kupuje nowego renderu',async()=>{
    await expect(call('render_creative',{key:'k1'})).rejects.toThrow(/record_portfolio/);expect(generated).toBe(0);
    await call('record_portfolio',{arguments:[argument],slots:[execution]});
    await expect(call('render_creative',{key:'k1'})).rejects.toThrow(/lock_copy/);expect(generated).toBe(0);
    await call('lock_copy',copy);const image:any=await call('render_creative',{key:'k1'});
    await closeDb();const replay:any=await call('render_creative',{key:'k1'});expect(replay).toMatchObject({asset_id:image.asset_id,replayed:true});expect(generated).toBe(1);
    await expect(call('generate_image',{})).rejects.toThrow(/wyłącznie render_creative/);
    await expect(call('render_creative',{key:'k1',visible_text:['inne hasło']})).rejects.toThrow(/zamkniętego copy/);
  });
  it('anatomia blokuje indywidualny odbiór, a cała seria musi mieć osobną aktualną ocenę',async()=>{
    await call('record_portfolio',{arguments:[argument],slots:[execution]});await call('lock_copy',copy);const image:any=await call('render_creative',{key:'k1'});
    expect(await check(image.asset_id,false)).toMatchObject({ready:false});
    const review={images:[{key:'k1',asset_id:image.asset_id}],diverse:true,observations:[{key:'k1',what:'Duży napis po lewej i niewielka waga po prawej.'}],comparisons:[],issues:[]};
    await expect(call('record_portfolio_review',review)).rejects.toThrow(/najpierw zaliczona record_review/);
    await check(image.asset_id);await expect(assertPortfolioReady(s,plan,[image])).rejects.toThrow(/Brak zaliczonej oceny całej serii/);
    await call('record_portfolio_review',review);await expect(assertPortfolioReady(s,plan,[{key:'k1',asset_id:image.asset_id}])).resolves.toBeUndefined();
    const c={...copy,slogan:'Sprawdź masę walizki przed odprawą',copy_pl:{hook:'Sprawdź masę walizki przed odprawą'},visible_text:['Sprawdź masę walizki przed odprawą']};
    await call('lock_copy',c);await expect(renderBinding(s,'k1',image.asset_id)).rejects.toThrow(/nie odpowiada/);
    await expect(assertPortfolioReady(s,plan,[{key:'k1',asset_id:image.asset_id}])).rejects.toThrow(/innych obrazów/);
  });
  it('zmiana planu unieważnia copy i stare obrazy; dokładna wersja zostaje w historii',async()=>{
    await call('record_portfolio',{arguments:[argument],slots:[execution]});await call('lock_copy',copy);const first=await lockedSlot(s,'k1');
    await call('record_portfolio',{arguments:[argument],slots:[{...execution,composition:'duży produkt na środku i mały napis na dole'}]});
    await expect(lockedSlot(s,'k1')).rejects.toThrow(/aktualnego planu/);
    expect(await journal(s,'own_copy_history',first.copy.hash)).toMatchObject({copy:{slogan:copy.slogan}});
  });
  it('zakres grafika zamraża copy, zakres tekst zamraża zaakceptowany kontrakt i scenę',async()=>{
    const id='00000000-0000-4000-8000-0000000000f1';
    deps.store.creative=async()=>({id,review:{ready:true},concept_id:'source'});deps.store.concept=async()=>copy;
    plan.edit={scope:'graphic',creative_id:id,execution,image_prompt:copy.image_prompt};await writeJournal(s,'own_plan',plan,'plan');
    await expect(call('record_portfolio',{arguments:[argument],slots:[execution]})).rejects.toThrow(/copy_reuse_from/);
    await call('record_portfolio',{arguments:[argument],slots:[{...execution,copy_reuse_from:`creative:${id}`} ]});
    await expect(call('lock_copy',{...copy,copy_pl:{hook:'Zmienione hasło'}})).rejects.toThrow();
    await expect(call('lock_copy',{...copy,image_prompt:'Nowa fotografia w podróży, tekst z zaakceptowanej kreacji.'})).resolves.toMatchObject({locked:true});
    // A failed image still has approved copy. Correcting its graphic must not
    // force a new marketing argument or silently mark the image accepted.
    deps.store.creative=async()=>({id,review:{ready:false},concept_id:'source'});
    deps.store.concept=async()=>({...copy,editorial:{approved:true,portfolio:{copy_review:copy.review}}});
    await expect(call('lock_copy',copy)).resolves.toMatchObject({locked:true});
    plan.edit.scope='copy';await writeJournal(s,'own_plan',plan,'plan');
    await expect(call('record_portfolio',{arguments:[argument],slots:[{...execution,camera:'inne ujęcie z bliska'}]})).rejects.toThrow(/kontrakt graficzny/);
    await call('record_portfolio',{arguments:[argument],slots:[execution]});
    await expect(call('lock_copy',{...copy,image_prompt:'Nowy kadr z walizką i wagą pod innym kątem.'})).rejects.toThrow(/image_prompt/);
  });
  it('limit dwóch poprawek nie blokuje odbioru już kupionej trzeciej próby',async()=>{
    await call('record_portfolio',{arguments:[argument],slots:[execution]});await call('lock_copy',copy);const first:any=await call('render_creative',{key:'k1'});
    await call('render_creative',{key:'k1',fix:'Zmień łamanie wierszy na dwie linie.',base_asset_id:first.asset_id});
    const args={key:'k1',fix:'Powiększ tekst i zwiększ wolną przestrzeń.',base_asset_id:first.asset_id};
    const third:any=await call('render_creative',args);expect(generated).toBe(3);
    expect(await call('render_creative',args)).toMatchObject({asset_id:third.asset_id,replayed:true});expect(generated).toBe(3);
    await expect(call('render_creative',{...args,fix:'Jeszcze inna kompozycja tekstu.'})).rejects.toThrow(/dwie poprawki/);expect(generated).toBe(3);
  });
  it('nowa redakcja odrzuca sam parametr SKU i ogólne trzy deklaracje przed generowaniem',async()=>{
    s.input.options.own_marketing_policy=CUSTOMER_COPY_POLICY;
    s.input.previous.supplier={selected_product:{parameter:'Maximum weighing: 50kg'}};
    await expect(call('record_portfolio',{arguments:[{...argument,sources:[{source:'sku',quote:'Maximum weighing: 50kg'}]}],slots:[execution]})).rejects.toThrow(/Sam parametr SKU/);
    await call('record_portfolio',{arguments:[argument],slots:[execution]});
    await expect(call('lock_copy',copy)).rejects.toThrow(/review.marketing/);expect(generated).toBe(0);
  });
  it('subtelna marka ma oryginalne logo także w poprawce, a brak zgodności blokuje gotowość',async()=>{
    s.input.options.own_marketing_policy=CUSTOMER_COPY_POLICY;
    await call('record_portfolio',{arguments:[argument],slots:[{...execution,branding:'subtle'}]});const c=currentCopy();await call('lock_copy',c);
    const image:any=await call('render_creative',{key:'k1'});
    const req=(await baza().query("SELECT arguments FROM app_calls WHERE session_id=$1 AND tool='generate_image' ORDER BY created_at DESC LIMIT 1",[s.id])).rows[0].arguments;
    expect(req.reference_asset_ids).toEqual([photo,logo]);
    const a={key:'k1',asset_id:image.asset_id,visible_text:c.visible_text,product_match:true,text_exact:true,rules_respected:true,nothing_invented:true,anatomy_correct:true,mobile_readable:true,art_direction:true,issues:[],observations:['Waga ma zgodne części i kolory SKU.','Brak postaci, anatomia nie ma usterek.','Tekst jest odczytany zgodnie z listą.','Duże litery są czytelne na telefonie.']};
    await expect(call('record_review',a)).rejects.toThrow(/brand_review/);
    const brand={logo_asset_id:logo,logo_matches:false,palette_respected:true,observation:'Zamiast oryginalnego znaku wstawiono nowy napis Vesora innym krojem.'};
    expect(await call('record_review',{...a,brand_review:brand})).toMatchObject({ready:false});
    await expect(call('record_review',{...a,brand_review:{...brand,logo_asset_id:photo}})).rejects.toThrow(/inny plik logo/);
    expect(await call('record_review',{...a,brand_review:{...brand,logo_matches:true,observation:'Znak Vesora ma zgodne litery, proporcje i kolor jak referencyjny oryginał.'}})).toMatchObject({ready:true});
    const fixed:any=await call('render_creative',{key:'k1',base_asset_id:image.asset_id,fix:'Przywróć dokładnie oryginalne logo, resztę zachowaj.'});
    const correction=(await baza().query("SELECT arguments FROM app_calls WHERE session_id=$1 AND tool='generate_image' ORDER BY created_at DESC LIMIT 1",[s.id])).rows[0].arguments;
    expect(correction.reference_asset_ids).toEqual([image.asset_id,photo,brand.logo_asset_id]);expect(fixed.asset_id).toBeTruthy();
  });
  it('różnorodna seria nadal nie jest gotowa z niezaliczonymi treściami marketingowymi',async()=>{
    s.input.options.own_marketing_policy=CUSTOMER_COPY_POLICY;
    await call('record_portfolio',{arguments:[argument],slots:[execution]});const c=currentCopy();await call('lock_copy',c);const image:any=await call('render_creative',{key:'k1'});
    await call('record_review',{key:'k1',asset_id:image.asset_id,visible_text:c.visible_text,product_match:true,text_exact:true,rules_respected:true,nothing_invented:true,anatomy_correct:true,mobile_readable:true,art_direction:true,brand_review:{logo_asset_id:null,logo_matches:true,palette_respected:true,observation:'Brak dodanego znaku marki i CTA zgodnie z kontraktem none.'},issues:[],observations:['Waga ma zgodne części i kolory SKU.','Brak postaci, anatomia nie ma usterek.','Tekst odczytany zgodnie z zamkniętą listą.','Duże litery czytelne w podglądzie telefonu.']});
    const r={images:[{key:'k1',asset_id:image.asset_id}],diverse:true,observations:[{key:'k1',what:'Duży napis i mała waga w asymetrycznym układzie.'}],comparisons:[],issues:[]};
    await expect(call('record_portfolio_review',r)).rejects.toThrow(/copy_effective/);
    expect(await call('record_portfolio_review',{...r,copy_effective:false,marketing_issues:[{key:'k1',what:'Hak wymaga tłumaczenia problemu klienta.'}]})).toMatchObject({ready:false});
    await expect(assertPortfolioReady(s,plan,[{key:'k1',asset_id:image.asset_id}])).rejects.toThrow(/Brak zaliczonej/);
    expect(await call('record_portfolio_review',{...r,copy_effective:true,marketing_issues:[]})).toMatchObject({ready:true});
  });
  it('plan v4 wymaga kontraktu użycia, a zgodny kształt nie zastępuje use_correct',async()=>{
    plan.version=4;await writeJournal(s,'own_plan',plan,'plan');
    await expect(call('record_portfolio',{arguments:[argument],slots:[execution]})).rejects.toThrow(/physical_use/);
    await call('record_portfolio',{arguments:[argument],slots:[{...execution,physical_use:{in_use:true,setup:'Pasek przełożony przez uchwyt, napięty, walizka zawieszona nad podłogą.',checks:['Walizka nie dotyka podłogi ani innej podpory.']}}]});
    await call('lock_copy',copy);const image:any=await call('render_creative',{key:'k1'});
    await expect(check(image.asset_id)).rejects.toThrow(/use_correct/);
    expect(await call('record_review',{key:'k1',asset_id:image.asset_id,visible_text:copy.visible_text,product_match:true,text_exact:true,rules_respected:true,nothing_invented:true,anatomy_correct:true,mobile_readable:true,art_direction:true,use_correct:false,issues:[],observations:['Produkt ma zgodny kształt i kolory.','Walizka stoi na podłodze mimo kontraktu.','Brak postaci ani błędów anatomii.','Napisy są zgodne i czytelne na telefonie.']})).toMatchObject({ready:false,issues:['Niepoprawne fizyczne użycie produktu w scenie.']});
  });
});
