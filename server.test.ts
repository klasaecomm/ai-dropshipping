import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { request, type Server } from 'node:http';

const panel=vi.hoisted(()=>({calls:[] as string[]}));
vi.mock('./backend/index', () => ({
  initWorker: async () => () => {},
  handler: async (req: Request) => {panel.calls.push(new URL(req.url).pathname);return new URL(req.url).pathname.startsWith('/api/assets/')
    ? new Response('<!doctype html><html lang="pl"><body>Podgląd produktu</body></html>', {headers:{'content-type':'text/html; charset=utf-8'}})
    : Response.json({products:[]});},
}));
// Pula sklepów (db.ts sklepy()): zapis, które żądania serwer obsłużył w kontekście sklepów.
const shopScope=vi.hoisted(()=>({calls:[] as string[],current:null as string|null}));
// Gotowość (db.ts stanSklepow): stan puli sklepów bez zapytania; test ustawia go wprost.
const shops=vi.hoisted(()=>({state:{gotowe:true,polaczone:5,max:5,zajete:0,kolejka:0},zaplecze:{ok:true} as Record<string,unknown>,events:[] as string[]}));
vi.mock('./backend/db', () => ({baza: () => ({query: async () => ({rows:[]})}), closeDb:async () => {}, utrzymujSklepy:() => {}, budzet:() => ({}),
  stanSklepow:() => shops.state, stanZaplecza:() => shops.zaplecze, zdarzenie:(_:string,name:string) => {shops.events.push(name);},
  sklepy:async (work:()=>Promise<unknown>) => {shopScope.calls.push(shopScope.current??'?');return work();}}));

