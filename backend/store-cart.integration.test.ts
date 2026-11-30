import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {storefront} from './store-runtime';
import {snapshotMarket} from '../shared/markets';
import {resetCommerce,seedStore} from './test-fixtures/commerce';
// Koszyk wielu kolorów na prawdziwej bazie i paczkach: dawny „Kup teraz” bez zmian (kasa z jedną pozycją),
// płatność z koszyka {items} za kilka kolorów naraz, ./cart.json z kolorami gotowymi do zakupu i plik logiki __cart/store-cart.js;
// serwer nie przechowuje koszyka ani nie zmienia wyglądu stron sklepu.
const SHOP='https://shops.cart.test',COMMERCE='https://commerce.cart.test/functions/v1/store-builder-commerce';
const hash='c'.repeat(64),deHash='d'.repeat(64);
const page=(title:string,extra='')=>`<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>${title}</title>${extra}<script src="assets/app.js"></script></head><body><header><img class="logo" src="img/logo.png" alt="softwren"></header><main>${title}</main></body></html>`;
describe.skipIf(!process.env.TEST_DATABASE_URL)('wspólny koszyk sklepu — store-runtime',()=>{
 let root:string,run:string,deRun:string,visual:string,live:any,calls:any[];
 const shop=(url:string,init:RequestInit={})=>storefront(new Request(url,{...init,headers:{host:'shops.cart.test',...(init.headers??{})}}));
 const post=async(url:string,body:unknown,key:string|null='buy-0001',headers:Record<string,string>={})=>{
  const r=(await shop(url,{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json',...(key?{'idempotency-key':key}:{}),...headers}}))!;
  return {status:r.status,body:await r.json()};
 };
 const config=(text:string)=>JSON.parse(/<script type="application\/json" id="store-cart-config">([\s\S]*?)<\/script>/.exec(text)![1]);
 const build=async(market:string,storeId:string,productId:string,h:string,o:{mode?:string;stage?:string;variants?:unknown}={})=>{
  const draft=randomUUID(),id=randomUUID(),test=await seedStore();
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1',$4,'awaiting_instruction')",
   [draft,productId,randomUUID(),{source:'ai',product_id:productId,market:snapshotMarket(market,'explicit')}]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,candidate_hash,published_hash,server_checks,market_id,sale_stage) VALUES($1,$2,$3,'v',$6,'ready',$4,$4,'{}',$5,$7)",[id,draft,randomUUID(),h,market,o.mode??'full',o.stage??'sale']);
  await baza().query("INSERT INTO autonomous_store_builds(build_id,source,source_product_id,product_id,test_store_id,live_store_id) VALUES($1,'ai',$2,$2,$3,$4)",[id,productId,test.storeId,storeId]);
  const dir=path.join(root,'store-builds',id,h);await mkdir(path.join(dir,'assets'),{recursive:true});await mkdir(path.join(dir,'img'),{recursive:true});
  const files:[string,string][]=[['index.html',page('Sklep','<meta property="og:title" content="softwren – bajkowy szlafrok"><meta property="og:image" content="https://koszyk.example/img/og.jpg"><meta name="theme-color" content="#0F6B68">')],
   ['regulamin.html',page('Regulamin')],['privacy.html',page('Prywatność')],['returns.html',page('Zwroty')],['assets/app.js','console.log(1)'],['img/og.jpg','jpg'],['img/logo.png','png'],['img/k11.webp','webp']];
  if(o.variants!==null)files.push(['product-variants.json',JSON.stringify(o.variants??{label:'Kolor',options:[{sku_id:'11',name:'Różowy',image:'img/k11.webp'},{sku_id:'12',name:'Złocisty'}]})]);
  for(const [f,body] of files)await writeFile(path.join(dir,f),body);
  return id;
 };
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();root=await mkdtemp(path.join(os.tmpdir(),'store-cart-'));});
 afterAll(async()=>{await closeDb();await rm(root,{recursive:true,force:true});});
 afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
 beforeEach(async()=>{
  vi.stubEnv('STORE_SHOP_ORIGIN',SHOP);vi.stubEnv('ASSET_DIR',root);vi.stubEnv('STORE_COMMERCE_URL','https://commerce.cart.test');vi.stubEnv('COMMERCE_BACKEND','remote');
  calls=[];
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any={})=>{
   if(String(url)!==COMMERCE)throw Error('Unexpected URL '+url);
   const body=JSON.parse(init.body);calls.push(body);
   if(body.action==='checkout')return Response.json({checkoutUrl:'https://checkout.stripe.com/c/pay/cs_test_'+body.checkout_key.slice(0,8)});
   throw Error('Unexpected commerce action '+body.action);
  }));
  await resetCommerce();await baza().query('TRUNCATE store_build_drafts CASCADE');
  live=await seedStore({brand:'softwren'});const de=await seedStore({brand:'Brumo'}),vis=await seedStore();
  await baza().query("UPDATE commerce_brands SET palette=$2::jsonb WHERE id=$1",[live.brandId,JSON.stringify({primary:'#E9CC82'})]);
  run=await build('pl-PL',live.storeId,live.productId,hash);
  await baza().query("INSERT INTO store_launches(build_id,state,domain,contact_email,purchased_at) VALUES($1,'ready','koszyk.example','kontakt@koszyk.example',now())",[run]);
  deRun=await build('de-DE',de.storeId,de.productId,deHash,{variants:null});
  await baza().query("INSERT INTO store_market_routes(build_id,domain,path,owner_build_id) VALUES($1,'koszyk.example','de-de',$2)",[deRun,run]);
  visual=await build('pl-PL',vis.storeId,vis.productId,'e'.repeat(64),{mode:'visual_preview',stage:'design'});
 });

 it('dawny „Kup teraz” ({quantity, variant}) działa jak dotąd: od razu kasa z jedną pozycją, bez koszyka i bez przekierowań',async()=>{
  const r=await post(`${SHOP}/d/koszyk.example/checkout`,{quantity:2,variant:'11',attribution:{utm_campaign:'120200'}},'buy-0001',{referer:'https://koszyk.example/?fbclid=IwAR_x'});
  expect(r).toEqual({status:200,body:{checkoutUrl:expect.stringMatching(/^https:\/\/checkout\.stripe\.com\//)}});
  expect(calls).toEqual([expect.objectContaining({action:'checkout',build_id:run,mode:'live',quantity:2,variant:{sku_id:'11',name:'Różowy',label:'Kolor'},candidate_url:'https://koszyk.example/',metadata:expect.objectContaining({utm_campaign:'120200',fbclid:'IwAR_x'})})]);
  expect(calls[0].items).toBeUndefined();expect(calls[0].image_url).toBeUndefined();
  // Produkt bez kolorów (wersja DE): jak dotąd sama ilość.
  await post(`${SHOP}/d/koszyk.example/de-de/checkout`,{quantity:3},'buy-0002');
  expect(calls[1]).toMatchObject({action:'checkout',build_id:deRun,quantity:3,candidate_url:'https://koszyk.example/de-de/'});expect(calls[1].variant).toBeUndefined();
  // Ta sama walidacja co dotąd.
  expect(await post(`${SHOP}/d/koszyk.example/checkout`,{quantity:1})).toEqual({status:422,body:{error:'Wybierz kolor',code:'INVALID_VARIANT'}});
  expect((await post(`${SHOP}/d/koszyk.example/checkout`,{quantity:21,variant:'11'})).body.code).toBe('INVALID_QUANTITY');
  expect((await post(`${SHOP}/d/koszyk.example/checkout`,{quantity:1,variant:'11'},null)).body.code).toBe('MISSING_IDEMPOTENCY_KEY');
  expect(calls).toHaveLength(2);
 });

 it('płatność z koszyka ({items}): jedno wywołanie kasy z kolorami i nazwami z paczki, zdjęciem produktu i kampanią; walidacja pozycji w języku sklepu',async()=>{
  const r=await post(`${SHOP}/d/koszyk.example/checkout`,{items:[{variant:'11',quantity:2},{variant:'12',quantity:1},{variant:'11',quantity:1}],attribution:{utm_campaign:'120200'}},'cart-key-1',{referer:'https://koszyk.example/?utm_source=facebook'});
  expect(r).toMatchObject({status:200,body:{checkoutUrl:expect.stringContaining('checkout.stripe.com')}});
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({action:'checkout',build_id:run,mode:'live',candidate_url:'https://koszyk.example/',image_url:'https://koszyk.example/img/og.jpg',
   items:[{quantity:3,variant:{sku_id:'11',name:'Różowy',label:'Kolor'}},{quantity:1,variant:{sku_id:'12',name:'Złocisty',label:'Kolor'}}],metadata:{utm_campaign:'120200',utm_source:'facebook'}});
  // Zdjęcie koloru z paczki, dopóki nie ma packshotu; kolor bez zdjęcia — zdjęcie produktu (image_url).
  expect(calls[0].image_urls).toEqual({'11':'https://koszyk.example/img/k11.webp'});
  expect(calls[0].checkout_key).toMatch(/^[0-9a-f]{64}$/);expect(calls[0].quantity).toBeUndefined();
  await post(`${SHOP}/d/koszyk.example/__review/${hash}/checkout`,{items:[{variant:'12',quantity:2}]},'cart-key-2');
  expect(calls[1]).toMatchObject({mode:'test',candidate_url:`https://koszyk.example/__review/${hash}/`,image_url:`https://koszyk.example/__review/${hash}/img/og.jpg`,image_urls:{'11':`https://koszyk.example/__review/${hash}/img/k11.webp`}});
  expect((await post(`${SHOP}/d/koszyk.example/checkout`,{items:[{variant:'99',quantity:1}]})).body.code).toBe('INVALID_VARIANT');
  expect((await post(`${SHOP}/d/koszyk.example/checkout`,{items:[{variant:'11',quantity:15},{variant:'12',quantity:6}]})).body).toEqual({error:'Najwyżej 20 sztuk w jednym zamówieniu',code:'INVALID_QUANTITY'});
  expect((await post(`${SHOP}/d/koszyk.example/checkout`,{items:[]})).body.code).toBe('INVALID_CART');
  expect((await post(`${SHOP}/d/koszyk.example/checkout`,{items:[{variant:'11',quantity:1}]},null)).body.code).toBe('MISSING_IDEMPOTENCY_KEY');
  expect((await post(`${SHOP}/d/koszyk.example/de-de/checkout`,{items:[{quantity:25}]})).body).toEqual({error:'Bitte wähle eine Menge zwischen 1 und 20.',code:'INVALID_QUANTITY'});
  await post(`${SHOP}/d/koszyk.example/de-de/checkout`,{items:[{quantity:2}]},'cart-key-3');
  expect(calls[2]).toMatchObject({build_id:deRun,items:[{quantity:2}],candidate_url:'https://koszyk.example/de-de/'});expect(calls[2].items[0].variant).toBeUndefined();
  expect(calls).toHaveLength(3);
 });

 it('./cart.json: kolory gotowe do zakupu (przypięte źródło), język wersji, ten sam dla każdego klienta i bez stanu koszyka; logika __cart/store-cart.js',async()=>{
  await baza().query("INSERT INTO store_variant_sources(product_id,sku_id,source_id,main) VALUES($1,'11',7,true)",[live.productId]);
  const get=async(url:string,headers:Record<string,string>={})=>{const r=(await shop(url,{headers}))!;return {status:r.status,cache:r.headers.get('cache-control'),cookie:r.headers.get('set-cookie'),body:await r.json()};};
  const a=await get(`${SHOP}/d/koszyk.example/cart.json`,{'user-agent':'Klient A',cookie:'x=1'}),b=await get(`${SHOP}/d/koszyk.example/cart.json`,{'user-agent':'Klient B','cf-connecting-ip':'1.2.3.4'});
  expect(a).toEqual({status:200,cache:'no-store',cookie:null,body:{v:1,language:'pl',locale:'pl-PL',label:'Kolor',limits:{lines:10,quantity:20},
   options:[{sku_id:'11',name:'Różowy',image:'img/k11.webp',available:true},{sku_id:'12',name:'Złocisty',image:null,available:false}]}});
  expect(b).toEqual(a);// serwer nie zna koszyka klienta: ta sama odpowiedź dla każdej przeglądarki
  expect((await get(`${SHOP}/d/koszyk.example/de-de/cart.json`)).body).toEqual({v:1,language:'de',locale:'de-DE',label:null,options:null,limits:{lines:10,quantity:20}});
  // Faza wyglądu: kolory jako podgląd (kasa i tak odmawia).
  expect((await get(`${SHOP}/s/${visual}/${'e'.repeat(64)}/cart.json`)).body.options.map((o:any)=>o.available)).toEqual([true,true]);
  // Plik logiki: ta sama domena, niezmienny adres z odciskiem, bez odcisku krótka pamięć; nieznany plik — 404.
  const plain=(await shop(`${SHOP}/d/koszyk.example/__cart/store-cart.js`))!;
  expect(plain.status).toBe(200);expect(plain.headers.get('content-type')).toBe('text/javascript; charset=utf-8');expect(plain.headers.get('cache-control')).toBe('public, max-age=300');
  const code=await plain.text();expect(code).toContain('w.storeCart = api');
  const v=createHash('sha256').update(code).digest('hex').slice(0,12);
  expect((await shop(`${SHOP}/d/koszyk.example/de-de/__cart/store-cart.js?v=${v}`))!.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  expect((await shop(`${SHOP}/d/koszyk.example/__cart/evil.js`))!.status).toBe(404);
  // Strony sklepu bez wstrzykiwania czegokolwiek związanego z koszykiem (wygląd zostaje sklepu); koszyk serwera nie istnieje.
  const home=await (await shop(`${SHOP}/d/koszyk.example/`))!.text();expect(home).not.toContain('store-cart');
  expect((await shop(`${SHOP}/d/koszyk.example/cart`))!.status).toBe(404);
  // Dodawanie do koszyka nie zapisuje niczego na serwerze: brak wywołań commerce i nowych wierszy po odczytach.
  expect(calls).toHaveLength(0);expect((await baza().query('SELECT count(*)::int AS n FROM store_orders')).rows[0].n).toBe(0);
 });
});
