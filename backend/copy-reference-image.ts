import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {getAsset,saveAsset} from './assets';
import {generateProviderImage,PRODUCT_IMAGE_MODEL} from './image-provider';
import {verifyGeneratedBytes} from './media-tools';
import {REFERENCE_FIRST_POLICY,isOwnLook} from './copy-video-direct';
import {isOwnFilm} from './copy-video-film';

/** Optional image through the existing subscription gateway. The ledger owns deduplication.
 * An own film or an own-look copy may also pass inspected images of the same film (presenter portrait, room) for continuity. */
export async function copyReferenceImage(row:any,p:any,call:(name:string,args:any)=>Promise<any>,familyImages:()=>Promise<any[]>=async()=>[]){
 const own=isOwnFilm(row.context)||isOwnLook(row.context);
 if(row.context.production_policy!==REFERENCE_FIRST_POLICY&&!own)throw Error('Narzędzie dotyczy uproszczonego kopiowania filmu.');
 const selected=row.context.supplier?.selected_image_asset_id;
 if(!selected||!row.context.photo_ids.includes(selected))throw Error('Brak głównego zdjęcia SKU.');
 const extra:string[]=p.reference_asset_ids??[];
 if(extra.length&&!own)throw Error('Kopia filmu dostaje wyłącznie główne zdjęcie SKU.');
 const images=extra.length?await familyImages():[];
 const continuity=extra.map(id=>{const op=images.find(c=>c.status==='complete'&&c.arguments?.kind==='image'&&c.result?.asset_id===id);if(!op)throw Error('Referencja musi być ukończonym obrazem tego filmu.');
  return {operation_id:op.id,asset_id:id,media_id:id,role:'presenter',product_matches:false,evidence:'Obraz tego filmu obejrzany przez agenta jako referencja ciągłości osoby i miejsca'};});
 const auth={job_id:p.job_id,capability:p.capability},intent={prompt:p.prompt,product_references:[{asset_id:selected,media_id:selected}],...(own?{continuity_references:continuity}:{}),params:{aspect_ratio:p.aspect_ratio,medias:[{role:'image_references',value:selected},...extra.map(id=>({role:'image_references',value:id}))]}};
 const reservation=await call('reserve_operation',{...auth,operation_key:p.operation_key,kind:'image',provider:'cliproxy',model:PRODUCT_IMAGE_MODEL,tool:'generate_reference_image',arguments:intent,reserved_usd:0});
 if(!reservation.submit_allowed){
  if(reservation.status==='complete')return reservation.result;
  throw Error('Ta operacja już istnieje; odbierz jej wynik, bez kolejnego generowania.');
 }
 // Błąd, zanim panel cokolwiek wysłał do generatora (zdjęcie, kontrola modeli środowiska), to znany wynik „nie rozpoczęto”,
 // nie niepewny: 503 z restartu środowiska zapisany jako uncertain blokowałby sesję kopii job po jobie.
 let sent=false;
 try{
  const photo=await getAsset(selected,row.product_id);
  if(!/^image\//.test(photo.mime_type)||photo.size_bytes>12_000_000)throw Error('Referencja musi być zdjęciem do 12 MB.');
  const inputs=[{bytes:await readFile(photo.absolutePath),mimeType:photo.mime_type}];
  for(const id of extra){const a=await getAsset(id,row.product_id);inputs.push({bytes:await readFile(a.absolutePath),mimeType:a.mime_type});}
  const result=await generateProviderImage(p.prompt,p.aspect_ratio,inputs,PRODUCT_IMAGE_MODEL,{sending:()=>{sent=true;}});
  const dimensions=await verifyGeneratedBytes(result.bytes,'image');
  const asset=await saveAsset(row.product_id,row.session_id,{bytes:result.bytes,name:'klatka-'+p.operation_key+'.png',mimeType:result.mimeType,kind:'generated',metadata:{provider:'cliproxy',model:result.model,copy_job_id:p.job_id,reference_asset_ids:[selected,...extra]}});
  const value={asset_id:asset.id,sha256:createHash('sha256').update(result.bytes).digest('hex'),operation_id:reservation.id,model:result.model,...dimensions,url:p.input_url(asset.id)};
  await call('finish_operation',{...auth,operation_key:p.operation_key,status:'complete',provider_id:'cliproxy:'+asset.id,cost_usd:0,result:value});
  return value;
 }catch(e){
  const error=e instanceof Error?e.message:String(e);
  await call('finish_operation',{...auth,operation_key:p.operation_key,...(sent?{status:'uncertain',result:{error}}:{status:'failed',result:{error,panel_not_sent:true}})});
  throw e;
 }
}
