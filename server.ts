import {createServer} from 'node:http';
import {readFile,access,mkdir,statfs} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {brotliCompress,gzip,constants as zlib} from 'node:zlib';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {authenticated,configured,authRoute,allowedOrigin} from './auth';
import {previewLoginRedirect} from './preview-access';
import {handler,initWorker} from './backend/index';
import {budzet,sklepy,stanSklepow,stanZaplecza,utrzymujSklepy,zdarzenie} from './backend/db';
import {wylaczPoda} from './backend/shutdown';
import {assetRoot} from './backend/assets';
import {storeBuilderHandler,builderServiceAuthenticated} from './backend/store-builder';
import {storefront,storefrontHost} from './backend/store-runtime';
import {storeMcp,storeInput,storeWorkingPreviewUpload,workingPreviewUploadAuthorized} from './backend/store-mcp';
import {copyMcp,copyFile,copyUploadAuthorized} from './backend/copy-video-api';
import {stageMcp,stageAsset} from './backend/stage-mcp';
import {searchMcp} from './backend/search/agent';
import {instagramMcp} from './backend/search/instagram';
import {facebookPageMcp} from './backend/facebook-pages';
import {domainAgentMcp} from './backend/store-domain-agent';
import {servePageImage} from './backend/facebook-page-media';
import {commercePublic,commercePublicPath,commerceApi} from './backend/commerce-routes';
import {metaApi} from './backend/meta-routes';
import {serviceLoginApi,serviceLoginMcp} from './backend/service-login';
import {creativeSource} from './backend/meta-creative-source';
import {startCommerceWorker} from './backend/commerce-worker';

