import { KnownToolError,type Asset,type ToolContext } from './types';

const parents=(asset:Asset)=>[...(Array.isArray(asset.metadata?.reference_asset_ids)?asset.metadata.reference_asset_ids:[]),asset.metadata?.image_asset_id,...(Array.isArray(asset.metadata?.scenes)?asset.metadata.scenes.map((scene:any)=>scene.asset_id):[])].filter((id):id is string=>typeof id==='string');
/** References can be generated too. Only declared targets receive the verdict. */
export async function resolveInspectionTargets(assets:Asset[],ctx:Pick<ToolContext,'getAsset'>,requested?:string[]){
 const own=assets.filter(asset=>asset.kind==='generated');const byId=new Map(assets.map(asset=>[asset.id,asset]));
 if(requested!==undefined){
  if(requested.length>1)throw new KnownToolError('Jedna ocena może mieć tylko jeden target_asset_id; pozostałe obrazy dodaj jako referencje.');
  if(requested.some(id=>byId.get(id)?.kind!=='generated'))throw new KnownToolError('target_asset_ids muszą wskazywać nasze generated pliki z asset_ids; źródła służą wyłącznie porównaniu.');
  return [...new Set(requested)];
 }
 if(!own.length)return [];
 const references=new Set<string>();
 for(const target of own){
  const queue=parents(target).map(id=>({id,depth:1}));const visited=new Set([target.id]);let count=0;
  while(queue.length&&count++<32){const {id,depth}=queue.shift()!;if(visited.has(id))continue;visited.add(id);references.add(id);if(depth>=4)continue;let parent=byId.get(id);if(!parent){try{parent=await ctx.getAsset(id);}catch{continue;}}queue.push(...parents(parent).map(id=>({id,depth:depth+1})));}
 }
 const targets=own.filter(asset=>!references.has(asset.id)).map(asset=>asset.id);
 if(targets.length!==1)throw new KnownToolError('Podaj jawne target_asset_ids dla oceny wielu niezależnych wygenerowanych materiałów. Pozostałe asset_ids będą wyłącznie referencjami.');
 return targets;
}

export async function isInspectionTarget(result:any,assetId:string,ctx:Pick<ToolContext,'getAsset'>){
 if(Array.isArray(result?.assessment_asset_ids))return result.assessment_asset_ids.includes(assetId);
 // Legacy verdicts may be reused only if the actual observed files determine
 // one unambiguous target. Nothing is restored or written automatically.
 try{const ids=[...new Set<string>((result?.observed??[]).map((item:any)=>item.asset_id))];const assets=await Promise.all(ids.map(id=>ctx.getAsset(id)));return (await resolveInspectionTargets(assets,ctx)).includes(assetId);}catch{return false;}
}
