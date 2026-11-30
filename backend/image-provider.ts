import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { KnownToolError } from './types';
import { SrodowiskoBlad, mozliwosci, obrazModelu, obrazPoKluczu, plikObrazu, srodowiskoPodpiete, type WynikObrazu } from './srodowisko';

export const IMAGE_MODEL='gpt-image-2.5-flare';
// Obrazy z naszym produktem (kreacje własne i kopie, zdjęcie produktu na białym tle) rysuje gpt-image-2.5-sunburst —
// Produkt ma wyglądać dokładnie jak na AliExpress, także gdy jest na kreacji kilka razy
// (suszarka Tavio: trzy kadry, trzy różne suszarki). Logo i grafiki bez produktu zostają na Flare.
export const PRODUCT_IMAGE_MODEL='gpt-image-2.5-sunburst';
export type ImageModel=typeof IMAGE_MODEL|typeof PRODUCT_IMAGE_MODEL;
// Obrazy wyłącznie przez środowisko wykonawcze (POST /v1/images). Bezpośredni zapas przez CLIProxy usunięty razem
// z odpięciem dawnej bramki.
export function imageProviderCapabilities(){
 const configured=srodowiskoPodpiete();
 return {image:configured,imageModel:IMAGE_MODEL,productImageModel:PRODUCT_IMAGE_MODEL,imageProvider:'srodowisko',imageReferences:configured,imageReason:configured?null:'Generator GPT Image Flare 2.5 wymaga środowiska wykonawczego (SRODOWISKO_URL i SRODOWISKO_API_KEY).'};
}
// Lista modeli to odczyt: chwilową niedostępność środowiska (brak połączenia, 429, 5xx) przeczekujemy, zanim zgłosimy
// „nie rozpoczęto”. Wdrożenie API środowiska (strategia Recreate) to kilka sekund 503 — jedna taka
// przerwa zablokowała sesję kopii: agent zapisał operację jako niepewną i każdy kolejny job stawał na niej. Razem ~25 s.
export const PREFLIGHT_RETRY_MS=[3000,7000,15000];
export async function modeleSrodowiska({read=mozliwosci,sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))}:{read?:typeof mozliwosci;sleep?:(ms:number)=>Promise<unknown>}={}):Promise<string[]>{
 for(let attempt=0;;attempt++){
  try{return (await read())?.models?.ids??[];}
  catch(e){if(!(e instanceof SrodowiskoBlad&&e.chwilowy)||attempt>=PREFLIGHT_RETRY_MS.length)throw e;await sleep(PREFLIGHT_RETRY_MS[attempt]);}
 }
}
export async function preflightImageProvider(model:ImageModel=IMAGE_MODEL){
 const caps=imageProviderCapabilities();if(!caps.image)throw new KnownToolError(caps.imageReason!);
 if(process.env.IMAGE_MODEL&&process.env.IMAGE_MODEL!==IMAGE_MODEL)throw new KnownToolError(`Wymagany model obrazów to ${IMAGE_MODEL}; konfiguracja wskazuje inny model.`);
 let ids:string[]=[];try{ids=await modeleSrodowiska();}catch(e){throw new KnownToolError(`Środowisko wykonawcze nie potwierdziło modeli (${e instanceof Error?e.message:String(e)}). Nie rozpoczęto generowania.`);}
 if(!ids.includes(model))throw new KnownToolError(`Środowisko wykonawcze nie udostępnia ${model}. Nie rozpoczęto generowania.`);
}
export type ImageReference={bytes:Uint8Array;mimeType:string};
const SIZES:Record<string,string>={'1:1':'1024x1024','4:5':'1024x1280','9:16':'1024x1792','16:9':'1792x1024','3:2':'1536x1024'};
const PNG=Buffer.from([137,80,78,71,13,10,26,10]);
const odczekaj=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
// Odmowa treści gpt-image (moderacja: „rejected by the safety system”, moderation_blocked, safety_violations) wraca jako
// HTTP 400 — to samo polecenie zostanie odrzucone znowu, więc bez ponawiania i z jasnym komunikatem.
const ODMOWA_TRESCI=/safety system|moderation|content[_ ]?policy|safety_violations|unsafe|policy violation/i;
export const TRESC_ODRZUCONA='Generator obrazów odrzucił polecenie ze względu na zasady treści (nagie ciało, przemoc, cudze znaki). Zmień scenę, opis albo zdjęcie referencyjne — to samo polecenie zostanie odrzucone ponownie.';
// Limit promptu gpt-image (32 000 znaków); dłuższy kończył się 400 dopiero u dostawcy.
const PROMPT_MAX=32_000;
// Środowisko i gpt-image przyjmują PNG, JPEG i WebP; cała treść POST /v1/images ma limit 48 MiB (base64 ≈ 4/3 bajtów).
// Referencję w innym formacie albo większą niż 6 MB zmniejszamy do 2048 px — 4 referencje mieszczą się wtedy w limicie.
const REF_MAX_BYTES=6*1024*1024;
const formatObrazu=(b:Buffer)=>b.subarray(0,8).equals(PNG)?'image/png':b[0]===0xff&&b[1]===0xd8&&b[2]===0xff?'image/jpeg':b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'?'image/webp':null;
const DO_2048="scale='min(2048,iw)':'min(2048,ih)':force_original_aspect_ratio=decrease";
function ffmpegObraz(input:Buffer,codec:'png'|'mjpeg',vf=DO_2048){
 return new Promise<Buffer>((resolve,reject)=>{
  const p=spawn('ffmpeg',['-v','error','-i','pipe:0','-frames:v','1','-vf',vf,...(codec==='mjpeg'?['-q:v','3']:[]),'-f','image2pipe','-c:v',codec,'pipe:1']);
  const out:Buffer[]=[];const err:Buffer[]=[];p.stdout.on('data',c=>out.push(c));p.stderr.on('data',c=>err.push(c));p.on('error',reject);
  p.on('close',code=>code===0&&out.length?resolve(Buffer.concat(out)):reject(new Error(Buffer.concat(err).toString().slice(0,200)||`ffmpeg ${code}`)));
  p.stdin.on('error',()=>{});p.stdin.end(input);
 });
}
/** Zdjęcie do wyszukiwania AliExpress po obrazie (limit 5 MB): większe albo w innym formacie zmniejszamy do JPEG 2048 px
 * (zrzut ekranu operatorki miał ponad 5 MB, wyszukiwanie po zdjęciu odpadło i agent dobrał inny produkt). */
