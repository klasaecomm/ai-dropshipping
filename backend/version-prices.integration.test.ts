// Ceny krajów za ceną sklepu głównego (cena docelowa z panelu albo domyślnie ×3; inne kraje liczą się od niej) na prawdziwym PostgreSQL:
// krok market_prices przelicza cenę PL na walutę wersji (kurs NBP, końcówka waluty), regularną × 4/3, i daje ją sprzedaży (Stripe,
// historia cen) bez nowej wyceny AliExpress; ta sama cena głównego nic nie zmienia, cena poniżej kosztu kraju zostawia przelicznik kosztu.
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb} from './db';
import {commerceDb,resetCommerce,commerceEnv,routeFetch,fakeStripe,BFF} from './test-fixtures/commerce';
import {builderCommerce} from './commerce-builder';
import {manualOfferTick,setManualPrice,versionPriceTick} from './store-runtime';
import {clearRatesCache} from './store-pricing';
import {snapshotMarket} from '../shared/markets';

const CZ=snapshotMarket('cs-CZ','global-default');
const MARKET={id:CZ.id,country:CZ.country,currency:CZ.currency,content_locale:CZ.content_locale,language:CZ.language,stripe_locale:CZ.stripe_locale,profile_version:CZ.profile_version};
// Kurs CZK 0,18 zł: 629,99 zł → 3 499,94 Kč → 3 509 Kč; regularna 3 509 × 4/3 = 4 678,67 → 4 679 Kč.
const NBP=[{effectiveDate:'2026-11-09',rates:[{code:'USD',mid:3.642},{code:'EUR',mid:4.2735},{code:'CNY',mid:0.5104},{code:'CZK',mid:0.18}]}];
const SOURCE={product_id:'1005009000001',sku_id:'12000000001',price:30,currency:'USD',shipping:5,shipping_currency:'USD',country:'CZ',ship_from:'CN'};

