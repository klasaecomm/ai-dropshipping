import { describe,it,expect,vi } from 'vitest';
import { researchPrompt,parseResearch,runResearch,RESEARCH_PERSUASION_POLICY } from './research-single';
import { type ChainDeps } from './fleet-chain';
import { BladFloty } from './flota-blad';
import { facts,researchReply } from './test-fixtures/research-single';
import * as M from './research-methodology';

function harness(reply=researchReply){
 const calls:any[]=[];const docs:any[]=[];let finished:any;
 const session:any={id:'s1',product_id:'p1',status:'running',deadline_at:new Date(Date.now()+3600000).toISOString(),input:{product:{name:'Lampka',landing_page:'https://shop.example/lampka'},options:{research_flow:'single_v2'},previous:{store:{url:'https://shop.example/lampka',snapshot_asset_id:'snap'}}}};
 const deps={
  reserve:vi.fn(async(_s,tool,args)=>{const prior=calls.find(c=>JSON.stringify(c.args)===JSON.stringify(args));if(prior)return {...prior,cached:true};const c={id:'c1',tool,args,status:'reserved',provider_checkpoint:null as any};calls.push(c);return c;}),
  complete:vi.fn(async(call,result)=>{Object.assign(calls.find(c=>c.id===call.id),{status:'complete',result});}),
  checkpoint:vi.fn(async(call,data)=>{const c=calls.find(c=>c.id===call.id);c.provider_checkpoint={...c.provider_checkpoint,...data};}),
  discard:vi.fn(async(ids,error)=>{for(const id of ids)Object.assign(calls.find(c=>c.id===id),{status:'failed',error});}),
  failCall:vi.fn(async(call,error,known)=>{Object.assign(calls.find(c=>c.id===call.id),{status:known?'failed':'uncertain',error});}),
  progress:vi.fn(),getSession:vi.fn(async()=>session),finishResult:vi.fn(async(_s,result)=>{finished=result;}),
  readAssetText:vi.fn(async()=>'<main><p>'+ 'Łagodne światło lampki, prawdziwe informacje o produkcie. '.repeat(8)+'</p></main>'),
  saveDocument:vi.fn(async(_s,name,body)=>{const id='doc'+docs.length;docs.push({id,name,body});return {id};}),toolCall:vi.fn(),shuttingDown:()=>false,sleep:vi.fn(),
  fleet:{pytanie:vi.fn()},
 };
 // Atrapa sesji środowiska wykonawczego (ChainDeps.sesje): to samo zlecenie, odczyt i stan co w środowisku.
 const api={
  zacznijSesje:vi.fn(async(task:any)=>{expect(calls[0].status).toBe('reserved');expect(calls[0].provider_checkpoint.submission_key).toBe(task.operationId);return {sesja:'run1',przebieg:'run1',maszyna:null};}),
  dopiszDoSesji:vi.fn(),znajdzZlecenie:vi.fn(),zatrzymajSesje:vi.fn(),
  stanSesji:vi.fn(async()=>{expect(calls[0].provider_checkpoint.sesja).toBe('run1');return {status:'ok',sesja:'thread1',przebieg:'run1',kosztUsd:.1,odpowiedz:reply,maszyna:null};}),
 };
 return {deps:{...deps,sesje:()=>api} as unknown as ChainDeps,mocks:{...deps,fleet:{...deps.fleet,...api}},session,calls,docs,get finished(){return finished;}};
}
describe('jeden prompt i jedna sesja researchu',()=>{
 it('restart środowiska przy zleceniu: czeka i zleca jeszcze raz tym samym kluczem, bez nieznanego wyniku',async()=>{
  const h=harness();let tries=0;const first=h.mocks.fleet.zacznijSesje.getMockImplementation()!;
  h.mocks.fleet.zacznijSesje.mockImplementation(async(task:any)=>{if(++tries<3)throw new BladFloty('Środowisko wykonawcze HTTP 503 unavailable: API restarting',503);return first(task);});
  await runResearch(h.session,h.deps);
  expect(tries).toBe(3);expect(new Set(h.mocks.fleet.zacznijSesje.mock.calls.map((c:any)=>c[0].operationId)).size).toBe(1);
  expect(h.calls[0].status).toBe('complete');expect(h.mocks.fleet.znajdzZlecenie).not.toHaveBeenCalled();
 });
 it('submits all research instructions once and saves all documents and facts without another model turn',async()=>{
  const h=harness();await runResearch(h.session,h.deps);
  expect(h.mocks.fleet.zacznijSesje).toHaveBeenCalledTimes(1);expect(h.mocks.fleet.dopiszDoSesji).not.toHaveBeenCalled();expect(h.mocks.fleet.pytanie).not.toHaveBeenCalled();
  expect(h.calls).toHaveLength(1);expect(h.calls[0]).toMatchObject({tool:'research_deep',status:'complete',args:{step:'single-v2'}});
  expect(h.docs).toHaveLength(6);expect(h.finished).toMatchObject({research_version:2,research_flow:'single_v2',key_facts:facts});expect(h.finished.sources).toContainEqual({title:'example.org',url:'https://example.org/reviews'});
  expect(h.docs.find(d=>d.name==='research-2-zlecenie.md').body).toBe((h.mocks.fleet.zacznijSesje.mock.calls as any)[0][0].prompt);
 });
 it('keeps methodology and templates as instructions in the same prompt',()=>{
  const prompt=researchPrompt({name:'Lampka'},null,['Reklama'],'Sprawdź zasilanie');
  for(const doc of M.METHODOLOGY_DOCS)expect(prompt.split(doc.content)).toHaveLength(2);
  expect(prompt).toContain(M.AVATAR_SHEET_TEMPLATE);expect(prompt).toContain(M.OFFER_BRIEF_TEMPLATE);expect(prompt).toContain(M.NECESSARY_BELIEFS_TRANSCRIPT);expect(prompt).toContain('Sprawdź zasilanie');expect(prompt).toContain('Nie pisz opinii o dokumentach');expect(prompt).toContain('Nie wymyślaj cytatów');
 });
 it('pinned research looks for the enemy, the stakes and the cure of several purchase reasons; older sessions keep the gentle prompt',async()=>{
  const gentle=researchPrompt({name:'Lampka'},null,['Reklama']);
  expect(gentle).toContain('w łagodnej formie („może pomóc”)');expect(gentle).not.toContain('Wrogowie, stawka i lekarstwo');
  const bold=researchPrompt({name:'Lampka'},null,['Reklama'],'',undefined,undefined,true,true);
  expect(bold).not.toContain('łagodnej formie');expect(bold).toContain('Osobna sekcja „Wrogowie, stawka i lekarstwo”');expect(bold).toContain('nie warianty jednej korzyści');expect(bold).toContain('ump: wróg najważniejszego powodu zakupu');
  for(const doc of M.METHODOLOGY_DOCS)expect(bold.split(doc.content)).toHaveLength(2);
  const h=harness();h.session.input.options.research_persuasion_policy=RESEARCH_PERSUASION_POLICY;await runResearch(h.session,h.deps);
  expect((h.mocks.fleet.zacznijSesje.mock.calls as any)[0][0].prompt).toContain('Wrogowie, stawka i lekarstwo');
 });
 it('reads a completed result after restart instead of starting another session',async()=>{
  const h=harness();await runResearch(h.session,h.deps);await runResearch(h.session,h.deps);expect(h.mocks.fleet.zacznijSesje).toHaveBeenCalledTimes(1);
 });
 it('resumes a running provider handle with GET only',async()=>{
  const h=harness();h.calls.push({id:'c1',args:{step:'single-v2',session:'s1'},status:'uncertain',provider_checkpoint:{runtime:'srodowisko',execution:{request_body:{prompt:'R'},previous_session:null},sesja:'run1',przebieg:'run1'}});
  await runResearch(h.session,h.deps);expect(h.mocks.fleet.zacznijSesje).not.toHaveBeenCalled();expect(h.mocks.fleet.stanSesji).toHaveBeenCalledWith('run1','run1');expect(h.docs).toHaveLength(6);
 });
 it('blocks an unknown submission without a saved handle or key',async()=>{
  const h=harness();h.calls.push({id:'c1',args:{step:'single-v2',session:'s1'},status:'uncertain',provider_checkpoint:null});
  await expect(runResearch(h.session,h.deps)).rejects.toThrow('Nieznany wynik');expect(h.mocks.fleet.zacznijSesje).not.toHaveBeenCalled();
 });
 it.each([researchReply.replace('<!-- research:oferta -->',''),researchReply.replace(JSON.stringify(facts),'{}'),researchReply.replace(/Klienci szukają[\s\S]*?(?=<!-- research:awatar -->)/,'Za krótki raport.\n')])('rejects incomplete output without an automatic follow-up',async(reply)=>{
  const h=harness(reply);await expect(runResearch(h.session,h.deps)).rejects.toThrow('Nie uruchomiono drugiej sesji');expect(h.calls[0].status).toBe('failed');expect(h.mocks.fleet.zacznijSesje).toHaveBeenCalledTimes(1);expect(h.mocks.fleet.dopiszDoSesji).not.toHaveBeenCalled();expect(h.docs).toHaveLength(0);
 });
 it('accepts markdown and fenced JSON, rejects duplicate or reordered sections',()=>{
  expect(parseResearch(researchReply.replace(JSON.stringify(facts),'```json\n'+JSON.stringify(facts)+'\n```')).key_facts).toEqual(facts);
  expect(()=>parseResearch(researchReply.replace('<!-- research:raport -->','<!-- research:analiza -->'))).toThrow('wszystkich wymaganych');
 });
});

