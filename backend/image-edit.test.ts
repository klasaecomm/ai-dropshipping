import { afterAll,beforeAll,describe,expect,it,vi } from 'vitest';
import { mkdtemp,rm,readFile,writeFile,access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { editImage } from './image-edit';
import { assertReviewedProductAsset } from './product-fidelity';
import { mediaToolDefinitions } from './media-tools';
import type { Asset,ToolContext } from './types';
const exec=promisify(execFile);
const {reviewQuery}=vi.hoisted(()=>({reviewQuery:vi.fn()}));
vi.mock('./db',()=>({baza:()=>({query:reviewQuery})}));
const parentId='00000000-0000-4000-8000-000000000001',sourceId='00000000-0000-4000-8000-000000000002',editedId='00000000-0000-4000-8000-000000000003',reviewId='00000000-0000-4000-8000-000000000004';
let dir='',file='';let sourceBytes:Buffer;
const font=process.env.IMAGE_EDIT_FONT_PATH??'/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const hasDrawtext=(await exec('ffmpeg',['-hide_banner','-filters'])).stdout.includes(' drawtext ');
const hasFont=await access(font).then(()=>true,()=>false);
const crop={x:17,y:43,width:321,height:257};
const args={image_asset_id:parentId,name:'Polski kadr',...crop};
async function pixels(path:string){const {stdout}=await exec('ffmpeg',['-v','error','-i',path,'-frames:v','1','-f','rawvideo','-pix_fmt','rgba','pipe:1'],{encoding:'buffer',maxBuffer:8*1024*1024});return stdout;}
function fixture(overrides:Partial<Asset>={}){
 const parent={id:parentId,product_id:'p1',session_id:'old-session',kind:'generated',mime_type:'image/png',name:'old.png',url:`/api/assets/${parentId}`,size_bytes:sourceBytes.length,created_at:'2026-09-30',metadata:{purpose:'product',width:1,height:1,reference_asset_ids:[sourceId],visual_review:{product_match:true,publication_ready:false,publication_issues:['Błędny tekst']}},...overrides,absolutePath:file} as Asset&{absolutePath:string};
 const saved:any[]=[];const saveAsset=vi.fn(async(input:any)=>{const result={...input,id:editedId,product_id:'p1',session_id:'new-session',mime_type:input.mimeType,size_bytes:input.bytes.length,url:`/api/assets/${editedId}`,created_at:'2026-09-30',absolutePath:join(dir,'result.png')};saved.push(result);await writeFile(result.absolutePath,input.bytes);return result;});
 const ctx={productId:'p1',sessionId:'s1',callId:'c1',getAsset:async(id:string)=>id===parentId?parent:id===sourceId?{...parent,id:sourceId,kind:'source',metadata:{}}:saved.find(asset=>asset.id===id),saveAsset,checkpoint:vi.fn()} as ToolContext;
 return {ctx,parent,saved,saveAsset};
}
beforeAll(async()=>{dir=await mkdtemp(join(tmpdir(),'ai-image-edit-test-'));file=join(dir,'source.png');await exec('ffmpeg',['-y','-v','error','-f','lavfi','-i','testsrc=size=400x480:rate=1','-frames:v','1',file]);sourceBytes=await readFile(file);});
afterAll(async()=>{await rm(dir,{recursive:true,force:true});});
describe('deterministic editing of our own images',()=>{
 it('crops exact original pixels using measured dimensions, keeping lineage and requiring a new review',async()=>{
  const {ctx,saved}=fixture();const result=await editImage(args,ctx);const output=saved[0];expect(result.cost_usd).toBe(0);expect(result.review_required).toBe(true);expect(result.source_dimensions).toEqual({width:400,height:480});expect(output.metadata).toMatchObject({width:321,height:257,crop,image_asset_id:parentId,rights:'original_derived',needs_product_review:true});expect(output.metadata.visual_review).toBeUndefined();expect(output.metadata.reference_asset_ids).toBeUndefined();expect(output.bytes.equals(sourceBytes)).toBe(false);
  const original=await pixels(file);const actual=await pixels(output.absolutePath);const expected=Buffer.alloc(crop.width*crop.height*4);for(let row=0;row<crop.height;row++)original.copy(expected,row*crop.width*4,((crop.y+row)*400+crop.x)*4,((crop.y+row)*400+crop.x+crop.width)*4);expect(actual.equals(expected)).toBe(true);
  await expect(assertReviewedProductAsset(output,ctx)).rejects.toThrow('brak pozytywnej');
  output.metadata.visual_review={product_match:true,publication_ready:true,publication_issues:[],call_id:reviewId};reviewQuery.mockResolvedValue({rows:[{result:{result:{product_match:true,publication_ready:true,publication_issues:[]},observed:[{asset_id:editedId},{asset_id:sourceId}]}}]});await expect(assertReviewedProductAsset(output,ctx)).resolves.toBeUndefined();
 });
 it('rejects competitor source files before editing',async()=>{const f=fixture({kind:'source'});await expect(editImage(args,f.ctx)).rejects.toThrow('nie wolno kadrować plików konkurencji');expect(f.saveAsset).not.toHaveBeenCalled();});
 it('rejects crop outside the real image despite misleading metadata',async()=>{const f=fixture({metadata:{width:10000,height:10000}});await expect(editImage({...args,x:350},f.ctx)).rejects.toThrow('400×480');expect(f.saveAsset).not.toHaveBeenCalled();});
 it.each([{x:-1},{y:1.5},{width:63},{height:5000},{caption:'a'.repeat(181)}])('rejects invalid dimensions or text %o',async(bad)=>{const f=fixture();await expect(editImage({...args,...bad},f.ctx)).rejects.toThrow();expect(f.saveAsset).not.toHaveBeenCalled();});
 it('rejects a no-op that could reuse a parent file and its old review',async()=>{const f=fixture();await expect(editImage({...args,x:0,y:0,width:400,height:480},f.ctx)).rejects.toThrow('żadnej zmiany');expect(f.saveAsset).not.toHaveBeenCalled();});
 it('exposes editing without a provider fee or reservation',()=>{const def=mediaToolDefinitions.find(tool=>tool.name==='edit_image');expect(def).toBeTruthy();expect(def?.paid).not.toBe(true);expect(def?.reserveUsd??0).toBe(0);});
 it.skipIf(!hasDrawtext||!hasFont)('adds a real Polish caption only in a new footer, preserving every cropped product pixel',async()=>{
  const f=fixture();const caption="Żółć 50% %{n} $(id); ' : — nie zestaw";const result=await editImage({...args,caption},f.ctx);const output=f.saved[0];expect(output.metadata.caption).toBe(caption);expect(output.metadata.footer_height).toBeGreaterThan(0);expect(output.metadata.height).toBe(crop.height+result.footer_height);expect(output.metadata.visual_review).toBeUndefined();
  const original=await pixels(file);const actual=await pixels(output.absolutePath);for(let row=0;row<crop.height;row++)expect(actual.subarray(row*crop.width*4,(row+1)*crop.width*4).equals(original.subarray(((crop.y+row)*400+crop.x)*4,((crop.y+row)*400+crop.x+crop.width)*4))).toBe(true);
  const footer=actual.subarray(crop.width*crop.height*4);let darkPixels=0;for(let i=0;i<footer.length;i+=4)if(footer[i]<128&&footer[i+1]<128&&footer[i+2]<128)darkPixels++;expect(darkPixels).toBeGreaterThan(20);
 });
});