describe.skipIf(!process.env.TEST_DATABASE_URL)('ceny krajów za ceną sklepu głównego',()=>{
 let stripe:ReturnType<typeof fakeStripe>;
 beforeAll(commerceDb);
 beforeEach(async()=>{
  await resetCommerce();await baza().query('TRUNCATE store_build_drafts CASCADE');commerceEnv(vi);stripe=fakeStripe();clearRatesCache();
  vi.stubEnv('COMMERCE_BACKEND','local');
  vi.stubGlobal('fetch',routeFetch({'https://api.stripe.com':stripe.handler,'https://api.nbp.pl/':()=>Response.json(NBP),
   [`${BFF}/bff/aliexpress/product-sourcing/`]:()=>Response.json({localProductId:'x',sources:[{sourceId:7,type:'PRIMARY',enabled:true,aliExpressProductId:'100',aliExpressSkuId:'200'}]}),
   [`${BFF}/bff/aliexpress/product-mappings`]:()=>Response.json({ok:true}),
   'https://api.resend.com/domains':()=>Response.json({data:[{name:'mossharbor.test',status:'verified'}]})}).fetch);
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(async()=>{await baza().query('TRUNCATE store_build_drafts CASCADE');await closeDb();});

 // Sklep główny PL z ceną ręczną i opublikowana wersja CZ z wyceną kosztu × 3 / × 4.
 async function seed(steps=[62999],step=0){
  const product=randomUUID(),main=randomUUID(),version=randomUUID(),mainDraft=randomUUID(),versionDraft=randomUUID();
  const spec=(market?:unknown)=>({version:1,source:'ai',product_id:product,template:{id:'more-nutrition',name:'More Nutrition'},product_snapshot:{product_id:product,product:{name:'Szlafrok'},brand:{name:'Moss'},assets:[]},...(market?{market}:{})});
  for(const [id,s,m] of [[mainDraft,spec(),'pl-PL'],[versionDraft,spec(CZ),'cs-CZ']] as [string,unknown,string][])
   await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status,market_id) VALUES($1,'ai',$2,$3,'h','more-nutrition','2026-10-05.2',$4,'awaiting_instruction',$5)",[id,product,randomUUID(),s,m]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,sale_stage,market_id,offer) VALUES($1,$2,$3,'v','full','ready','sale','pl-PL',$4)",
   [main,mainDraft,randomUUID(),{manual_price:{steps,step},offer:{unit_amount:steps[step],currency:'pln'}}]);
  const call=(body:Record<string,unknown>)=>builderCommerce({build_id:version,...body});
  await call({action:'prepare',source:'ai',source_product_id:product,snapshot:{product:{name:'Szlafrok'}},market:MARKET});
  await call({action:'identity',domain:'mossharbor.test',contact_email:'kontakt@mossharbor.test'});await call({action:'fulfillment'});
  const offer={name:'Moss — Szlafrok',unit_amount:393900,regular_amount:524900,currency:'czk',cogs_amount:131019,shipping_amount:0,shipping_countries:['CZ'],merchant:{name:'Firma',contact_email:'kontakt@mossharbor.test'},market:MARKET,
   delivery:{country:'CZ',service:'CAINIAO_STANDARD',min_days:13,max_days:20,estimated:'13-20day',checked_at:'2026-11-06T10:00:00Z'}};
  const commerce=await call({action:'offer',offer});
  await call({action:'publish',accepted_hash:'a'.repeat(64),live_url:'https://mossharbor.test/cs-cz/'});
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,sale_stage,market_id,translation_of,offer) VALUES($1,$2,$3,'v','full','ready','sale','cs-CZ',$4,$5)",
   [version,versionDraft,randomUUID(),main,{pricing:{currency:'czk',unit_amount:393900,regular_amount:524900,cogs_amount:131019,source:SOURCE,fx:{table:'A',effective_date:'2026-11-05',rates:{USD:3.6,CZK:0.18}}},offer,commerce}]);
  return {main,version};
 }
 const live=async(build:string)=>(await baza().query("SELECT h.unit_amount,h.regular_amount,h.currency,h.source FROM store_price_history h JOIN autonomous_store_builds b ON b.live_store_id=h.store_id WHERE b.build_id=$1 ORDER BY h.valid_from",[build])).rows;
 const saved=async(build:string)=>(await baza().query('SELECT offer FROM store_build_runs WHERE id=$1',[build])).rows[0].offer;

 it('wersja CZ dostaje cenę PL w koronach: sprzedaż w fazie startowej po regularnej (× 4/3), bez przekreślenia; ta sama cena — bez zmian',async()=>{
  const {main,version}=await seed();
  expect((await live(version)).map(r=>r.unit_amount)).toEqual([524900]);
  const out=await versionPriceTick();
  expect(out).toMatchObject({updated:[{build_id:version,market:'cs-CZ',currency:'czk',unit_amount:350900,regular_amount:467900,followed:true}],errors:[]});
  // Faza startowa trwa: klient płaci regularną 4 679 Kč (było 5 249), przekreślenia nie ma — pojawi się po promocji z historią cen.
  expect((await live(version)).at(-1)).toMatchObject({unit_amount:467900,regular_amount:null,currency:'czk'});
  expect(stripe.state.prices.at(-1)).toMatchObject({unit_amount:467900,currency:'czk'});
  const o=await saved(version);
  // Koszt z zapisanej wyceny AliExpress po kursie dnia zmiany: (30 + 5) USD × 3,642 / 0,18 = 708,17 Kč.
  expect(o.offer).toMatchObject({unit_amount:350900,regular_amount:467900,cogs_amount:70817});
  expect(o.pricing).toMatchObject({unit_amount:350900,regular_amount:467900,discount_pct:25,base:{unit_amount:62999,currency:'pln',build_id:main,followed:true}});
  expect(o.pricing.formula).toContain('cena sklepu głównego (629.99 PLN)');
  // Kolejny przebieg przy tej samej cenie PL: nic nie robi (kurs sam ceny nie zmienia).
  const prices=stripe.state.prices.length;
  expect((await versionPriceTick()).updated).toEqual([]);
  expect(stripe.state.prices).toHaveLength(prices);
 });

 it('„Następna obniżka” w PL przechodzi na kraj; cena PL poniżej kosztu kraju zostawia przelicznik kosztu z zapisem sprawdzenia',async()=>{
  const {main,version}=await seed([83999,62999]);
  expect((await versionPriceTick()).updated).toMatchObject([{unit_amount:466900,regular_amount:622900,followed:true}]);
  await baza().query("UPDATE store_build_runs SET offer=jsonb_set(jsonb_set(offer,'{manual_price,step}','1'),'{offer,unit_amount}','62999') WHERE id=$1",[main]);
  expect((await versionPriceTick()).updated).toMatchObject([{unit_amount:350900,regular_amount:467900,followed:true}]);
  // 99,99 zł = 555 Kč, poniżej kosztu CZ (1 310,19 Kč): sprzedaż z kosztu × 3 / × 4, a zapis mówi, że cenę PL sprawdzono.
  await baza().query("UPDATE store_build_runs SET offer=jsonb_set(jsonb_set(offer,'{manual_price,steps}','[9999]'),'{manual_price,step}','0') WHERE id=$1",[main]);
  const out=await versionPriceTick();
  expect(out.updated).toMatchObject([{followed:false}]);
  const o=await saved(version);
  expect(o.pricing.base).toMatchObject({unit_amount:9999,followed:false});
  expect(o.offer.unit_amount).toBeGreaterThan(o.pricing.cogs_amount);
  expect((await versionPriceTick()).updated).toEqual([]);
 });

 // Próg zarobku: wersja kraju z ceną poniżej najniższej ceny z zarobkiem dostaje nową wycenę także bez zmiany ceny PL.
 it('wersja kraju poniżej progu zarobku dostaje nową wycenę bez zmiany ceny głównej, raz',async()=>{
  const {version}=await seed();
  await versionPriceTick();
  // 1 000 Kč przy koszcie 708,17 Kč i cle z opłatami UE (6,05 € ≈ 143,64 Kč) — poniżej progu ok. 1 529 Kč.
  await baza().query("UPDATE store_build_runs SET offer=jsonb_set(offer,'{offer,unit_amount}','100000') WHERE id=$1",[version]);
  expect(await versionPriceTick()).toMatchObject({updated:[{build_id:version,unit_amount:350900,followed:true}],errors:[]});
  const o=await saved(version);
  expect(o.floor_raise).toMatchObject({from:100000,to:350900,currency:'czk'});
  expect(o.floor_raise.floor).toBeGreaterThan(100000);expect(o.floor_raise.floor).toBeLessThan(350900);
  expect((await versionPriceTick()).updated).toEqual([]);
 });

 // Krok nie może trzymać BEGIN + FOR UPDATE na store_build_runs przez NBP, commerce
 // i odczyt ceny głównego innym połączeniem, a migracja nowego poda w kolejce zatrzymała ten odczyt i całą tabelę. Teraz w trakcie
 // wywołań na zewnątrz żadne połączenie nie trzyma blokady tej tabeli, a zmiana oferty w międzyczasie nie jest nadpisywana.
 it('bez blokady store_build_runs w trakcie NBP i sprzedaży; oferta zmieniona w międzyczasie zostaje, sprzedaż wraca do niej',async()=>{
  const {version}=await seed();
  const held:number[]=[];let concurrent=true;
  const inner=globalThis.fetch;
  vi.stubGlobal('fetch',async(input:any,init?:any)=>{
   const url=String(input instanceof Request?input.url:input);
   if(url.startsWith('https://api.stripe.com')||url.startsWith('https://api.nbp.pl/')){
    held.push((await baza().query("SELECT count(*)::int AS n FROM pg_locks WHERE relation='store_build_runs'::regclass AND pid<>pg_backend_pid()")).rows[0].n);
    // Inny zapis oferty wersji w trakcie wywołania sprzedaży (np. termin dostawy z serverOffer).
    if(concurrent&&url.startsWith('https://api.stripe.com')){concurrent=false;await baza().query(`UPDATE store_build_runs SET offer=offer||'{"delivery_promise":{"text":"zmiana w trakcie"}}'::jsonb WHERE id=$1`,[version]);}
   }
   return inner(input,init);
  });
  const out=await versionPriceTick();
  expect(held.length).toBeGreaterThan(1);
  expect(held.every(n=>n===0)).toBe(true);
  expect(out).toMatchObject({updated:[],conflicts:[version],errors:[]});
  const o=await saved(version);
  expect(o.delivery_promise).toEqual({text:'zmiana w trakcie'});
  expect(o.offer).toMatchObject({unit_amount:393900,regular_amount:524900});
  // Sprzedaż dostała z powrotem zapisaną ofertę (faza startowa po regularnej 5 249 Kč), a kolejny takt przelicza cenę od nowa.
  expect((await live(version)).at(-1)).toMatchObject({unit_amount:524900,regular_amount:null});
  expect((await versionPriceTick())).toMatchObject({updated:[{build_id:version,unit_amount:350900,regular_amount:467900}],conflicts:[],errors:[]});
  expect((await live(version)).at(-1)).toMatchObject({unit_amount:467900,regular_amount:null});
  expect((await saved(version)).delivery_promise).toEqual({text:'zmiana w trakcie'});
 });
});