let server: Server, root: string, base: string;
const asset='/api/assets/d1000005-0000-4000-8000-000000000005';
beforeAll(async () => {
  root=await mkdtemp(join(tmpdir(),'ai-http-login-'));
  await mkdir(join(root,'assets'));
  await writeFile(join(root,'index.html'),'<html><script type="module" src="/assets/app.js"></script><link rel="stylesheet" href="/assets/app.css"><div id="root"></div></html>');
  await writeFile(join(root,'assets','app.js'),'document.getElementById("root").textContent="Zaloguj się";');
  await writeFile(join(root,'assets','app.css'),'body{color:#123}');
  vi.stubEnv('PORT','0');vi.stubEnv('CLIENT_DIR',root);vi.stubEnv('ASSET_DIR',root);
  vi.stubEnv('APP_PASSWORD','http-fixture');vi.stubEnv('APP_SESSION_SECRET','http-test-secret');vi.stubEnv('STORE_SHOP_ORIGIN','https://shops.example.com');
  ({server}=await import('./server'));
  if(!server.listening) await once(server,'listening');
  const address=server.address();if(!address||typeof address==='string')throw Error('No HTTP listener');
  base='http://127.0.0.1:'+address.port;
});
afterAll(async () => {
  if(server)await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  if(root)await rm(root,{recursive:true,force:true});
  vi.unstubAllEnvs();
});
describe('real HTTP login and preview access', () => {
  // Wydajność: pliki aplikacji skompresowane, odczyt API z ETag — bez zmian 304 bez treści.
  it('compresses application files and answers unchanged API reads with 304',async () => {
    const big='console.log('+JSON.stringify('lista produktów '.repeat(400))+');';
    await writeFile(join(root,'assets','big.js'),big);
    const file=await fetch(base+'/assets/big.js',{headers:{'accept-encoding':'br'}});
    expect(file.headers.get('content-encoding')).toBe('br');
    expect(file.headers.get('cache-control')).toContain('immutable');
    expect(await file.text()).toBe(big);
    const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:'http-fixture'})});
    const cookie=login.headers.get('set-cookie')!.split(';')[0];
    const first=await fetch(base+'/api/products',{headers:{cookie}});
    const etag=first.headers.get('etag');
    expect(first.status).toBe(200);expect(etag).toMatch(/^W\/"/);expect(await first.json()).toEqual({products:[]});
    const again=await fetch(base+'/api/products',{headers:{cookie,'if-none-match':etag!}});
    expect(again.status).toBe(304);expect(await again.text()).toBe('');
    expect((await fetch(base+'/api/products',{headers:{cookie,'if-none-match':'W/"inny"'}})).status).toBe(200);
  });
  it('loads the application and its JavaScript/CSS before login',async () => {
    const page=await fetch(base+'/');expect(page.status).toBe(200);
    const html=await page.text();
    for(const file of [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match=>match[1])){
      const response=await fetch(base+file);expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toMatch(/text\/(javascript|css)/);
      expect(await response.text()).not.toContain('"error"');
    }
  });
  it('redirects navigation through the working app and serves the saved preview after login',async () => {
    const redirect=await fetch(base+asset,{headers:{accept:'text/html','sec-fetch-dest':'document'},redirect:'manual'});
    expect(redirect.status).toBe(303);
    const destination=new URL(redirect.headers.get('location')!,base);
    expect((await fetch(destination)).status).toBe(200);
    const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:'http-fixture'})});
    const cookie=login.headers.get('set-cookie')!.split(';')[0];
    const preview=await fetch(base+destination.searchParams.get('returnTo'),{headers:{cookie}});
    expect(preview.status).toBe(200);expect(await preview.text()).toContain('Podgląd produktu');
    expect(preview.headers.get('content-security-policy')).toContain("default-src 'none'");
  });
  it('continues to protect product data and saved files without a session',async () => {
    for(const file of ['/api/products',asset])expect((await fetch(base+file,{headers:{accept:'application/json'}})).status).toBe(401);
  });
  it('accepts photo and video uploads above 2 MB only on upload routes and only after login',async () => {
    const big=new Uint8Array(3_000_000);const own='/api/products/d1000005-0000-4000-8000-000000000005/own/upload';
    expect((await fetch(base+own,{method:'POST',body:big})).status).toBe(401);
    const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:'http-fixture'})});
    const cookie=login.headers.get('set-cookie')!.split(';')[0];
    for(const path of ['/api/products/manual',own,'/api/products/d1000005-0000-4000-8000-000000000005/own/photo/upload'])expect((await fetch(base+path,{method:'POST',headers:{cookie},body:big})).status).toBe(200);
    expect((await fetch(base+'/api/products',{method:'POST',headers:{cookie},body:big})).status).toBe(413);
  });
  it('routes the public commerce paths before origin/login checks on any host, but answers 503 until COMMERCE_PUBLIC=on',async () => {
    for(const path of ['/functions/v1/store-stripe-webhook','/functions/v1/store-create-checkout-session','/functions/v1/store-client-events']){
      const r=await fetch(base+path,{method:'POST',headers:{origin:'https://store.example.net',host:'commerce.example.org','content-type':'application/json'},body:'{}'});
      expect(r.status).toBe(503);expect((await r.json()).code).toBe('COMMERCE_PUBLIC_OFF');
    }
    expect((await fetch(base+'/api/commerce/orders',{headers:{accept:'application/json'}})).status).toBe(401);
  });
  // Osobna pula sklepów (db.ts): sprzedaż, strony sklepów i gotowość poda idą w kontekście sklepów; panel i API — nie.
  it('serves public commerce, storefront and readiness on the shop pool, the panel and its API on the back-office pool',async () => {
    const seen=async(label:string,run:()=>Promise<number>)=>{
      shopScope.current=label;const before=shopScope.calls.length;
      try{const status=await run();return {status,shop:shopScope.calls.slice(before).includes(label)};}finally{shopScope.current=null;}
    };
    const status=async(r:Promise<Response>)=>{const res=await r;await res.arrayBuffer();return res.status;};
    // fetch nie pozwala podać nagłówka Host — host sklepów przez node:http.
    const onHost=(path:string,host:string)=>new Promise<number>((resolve,reject)=>{
      const address=server.address() as {port:number};
      const r=request({host:'127.0.0.1',port:address.port,path,headers:{host}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode!));});
      r.on('error',reject);r.end();
    });
    expect(await seen('webhook',()=>status(fetch(base+'/functions/v1/store-stripe-webhook',{method:'POST',body:'{}'})))).toEqual({status:503,shop:true});
    expect(await seen('sklep',()=>onHost('/d/brandshop.example/','shops.example.com'))).toEqual({status:404,shop:true});
    // Gotowość bez zapytania do bazy: stan puli sklepów, nie zapytanie w jej kolejce.
    expect(await seen('gotowosc',()=>status(fetch(base+'/readyz')))).toEqual({status:200,shop:false});
    expect(await seen('panel',()=>status(fetch(base+'/')))).toEqual({status:200,shop:false});
    expect(await seen('panel-sciezka-sklepu',()=>onHost('/s/abc/','panel.example.com'))).toEqual({status:200,shop:false});
    const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:'http-fixture'})});
    const cookie=login.headers.get('set-cookie')!.split(';')[0];
    expect(await seen('api',()=>status(fetch(base+'/api/products',{headers:{cookie}})))).toEqual({status:200,shop:false});
  });
  // Gotowość: pod bez kompletu połączeń sklepów nie dostaje ruchu; zajęta pula ani padnięte zaplecze nie zdejmują
  // go z ruchu, a zaplecze zostawia ślad w logu. Odpowiedź od razu (bez kolejki puli; sonda daje 5 s).
  it('readiness: not ready until the shop pool had its full set of connections; a busy shop pool or a failing back office keeps the pod in traffic',async () => {
    const ready=async()=>{const t=performance.now();const r=await fetch(base+'/readyz');return {status:r.status,body:await r.json(),fast:performance.now()-t<500};};
    shops.state={gotowe:false,polaczone:3,max:5,zajete:3,kolejka:0};shops.events.length=0;
    expect(await ready()).toEqual({status:503,body:{ok:false},fast:true});
    expect(shops.events).toEqual(['gotowosc_bez_sklepow']);
    shops.state={gotowe:true,polaczone:5,max:5,zajete:5,kolejka:40};
    expect(await ready()).toEqual({status:200,body:{ok:true},fast:true});
    shops.zaplecze={ok:false,kod:'53300',blad:'sorry, too many clients already',otwarte:0,max:8};shops.events.length=0;
    expect(await ready()).toEqual({status:200,body:{ok:true},fast:true});
    expect(shops.events).toEqual(['zaplecze_niedostepne']);
    shops.zaplecze={ok:true};
  });
  // Rozdział ruchu: host sklepów nigdy nie dochodzi do API panelu ani zaplecza — także z ważną sesją panelu.
  it('the shop host never reaches the panel API or the back office, even with a valid panel session',async () => {
    const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:'http-fixture'})});
    const cookie=login.headers.get('set-cookie')!.split(';')[0];
    const onShop=(path:string,method='GET')=>new Promise<{status:number;body:string}>((resolve,reject)=>{
      const address=server.address() as {port:number};
      const r=request({host:'127.0.0.1',port:address.port,path,method,headers:{host:'shops.example.com',cookie,'content-type':'application/json',origin:'https://shops.example.com'}},res=>{let body='';res.on('data',d=>{body+=d;});res.on('end',()=>resolve({status:res.statusCode!,body}));});
      r.on('error',reject);r.end(method==='POST'?'{}':undefined);
    });
    panel.calls.length=0;
    const id='4f2c1d7e-8a9b-4c3d-9e1f-0a1b2c3d4e5f';
    for(const [path,method] of [['/api/products','GET'],['/api/products/manual','POST'],['/api/commerce/orders','GET'],['/api/commerce/attention','GET'],[asset,'GET'],
      ['/api/store-builder/mcp','POST'],[`/api/stage/${id}/mcp`,'POST'],[`/api/search/${id}/mcp`,'POST'],['/api/login','POST'],['/api/meta/creative-source','GET'],
      ['/d/brandshop.example/api/products','GET'],['/healthz','GET'],['/readyz','GET'],['/','GET']] as const){
      const r=await onShop(path,method);
      expect({path,status:r.status},path).toEqual({path,status:404});
      expect(r.body,path).not.toMatch(/products|Zaloguj|Brak dostępu|"ok"/);
    }
    expect(panel.calls).toEqual([]);
  });
  it('serves the search agent MCP before login, only for the capability of that search session',async () => {
    const {mcpCapability}=await import('./backend/stage-mcp');
    const id='4f2c1d7e-8a9b-4c3d-9e1f-0a1b2c3d4e5f';
    const call=(token:string)=>fetch(base+`/api/search/${id}/mcp`,{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${token}`},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
    expect((await (await call('zly')).json()).error).toBe('Brak dostępu');
    const known=await call(mcpCapability('search',id));
    expect(known.status).toBe(200);expect((await known.json()).error.message).toBe('Nieznana sesja');
  });
});
