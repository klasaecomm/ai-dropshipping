import {beforeAll,beforeEach,afterAll,afterEach,describe,it,expect,vi} from 'vitest';
import {randomUUID,createHmac} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {baza,initDb,closeDb} from './db';
import {storeBuilderHandler} from './store-builder';
import {launchBuild,storeBuildTick,storefront} from './store-runtime';
import {approveDomain,ensureLaunch,launchTick,eligibleQuote,domainCandidates,edgeWorker,mailRecordName} from './store-launch';
import {inboxReply,inboxTick,inboxList,verifiedOrder,safeMessageText} from './store-inbox';
import {acceptReview,reviewChecks,launchReviewChecks} from './store-bundle';
const providers=vi.hoisted(()=>({cloudflare:vi.fn(),resend:vi.fn()}));
vi.mock('./store-provider',()=>providers);
const serviceKey='test-store-service-key-longer-than-32-characters';
it('routes custom-domain requests to the origin without forwarding host or credentials',async()=>{
 let handle!:(event:any)=>void;
 const upstream=vi.fn(async()=>new Response('store',{headers:{'set-cookie':'internal=value','content-type':'text/html'}}));
 runInNewContext(edgeWorker('pianko-pet.example','https://origin.example'),{URL,Headers,Response,fetch:upstream,addEventListener:(_type:string,listener:any)=>{handle=listener;}});
 const dispatch=(url:string)=>new Promise<Response>(resolve=>handle({request:new Request(url,{headers:{host:'pianko-pet.example',cookie:'session=private',authorization:'Bearer private',accept:'text/html'}}),respondWith:resolve}));
 const response=await dispatch('https://pianko-pet.example/products/dog?variant=2');
 expect(await response.text()).toBe('store');expect(response.headers.get('set-cookie')).toBeNull();
 const [url,options]=upstream.mock.calls[0] as unknown as [string,RequestInit];
 expect(url).toBe('https://origin.example/d/pianko-pet.example/products/dog?variant=2');
 const headers=new Headers(options.headers);for(const name of ['host','cookie','authorization'])expect(headers.has(name)).toBe(false);
 expect(headers.get('accept')).toBe('text/html');expect(options.redirect).toBe('manual');
 expect((await dispatch('https://other.example/')).status).toBe(404);
 expect((await dispatch('http://pianko-pet.example/cart?q=1')).headers.get('location')).toBe('https://pianko-pet.example/cart?q=1');
 expect(upstream).toHaveBeenCalledTimes(1);
});
it('accepts only authoritative, priced, standard availability',()=>{
 const q={name:'pianko-pet.example',registrable:true,tier:'standard',pricing:{registration_cost:'20.20',renewal_cost:'20.20',currency:'USD'}};
 expect(eligibleQuote(q)).toMatchObject({domain:'pianko-pet.example',amount:2020,years:1});
 for(const bad of [{...q,registrable:false},{...q,tier:'premium'},{...q,pricing:{}},{...q,name:'../evil.example'}])expect(eligibleQuote(bad)).toBeNull();
 expect(domainCandidates('Glimbo')).toContain('glimbo.com');
 expect(()=>edgeWorker('evil.example/path','https://origin.example')).toThrow();
});
it('requires all launch checks and binds signed receipt to the store and order',()=>{
 const build=randomUUID(),order=randomUUID(),hash='a'.repeat(64);
 const report={version:1,build_id:build,candidate_hash:hash,passed:true,checks:reviewChecks.map(name=>({name,passed:true,evidence:['proof'],details:'checked'})),issues:[]};
 expect(()=>acceptReview(report,build,hash,['proof'],true)).toThrow();
 expect(acceptReview({...report,version:2,checks:launchReviewChecks.map(name=>({name,passed:true,evidence:['proof'],details:'checked'}))},build,hash,['proof'],true).passed).toBe(true);
 vi.stubEnv('STORE_BUILDER_SERVICE_KEY',serviceKey);
 const headers={'X-Store-Order-ID':order,'X-Store-Receipt':createHmac('sha256',serviceKey).update(`store-mail:${build}:${order}:confirmation`).digest('hex')};
 expect(verifiedOrder(headers,build)).toBe(order);expect(verifiedOrder(headers,randomUUID())).toBeNull();expect(verifiedOrder({...headers,'X-Store-Receipt':'f'.repeat(64)},build)).toBeNull();vi.unstubAllEnvs();
 expect(safeMessageText('', '<script>steal()</script><p>Hello</p><img src="https://tracker">')).toContain('Hello');expect(safeMessageText('', '<script>steal()</script>')).not.toContain('steal');
});
describe.skipIf(!process.env.TEST_DATABASE_URL)('domain approval, provisioning and shared inbox',()=>{
 let build:string,product:string,quote:string,cost='10.46',registrations=0,failPurchase=false,renewed=false;
 const request=(body:any,service=true)=>new Request('http://app/api/store-builder',{method:'POST',headers:{'content-type':'application/json',...(service?{authorization:`Bearer ${serviceKey}`}:{})},body:JSON.stringify(body)});
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE store_build_drafts CASCADE');vi.stubEnv('STORE_BUILDER_SERVICE_KEY',serviceKey);vi.stubEnv('STORE_CF_ACCOUNT_ID','a'.repeat(32));vi.stubEnv('STORE_SHOP_ORIGIN','https://shops.example.com');vi.stubEnv('STORE_RESEND_API_KEY','test-only');
  providers.cloudflare.mockReset();providers.resend.mockReset();cost='10.46';registrations=0;failPurchase=false;renewed=false;product=randomUUID();
  const saved=await (await storeBuilderHandler(request({action:'save',product_id:product,template_id:'koffiracha',request_id:randomUUID(),snapshot:{product_id:product,product:{name:'Product'},brand:{name:'Glimbo'}}})))!.json();
  build=(await launchBuild('main',{draft_id:saved.draft.id,product_id:product,request_id:randomUUID()})).id;
  await baza().query("UPDATE store_build_runs SET sale_stage='setup' WHERE id=$1",[build]);await ensureLaunch(build);
  providers.cloudflare.mockImplementation(async(r:any)=>{
   if(r.path.endsWith('/domain-check'))return {result:{domains:[{name:'pianko.example',registrable:true,tier:'standard',pricing:{currency:'USD',registration_cost:cost,renewal_cost:'10.46'}}]}};
   if(r.path.endsWith('/registrations')&&r.method==='POST'){registrations++;if(failPurchase)throw Error('timeout');return {result:{state:'in_progress'}};}
   if(r.path.endsWith('/registration-status'))return {result:{state:'succeeded'}};
   if(r.path.endsWith('/registrar/registrations/pianko.example')){if(r.method==='PATCH')renewed=true;return {result:{domain_name:'pianko.example',auto_renew:renewed}};}
   if(r.path==='/zones')return {result:[{id:'zone',account:{id:'a'.repeat(32)}}]};
   if(r.method==='GET')return {result:[]};return {result:{id:'created'}};
  });
  providers.resend.mockImplementation(async(path:string,method:string)=>{
   if(path==='/domains')return {data:[{id:'mail-domain',name:'pianko.example'}]};
   if(path==='/domains/mail-domain')return {id:'mail-domain',status:'verified',capabilities:{receiving:'enabled'},records:[]};
   if(path.startsWith('/emails/receiving?'))return {data:[],has_more:false};
   if(path==='/emails'&&method==='POST')return {id:randomUUID()};throw Error('Unexpected Resend '+path);
  });
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({build_id:build})));
  await launchTick();quote=(await baza().query('SELECT id FROM store_domain_quotes WHERE build_id=$1',[build])).rows[0].id;
 });
 afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});afterAll(closeDb);
 const tick=async()=>{await baza().query('UPDATE store_launches SET next_attempt_at=now() WHERE build_id=$1',[build]);await launchTick();};
 const state=async()=> (await baza().query('SELECT * FROM store_launches WHERE build_id=$1',[build])).rows[0];
 it('does not buy or start a VM without a user approving a valid quote',async()=>{
  await tick();await storeBuildTick();expect(registrations).toBe(0);expect(fetch).not.toHaveBeenCalled();
  expect((await baza().query('SELECT status FROM store_build_runs WHERE id=$1',[build])).rows[0].status).toBe('queued');
  await baza().query("UPDATE store_domain_quotes SET expires_at=now()-interval '1 second' WHERE id=$1",[quote]);await expect(approveDomain(build,quote,'panel')).rejects.toThrow('wygasła');
 });
 it('checks the wide store list in batches of 20 and an open panel renews expired proposals',async()=>{
  const checks=providers.cloudflare.mock.calls.filter(([r])=>r.path.endsWith('/domain-check')).map(([r])=>r.body.domains);
  expect(checks.length).toBeGreaterThan(2);expect(checks.every((d:string[])=>d.length<=20)).toBe(true);
  expect(checks.flat()).toEqual(expect.arrayContaining(['glimbo.com','getglimbo.com','glimbo-shop.com']));
  const status=()=>storeBuilderHandler(request({action:'launch_status',build_id:build,product_id:product}));
  // Świeże propozycje: panel ich nie rusza.
  await status();expect((await state()).state).toBe('proposed');
  await baza().query("UPDATE store_domain_quotes SET expires_at=now()-interval '1 second' WHERE build_id=$1",[build]);
  await baza().query("UPDATE store_launches SET updated_at=now()-interval '2 minutes' WHERE build_id=$1",[build]);
  await status();expect((await state()).state).toBe('searching');
  await launchTick();expect((await state()).state).toBe('proposed');
  expect((await (await status())!.json()).quotes.map((q:any)=>q.domain)).toContain('pianko.example');
  // Brak wolnych adresów (error) nie odpytuje Cloudflare przy każdym odczycie panelu — to robi przycisk „Odśwież propozycje”.
  await baza().query("UPDATE store_domain_quotes SET expires_at=now()-interval '1 second' WHERE build_id=$1",[build]);
  await baza().query("UPDATE store_launches SET error='zajęte',updated_at=now()-interval '2 minutes' WHERE build_id=$1",[build]);
  await status();expect((await state()).state).toBe('proposed');
 });
 it('rejects approval from the wrong product/source and does not expose mail across panels',async()=>{
  const response=await storeBuilderHandler(request({action:'domain_approve',build_id:build,product_id:product,quote_id:quote},false));expect(response!.status).toBe(404);expect((await state()).approved_at).toBeNull();
  const message=randomUUID();await baza().query("INSERT INTO store_inbox_messages(id,build_id,direction,sender,recipient,subject) VALUES($1,$2,'in','client@example.com','kontakt@pianko.example','Question')",[message,build]);
  expect((await inboxList('ai')).messages).toHaveLength(0);await expect(inboxReply('ai',message,'answer',randomUUID())).rejects.toThrow();
  // Potwierdzenie zamówienia spoza sklepu live (testowe albo usunięte) nie jest pocztą klienta — w bazie zostaje dla odbioru.
  await baza().query("INSERT INTO store_inbox_messages(id,build_id,direction,sender,recipient,subject,verified_order_id) VALUES($1,$2,'in','kontakt@pianko.example','kontakt@pianko.example','Zamówienie przyjęte',$3)",[randomUUID(),build,randomUUID()]);
  expect((await inboxList('main')).messages.map((m:any)=>m.subject)).toEqual(['Question']);
 });
 it('invalidates approval when the exact quoted price changes',async()=>{
  await approveDomain(build,quote,'panel');cost='12.00';await tick();expect(registrations).toBe(0);expect((await state()).state).toBe('quote_changed');expect((await state()).approved_at).toBeNull();
 });
 it('concurrent approval and timeout reconcile one purchase and never resubmit',async()=>{
  await Promise.all([approveDomain(build,quote,'panel'),approveDomain(build,quote,'panel')]);failPurchase=true;await tick();expect(registrations).toBe(1);expect((await state()).state).toBe('purchasing');
  await tick();expect(registrations).toBe(1);expect((await state()).state).toBe('configuring');await tick();expect((await state()).state).toBe('ready');
  const upload=providers.cloudflare.mock.calls.find(([r])=>r.path.includes('/workers/scripts/'))![0];
  expect(upload).toMatchObject({method:'PUT',rawBody:true,contentType:'application/javascript'});expect(upload.body).toBe(edgeWorker('pianko.example','https://shops.example.com'));
  expect(providers.cloudflare.mock.calls.find(([r])=>r.path.endsWith('/registrations'))![0].body).toMatchObject({domain_name:'pianko.example',auto_renew:false,years:1});
  // Odnowienie dopiero po publikacji: przed nią żadnej zmiany; potem PATCH auto_renew=true, a GET potwierdza i zamyka sprawę.
  const renewCalls=()=>providers.cloudflare.mock.calls.filter(([r])=>r.path.endsWith('/registrar/registrations/pianko.example')&&r.method==='PATCH');
  await tick();expect(renewCalls()).toHaveLength(0);
  await baza().query("UPDATE store_build_runs SET published_hash='a'||repeat('0',63) WHERE id=$1",[build]);
  await tick();expect(renewCalls().map(([r])=>r.body)).toEqual([{auto_renew:true}]);expect((await state()).auto_renew_at).toBeNull();
  await baza().query('UPDATE store_launches SET auto_renew_attempt_at=NULL WHERE build_id=$1',[build]);await tick();
  expect((await state()).auto_renew_at).not.toBeNull();expect(renewCalls()).toHaveLength(1);
  await baza().query('UPDATE store_launches SET auto_renew_attempt_at=NULL WHERE build_id=$1',[build]);await tick();expect(renewCalls()).toHaveLength(1);
  const health=await storefront(new Request('https://shops.example.com/d/pianko.example/__store_health',{headers:{host:'shops.example.com'}}));expect((await health!.json()).build_id).toBe(build);
 });
 it('creates Resend records with an empty name at the domain root',async()=>{
  expect(['','@','pianko.example','send','resend._domainkey.pianko.example'].map(n=>mailRecordName(n,'pianko.example'))).toEqual(['pianko.example','pianko.example','pianko.example','send.pianko.example','resend._domainkey.pianko.example']);
  const records=[{record:'DKIM',type:'TXT',name:'resend._domainkey',value:'p=key'},{record:'SPF',type:'MX',name:'send',value:'feedback-smtp.eu-west-1.amazonses.com',priority:10},{record:'SPF',type:'TXT',name:'send',value:'v=spf1 include:amazonses.com ~all'},{record:'SPF',type:'CNAME',name:'rsend',value:'x'},{record:'Receiving',type:'MX',name:'',value:'inbound-smtp.eu-west-1.amazonaws.com',priority:10}];
  const base=providers.resend.getMockImplementation()!;
  providers.resend.mockImplementation(async(path:string,method:string)=>path==='/domains/mail-domain'?{id:'mail-domain',status:'verified',capabilities:{receiving:'enabled'},records:records.map(r=>({...r,status:'verified'}))}:base(path,method));
  await approveDomain(build,quote,'panel');await tick();await tick();await tick();expect((await state()).error).toBeNull();expect((await state()).state).toBe('ready');
  const created=providers.cloudflare.mock.calls.map(([r])=>r).filter(r=>r.method==='POST'&&r.path.endsWith('/dns_records')).map(r=>`${r.body.type} ${r.body.name}`);
  expect(created).toEqual(['A pianko.example','TXT resend._domainkey.pianko.example','MX send.pianko.example','TXT send.pianko.example','CNAME rsend.pianko.example','MX pianko.example','TXT _dmarc.pianko.example']);
 });
 it('lets Resend finish one verification instead of restarting it every minute',async()=>{
  const records=[{record:'DKIM',type:'TXT',name:'resend._domainkey',value:'p=key'},{record:'SPF',type:'CNAME',name:'rsend',value:'send.forge.rmta.net'}];
  let status='not_started',verifies=0;const base=providers.resend.getMockImplementation()!,cf=providers.cloudflare.getMockImplementation()!,zone:any[]=[];
  providers.cloudflare.mockImplementation(async(r:any)=>{
   if(!r.path.endsWith('/dns_records'))return cf(r);
   if(r.method==='POST'){zone.push(r.body);return {result:{id:'created'}};}
   return {result:zone.filter(x=>x.type===r.query.type&&x.name===r.query.name)};
  });
  providers.resend.mockImplementation(async(path:string,method:string)=>{
   if(path==='/domains/mail-domain/verify'){verifies++;status='pending';return {object:'domain',id:'mail-domain'};}
   return path==='/domains/mail-domain'?{id:'mail-domain',status,capabilities:{receiving:'enabled'},records:records.map(r=>({...r,status:status==='verified'?'verified':status}))}:base(path,method);
  });
  await approveDomain(build,quote,'panel');await tick();await tick();await tick();
  expect((await state())).toMatchObject({state:'configuring',error:'Oczekiwanie na weryfikację DNS poczty'});expect(verifies).toBe(1);
  expect(providers.cloudflare.mock.calls.map(([r])=>r).find(r=>r.method==='POST'&&r.body?.type==='CNAME')!.body).toMatchObject({name:'rsend.pianko.example',content:'send.forge.rmta.net',proxied:false});
  await tick();await tick();expect(verifies).toBe(1);
  status='failed';await tick();expect(verifies).toBe(2);
  status='verified';await tick();expect((await state()).state).toBe('ready');expect(verifies).toBe(2);
 });
 it('queues one reply with store identity and preserves idempotency on provider timeout',async()=>{
  await baza().query("UPDATE store_launches SET mail_ready=true,domain='pianko.example',contact_email='kontakt@pianko.example',state='ready' WHERE build_id=$1",[build]);
  const id=randomUUID(),intent=randomUUID();await baza().query("INSERT INTO store_inbox_messages(id,build_id,direction,sender,recipient,subject,message_id) VALUES($1,$2,'in','client@example.com','kontakt@pianko.example','Question','original@example.com')",[id,build]);
  const [a,b]=await Promise.all([inboxReply('main',id,'My answer',intent),inboxReply('main',id,'My answer',intent)]);expect(a.message.id).toBe(b.message.id);
  await expect(inboxReply('main',id,'Different answer',intent)).rejects.toThrow();
  providers.resend.mockImplementation(async(p:string)=>{if(p==='/emails')throw Error('timeout');return {data:[]};});await inboxTick();await inboxTick();
  const sent=providers.resend.mock.calls.filter(([p])=>p==='/emails');expect(sent).toHaveLength(2);expect(sent[0][3]).toBe(sent[1][3]);expect(sent[0][2]).toMatchObject({from:'kontakt@pianko.example',reply_to:'kontakt@pianko.example',to:['client@example.com']});
  await baza().query("UPDATE store_inbox_messages SET created_at=now()-interval '2 days' WHERE id=$1",[a.message.id]);await inboxTick();expect(providers.resend.mock.calls.filter(([p])=>p==='/emails')).toHaveLength(2);
 });
});