it('research opisuje produkt z AliExpress, a przy zamienniku strona konkurencji jest tylko inspiracją',()=>{
  const prompt=researchPrompt({name:'Rękawica'},null,[],'',{ready:true,product_id:'1005000000000110',sku_id:'12000061234567890',original_is_different_product:true,variant:{label:'Upgrade style / 1pc',imageUrl:'https://ae01.alicdn.com/selected-sku.jpg'},
    details:{title:'Pet Grooming Gloves',properties:[{name:'Material',value:'Cloth'},{name:'Brand Name',value:'NONE'}],descriptionHtml:'<p>Soft <b>glove</b></p>'}});
  expect(prompt).toContain('FAKTYCZNY PRODUKT, KTÓRY DOSTANIE KLIENT');expect(prompt).toContain('Oferta: Pet Grooming Gloves');expect(prompt).toContain('Wariant: Upgrade style / 1pc');
  expect(prompt).toContain('Parametry z oferty: Material: Cloth');expect(prompt).not.toContain('Brand Name');expect(prompt).toContain('Soft glove');expect(prompt).toContain('INNY produkt');
  expect(prompt).toContain('https://www.aliexpress.com/item/1005000000000110.html');expect(prompt).toContain('ID wybranego SKU: 12000061234567890');
  expect(prompt).toContain('Definitywne zdjęcie wybranego wariantu: https://ae01.alicdn.com/selected-sku.jpg');
  expect(researchPrompt({name:'Rękawica'},null,[])).not.toContain('FAKTYCZNY PRODUKT');
});
it('oferta AliExpress stoi na początku polecenia, a marka źródłowa to tylko inspiracja (suszarka)',()=>{
  const prompt=researchPrompt({name:'Suszarka'},{url:'https://packdryer.example',text:'Trail 9V for skiers, 199 USD'},['Dry your ski boots'],'',{ready:true,original_is_different_product:true,details:{title:'Boot Dryer Twin Stand Heated Shoe Warmer'}});
  expect(prompt.indexOf('FAKTYCZNY PRODUKT')).toBeLessThan(prompt.indexOf('Wykonaj po kolei'));
  expect(prompt).toContain('ZASADA OPERATORKI: research dotyczy TEGO produktu z AliExpress');expect(prompt).toContain('marki źródłowej jako INSPIRACJĘ');
  expect(prompt).toContain('MATERIAŁ MARKI ŹRÓDŁOWEJ (inspiracja');expect(prompt.indexOf('Trail 9V')).toBeGreaterThan(prompt.indexOf('MATERIAŁ MARKI ŹRÓDŁOWEJ'));
  const bez=researchPrompt({name:'Suszarka'},null,[]);
  expect(bez).toContain('Przeanalizuj dostarczoną stronę sprzedażową');expect(bez).toContain('DANE ŹRÓDŁOWE');expect(bez).not.toContain('ZASADA OPERATORKI');
});