export async function zdjecieDoWyszukiwania(bytes:Buffer,maxBytes=5_000_000){
 if(bytes.length<=maxBytes&&formatObrazu(bytes))return bytes;
 try{return await ffmpegObraz(bytes,'mjpeg');}catch(e){throw new KnownToolError(`Nie udało się zmniejszyć zdjęcia do wyszukiwania: ${e instanceof Error?e.message:String(e)}`);}
}
function wymiaryObrazu(input:Buffer){
 return new Promise<{width:number;height:number}|null>(resolve=>{
  const p=spawn('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','csv=p=0','pipe:0']);
  const out:Buffer[]=[];p.stdout.on('data',c=>out.push(c));p.on('error',()=>resolve(null));
  p.on('close',()=>{const [width,height]=Buffer.concat(out).toString().trim().split(',').map(Number);resolve(width>0&&height>0?{width,height}:null);});
  p.stdin.on('error',()=>{});p.stdin.end(input);
 });
}
/** Pionowy zrzut ekranu telefonu (wysokość ≥ 1,8 × szerokość) bez pasków aplikacji: 8% u góry (zegar, zakładki) i 20% u dołu
 * (podpis, nawigacja). Na całym zrzucie z TikToka wyszukiwanie AliExpress obrazem raz łapało
 * ścianę, raz pilota w dłoni (łańcuchy LED z pilotem), a bez pasków dekoracja była pierwsza. Inne zdjęcie albo błąd → null. */
