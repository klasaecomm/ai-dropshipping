import { describe,expect,it } from 'vitest';
import { isInspectionTarget,resolveInspectionTargets } from './inspection-scope';
import type { Asset } from './types';
const asset=(id:string,kind:Asset['kind'],metadata:any={})=>({id,kind,metadata,mime_type:'image/png'} as Asset);
const source=asset('source','source'),parent=asset('parent','generated',{reference_asset_ids:['source']}),child=asset('child','generated',{image_asset_id:'parent'}),other=asset('other','generated',{reference_asset_ids:['source']});
const ctx={getAsset:async(id:string)=>({...([source,parent,child,other].find(asset=>asset.id===id)!),absolutePath:''})};
describe('visual assessment scope',()=>{
 it('infers the generated descendant while its generated parent stays a reference',async()=>{expect(await resolveInspectionTargets([source,parent,child],ctx)).toEqual(['child']);});
 it('requires one explicit target among unrelated generated images',async()=>{await expect(resolveInspectionTargets([source,parent,other],ctx)).rejects.toThrow('jawne target_asset_ids');expect(await resolveInspectionTargets([source,parent,other],ctx,['other'])).toEqual(['other']);});
 it('rejects many targets and source targets',async()=>{await expect(resolveInspectionTargets([source,parent,other],ctx,['parent','other'])).rejects.toThrow('tylko jeden');await expect(resolveInspectionTargets([source,parent],ctx,['source'])).rejects.toThrow('generated');});
 it('does not approve a generated reference from a legacy global verdict about its child',async()=>{const result={observed:[{asset_id:'source'},{asset_id:'parent'},{asset_id:'child'}]};expect(await isInspectionTarget(result,'child',ctx)).toBe(true);expect(await isInspectionTarget(result,'parent',ctx)).toBe(false);});
 it('supports source-only comparisons without writing publication approval',async()=>{expect(await resolveInspectionTargets([source],ctx)).toEqual([]);});
});
