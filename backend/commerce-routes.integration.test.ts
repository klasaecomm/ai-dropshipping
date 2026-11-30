import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {baza,closeDb} from './db';
import {commercePublic,commerceApi} from './commerce-routes';
import {boundedJson,browserFamily,clientEvent,eventLimiter} from './commerce-client-events';
import {commerceTick,startCommerceWorker,COMMERCE_LOCK} from './commerce-worker';
import {commerceDb,resetCommerce,rows,seedStore,commerceEnv,type Store} from './test-fixtures/commerce';
// Flagi wdrożenia (COMMERCE_PUBLIC, COMMERCE_WORKERS), worker z blokadą i diagnostyka witryn (port events.test.ts).
describe('flagi sprzedaży bez bazy',()=>{
 afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
 it.each(['/functions/v1/store-stripe-webhook','/functions/v1/store-stripe-webhook?mode=test','/functions/v1/store-create-checkout-session','/functions/v1/store-client-events','/functions/v1/store-offer'])('domyślnie %s odpowiada 503 i niczego nie czyta',async path=>{
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  const r=await commercePublic(new Request('http://localhost:8080'+path,{method:'POST',body:'{}'}));
  expect(r?.status).toBe(503);expect(await r!.json()).toMatchObject({code:'COMMERCE_PUBLIC_OFF'});expect(fetcher).not.toHaveBeenCalled();
  vi.stubEnv('COMMERCE_PUBLIC','true');expect((await commercePublic(new Request('https://x'+path,{method:'POST',body:'{}'})))?.status).toBe(503);
 });
 it('inne ścieżki nie należą do sprzedaży publicznej, a API operatora tylko pod /api/commerce/',async()=>{
  expect(await commercePublic(new Request('https://x/functions/v1/store-builder-commerce',{method:'POST'}))).toBeNull();
  expect(await commercePublic(new Request('https://x/functions/v1/store-refresh-checkout',{method:'POST'}))).toBeNull();
  expect(await commerceApi(new Request('https://x/api/products'))).toBeNull();
 });
 it('worker sprzedaży jest domyślnie wyłączony (nie może pracować równolegle z zewnętrznym zadaniem cyklicznym)',()=>{
  expect(startCommerceWorker()).toBeNull();vi.stubEnv('COMMERCE_WORKERS','true');expect(startCommerceWorker()).toBeNull();
 });
});
describe.skipIf(!process.env.TEST_DATABASE_URL)('worker i diagnostyka witryn — PostgreSQL',()=>{
 let store:Store;
 beforeAll(commerceDb);
 beforeEach(async()=>{await resetCommerce();commerceEnv(vi);vi.stubEnv('COMMERCE_PUBLIC','on');store=await seedStore();});
 afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
 afterAll(closeDb);
 it('jeden przebieg naraz: druga instancja nic nie robi, gdy blokada jest zajęta (także przez import)',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>{throw Error('brak sieci w teście');}));
  // Automat wyłączania pilnuje odstępu 30 min po ostatnim przebiegu — stan z innego pliku testów nie może go tu pominąć.
  await baza().query('DELETE FROM meta_autostop_state');
  const holder=await baza().connect();
  try{
   await holder.query('SELECT pg_advisory_lock($1,$2)',COMMERCE_LOCK);expect(await commerceTick()).toBeNull();
  }finally{await holder.query('SELECT pg_advisory_unlock($1,$2)',COMMERCE_LOCK);holder.release();}
  const out=await commerceTick();
  expect(Object.keys(out!)).toEqual(['recover','outbox','supplier','supplier_reorder','cancellations','service_logins','supplier_pay','facebook_pages','facebook_session','parcels','emails','email_delivery','meta','meta_events','checkout_images','manual_prices','market_prices','promo','store_product_names','store_translations','market_fill','market_favorites','product_finale','meta_launches','campaign_starts','campaign_additions','meta_insights','autostop','campaign_state','meta_page_access','supplier_refresh','mail_spam','cancel_mail','alerts']);
  // Starty kampanii i automat wyłączania bez kampanii z panelu nic nie robią (i nie pytają Meta).
  expect(out).toMatchObject({recover:{claimedCount:0},outbox:{claimed:0},supplier:{processed:0},service_logins:{active:0},supplier_pay:{skipped:'off'},facebook_pages:{skipped:'off'},facebook_session:{skipped:'off'},
   // Etapy paczek bez środowiska AI nic nie robią — reguły działają już w synchronizacji z dostawcą.
   parcels:{skipped:expect.stringContaining('Brak środowiska AI')},emails:{sent:0},promo:[],
   // Wersje językowe na kraje produktu: zwykły krok przebiegu (co zleca — store-versions.integration.test.ts).
   store_translations:{requested:expect.any(Array),refused:expect.any(Array),waiting:expect.any(Array)},
   meta_launches:{checked:0,guarded:0,errors:[]},autostop:{mode:'on',checked:0,paused:0},
   // Bez OPERATOR_ALERT_EMAIL lista działa, a maile są pomijane.
   alerts:{items:0,skipped:'alerts_not_configured'}});
  expect(await rows('store_order_sync_runs')).toHaveLength(0);
 });
 it('blokada przebiegu na wspólnym połączeniu blokad poda, nie na połączeniu z puli; druga instancja w tym czasie nic nie robi',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>{throw Error('brak sieci w teście');}));
  await baza().query('DELETE FROM meta_autostop_state');
  const holders=new Set<string>();let done=false;
  const first=commerceTick().finally(()=>{done=true;}),second=await commerceTick();
  while(!done){
   for(const r of (await baza().query(`SELECT a.application_name AS name FROM pg_locks l JOIN pg_stat_activity a USING(pid)
    WHERE l.locktype='advisory' AND l.granted AND l.classid=$1 AND l.objid=$2 AND l.objsubid=2`,COMMERCE_LOCK)).rows)holders.add(r.name);
  }
  expect(second).toBeNull();expect(await first).not.toBeNull();
  expect([...holders]).toEqual(['dropshipping-ai-blokady']);
  expect((await baza().query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND granted AND classid=$1 AND objid=$2",COMMERCE_LOCK)).rows[0].n).toBe(0);
 });
 it('COMMERCE_WORKERS=on uruchamia przebieg od razu i zatrzymuje się czysto',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>{throw Error('brak sieci w teście');}));vi.stubEnv('COMMERCE_WORKERS','on');
  const stop=startCommerceWorker(60_000);expect(stop).not.toBeNull();await stop!();
 });
 const event={store_id:'',session_id:'5716fdbe-c93d-4690-a3ec-cd2e348e4340',event:'js_error',page:'shop'};
 const request=(body:unknown,origin='https://bubloshop.example')=>new Request('http://localhost:8080/functions/v1/store-client-events',{method:'POST',headers:{origin,'user-agent':'Mozilla Android FBAV/1'},body:JSON.stringify(body)});
 it('usuwa dowolne adresy, dane formularza i treść wyjątku',async()=>{
  const r=await commercePublic(request({...event,store_id:store.storeId,email:'private@example.com',message:'card 4242424242424242',url:'https://shop/?email=private',error_type:'TypeError'}));
  expect(r?.status).toBe(204);expect(r?.headers.get('access-control-allow-origin')).toBe('https://bubloshop.example');
  const saved=(await rows('store_logs'))[0];
  expect(saved).toMatchObject({step:'checkout.client.js_error',level:'warn',payload:{error_type:'TypeError',browser:'facebook',os:'android',version:1}});
  expect(JSON.stringify(saved)).not.toMatch(/private|424242|user-agent/);
 });
 it('odrzuca obce witryny, brak origin i błędne identyfikatory przed zapisem',async()=>{
  expect((await commercePublic(request({...event,store_id:store.storeId},'https://evil.example')))?.status).toBe(403);
  expect((await commercePublic(request({...event,store_id:store.storeId},'')))?.status).toBe(403);
  expect((await commercePublic(request({...event,store_id:store.storeId,order_id:'not-an-order'})))?.status).toBe(400);
  expect(await rows('store_logs')).toHaveLength(0);
 });
 it('ogranicza treść bez content-length, pracę na sesję i globalnie oraz odrzuca dowolne nazwy błędów',async()=>{
  await expect(boundedJson(request({data:'x'.repeat(5000)}))).rejects.toThrow('size');
  const allow=eventLimiter();for(let i=0;i<40;i++)expect(allow('one',0)).toBe(true);expect(allow('one',0)).toBe(false);
  for(let i=0;i<560;i++)expect(allow(`new-${i}`,0)).toBe(true);expect(allow('another',0)).toBe(false);expect(allow('one',60000)).toBe(true);
  expect(clientEvent.safeParse({...event,store_id:store.storeId,error_type:'email@example.com'}).success).toBe(false);
  expect(browserFamily('HeadlessChrome').automation_hint).toBe(true);expect(browserFamily('Mozilla Android FBAV/1').automation_hint).toBe(false);
 });
});