it('skład produktu z wybranego wariantu i jego ceny na tle innych; opinie klientów jako materiał na haki (poduszka)',()=>{
  const prompt=researchPrompt({name:'Poduszka gryczana'},null,[],'',{ready:true,details:{title:'Buckwheat Cylindrical Pillow'},variant:{label:'Light blue',imageUrl:'https://ae01.alicdn.com/kf/x.jpg'},
    variants:[{label:'Light blue',offerSalePrice:42.37},{label:'Dark blue',offerSalePrice:21.63}]});
  expect(prompt).toContain('SKŁAD PRODUKTU');expect(prompt).toContain('Light blue 42.37, Dark blue 21.63');expect(prompt).toContain('https://ae01.alicdn.com/kf/x.jpg');
  expect(prompt).toContain('Co klienci mówią, że im pomogło');expect(prompt).toContain('o obietnicach decyduje operatorka');
  // Maszyna researchu nie otwierała CDN AliExpress: z sesją dostaje naszą kopię zdjęcia wariantu pod adresem panelu.
  const zKopia=researchPrompt({name:'Poduszka gryczana'},null,[],'',{ready:true,details:{title:'Buckwheat Cylindrical Pillow'},variant:{label:'Light blue',imageUrl:'https://ae01.alicdn.com/kf/x.jpg'},
    selected_image_asset_id:'d1000002-0000-4000-a000-000000000002',assets:[{id:'d1000002-0000-4000-a000-000000000002',mime_type:'image/webp'}]},'7c9e6679-7425-40de-944b-e07fc1f90ae7');
  expect(zKopia).toMatch(/Definitywne zdjęcie wybranego wariantu: \S+\/api\/stage\/7c9e6679-7425-40de-944b-e07fc1f90ae7\/asset\/d1000002-0000-4000-a000-000000000002\?t=/);
  expect(zKopia).not.toContain('ae01.alicdn.com');expect(zKopia).toContain('wpisz skład');
  // Narzędzie WWW nie otwiera tego adresu („błąd dostępu”); plik pobiera się w terminalu.
  // Research idzie na maszynie z bashem: curl, bez PowerShella.
  expect(zKopia).toContain('curl -L -o wariant.webp');expect(zKopia).not.toContain('Invoke-WebRequest');
});


