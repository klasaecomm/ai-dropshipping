import { createHash } from 'node:crypto';
import { researchProductKey } from '../research-source';

export const FACTS_POLICY='sku_photo_v2';
export const factsFlow=(s:any)=>s.input.options?.own_facts_policy===FACTS_POLICY;
export function factsBasis(selected:any,photos:string[],manual:boolean){
  return {policy:FACTS_POLICY,product_key:researchProductKey(selected),photo_asset_ids:photos,photo_manual:manual};
}
export const factsSourceKey=(basis:ReturnType<typeof factsBasis>)=>createHash('sha256').update(JSON.stringify(basis)).digest('hex');
