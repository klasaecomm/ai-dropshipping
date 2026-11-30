import {baza} from './db';
import {getAsset,publicAsset,toolContext} from './assets';
import {createStorePreview} from './store-preview';
import {createStoreRender} from './store-render';

// Rebuild from immutable archived HTML and product assets; fetch only bounded CSS.
export async function backfillStorePreview(productId:string,options:{render?:boolean}={}){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId))throw new Error('Wymagany UUID produktu.');
 const {rows:sessions}=await baza().query("SELECT * FROM app_sessions WHERE product_id=$1 AND stage='store' AND result IS NOT NULL ORDER BY created_at",[productId]);
 const updated:any[]=[];
 for(const session of sessions){
  let snapshotId=session.result.snapshot_asset_id;
  if(!snapshotId){const {rows}=await baza().query("SELECT result->>'snapshot_asset_id' AS id FROM app_calls WHERE session_id=$1 AND tool='archive_store' AND status='complete' ORDER BY created_at DESC LIMIT 1",[session.id]);snapshotId=rows[0]?.id;}
  if(!snapshotId){updated.push({session_id:session.id,skipped:'Brak zapisanego snapshotu.'});continue;}
  const snapshot=await getAsset(snapshotId,productId);if(!snapshot.mime_type.includes('html')){updated.push({session_id:session.id,skipped:'Snapshot nie jest HTML.'});continue;}
  const {rows:assets}=await baza().query("SELECT * FROM app_assets WHERE product_id=$1 AND kind='source' ORDER BY created_at",[productId]);
  const preview=await createStorePreview(snapshot,assets.map(publicAsset),toolContext(session,{id:null}));
  const render=options.render?await createStoreRender(snapshot.source_url??session.result.store_url??session.result.url,toolContext(session,{id:null}),snapshot.id):null;
  // Only preview fields change; upstream results, timestamps and calls survive.
  const patch={preview_asset_id:preview.preview_asset_id,preview_url:preview.preview_url,...(render?{rendered_preview_asset_id:render.rendered_preview_asset_id,rendered_preview_url:render.rendered_preview_url}: {})};
  const changed=Object.entries(patch).some(([key,value])=>session.result[key]!==value);
  if(changed)await baza().query("UPDATE app_sessions SET result=result||$2::jsonb WHERE id=$1",[session.id,JSON.stringify(patch)]);
  updated.push({session_id:session.id,changed,...patch,missing_stylesheets:preview.missing_stylesheets});
 }
 return {product_id:productId,sessions:updated};
}
