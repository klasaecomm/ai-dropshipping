import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {baza,closeDb,initDb} from './db';
import {storefront} from './store-runtime';
import {deliverMetaPurchases,queueMetaPurchase} from './commerce-meta';
import {snapshotMarket} from '../shared/markets';
import {resetCommerce,seedOrder,seedStore,routeFetch,commerceEnv,BFF} from './test-fixtures/commerce';
// Piksel Meta dokładany przez serwer do stron opublikowanego sklepu i fbp/fbc zakupu w CAPI — na prawdziwej bazie.
const SHOP='https://shops.pixel.test',PIXEL='1000000000000001',DE_PIXEL='998877665544';
const hash='a'.repeat(64),deHash='b'.repeat(64);
const page=(title:string)=>`<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>${title}</title><script src="assets/app.js"></script></head><body><main>${title}</main><footer>stopka</footer></body></html>`;
describe.skipIf(!process.env.TEST_DATABASE_URL)('piksel Meta na opublikowanym sklepie',()=>{
 let root:string,live:any,other:any,run:string,deRun:string,deLive:any;
 const shop=(url:string,init:RequestInit={})=>storefront(new Request(url,{...init,headers:{host:'shops.pixel.test',...(init.headers??{})}}));
 const html=async(url:string)=>{const r=(await shop(url))!;return {status:r.status,text:await r.text(),csp:r.headers.get('content-security-policy')??''};};
 const config=(text:string)=>{const m=/<script data-store-pixel>[\s\S]*?\}\)\((\{[\s\S]*?\})\);<\/script>/.exec(text);return m?JSON.parse(m[1]):null;};
 const build=async(market:string,storeId:string,productId:string,h:string)=>{
  const draft=randomUUID(),id=randomUUID(),test=await seedStore();
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status) VALUES($1,'ai',$2,$3,'h','t','1',$4,'awaiting_instruction')",
   [draft,productId,randomUUID(),{source:'ai',product_id:productId,market:snapshotMarket(market,'explicit')}]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,candidate_hash,published_hash,server_checks,market_id) VALUES($1,$2,$3,'v','full','ready',$4,$4,'{}',$5)",[id,draft,randomUUID(),h,market]);
  await baza().query("INSERT INTO autonomous_store_builds(build_id,source,source_product_id,product_id,test_store_id,live_store_id) VALUES($1,'ai',$2,$2,$3,$4)",[id,productId,test.storeId,storeId]);
  const dir=path.join(root,'store-builds',id,h);await mkdir(path.join(dir,'assets'),{recursive:true});
  for(const [f,body] of [['index.html',page('Sklep')],['privacy.html',page('Prywatność')],['regulamin.html',page('Regulamin')],['assets/app.js','console.log(1)']])await writeFile(path.join(dir,f),body);
  return id;
 };
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();root=await mkdtemp(path.join(os.tmpdir(),'store-pixel-'));});
 afterAll(async()=>{await closeDb();await rm(root,{recursive:true,force:true});});
 afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
 beforeEach(async()=>{
  vi.stubEnv('STORE_SHOP_ORIGIN',SHOP);vi.stubEnv('ASSET_DIR',root);
  await resetCommerce();await baza().query('TRUNCATE store_build_drafts CASCADE');
  live=await seedStore();other=await seedStore();deLive=await seedStore();
  await baza().query('UPDATE stores SET meta_piksel_id=$2,meta_konto_id=$3 WHERE id=$1',[live.storeId,PIXEL,randomUUID()]);
  await baza().query('UPDATE stores SET meta_piksel_id=$2 WHERE id=$1',[deLive.storeId,DE_PIXEL]);
  run=await build('pl-PL',live.storeId,live.productId,hash);
  await baza().query("INSERT INTO store_launches(build_id,state,domain,contact_email,purchased_at) VALUES($1,'ready','pikselek.example','kontakt@pikselek.example',now())",[run]);
  deRun=await build('de-DE',deLive.storeId,deLive.productId,deHash);
  await baza().query("INSERT INTO store_market_routes(build_id,domain,path,owner_build_id) VALUES($1,'pikselek.example','de-de',$2)",[deRun,run]);
 });

 it('każda strona HTML sklepu na domenie dostaje piksel sklepu, baner zgody po polsku i hosty Meta w CSP; pliki paczki bez zmian',async()=>{
  const home=await html(`${SHOP}/d/pikselek.example/`);
  expect(home.status).toBe(200);
  expect(config(home.text)).toMatchObject({pixel:PIXEL,product:live.productId,page:'product',purchase:null,lang:'pl',text:{accept:'Akceptuję',necessary:'Tylko niezbędne'}});
  // Skrypt na początku <head> (po meta charset), przed skryptem paczki — owija fetch, zanim strona zapyta ./offer.
  expect(home.text.indexOf('data-store-pixel')).toBeGreaterThan(home.text.indexOf('<meta charset="utf-8">'));
  expect(home.text.indexOf('data-store-pixel')).toBeLessThan(home.text.indexOf('assets/app.js'));
  expect(home.csp).toContain("script-src 'self' 'unsafe-inline' https://connect.facebook.net");
  expect(home.csp).toContain("img-src 'self' data: blob: https://www.facebook.com");
  expect(home.csp).toContain("connect-src 'self' https://www.facebook.com https://connect.facebook.net");
  expect(config((await html(`${SHOP}/d/pikselek.example/privacy.html`)).text)).toMatchObject({page:'privacy',pixel:PIXEL});
  expect(config((await html(`${SHOP}/d/pikselek.example/regulamin.html`)).text)).toMatchObject({page:'other'});
  expect(await (await shop(`${SHOP}/d/pikselek.example/assets/app.js`))!.text()).toBe('console.log(1)');
  // Wersja językowa na wspólnej domenie: piksel i produkt jej sklepu, napisy w jej języku.
  expect(config((await html(`${SHOP}/d/pikselek.example/de-de/`)).text)).toMatchObject({pixel:DE_PIXEL,product:deLive.productId,lang:'de',text:{accept:'Akzeptieren',necessary:'Nur notwendige'}});
 });

 it('powrót z kasy niesie zakup tylko dla opłaconego (live) zamówienia tego sklepu, z eventID i kwotą jak w CAPI',async()=>{
  const thanksFor=async(id:string,outcome='success')=>config((await html(`${SHOP}/d/pikselek.example/?checkout=${outcome}&order_id=${id}`)).text).purchase;
  const o=await seedOrder(live,{amount:12999,quantity:2});
  // Samo wejście na adres sukcesu nieopłaconego zamówienia nie wysyła Purchase.
  expect(await thanksFor(o.orderId)).toBeNull();
  await baza().query("UPDATE store_orders SET status='payment_succeeded',paid_at=now() WHERE id=$1",[o.orderId]);
  // Płatność testowa (livemode=false) to nie zakup dla Meta.
  await baza().query("INSERT INTO store_payments(store_order_id,provider_session_id,status,amount,currency,raw_event) VALUES($1,$2,'paid',25998,'pln','{\"event\":{\"livemode\":false}}')",[o.orderId,o.session]);
  expect(await thanksFor(o.orderId)).toBeNull();
  await baza().query("UPDATE store_payments SET raw_event='{\"event\":{\"livemode\":true}}' WHERE store_order_id=$1",[o.orderId]);
  expect(await thanksFor(`${o.orderId}&checkout=success`)).toEqual({event_id:`zakup-${o.orderId}`,value:259.98,currency:'PLN',quantity:2});
  const foreign=await seedOrder(other);
  await baza().query("UPDATE store_orders SET paid_at=now() WHERE id=$1",[foreign.orderId]);
  expect(await thanksFor(foreign.orderId)).toBeNull();
  expect(await thanksFor(o.orderId,'cancel')).toBeNull();
  await baza().query("UPDATE store_orders SET created_at=now()-interval '3 days' WHERE id=$1",[o.orderId]);
  expect(await thanksFor(o.orderId)).toBeNull();
  expect(await thanksFor('nie-uuid')).toBeNull();
 });

 it('klient wrócił z kasy przed webhookiem: zakup tylko, gdy sesja Stripe live tego zamówienia jest opłacona na jego kwotę',async()=>{
  commerceEnv(vi);vi.stubEnv('STORE_SHOP_ORIGIN',SHOP);vi.stubEnv('ASSET_DIR',root);
  const sessions:Record<string,any>={};
  const net=routeFetch({'https://api.stripe.com/v1/checkout/sessions/':(c:any)=>{const s=sessions[decodeURIComponent(c.url.split('/').at(-1))];return s?Response.json(s):Response.json({error:{message:'No such'}},{status:404});}});vi.stubGlobal('fetch',net.fetch);
  const o=await seedOrder(live,{amount:5000,session:'cs_live_wraca'});
  const thanks=async()=>config((await html(`${SHOP}/d/pikselek.example/?checkout=success&order_id=${o.orderId}`)).text).purchase;
  sessions.cs_live_wraca={id:'cs_live_wraca',livemode:true,payment_status:'unpaid',amount_total:5000,currency:'pln'};
  expect(await thanks()).toBeNull();
  sessions.cs_live_wraca={...sessions.cs_live_wraca,payment_status:'paid',amount_total:4000};
  expect(await thanks()).toBeNull();
  sessions.cs_live_wraca={...sessions.cs_live_wraca,amount_total:5000};
  expect(await thanks()).toEqual({event_id:`zakup-${o.orderId}`,value:50,currency:'PLN',quantity:1});
  expect(net.calls.every(c=>c.headers.authorization==='Bearer sk_live_fixture_never_real')).toBe(true);
  // Sesja testowa (cs_test_) nigdy nie jest zakupem dla Meta — bez pytania Stripe.
  const t=await seedOrder(live,{session:'cs_test_x'});const before=net.calls.length;
  expect(config((await html(`${SHOP}/d/pikselek.example/?checkout=success&order_id=${t.orderId}`)).text).purchase).toBeNull();
  expect(net.calls.length).toBe(before);
 });

 it('zdarzenia ścieżki zakupu z serwera: POST __meta/event → kolejka i Conversions API z IP, przeglądarką i _fbp; duplikat eventID wysyłany raz',async()=>{
  const capi:any[]=[];const net=routeFetch({[BFF]:(req:any)=>{capi.push({url:req.url,body:JSON.parse(req.body)});return Response.json({status:'SENT',id:'e1'});}});vi.stubGlobal('fetch',net.fetch);
  vi.stubEnv('META_BFF_URL',BFF);vi.stubEnv('META_BFF_AUTH_TOKEN','meta-token');
  expect(config((await html(`${SHOP}/d/pikselek.example/`)).text).events).toBe('/__meta/event');
  expect(config((await html(`${SHOP}/d/pikselek.example/de-de/`)).text).events).toBe('/de-de/__meta/event');
  const post=(body:any,url=`${SHOP}/d/pikselek.example/__meta/event`,headers:Record<string,string>={})=>shop(url,{method:'POST',headers:{'content-type':'application/json','cf-connecting-ip':'83.1.2.3','user-agent':'Mozilla/5.0 Test',...headers},body:JSON.stringify(body)});
  const ev={name:'ViewContent',event_id:'vc-0123456789abcdef',url:'https://pikselek.example/?utm_source=meta',data:{content_ids:[live.productId],content_type:'product',value:129.99,currency:'pln'},fbp:'fb.1.1761645600000.1234567890',fbc:'zly'};
  expect((await post(ev))!.status).toBe(202);
  await vi.waitFor(async()=>expect((await baza().query("SELECT status FROM store_meta_events WHERE event_id=$1",[ev.event_id])).rows[0]?.status).toBe('sent'));
  expect(capi).toHaveLength(1);
  expect(capi[0].url).toMatch(/\/bff\/meta\/accounts\/[0-9a-f-]+\/conversions\/events$/);
  expect(capi[0].body).toMatchObject({eventName:'ViewContent',eventId:'vc-0123456789abcdef',actionSource:'website',pixelId:PIXEL,eventSourceUrl:'https://pikselek.example/?utm_source=meta',
   clientIpAddress:'83.1.2.3',clientUserAgent:'Mozilla/5.0 Test',fbp:'fb.1.1761645600000.1234567890',value:129.99,currency:'PLN',customData:{content_type:'product',content_ids:[live.productId]}});
  expect(capi[0].body).not.toHaveProperty('fbc');
  // Ten sam eventID (np. odświeżenie kolejki w przeglądarce) — jeden wiersz, bez drugiej wysyłki.
  expect((await post(ev))!.status).toBe(202);await new Promise(r=>setTimeout(r,50));expect(capi).toHaveLength(1);
  // Cudza domena w adresie, zła nazwa lub prefiks, odbiór (__review) i /s/<build>/live/ — odrzucone.
  expect((await post({...ev,event_id:'vc-innyinnyinny',url:'https://obcy.example/'}))!.status).toBe(403);
  expect((await post({...ev,name:'Purchase',event_id:'zakup-123456'}))!.status).toBe(400);
  expect((await post({...ev,event_id:'pv-0123456789'}))!.status).toBe(400);
  expect((await post(ev,`${SHOP}/d/pikselek.example/__review/${hash}/__meta/event`))!.status).toBe(404);
  expect((await post(ev,`${SHOP}/s/${run}/live/__meta/event`))!.status).toBe(404);
  // Sklep bez konta Meta — przyjęte bez zapisu.
  await baza().query('UPDATE stores SET meta_konto_id=NULL WHERE id=$1',[live.storeId]);
  expect((await post({...ev,event_id:'vc-bezkontabezkonta'}))!.status).toBe(204);
  expect((await baza().query('SELECT count(*)::int AS n FROM store_meta_events')).rows[0].n).toBe(1);
 });

 it('kolejka zdarzeń serwera: odrzucenie przez BFF ponawia z odstępem, a po wyczerpaniu prób zostaje failed z błędem',async()=>{
  let reject=true;const net=routeFetch({[BFF]:()=>reject?Response.json({message:'Meta down'},{status:502}):Response.json({status:'SENT'})});vi.stubGlobal('fetch',net.fetch);
  vi.stubEnv('META_BFF_URL',BFF);
  await baza().query("INSERT INTO store_meta_events(store_id,event_name,event_id,payload) VALUES($1,'PageView','pv-aaaaaaaaaaaa','{\"eventName\":\"PageView\"}')",[live.storeId]);
  const {deliverMetaEvents}=await import('./store-meta-events');
  expect(await deliverMetaEvents()).toMatchObject({retry:1});
  const row=async()=>(await baza().query("SELECT status,attempt_count,last_error,next_attempt_at>now() AS later FROM store_meta_events")).rows[0];
  expect(await row()).toMatchObject({status:'pending',attempt_count:1,later:true});expect((await row()).last_error).toContain('Meta down');
  for(let i=0;i<3;i++){await baza().query('UPDATE store_meta_events SET next_attempt_at=now()');await deliverMetaEvents();}
  expect(await row()).toMatchObject({status:'failed',attempt_count:4});
  reject=false;await baza().query("UPDATE store_meta_events SET status='pending',next_attempt_at=now()");
  expect(await deliverMetaEvents()).toMatchObject({sent:1});
 });

 it('bez piksela: odbiór (__review), /s/<build>/live/, podgląd panelu (__studio) i sklep bez meta_piksel_id — strona i CSP bez zmian',async()=>{
  for(const url of [`${SHOP}/d/pikselek.example/__review/${hash}/`,`${SHOP}/s/${run}/live/`,`${SHOP}/d/pikselek.example/?__studio=${randomUUID()}`]){
   const r=await html(url);expect(r.status,url).toBe(200);expect(r.text,url).not.toContain('data-store-pixel');expect(r.text,url).not.toContain('data-store-stats');expect(r.csp,url).not.toContain('facebook');
  }
  await baza().query('UPDATE stores SET meta_piksel_id=NULL WHERE id=$1',[live.storeId]);
  // Ścieżka klienta bez cookies (store-stats.ts) jest też na sklepie bez piksela; banera zgody i Meta nie ma.
  const r=await html(`${SHOP}/d/pikselek.example/`);expect(r.text).not.toContain('data-store-pixel');expect(r.text).not.toContain('<store-consent');expect(r.text).not.toContain('connect.facebook.net');expect(r.text).toContain('<script data-store-stats>');expect(r.csp).toBe("default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'self' http://localhost:8080; base-uri 'self'; form-action 'self' https://checkout.stripe.com");
 });

 it('zakup w CAPI: fbp z piksela i fbc z cookie albo z fbclid (czas złożenia zamówienia) jako pola user_data, nie custom_data',async()=>{
  const capi:any[]=[];const net=routeFetch({[BFF]:(req:any)=>{capi.push(JSON.parse(req.body));return Response.json({status:'SENT'});}});vi.stubGlobal('fetch',net.fetch);
  vi.stubEnv('META_BFF_URL',BFF);vi.stubEnv('META_BFF_AUTH_TOKEN','meta-token');
  const pay=async(metadata:Record<string,unknown>)=>{
   const o=await seedOrder(live,{metadata:{klient_ip:'83.1.2.3',...metadata}});
   await baza().query("UPDATE store_orders SET status='payment_succeeded',paid_at=now(),created_at='2026-10-28T10:00:00Z' WHERE id=$1",[o.orderId]);
   await baza().query("INSERT INTO store_payments(store_order_id,provider_session_id,status,amount,currency,raw_event) VALUES($1,$2,'paid',1000,'pln','{\"event\":{\"livemode\":true}}')",[o.orderId,o.session]);
   await queueMetaPurchase(o.orderId);expect(await deliverMetaPurchases({orderId:o.orderId})).toMatchObject({sent:1});
   return capi.at(-1);
  };
  const clicked=await pay({fbclid:'IwAR2_ab-C',fbp:'fb.1.1761645600000.1234567890'});
  expect(clicked).toMatchObject({eventId:expect.stringMatching(/^zakup-/),fbp:'fb.1.1761645600000.1234567890',fbc:`fb.1.${Date.parse('2026-10-28T10:00:00Z')}.IwAR2_ab-C`,clientIpAddress:'83.1.2.3'});
  expect(clicked.customData).not.toHaveProperty('fbp');expect(clicked.customData).not.toHaveProperty('fbc');
  // Cookie _fbc z piksela ma pierwszeństwo przed fbclid; śmieci w metadanych nie trafiają do Meta.
  expect(await pay({fbclid:'IwAR2_ab-C',fbc:'fb.1.1761645000000.IwAR2_ab-C'})).toMatchObject({fbc:'fb.1.1761645000000.IwAR2_ab-C'});
  const junk=await pay({fbp:'nie-fbp',fbc:'fb.1.x.y',fbclid:'a b'});
  expect(junk).not.toHaveProperty('fbp');expect(junk).not.toHaveProperty('fbc');
 });
});
