import {withStoreStudio} from './store-studio-bridge';
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,readdir,rename,rm,stat,utimes,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {baza} from './db';
import {assetRoot} from './assets';
import {validateBundle} from './store-bundle';
import {offerView} from './store-pricing';
import {cartAsset,cartConfig} from './store-cart';
import {bezDlugichMyslnikowWSklepie,plikSklepuBezDlugichMyslnikow} from './store-dashes';

export const workingPreviewOpen=(status:string)=>['queued','building','repairing'].includes(status);
export const workingPreviewUrl=(id:string,hash:string)=>`${process.env.STORE_SHOP_ORIGIN||'http://shops.localhost:8080'}/s/${id}/working/${hash}/`;
// Jedna z trzech zachowanych wersji podglądu (uwaga operatora wskazana chwilę przed kolejnym uploadem).
export const workingPreviewKept=(id:string,hash:string)=>stat(path.join(assetRoot(),'store-builds',id,'working',hash)).then(s=>s.isDirectory(),()=>false);
export function withWorkingPreview(row:any){
 const {working_hash,working_updated_at,...rest}=row;
 return {...rest,preview_url:working_hash?workingPreviewUrl(row.id,working_hash):null,preview_updated_at:working_updated_at??null};
}
// Robocza paczka jest niezależna od kandydata odbioru i nigdy nie włącza sprzedaży.
// Zapis plików paczki (do 165 MB) nie idzie w transakcji z FOR UPDATE na store_build_runs: katalog wersji (nazwany
// hashem paczki, więc ten sam dla tej samej paczki) powstaje bez blokady; pod blokadą zostaje zmiana working_hash po ponownym
// sprawdzeniu, że budowa dalej przyjmuje podgląd, i sprzątanie starych wersji (lokalny dysk). Równoległe wgranie mogło w tym
// czasie usunąć nasz katalog jako stary — wtedy zapis od nowa (najwyżej 3 razy), żeby working_hash nigdy nie wskazywał pustki.
const exists=(p:string)=>stat(p).then(()=>true,()=>false);
async function writeVersion(base:string,bundle:ReturnType<typeof validateBundle>){
 let temp:string|undefined=path.join(base,'tmp-'+randomUUID());
 try{
  await mkdir(temp,{recursive:true});
  for(const f of bundle.files){const file=path.join(temp,f.path);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,f.bytes,{flag:'wx'});}
  // Ta sama paczka już zapisana: odśwież jej czas, bo sprzątanie zostawia najnowsze wersje.
  try{await rename(temp,path.join(base,bundle.hash));temp=undefined;}
  catch(e){if(!['EEXIST','ENOTEMPTY'].includes((e as NodeJS.ErrnoException).code||''))throw e;const now=new Date();await utimes(path.join(base,bundle.hash),now,now);}
 }finally{if(temp)await rm(temp,{recursive:true,force:true});}
}
export async function saveWorkingPreview(id:string,input:unknown,capability:string){
 const bundle=validateBundle(input);
 if(bundle.files.some(f=>f.bytes.includes(capability)))throw Error('Podgląd zawiera prywatny token zamiast lokalnych plików');
 const seen=(await baza().query('SELECT status,working_hash,working_updated_at FROM store_build_runs WHERE id=$1',[id])).rows[0];
 if(!seen||!workingPreviewOpen(seen.status))return null;
 if(seen.working_hash===bundle.hash)return {url:workingPreviewUrl(id,bundle.hash),hash:bundle.hash,updated_at:seen.working_updated_at,changed:false};
 const base=path.join(assetRoot(),'store-builds',id,'working');
 for(let attempt=1;;attempt++){
  await writeVersion(base,bundle);
  const c=await baza().connect();
  try{
   await c.query('BEGIN');
   const row=(await c.query('SELECT status,working_hash,working_updated_at FROM store_build_runs WHERE id=$1 FOR UPDATE',[id])).rows[0];
   // Odmowa pod blokadą (budowa zamknięta w trakcie zapisu): zapisane właśnie pliki (do 165 MB) usuwamy — jeszcze pod blokadą wiersza,
   // więc równoległy zapis tej samej wersji, który przejdzie później, sprawdzi katalog i zapisze go od nowa. Katalogu wersji zapisanej
   // jako working_hash nie ruszamy (dotąd pliki zostawały).
   if(!row||!workingPreviewOpen(row.status)){
    if(row?.working_hash!==bundle.hash)await rm(path.join(base,bundle.hash),{recursive:true,force:true}).catch(e=>console.error(JSON.stringify({event:'store.working_preview.cleanup_failed',buildId:id,error:e instanceof Error?e.message:String(e)})));
    await c.query('ROLLBACK');return null;
   }
   if(row.working_hash===bundle.hash){await c.query('COMMIT');return {url:workingPreviewUrl(id,bundle.hash),hash:bundle.hash,updated_at:row.working_updated_at,changed:false};}
   if(!await exists(path.join(base,bundle.hash))){await c.query('ROLLBACK');if(attempt<3)continue;throw Error('Katalog podglądu zniknął w trakcie zapisu. Wyślij podgląd ponownie');}
   const saved=(await c.query('UPDATE store_build_runs SET working_hash=$2,working_updated_at=now() WHERE id=$1 RETURNING working_updated_at',[id,bundle.hash])).rows[0];
   // Zachowaj trzy ostatnie podglądy, żeby poprzednia ramka mogła dokończyć ładowanie mediów.
   // Katalogi kandydatów i dowody odbioru są poza working i pozostają nienaruszone.
   const dirs=await readdir(base,{withFileTypes:true});
   const versions=await Promise.all(dirs.filter(d=>d.isDirectory()&&/^[a-f0-9]{64}$/.test(d.name)).map(async d=>({name:d.name,time:await stat(path.join(base,d.name)).then(s=>s.mtimeMs,()=>0)})));
   const keep=new Set<string>([bundle.hash,...(row.working_hash?[row.working_hash]:[])]);
   for(const v of versions.sort((a,b)=>b.time-a.time))if(keep.size<3)keep.add(v.name);
   for(const v of versions)if(!keep.has(v.name))await rm(path.join(base,v.name),{recursive:true,force:true});
   await c.query('COMMIT');
   return {url:workingPreviewUrl(id,bundle.hash),hash:bundle.hash,updated_at:saved.working_updated_at,changed:true};
  }catch(e){await c.query('ROLLBACK');throw e;}
  finally{c.release();}
 }
}
const MIME:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.avif':'image/avif','.mp4':'video/mp4','.webm':'video/webm','.woff':'font/woff','.woff2':'font/woff2','.glb':'model/gltf-binary','.gltf':'model/gltf+json'};
export async function serveWorkingPreview(req:Request,id:string,hash:string,raw:string,csp:string){
 if(!['GET','HEAD'].includes(req.method))return Response.json({error:'Podgląd roboczy — zakup niedostępny'},{status:409});
 if(raw==='offer'||raw.endsWith('/offer')){
  // Rynek budowy: placeholder ceny w języku klienta (sklep PL — dotychczasowa odpowiedź).
  const market=(await baza().query("SELECT d.spec->'market' AS market FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1",[id])).rows[0]?.market??null;
  return Response.json(offerView(null,market?.id&&market.id!=='pl-PL'?market:null),{headers:{'cache-control':'no-store'}});
 }
 // Logika koszyka: ten sam plik i konfiguracja kolorów co w sklepie, żeby okno koszyka działało już w podglądzie.
 const cartFile=/^__cart\/([a-z.-]+)$/.exec(raw);
 if(cartFile)return (await cartAsset(req,cartFile[1]))??new Response('Nie znaleziono',{status:404});
 if(raw==='cart.json'){
  const market=(await baza().query("SELECT d.spec->'market' AS market FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1",[id])).rows[0]?.market??null,foreign=market?.id&&market.id!=='pl-PL';
  const config=await cartConfig({buildId:id,dir:path.join(assetRoot(),'store-builds',id,'working',hash),language:foreign?market.language:null,locale:foreign?market.content_locale:null,live:false,saleOpen:false});
  return new Response(bezDlugichMyslnikowWSklepie(JSON.stringify(config)),{headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
 }
 let relative:string;try{relative=decodeURIComponent(raw||'index.html');}catch{return new Response(null,{status:400});}
 if(!/^[-a-zA-Z0-9_./ ]+$/.test(relative)||relative.split('/').some(p=>!p||p==='.'||p==='..'))return new Response(null,{status:404});
 try{
  // Podgląd roboczy jak sklep: zwykły „-” zamiast długich myślników (store-dashes.ts).
  let bytes=plikSklepuBezDlugichMyslnikow(await readFile(path.join(assetRoot(),'store-builds',id,'working',hash,relative)),relative);
  if(relative==='index.html')bytes=withStoreStudio(bytes,req);
  return new Response(req.method==='HEAD'?null:bytes,{headers:{'content-type':MIME[path.extname(relative)]||'application/octet-stream','cache-control':'private,max-age=60','content-security-policy':csp.replace(/form-action[^;]*/,"form-action 'none'")}});
 }catch{return new Response('Nie znaleziono',{status:404});}
}

export const STORE_WORKING_PREVIEW_INSTRUCTION=`PODGLĄD PODCZAS BUDOWY: operator ma widzieć rzeczywistą roboczą stronę zanim skończysz, bez domeny, płatności ani odbioru. Z get_context weź working_preview. Zapisz ten obiekt w .agent/store-preview.json (poza katalogiem strony) i pobierz sync_script_url do .agent/store-preview-sync.py. Od razu po utworzeniu katalogu statycznej strony uruchom w tle: python3 .agent/store-preview-sync.py --config .agent/store-preview.json --root KATALOG_STRONY --watch. Synchronizator sam wysyła zmienione pliki co 3 sekundy i kończy po oddaniu budowy; nie uruchamiaj jego duplikatów. Pierwszy index.html z układem i treścią przygotuj możliwie wcześnie, nie czekając na wszystkie generowane media i końcowe samokontrole. Potem zapisuj zwykłe HTML/CSS/JS i lokalne media w tym samym katalogu; operator zobaczy kolejne zmiany automatycznie. Podgląd może być nieukończony, ale nie używaj cudzych produktów zamiast naszego. Ten upload nie jest końcowym eksportem: na koniec nadal oddaj pełny store-bundle.json i wymagane dowody. Brak potwierdzenia domeny nigdy nie blokuje tego podglądu. Nie umieszczaj skryptu synchronizacji, konfiguracji z tokenem ani innych sekretów w katalogu strony.`;
