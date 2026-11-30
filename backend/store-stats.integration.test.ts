// Ścieżka klienta bez cookies na prawdziwym PostgreSQL: zapis kroków z klasą urządzenia (bez IP i pełnej przeglądarki),
// odrzucenie złych danych i robotów, limit na wizytę; tabela panelu — wizyty, które doszły do każdego kroku, na kraj i razem,
// urządzenia, błędy pod przyciskiem kasy i opłacone zamówienia sklepów produktu.
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {baza,closeDb,initDb} from './db';
import {deviceClass,productFunnel,storeStatsRoute,withStoreStats} from './store-stats';

const IPHONE='Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/530.0]';
const ANDROID='Mozilla/5.0 (Linux; Android 9; Pixel 3 Build/PQ3A.190801.002) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/138.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/583.0.0.39.55;]';
const post=(build:string,body:unknown,ua=IPHONE,market='cs-CZ')=>storeStatsRoute(new Request('https://mossharbor.test/cs-cz/__stats',{method:'POST',headers:{'user-agent':ua,'cf-connecting-ip':'203.0.113.'+Math.floor(Math.random()*200)},body:typeof body==='string'?body:JSON.stringify(body)}),{buildId:build,marketId:market});
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());

it('klasa urządzenia z przeglądarki: system, aplikacja, główna wersja; skrypt po meta charset, raz',()=>{
 expect(deviceClass(IPHONE)).toEqual({device:'iphone',app:'facebook',os:'iOS 26'});
 expect(deviceClass(ANDROID)).toEqual({device:'android',app:'facebook',os:'Android 9'});
 expect(deviceClass('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/138 Mobile Safari/537.36 Instagram 400.0')).toEqual({device:'android',app:'instagram',os:'Android 10'});
 expect(deviceClass('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/138')).toEqual({device:'desktop',app:'browser',os:'Windows'});
 const html=Buffer.from('<!doctype html><html><head><meta charset="utf-8"><script src="js/main.js"></script></head><body></body></html>');
 const once=withStoreStats(html,'/cs-cz/__stats','product').toString();
 expect(once.indexOf('data-store-stats')).toBeGreaterThan(once.indexOf('charset'));expect(once.indexOf('data-store-stats')).toBeLessThan(once.indexOf('js/main.js'));
 expect(withStoreStats(Buffer.from(once),'/cs-cz/__stats','product').toString()).toBe(once);
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('ścieżka klienta w bazie',()=>{
 let product:string,cz:string,pl:string,czStore:string;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 afterAll(async()=>{await baza().query('TRUNCATE store_build_drafts,store_funnel_events CASCADE');await closeDb();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE store_build_drafts,store_funnel_events CASCADE');
  product=randomUUID();cz=randomUUID();pl=randomUUID();czStore=randomUUID();
  for(const [run,market] of [[pl,'pl-PL'],[cz,'cs-CZ']]){
   const draft=randomUUID();
   await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status,market_id) VALUES($1,'ai',$2,$3,'h','t','1','{}','awaiting_instruction',$4)",[draft,product,randomUUID(),market]);
   await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,sale_stage,market_id) VALUES($1,$2,$3,'v','full','ready','sale',$4)",[run,draft,randomUUID(),market]);
  }
 });

 it('zapis kroków bez IP i przeglądarki; złe dane 400, robot 204 bez zapisu, limit 250 kroków na wizytę',async()=>{
  expect((await post(cz,{v:'abcdef0123456789',ev:[['view',0,{page:'product',ad:true,back:null,w:'360-399',consent:null}],['add',4200,{qty:1}]]})).status).toBe(202);
  const rows=(await baza().query('SELECT * FROM store_funnel_events ORDER BY id')).rows;
  expect(rows.map(r=>[r.step,r.ms,r.market_id,r.device,r.app,r.os])).toEqual([['view',0,'cs-CZ','iphone','facebook','iOS 26'],['add',4200,'cs-CZ','iphone','facebook','iOS 26']]);
  expect(Object.keys(rows[0]).sort()).toEqual(['app','at','build_id','detail','device','id','market_id','ms','os','step','visit']);
  for(const bad of ['nie json',{v:'x',ev:[['view',0,null]]},{v:'abcdef0123456789',ev:[['hack',0,null]]},{v:'abcdef0123456789',ev:[['view',0,{a:{b:1}}]]},{v:'abcdef0123456789',ev:[]}])
   expect((await post(cz,bad)).status).toBe(400);
  expect((await post(cz,{v:'bbbbbbbbbbbbbbbb',ev:[['view',0,null]]},'facebookexternalhit/1.1')).status).toBe(204);
  expect((await post(cz,{v:'bbbbbbbbbbbbbbbb',ev:[['view',0,null]]},'store-test-sprawdzenie-kasy (Mozilla/5.0 Android)')).status).toBe(204);
  for(let i=0;i<7;i++)await post(cz,{v:'cccccccccccccccc',ev:Array.from({length:40},(_,k)=>['scroll',i*40+k,{pct:25}])});
  expect((await baza().query("SELECT count(*)::int AS n FROM store_funnel_events WHERE visit='cccccccccccccccc'")).rows[0].n).toBe(250);
 });

 it('tabela panelu: kroki na kraj i razem, urządzenia, błędy pod przyciskiem kasy i opłacone zamówienia',async()=>{
  const visit=async(build:string,market:string,ua:string,ev:any[])=>post(build,{v:randomUUID().replace(/-/g,'').slice(0,16),ev},ua,market);
  // CZ: trzy wizyty z reklamy — jedna dochodzi do Stripe i wraca, jedna klika kasę bez regulaminu, jedna tylko przewija.
  await visit(cz,'cs-CZ',ANDROID,[['view',0,{ad:true,consent:null}],['ready',3100,{ms:3100}],['consent',5000,{choice:'denied'}],['add',20000,{qty:1}],['cart_open',21000,null],
   ['checkout_click',30000,{terms:true,n:1}],['checkout_start',30001,{items:1}],['checkout_ok',30600,null],['leave',31000,{s:31,scroll:60,cart:true}]]);
  await visit(cz,'cs-CZ',IPHONE,[['view',0,{ad:true,consent:null}],['ready',1500,{ms:1500}],['add',9000,{qty:1}],['cart_open',9100,null],['checkout_click',12000,{terms:false,n:1}],
   ['checkout_error',12700,{msg:'Pro pokračování potvrď souhlas.'}],['scroll',13000,{pct:50}],['leave',40000,{s:40,scroll:50,cart:true}]]);
  await visit(cz,'cs-CZ',IPHONE,[['view',0,{ad:true,consent:'granted'}],['scroll',2000,{pct:50}],['scroll',4000,{pct:100}],['error',4100,{msg:'TypeError: x',file:'main.js',line:3}]]);
  await visit(cz,'cs-CZ',ANDROID,[['view',0,{ad:true,back:'cancel',consent:'denied'}]]);
  // PL: jedna wizyta bez reklamy; kroki bez „view” (np. obcięty początek) nie są wizytą.
  await visit(pl,'pl-PL',IPHONE,[['view',0,{ad:false}],['ready',900,{ms:900}]]);
  await visit(pl,'pl-PL',IPHONE,[['add',100,{qty:1}]]);
  const f=await productFunnel(product,{from:today,to:today});
  const czRow=f.markets.find(m=>m.market_id==='cs-CZ')!;
  expect(czRow).toMatchObject({visits:4,from_ads:4,ready:2,load_ms_median:2300,scroll50:2,scroll100:1,consent_granted:1,consent_denied:2,consent_none:1,add:2,cart_open:2,
   checkout_click:2,checkout_click_terms_unchecked:1,checkout_error:1,checkout_start:1,checkout_ok:1,checkout_fail:0,back_cancel:1,js_errors:1,seconds_median:36,paid:0});
  expect(f.total).toMatchObject({visits:5,from_ads:4,add:2});
  expect(f.devices).toEqual(expect.arrayContaining([expect.objectContaining({device:'iphone',app:'facebook',visits:3}),expect.objectContaining({device:'android',app:'facebook',visits:2,checkout_ok:1})]));
  expect(f.messages).toEqual([{msg:'Pro pokračování potvrď souhlas.',n:1}]);
  expect(f.errors).toEqual([{msg:'TypeError: x',file:'main.js',os:'iOS 26',n:1}]);
  // Inny okres — pusto; nieznany produkt — pusta lista.
  expect((await productFunnel(product,{from:'2020-01-01',to:'2020-01-02'})).total).toBeNull();
  expect((await productFunnel(randomUUID(),{from:today,to:today})).markets).toEqual([]);
 });
});