it('new research sends archived description graphics and persists complete per-source reading without another AI step',async()=>{
 const review=[{id:'description-1',status:'viewed',applicability:'selected_sku',observations:'Instrukcja montażu i deklarowana funkcja z grafiki sprzedawcy.'}];
 const h=harness(researchReply.replace(JSON.stringify(facts),JSON.stringify({...facts,supplier_materials:review})));
 h.session.input.options.supplier_materials_policy='ali-description-images-v1';
 h.session.input.previous.supplier={selected_product:{ready:true,product_id:'123',sku_id:'456',details:{descriptionHtml:'<img src="https://example.org/features.jpg">'},assets:[{id:'features',source_url:'https://example.org/features.jpg',mime_type:'image/jpeg'}]}};
 await runResearch(h.session,h.deps);
 expect(h.mocks.fleet.zacznijSesje).toHaveBeenCalledTimes(1);
 expect(h.finished.supplier_materials).toMatchObject({policy:'ali-description-images-v1',complete:true,images:[{id:'description-1',asset_id:'features',status:'viewed'}]});
 const prompt=(h.mocks.fleet.zacznijSesje.mock.calls as any)[0][0].prompt;
 expect(prompt).toContain('/api/stage/s1/asset/features?t=');
 expect(h.docs.find(d=>d.name==='research-2-zlecenie.md').body).toBe(prompt);
});

it('produkt z Instagrama: research zaczyna od marki źródłowej i jej filmów, brak liczby to brak danych',async()=>{
 const {instagramSourceText}=await import('./research-single');
 const text=instagramSourceText({evidence:{instagram_source:{handle:'sofaridge.example',profile_url:'https://www.instagram.com/sofaridge.example/'},
  instagram:{store:{url:'https://sofaridge.example/p',confirmed:true},response:'Pytania o cenę',materials:[{url:'https://www.instagram.com/reel/A/',published_at:'2026-10-01',views:135000,likes:null,comments:0}]}}});
 expect(text).toContain('@sofaridge.example');expect(text).toContain('Sklep: https://sofaridge.example/p');expect(text).toContain('wyświetlenia 135000 · polubienia brak danych · komentarze 0');
 expect(text).toContain('Nie zamieniaj jej na przypadkowego konkurenta');
 expect(instagramSourceText({evidence:{}})).toBe('');
});