export async function zrzutBezPaskow(bytes:Buffer){
 const size=await wymiaryObrazu(bytes);
 if(!size||size.height<size.width*1.8)return null;
 return ffmpegObraz(bytes,'mjpeg',`crop=iw:ih*0.72:0:ih*0.08,${DO_2048}`).catch(()=>null);
}
/** Podgląd JPEG (dłuższy bok do 768 px) jako data URL — do porównania zdjęć przez model w szybkim zapytaniu. */
export async function podgladDoPorownania(bytes:Buffer,side=768){
 const jpg=await ffmpegObraz(bytes,'mjpeg',`scale='min(${side},iw)':'min(${side},ih)':force_original_aspect_ratio=decrease`);
 return `data:image/jpeg;base64,${jpg.toString('base64')}`;
}
/** Referencja jako data URL z typem z bajtów (nie z metadanych pliku): zły typ albo format spoza PNG/JPEG/WebP dawał 400 u dostawcy. */
export async function referencjaObrazu(r:ImageReference){
 let bytes:Buffer=Buffer.from(r.bytes);let mime=formatObrazu(bytes);
 if(!mime||bytes.length>REF_MAX_BYTES){
  try{bytes=await ffmpegObraz(bytes,mime?'mjpeg':'png');}catch(e){throw new KnownToolError(`Nie udało się przygotować zdjęcia referencyjnego (${r.mimeType}) dla generatora: ${e instanceof Error?e.message:String(e)}`);}
  mime=formatObrazu(bytes);if(!mime)throw new KnownToolError('Zdjęcie referencyjne nie jest obrazem PNG, JPEG ani WebP.');
 }
 return {url:`data:${mime};base64,${bytes.toString('base64')}`};
}
/**
 * Obraz przez środowisko wykonawcze (POST /v1/images; całe AI przez środowisko). Wynik zawsze
 * znany: przy zerwanym połączeniu ten sam klucz oddaje zapisany obraz, a przeciążenie modelu ponawiamy pod nowym kluczem.
 */
async function obrazSrodowiska(prompt:string,aspectRatio:string,references:ImageReference[],model:ImageModel){
 if(prompt.length>PROMPT_MAX)throw new KnownToolError(`Polecenie dla generatora obrazów ma ${prompt.length} znaków, a limit to ${PROMPT_MAX} — skróć opis.`);
 const images=await Promise.all(references.map(referencjaObrazu));
 const body={model,prompt,quality:'high',size:SIZES[aspectRatio]??'auto',timeout_sec:300,...(images.length?{images}:{}),metadata:{label:'Zdjęcie gpt-image'}};
 const wspolny=`obraz-${randomUUID()}`;const przyjecieDo=Date.now()+5*60_000;
 for(let proba=1;;proba++){
  const klucz=`${wspolny}-${proba}`;let wynik:WynikObrazu|null=null;
  while(!wynik){
   try{wynik=await obrazModelu(klucz,body);}
   catch(error){
    if(error instanceof SrodowiskoBlad&&error.code==='image_in_progress'){await odczekaj(5_000);try{const zapisany=await obrazPoKluczu(klucz);if(zapisany&&zapisany.state!=='running')wynik=zapisany;}catch{}continue;}
    if(error instanceof SrodowiskoBlad&&error.chwilowy&&Date.now()+15_000<przyjecieDo){await odczekaj(15_000);continue;}
    if(error instanceof SrodowiskoBlad)throw new KnownToolError(`Środowisko wykonawcze nie przyjęło generowania obrazu: ${error.message}`);
    throw error;
   }
  }
  if(wynik.state==='succeeded'&&wynik.file){
   const bytes=wynik.b64?Buffer.from(wynik.b64,'base64'):await plikObrazu(wynik.image_id);
   if(!bytes.subarray(0,8).equals(PNG))throw new KnownToolError('Środowisko oddało dane zamiast obrazu PNG.');
   return {bytes,mimeType:'image/png',model,usage:wynik.usage??null};
  }
  if(wynik.error?.retryable&&proba<3&&Date.now()+15_000<przyjecieDo){await odczekaj(15_000);continue;}
  // Odrzucenie przez dostawcę (model_rejected, 4xx) nie mija samo: bez ponawiania, z przyczyną w komunikacie.
  const blad=wynik.error;
  if(blad&&!blad.retryable&&(blad.code==='model_rejected'||Number(blad.status)>=400&&Number(blad.status)<500)){
   const szczegoly=String(blad.message??'brak szczegółów').slice(0,300);
   if(ODMOWA_TRESCI.test(`${blad.code} ${szczegoly}`))throw new KnownToolError(`${TRESC_ODRZUCONA} (${szczegoly})`);
   throw new KnownToolError(`Generator obrazów odrzucił żądanie (HTTP ${blad.status??400}): ${szczegoly}`);
  }
  throw new KnownToolError(`Generator ${model} nie oddał obrazu: ${blad?.message??'brak szczegółów'}`);
 }
}
// sending: woła się po kontroli modeli, tuż przed pierwszym wysłaniem do generatora — błąd wcześniej to dowód, że nic nie poszło.
export async function generateProviderImage(prompt:string,aspectRatio:string,references:ImageReference[],model:ImageModel=IMAGE_MODEL,hooks:{sending?:()=>void}={}){
 await preflightImageProvider(model);
 hooks.sending?.();
 return obrazSrodowiska(prompt,aspectRatio,references,model);
}
