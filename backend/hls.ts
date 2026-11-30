// Filmy sklepów podawane jako strumień HLS (.m3u8) — np. Shopify (sklep lampy miał 4 filmy
// tylko w tej postaci i etap „Sklep konkurencji” zostawał częściowy). Lista wersji jakości → jedna wersja
// do 720p → wszystkie fragmenty pobrane tą samą bezpieczną ścieżką co inne pliki (fetchPublic) → jeden
// plik MP4 (ffmpeg tylko na plikach lokalnych). Szyfrowanych strumieni nie pobieramy.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fetchPublic } from './network';

export const isHls=(url:string,mimeType?:string)=>/mpegurl/i.test(mimeType??'')||/\.m3u8(?:[?#]|$)/i.test(url);
type Variant={uri:string;bandwidth:number;height:number|null};

/** Wersje jakości z listy głównej (master playlist). Pusta lista = to już lista fragmentów. */
export function hlsVariants(text:string,base:string):Variant[]{
  const lines=text.split(/\r?\n/).map(l=>l.trim());const out:Variant[]=[];
  lines.forEach((line,i)=>{
    if(!line.startsWith('#EXT-X-STREAM-INF:'))return;
    const uri=lines.slice(i+1).find(l=>l&&!l.startsWith('#'));if(!uri)return;
    const bandwidth=Number(line.match(/BANDWIDTH=(\d+)/)?.[1]??0);const height=Number(line.match(/RESOLUTION=\d+x(\d+)/)?.[1]??NaN);
    out.push({uri:new URL(uri,base).toString(),bandwidth,height:Number.isFinite(height)?height:null});
  });
  return out;
}
/** Najlepsza wersja do 720p (wystarczy do analizy i inspiracji), a gdy takiej nie ma — najmniejsza. */
export function pickVariant(variants:Variant[]):Variant|null{
  if(!variants.length)return null;
  const small=variants.filter(v=>(v.height??0)<=720).sort((a,b)=>b.bandwidth-a.bandwidth);
  return small[0]??[...variants].sort((a,b)=>a.bandwidth-b.bandwidth)[0];
}
/** Fragmenty listy mediów; szyfrowanie albo zbyt wiele fragmentów to jawny błąd. */
export function hlsSegments(text:string,base:string){
  if(/#EXT-X-KEY:(?![^\n]*METHOD=NONE)/i.test(text))throw new Error('Film jest zaszyfrowanym strumieniem HLS — nie pobieramy go.');
  const lines=text.split(/\r?\n/).map(l=>l.trim());
  const map=text.match(/#EXT-X-MAP:[^\n]*URI="([^"]+)"/i)?.[1];
  const segments=lines.filter(l=>l&&!l.startsWith('#')).map(l=>new URL(l,base).toString());
  if(!segments.length)throw new Error('Lista HLS nie zawiera fragmentów filmu.');
  if(segments.length>900)throw new Error('Film HLS ma zbyt wiele fragmentów.');
  return {init:map?new URL(map,base).toString():null,segments};
}

const MAX_BYTES=100*1024*1024;
/** Pobiera film HLS jako MP4. Zwraca bajty, typ i adresy wersji (do zapamiętania jako ten sam film). */
export async function downloadHls(url:string,firstText:string,finalUrl:string){
  const variants=hlsVariants(firstText,finalUrl);const chosen=pickVariant(variants);
  let playlistUrl=finalUrl;let text=firstText;
  if(chosen){const v=await fetchPublic(chosen.uri,{maxBytes:2*1024*1024});if(v.status<200||v.status>=300)throw new Error(`Lista HLS HTTP ${v.status}.`);playlistUrl=v.url;text=v.bytes.toString('utf8');}
  const {init,segments}=hlsSegments(text,playlistUrl);
  const parts:Buffer[]=[];let total=0;
  for(const part of [...(init?[init]:[]),...segments]){
    const v=await fetchPublic(part,{maxBytes:30*1024*1024});
    if(v.status<200||v.status>=300)throw new Error(`Fragment filmu HTTP ${v.status}.`);
    total+=v.bytes.length;if(total>MAX_BYTES)throw new Error('Film HLS przekracza limit 100 MB.');
    parts.push(v.bytes);
  }
  const raw=Buffer.concat(parts);const fmp4=!!init||/\.(m4s|mp4)(?:[?#]|$)/i.test(segments[0]);
  const dir=await mkdtemp(path.join(tmpdir(),'hls-'));
  try{
    const input=path.join(dir,fmp4?'in.mp4':'in.ts');const output=path.join(dir,'out.mp4');await writeFile(input,raw);
    try{
      await promisify(execFile)('ffmpeg',['-y','-v','error','-protocol_whitelist','file','-i',input,'-c','copy','-movflags','+faststart',output],{timeout:120_000});
      return {bytes:await readFile(output),mimeType:'video/mp4',aliases:[url,finalUrl,...variants.map(v=>v.uri),playlistUrl]};
    }catch{
      return {bytes:raw,mimeType:fmp4?'video/mp4':'video/mp2t',aliases:[url,finalUrl,...variants.map(v=>v.uri),playlistUrl]};
    }
  }finally{await rm(dir,{recursive:true,force:true});}
}