// Ceny ręczne sklepów głównych sprzed zasady ceny na start (cena z panelu to cena po przecenie,
// także gdy przekreślenia nie ma). Krok manual_prices raz na ofertę.
describe.skipIf(!process.env.TEST_DATABASE_URL)('ceny ręczne sprzed zasady ceny na start',()=>{
 let stripe:ReturnType<typeof fakeStripe>;
 beforeAll(commerceDb);
 beforeEach(async()=>{
  await resetCommerce();await baza().query('TRUNCATE store_build_drafts CASCADE');commerceEnv(vi);stripe=fakeStripe();clearRatesCache();
  vi.stubEnv('COMMERCE_BACKEND','local');
  vi.stubGlobal('fetch',routeFetch({'https://api.stripe.com':stripe.handler,'https://api.nbp.pl/':()=>Response.json(NBP),
   [`${BFF}/bff/aliexpress/product-sourcing/`]:()=>Response.json({localProductId:'x',sources:[{sourceId:7,type:'PRIMARY',enabled:true,aliExpressProductId:'100',aliExpressSkuId:'200'}]}),
   [`${BFF}/bff/aliexpress/product-mappings`]:()=>Response.json({ok:true}),
   'https://api.resend.com/domains':()=>Response.json({data:[{name:'pl.test',status:'verified'}]})}).fetch);
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
 afterAll(async()=>{await baza().query('TRUNCATE store_build_drafts CASCADE');await closeDb();});
 const age=(days:number)=>baza().query('UPDATE store_price_history SET valid_from=valid_from-make_interval(days=>$1)',[days]);
 /** Sklep PL opublikowany po `prices` (kolejne oferty bez przekreślenia, każda `days` dni) i z ceną ręczną planu `steps`/`step`.
  *  Koszt domyślnie 1/6 najniższej ceny — nad progiem zarobku z cłem i opłatami UE, żeby testy faz ceny go nie dotykały. */
 async function shop(prices:number[],steps:number[],step=0,days=3,cogs?:number){
  const product=randomUUID(),build=randomUUID(),draft=randomUUID();
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status,market_id) VALUES($1,'ai',$2,$3,'h','more-nutrition','2026-10-05.2',$4,'awaiting_instruction','pl-PL')",
   [draft,product,randomUUID(),{version:1,source:'ai',product_id:product,template:{id:'more-nutrition',name:'More Nutrition'},product_snapshot:{product_id:product,product:{name:'Mata'},brand:{name:'Roam'},assets:[]}}]);
  const call=(body:Record<string,unknown>)=>builderCommerce({build_id:build,...body});
  await call({action:'prepare',source:'ai',source_product_id:product,snapshot:{product:{name:'Mata'}}});
  await call({action:'identity',domain:'pl.test',contact_email:'kontakt@pl.test'});await call({action:'fulfillment'});
  const base={name:'Roam — Mata',currency:'pln',cogs_amount:cogs??Math.floor(Math.min(...prices,...steps)/6),shipping_amount:0,shipping_countries:['PL'],merchant:{name:'Firma',contact_email:'kontakt@pl.test'}};
  let commerce:any;
  for(const [i,unit] of prices.entries()){
   commerce=await call({action:'offer',offer:{...base,unit_amount:unit,...(step>0&&i===prices.length-1?{manual_promo:true}:{})}});
   if(!i)await call({action:'publish',accepted_hash:'a'.repeat(64),live_url:'https://pl.test/'});
   await age(days);
  }
  const offer={...base,unit_amount:steps[step],...(step>0?{manual_promo:true}:{})};
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,sale_stage,market_id,offer) VALUES($1,$2,$3,'v','full','ready','sale','pl-PL',$4)",
   [build,draft,randomUUID(),{manual_price:{steps,step},offer,commerce}]);
  return build;
 }
 const live=async(build:string)=>(await baza().query("SELECT h.unit_amount,h.regular_amount,h.source FROM store_price_history h JOIN autonomous_store_builds b ON b.live_store_id=h.store_id WHERE b.build_id=$1 ORDER BY h.valid_from",[build])).rows;
 const view=async(build:string)=>builderCommerce({build_id:build,action:'offer_view',mode:'live'});

 it('Wandrell: 604,99 → 486,99 → 364,99 zł bez przekreślenia — od razu przekreślona prawdziwa cena sprzed obniżki, bez podnoszenia; raz',async()=>{
  const roam=await shop([60499,48699,36499],[36499]);
  const out=await manualOfferTick();
  expect(out).toMatchObject({updated:[{build_id:roam,unit_amount:36499,regular_amount:null,start:false}],errors:[]});
  expect((await live(roam)).at(-1)).toMatchObject({unit_amount:36499,regular_amount:48699});
  expect(await view(roam)).toMatchObject({price:36499,regular_price:48699,lowest_30d:48699,discount_pct:25});
  const saved=(await baza().query('SELECT offer FROM store_build_runs WHERE id=$1',[roam])).rows[0].offer;
  expect(saved.manual_price).toMatchObject({steps:[36499],start:false});expect(saved.offer).toMatchObject({unit_amount:36499,manual_promo:true});expect(saved.offer.regular_amount).toBeUndefined();
  expect((await manualOfferTick()).updated).toEqual([]);
 });

 // Sklepy, które sprzedawały po cenie
 // docelowej i chwilę stały na cenie na start, wracają do docelowej bez przekreślenia; potem niższa cena z panelu = obniżka.
 it('sklepy sprzedające już po docelowej wracają do niej bez przekreślenia; obniżka z panelu (−50 zł) od razu z przekreśleniem docelowej',async()=>{
  const morning=await shop([7499,9999],[7499],0,0);
  const moss=await shop([62999,83999],[83999,62999,39999],1);
  const out=await manualOfferTick();
  expect(out.updated).toEqual([{build_id:morning,unit_amount:7499,regular_amount:null,start:false},{build_id:moss,unit_amount:62999,regular_amount:null,start:false}]);
  expect((await live(morning)).map(r=>[r.unit_amount,r.regular_amount])).toEqual([[7499,null],[9999,null],[7499,null]]);
  expect(await view(moss)).toMatchObject({price:62999,regular_price:null});
  expect((await manualOfferTick()).updated).toEqual([]);
  // „Zmień ceny” na 579,99 zł: bez fazy startowej (start=false zostaje), przekreślona 629,99 — najniższa z 30 dni.
  const product=(await baza().query('SELECT d.product_id FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1',[moss])).rows[0].product_id;
  await setManualPrice('ai',{build_id:moss,product_id:product,steps:[57999]});
  expect((await baza().query('SELECT offer FROM store_build_runs WHERE id=$1',[moss])).rows[0].offer.manual_price).toMatchObject({steps:[57999],step:0,start:false});
  expect(await view(moss)).toMatchObject({price:57999,regular_price:62999,lowest_30d:62999,discount_pct:8});
  expect((await manualOfferTick()).updated).toEqual([]);
 });

 it('sklep, który nie sprzedawał po cenie docelowej (od publikacji po cenie na start): faza startowa zostaje',async()=>{
  const fresh=await shop([9999],[7499],0,0);
  expect((await manualOfferTick()).updated).toEqual([{build_id:fresh,unit_amount:7499,regular_amount:9999,start:true}]);
  expect((await live(fresh)).map(r=>[r.unit_amount,r.regular_amount])).toEqual([[9999,null]]);
  expect((await manualOfferTick()).updated).toEqual([]);
 });

 // Próg zarobku: Pakko po
 // 72,99 zł przy koszcie 30,27 zł i 26,29 zł cła i opłat UE zarabiał ok. 0,69 zł. Krok manual_prices podnosi cenę do najniższej
 // z zarobkiem 25% (105,99 zł) bez fazy startowej (sklep sprzedawał po tej cenie), raz; panel nie przyjmuje niższej.
 it('cena ręczna poniżej progu zarobku idzie w górę sama, raz; panel nie przyjmuje niższej',async()=>{
  const pakko=await shop([7299],[7299],0,3,3027);
  expect((await manualOfferTick()).updated).toEqual([{build_id:pakko,unit_amount:10599,regular_amount:null,start:false}]);
  expect((await live(pakko)).at(-1)).toMatchObject({unit_amount:10599,regular_amount:null});
  const saved=(await baza().query('SELECT offer FROM store_build_runs WHERE id=$1',[pakko])).rows[0].offer;
  expect(saved.manual_price).toMatchObject({steps:[10599],step:0,start:false});
  expect(saved.floor_raise).toMatchObject({from:7299,to:10599,currency:'pln',floor:10599,steps_before:[7299]});
  expect((await manualOfferTick()).updated).toEqual([]);
  const product=(await baza().query('SELECT d.product_id FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1',[pakko])).rows[0].product_id;
  await expect(setManualPrice('ai',{build_id:pakko,product_id:product,steps:[8999]})).rejects.toThrow('Najniższa cena, przy której sklep zarabia: 105,99');
  expect((await baza().query('SELECT offer FROM store_build_runs WHERE id=$1',[pakko])).rows[0].offer.manual_price.steps).toEqual([10599]);
 });

 // Jak w market_prices: wywołania Stripe idą bez blokady store_build_runs.
 it('krok manual_prices nie trzyma blokady store_build_runs w trakcie wywołań Stripe',async()=>{
  // Powrót z ceny na start do docelowej: wyszukanie i ustawienie Price w Stripe (wywołanie sieci w trakcie kroku).
  const fresh=await shop([7499,9999],[7499],0,0);
  const held:number[]=[],inner=globalThis.fetch;
  vi.stubGlobal('fetch',async(input:any,init?:any)=>{
   if(String(input instanceof Request?input.url:input).startsWith('https://api.stripe.com'))held.push((await baza().query("SELECT count(*)::int AS n FROM pg_locks WHERE relation='store_build_runs'::regclass AND pid<>pg_backend_pid()")).rows[0].n);
   return inner(input,init);
  });
  expect(await manualOfferTick()).toMatchObject({updated:[{build_id:fresh,unit_amount:7499,start:false}],conflicts:[],errors:[]});
  expect(held.length).toBeGreaterThan(0);
  expect(held.every(n=>n===0)).toBe(true);
 });

 // „Następna obniżka” bez transakcji na czas Stripe: druga zakładka obniżyła cenę w trakcie wywołania sprzedaży, więc zapis
 // tej próby nie przechodzi, kolejna odmawia („ostatnia zaplanowana cena”), a sprzedaż wraca do oferty zapisanej w wierszu.
 it('„Następna obniżka”: zmiana w trakcie wywołania Stripe — odmowa bez nadpisania, sprzedaż wraca do zapisanej oferty',async()=>{
  const moss=await shop([83999],[83999,62999],0);
  const product=(await baza().query('SELECT d.product_id FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1',[moss])).rows[0].product_id;
  const before=(await live(moss)).at(-1);
  let concurrent=true;const inner=globalThis.fetch;
  vi.stubGlobal('fetch',async(input:any,init?:any)=>{
   if(concurrent&&String(input instanceof Request?input.url:input).startsWith('https://api.stripe.com')){
    concurrent=false;await baza().query("UPDATE store_build_runs SET offer=jsonb_set(offer,'{manual_price,step}','1') WHERE id=$1",[moss]);
   }
   return inner(input,init);
  });
  await expect(setManualPrice('ai',{build_id:moss,product_id:product,next:true})).rejects.toThrow('To już ostatnia zaplanowana cena');
  expect((await baza().query('SELECT offer FROM store_build_runs WHERE id=$1',[moss])).rows[0].offer).toMatchObject({manual_price:{step:1},offer:{unit_amount:83999}});
  expect(concurrent).toBe(false);
  expect((await live(moss)).at(-1)).toMatchObject({unit_amount:before.unit_amount,regular_amount:before.regular_amount});
 });
});