const PORT=Number(process.env.PORT||8080);
const client=path.resolve(process.env.CLIENT_DIR||'dist/client');
const MIME:Record<string,string>={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.woff':'font/woff','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.ico':'image/x-icon','.webp':'image/webp','.json':'application/json','.html':'text/html; charset=utf-8'};
let stopping=false;
// Wydajność: pliki aplikacji idą skompresowane (raz, potem z pamięci), JSON panelu też, a odczyty API mają ETag —
// odpytanie bez zmian dostaje 304 bez treści, a frontend używa zapamiętanej odpowiedzi (frontend/src/lib/api.ts).
const COMPRESSIBLE=/^(application\/(json|javascript)|text\/(javascript|css|html|plain|markdown)|image\/svg\+xml)/i;
const brotli=promisify(brotliCompress),gz=promisify(gzip);
const encodingFor=(accept:string)=>/\bbr\b/.test(accept)?'br':/\bgzip\b/.test(accept)?'gzip':null;
const staticFiles=new Map<string,{raw:Buffer;br?:Buffer;gzip?:Buffer;type:string}>();
async function staticFile(req:Request,file:string,relative:string){
 let entry=staticFiles.get(file);
 if(!entry){
  const raw=await readFile(file),type=MIME[path.extname(file)]||'application/octet-stream';
  entry={raw,type};
  if(COMPRESSIBLE.test(type)&&raw.length>1024){entry.br=await brotli(raw,{params:{[zlib.BROTLI_PARAM_QUALITY]:9}});entry.gzip=await gz(raw,{level:9});}
  staticFiles.set(file,entry);
 }
 const encoding=encodingFor(req.headers.get('accept-encoding')??'');
 const body=encoding&&entry[encoding]?entry[encoding]!:entry.raw;
 return new Response(req.method==='HEAD'?null:new Uint8Array(body),{headers:{'content-type':entry.type,'cache-control':relative==='index.html'?'no-store':'public,max-age=31536000,immutable',
  'content-length':String(body.length),vary:'accept-encoding',...(body!==entry.raw?{'content-encoding':encoding!}:{})}});
}
async function packApi(req:Request,result:Response,accept:string,match?:string){
 const {pathname}=new URL(req.url);
 if(req.method!=='GET'||result.status!==200||!result.body||!pathname.startsWith('/api/')||pathname.endsWith('/mcp')||result.headers.has('content-encoding')
  ||!/^application\/json/i.test(result.headers.get('content-type')??''))return null;
 const raw=Buffer.from(await result.arrayBuffer());
 const etag=`W/"${createHash('sha1').update(raw).digest('base64url')}"`;
 if(match===etag)return {status:304,headers:{etag},body:null};
 const encoding=raw.length>1024?encodingFor(accept):null;
 const body=encoding==='br'?await brotli(raw,{params:{[zlib.BROTLI_PARAM_QUALITY]:5}}):encoding==='gzip'?await gz(raw,{level:5}):raw;
 return {status:200,headers:{etag,vary:'accept-encoding','content-length':String(body.length),...(encoding?{'content-encoding':encoding}:{})},body};
}
await mkdir(assetRoot(),{recursive:true});
await access(assetRoot(),constants.R_OK|constants.W_OK);
// Sklepy pierwsze (db.ts): pula sklepów zaczyna otwierać swój stały komplet, zanim start schematu i workery wezmą
// połączenia zaplecza; przy pełnej bazie dobiera w tle, a pod nie jest gotowy (/readyz), dopóki nie ma kompletu.
utrzymujSklepy();
zdarzenie('info','budzet_polaczen',budzet());
const stopWorker=await initWorker();
// Worker sprzedaży tylko przy COMMERCE_WORKERS=on (domyślnie off: inny proces obsługujący tę samą sprzedaż nie może pracować równolegle).
const stopCommerce=startCommerceWorker();
// Ślad w logu najwyżej raz na minutę (gotowość odpytywana co 10 s).
const zalogowane=new Map<string,number>();
const razNaMinute=(klucz:string)=>{const t=Date.now();if(t-(zalogowane.get(klucz)??-Infinity)<60_000)return false;zalogowane.set(klucz,t);return true;};
const internalHost=(req:Request)=>{const suffix=process.env.INTERNAL_HOST_SUFFIX;return !!suffix&&(req.headers.get('host')??'').split(':')[0].endsWith(suffix);};
const app=async(req:Request,ip:string):Promise<Response>=>{
 const u=new URL(req.url);
 // Sprzedaż (webhook Stripe, checkout, zdarzenia i oferta witryn — dawne ścieżki, dowolny host) i strony sklepów (host sklepów),
 // przed źródłem i logowaniem. Obie rozpoznawane bez bazy i obsługiwane na własnej puli połączeń (db.ts): panel,
 // workery ani agenci jej nie zajmą. commercePublic dla swojej ścieżki i storefront dla hosta sklepów zawsze dają odpowiedź.
 if(commercePublicPath(u.pathname)||storefrontHost(req))return sklepy(async()=>await commercePublic(req)??await storefront(req)??new Response('Nie znaleziono',{status:404}));
 if(u.pathname==='/healthz')return Response.json({ok:!stopping,sha:process.env.APP_GIT_SHA||'local'});
 // Gotowość = sklepy mogą działać (db.ts stanSklepow): pula sklepów miała komplet połączeń, więc nowy pod
 // przy pełnej bazie nie dostaje ruchu (stary dalej obsługuje), a gotowy pod nie dobiera połączeń w żądaniu sklepu. Bez zapytania
 // i bez czekania w kolejce puli: sonda ma krótszy limit czasu niż kolejka, a zajęta pula nie może zdjąć z ruchu jedynej kopii
 // razem z panelem i webhookiem. Pełne albo niedostępne zaplecze nie wyłącza poda z ruchu (zniknęłyby sklepy) — zostaje w logu.
 if(u.pathname==='/readyz'){
  const s=stanSklepow();
  try{if(stopping||!configured()||!s.gotowe)throw Error();await access(assetRoot(),constants.R_OK|constants.W_OK);const space=await statfs(assetRoot());if(space.bavail*space.bsize<10_000_000)throw Error();}
  catch{if(!stopping&&!s.gotowe&&razNaMinute('sklepy'))zdarzenie('warn','gotowosc_bez_sklepow',{polaczone:s.polaczone,max:s.max});return Response.json({ok:false},{status:503});}
  const z=stanZaplecza();if(!z.ok&&razNaMinute('zaplecze'))zdarzenie('warn','zaplecze_niedostepne',z);
  return Response.json({ok:true});
 }
 // Źródło kreacji dla bramki Meta: tylko pod wewnętrznym adresem usługi, którego host kończy się na INTERNAL_HOST_SUFFIX
 // (np. sufiks DNS sieci wewnętrznej); bez tej zmiennej i z internetu ścieżka idzie pod logowanie panelu.
 if(u.pathname==='/api/meta/creative-source'&&internalHost(req))return creativeSource(req);
 if(u.pathname==='/api/ad-copy/mcp')return copyMcp(req);
 // Etap jako sesja agenta: narzędzia aplikacji i pliki produktu dla sesji na VM (klucz przypięty do etapu).
 const stage=/^\/api\/stage\/([a-f0-9-]{36})\/(?:(mcp)|asset\/([a-f0-9-]{36}))$/.exec(u.pathname);
 if(stage)return stage[2]?stageMcp(req,stage[1]):stageAsset(req,stage[1],stage[3]);
 // Szukaj z AI jako sesja agenta: narzędzia wyszukiwania dla sesji na VM (klucz przypięty do sesji wyszukiwania).
 const search=/^\/api\/search\/([a-f0-9-]{36})\/mcp$/.exec(u.pathname);
 if(search)return searchMcp(req,search[1]);
 const instagram=/^\/api\/search\/([a-f0-9-]{36})\/instagram\/mcp$/.exec(u.pathname);
 if(instagram)return instagramMcp(req,instagram[1]);
 // Strona marki na Facebooku: narzędzia i grafiki dla sesji na VM (klucz przypięty do przebiegu).
 const fbPage=/^\/api\/facebook-page\/([a-f0-9-]{36})\/(?:(mcp)|image\/([a-f0-9-]{36}))$/.exec(u.pathname);
 if(fbPage)return fbPage[2]?facebookPageMcp(req,fbPage[1]):servePageImage(req,fbPage[1],fbPage[3]);
 // Logowanie konta przez agenta: dane od człowieka, pytania o kod i postęp dla sesji na VM (klucz przypięty do logowania).
 const login=/^\/api\/service-login\/([a-f0-9-]{36})\/mcp$/.exec(u.pathname);
 if(login)return serviceLoginMcp(req,login[1]);
 // Agent domen sklepu: get_context, check_domains i save_domains dla sesji na VM (klucz przypięty do przebiegu).
 const domains=/^\/api\/store-domains\/([a-f0-9-]{36})\/mcp$/.exec(u.pathname);
 if(domains)return domainAgentMcp(req,domains[1]);
 const copy=/^\/api\/ad-copy\/([a-f0-9-]{36})\/(?:input\/([a-f0-9-]{36})|(output))$/.exec(u.pathname);
 if(copy)return copyFile(req,copy[1],copy[2]||copy[3]);
 const input=/^\/api\/store-builder\/input\/([a-f0-9-]{36})\/([a-zA-Z0-9-]+)$/.exec(u.pathname);
 if(input&&['GET','HEAD'].includes(req.method))return storeInput(req,input[1],input[2]);
 const working=/^\/api\/store-builder\/working-preview\/([a-f0-9-]{36})$/.exec(u.pathname);
 if(working)return storeWorkingPreviewUpload(req,working[1]);
 if(u.pathname==='/api/store-builder/mcp')return builderServiceAuthenticated(req)?storeMcp(req):Response.json({error:'Brak dostępu'},{status:401});
 if(!allowedOrigin(req))return Response.json({error:'Niedozwolone źródło żądania.'},{status:403});
 const auth=await authRoute(req,ip);if(auth)return auth;
 // /assets contains the public Vite application bundle; product files are /api/assets.
 if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/preview/')){
  if(!authenticated(req)&&!(u.pathname.startsWith('/api/store-builder')&&builderServiceAuthenticated(req)))return previewLoginRedirect(req)||Response.json({error:'Zaloguj się, aby kontynuować.'},{status:401,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
  const result=await storeBuilderHandler(req)??await commerceApi(req)??await metaApi(req)??await serviceLoginApi(req)??await handler(req);return result||Response.json({error:'Nie znaleziono.'},{status:404});
 }
 if(req.method!=='GET'&&req.method!=='HEAD')return new Response(null,{status:405});
 let relative=decodeURIComponent(u.pathname).replace(/^\/+/, '');
 if(!relative||!path.extname(relative))relative='index.html';
 const file=path.resolve(client,relative);if(!file.startsWith(client+path.sep))return new Response(null,{status:404});
 try{return await staticFile(req,file,relative);}catch{return new Response('Nie znaleziono.',{status:404});}
};
const UPLOAD_PATH=/^\/api\/products\/(?:manual|[0-9a-f-]{36}\/own\/(?:upload|photo\/upload)|[0-9a-f-]{36}\/competitor\/(?:materials|logo))$/i;
export const server=createServer(async(incoming,outgoing)=>{
 try{
  const headers=new Headers();for(const[k,v]of Object.entries(incoming.headers))if(v)headers.set(k,Array.isArray(v)?v.join(','):v);
  const origin=process.env.APP_ORIGIN||`http://127.0.0.1:${PORT}`;
  // Wgrywanie plików (zdjęcia produktu, kreacje, także wideo) do 130 MB, tylko po zalogowaniu; reszta API do 2 MB.
  const upload=incoming.method==='POST'&&UPLOAD_PATH.test((incoming.url||'').split('?')[0]);const copyUpload=incoming.method==='POST'&&/^\/api\/ad-copy\/[a-f0-9-]{36}\/output$/.test((incoming.url||'').split('?')[0]);
  const workingUpload=incoming.method==='POST'&&/^\/api\/store-builder\/working-preview\/([a-f0-9-]{36})$/.exec((incoming.url||'').split('?')[0]);
  const limit=workingUpload?165_000_000:upload||copyUpload?130_000_000:2_000_000;
  if(workingUpload&&!workingPreviewUploadAuthorized(new Request(new URL(incoming.url||'/',origin),{headers}),workingUpload[1])){outgoing.writeHead(401);outgoing.end();return;}
  if(copyUpload&&!await copyUploadAuthorized(new Request(new URL(incoming.url||'/',origin),{headers}))){outgoing.writeHead(401);outgoing.end();return;}
  if(upload&&!authenticated(new Request(new URL(incoming.url||'/',origin),{headers}))){outgoing.writeHead(401,{'content-type':'application/json'});outgoing.end(JSON.stringify({error:'Zaloguj się, aby kontynuować.'}));return;}
  if(Number(incoming.headers['content-length'])>limit){outgoing.writeHead(413);outgoing.end();return;}
  let size=0;const chunks:Buffer[]=[];
  for await(const chunk of incoming){size+=chunk.length;if(size>limit){outgoing.writeHead(413);outgoing.end();return;}chunks.push(chunk);}
  const req=new Request(new URL(incoming.url||'/',origin),{method:incoming.method,headers,...(!['GET','HEAD'].includes(incoming.method||'GET')?{body:Buffer.concat(chunks)}:{})});
  const result=await app(req,incoming.socket.remoteAddress||'unknown');
  outgoing.setHeader('x-content-type-options','nosniff');outgoing.setHeader('referrer-policy','strict-origin-when-cross-origin');
  // Pod się wyłącza (backend/shutdown.ts): połączenie keep-alive zamyka się po tej odpowiedzi, więc koniec ruchu nie czeka na klienta.
  if(stopping)outgoing.setHeader('connection','close');
  // Własne frame-ancestors (sklepy osadzane w panelu) zastępuje X-Frame-Options; reszta zostaje SAMEORIGIN.
  if(!/frame-ancestors/i.test(result.headers.get('content-security-policy')||''))outgoing.setHeader('x-frame-options','SAMEORIGIN');
  result.headers.forEach((v,k)=>outgoing.setHeader(k,v));
  // Archived and agent-authored HTML/SVG cannot execute with panel privileges.
  if(new URL(req.url).pathname.startsWith('/api/assets/')&&/text\/html|image\/svg\+xml/i.test(result.headers.get('content-type')||''))outgoing.setHeader('Content-Security-Policy',"sandbox allow-same-origin; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; font-src 'self' data:; form-action 'none'; frame-ancestors 'self'");
  const packed=await packApi(req,result,String(incoming.headers['accept-encoding']??''),incoming.headers['if-none-match']);
  if(packed){for(const [k,v] of Object.entries(packed.headers))outgoing.setHeader(k,v);if(packed.status===304)outgoing.removeHeader('content-type');outgoing.writeHead(packed.status);outgoing.end(packed.body??undefined);return;}
  outgoing.writeHead(result.status);
  if(result.body)Readable.fromWeb(result.body as any).pipe(outgoing);else outgoing.end();
 }catch(e){console.error('request_error',e instanceof Error?e.message:'unknown');if(!outgoing.headersSent)outgoing.writeHead(500,{'content-type':'application/json'});outgoing.end(JSON.stringify({error:'Nie udało się obsłużyć żądania.'}));}
});
server.listen(PORT,'0.0.0.0',()=>console.log(`ai-dropshipping listening on ${PORT}`));
// Wyłączanie (backend/shutdown.ts): koniec ruchu HTTP, od razu sygnał dla workerów, po trwających żądaniach pod oddaje połączenia
// z bazą (pula sklepów zamknięta, zaplecze do 2), a kończące się workery pracują dalej na tych, które zostały.
async function stop(){if(stopping)return;stopping=true;await wylaczPoda({server,workers:[()=>stopWorker?.(),()=>stopCommerce?.()]}).catch(e=>console.error('[shutdown]',e instanceof Error?e.message:String(e)));process.exit(0);}
process.on('SIGTERM',()=>void stop());process.on('SIGINT',()=>void stop());
