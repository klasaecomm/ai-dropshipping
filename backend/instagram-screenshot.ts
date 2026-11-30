import {readFile} from 'node:fs/promises';
import {baza} from './db';
import {getAsset} from './assets';
import {plikWejsciowy} from './srodowisko';

export type InstagramScreen={asset_id:string;file_id:string;path:string};
/** Tylko zdjęcia dodane przez operatorkę do TEGO produktu; żadne pliki researchu, historia ani zasoby innego produktu. */
export async function instagramScreens(s:any):Promise<InstagramScreen[]>{
 if(!s.input?.options?.ads_instagram_screenshot)return [];
 const files=await productInputFiles(s,'instagram_screens','instagram-screen');
 if(!files.length)throw new Error('Nie ma screena z kontem Instagram. Dodaj screen albo wklej link do profilu.');
 return files;
}
/**
 * Zdjęcia dodane do TEGO produktu (operatorka albo kadr z „Szukaj z AI”, także screeny) jako pliki wejściowe sesji. file_id
 * zapisujemy w zleceniu etapu (options.<key>), więc wznowienie i ponowiona tura nie wgrywają ich drugi raz.
 */
export async function productInputFiles(s:any,key:string,prefix:string):Promise<InstagramScreen[]>{
 const rows=(await baza().query("SELECT id,mime_type FROM app_assets WHERE product_id=$1 AND kind='source' AND metadata->>'manual_upload'='true' AND mime_type IN ('image/png','image/jpeg','image/webp') ORDER BY created_at,id LIMIT 6",[s.product_id])).rows;
 if(!rows.length)return [];
 const saved=(await baza().query("SELECT input->'options'->$3 AS files FROM app_sessions WHERE id=$1 AND product_id=$2",[s.id,s.product_id,key])).rows[0]?.files;
 const files:InstagramScreen[]=[];
 for(const [index,row] of rows.entries()){
  const path=`wejscie/${prefix}-${index+1}.${row.mime_type==='image/jpeg'?'jpg':row.mime_type==='image/webp'?'webp':'png'}`;
  const prior=Array.isArray(saved)?saved.find(f=>f.asset_id===row.id&&f.path===path&&typeof f.file_id==='string'):null;
  if(prior){files.push(prior);continue;}
  const asset=await getAsset(row.id,s.product_id);
  files.push({asset_id:row.id,path,file_id:await plikWejsciowy(path.split('/').pop()!,await readFile(asset.absolutePath))});
 }
 await baza().query("UPDATE app_sessions SET input=jsonb_set(input,ARRAY['options',$4::text],$3::jsonb) WHERE id=$1 AND product_id=$2",[s.id,s.product_id,JSON.stringify(files),key]);
 return files;
}
/** Odczyt konta jest wynikiem analizy obrazu, nie dowolnym adresem poleconym przez screen lub model. */
export function screenshotAccount(raw:any,screens:Pick<InstagramScreen,'asset_id'>[],links:string[]=[]){
 const handle=typeof raw?.handle==='string'?raw.handle.replace(/^@/,''):'';
 if(!/^[A-Za-z0-9._]{1,30}$/.test(handle)||['reel','reels','p','tv','accounts','explore','direct'].includes(handle.toLowerCase()))return null;
 const profile=`https://www.instagram.com/${handle}/`;
 const operatorLink=raw?.source==='operator_link'&&links.some(link=>{try{const u=new URL(link);return u.protocol==='https:'&&['instagram.com','www.instagram.com'].includes(u.hostname)&&!u.username&&!u.password&&!u.port&&u.pathname.replace(/\/$/,'').toLowerCase()===`/${handle.toLowerCase()}`;}catch{return false;}});
 if(raw.confidence!=='high'||!(raw.visible_on_screenshot===true||operatorLink)||raw.verified_product!==true||!screens.some(s=>s.asset_id===raw.screenshot_asset_id))return null;
 try{const u=new URL(raw.profile_url);if(u.protocol!=='https:'||!['instagram.com','www.instagram.com'].includes(u.hostname)||u.username||u.password||u.port||u.pathname.replace(/\/$/,'').toLowerCase()!==`/${handle.toLowerCase()}`)return null;}catch{return null;}
 return {handle,profile_url:profile,screenshot_asset_id:raw.screenshot_asset_id,verified_product:true,confidence:'high',source:operatorLink?'operator_link':'screenshot'};
}
