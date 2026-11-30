import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {load} from 'cheerio';
import {shareImageCandidates} from './store-checks';
// Wygląd maili zamówień ze sklepu, który kupujący właśnie widział. Sklepy z AI nie mają
// logo w commerce_brands ani miniatury w commerce_products, więc bierzemy je z tej samej wersji sklepu co zamówienie: zdjęcie produktu
// to og:image (kontrakt paczki: JPG/PNG, ten sam plik co w kasie Stripe), logo to obraz z „logo” w nazwie, klasie albo alt,
// a kolor to <meta name="theme-color"> (zapas, gdy marka nie ma koloru głównego). Tylko PNG/JPG/GIF — WebP i SVG nie wyświetlają się
// w części klientów poczty.
export type StoreEmailAssets={logoUrl:string|null;logoWidth:number|null;logoHeight:number|null;productImageUrl:string|null;accent:string|null};
const EMAIL_IMAGE=/\.(png|jpe?g|gif)$/i;
const exists=(file:string)=>readFile(file).then(b=>b,()=>null);
const relative=(src:string)=>{try{const u=new URL(src,'https://sklep.invalid/');return u.host==='sklep.invalid'?decodeURIComponent(u.pathname).replace(/^\/+/,''):null;}catch{return null;}};
// Wymiary z nagłówka PNG (IHDR) albo GIF — atrybuty width/height w HTML mają pierwszeństwo.
function imageSize(bytes:Buffer){
 if(bytes.length>24&&bytes.readUInt32BE(0)===0x89504e47)return {width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};
 if(bytes.length>10&&bytes.toString('ascii',0,3)==='GIF')return {width:bytes.readUInt16LE(6),height:bytes.readUInt16LE(8)};
 return null;
}
export async function storeEmailAssets(dir:string,baseUrl:string):Promise<StoreEmailAssets>{
 const html=await readFile(path.join(dir,'index.html'),'utf8');
 const base=baseUrl.endsWith('/')?baseUrl:`${baseUrl}/`,url=(p:string)=>new URL(p.split('/').map(encodeURIComponent).join('/'),base).href;
 let productImageUrl:string|null=null;
 for(const p of shareImageCandidates(html))if(await exists(path.join(dir,p))){productImageUrl=url(p);break;}
 const $=load(html);
 // Pierwsze logo w kolejności dokumentu, czyli to z nagłówka sklepu — pełny znak z sygnetem, a nie sam napis z tabeli porównania.
 let logo:{file:string;width:number;height:number}|null=null;const seen=new Set<string>();
 for(const el of $('img[src]').toArray()){
  const a=el.attribs,file=relative(a.src??'');
  if(!file||seen.has(file)||!EMAIL_IMAGE.test(file)||!/logo/i.test(`${file} ${a.class??''} ${a.alt??''} ${a.id??''}`))continue;
  seen.add(file);const bytes=await exists(path.join(dir,file));if(!bytes)continue;
  const w=Number(a.width),h=Number(a.height),size=w>0&&h>0?{width:w,height:h}:imageSize(bytes);
  if(size&&size.width>0&&size.height>0){logo={file,...size};break;}
 }
 const theme=$('meta[name="theme-color"]').first().attr('content')?.trim()??'';
 return {logoUrl:logo?url(logo.file):null,logoWidth:logo?.width??null,logoHeight:logo?.height??null,productImageUrl,accent:/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(theme)?theme.toLowerCase():null};
}
