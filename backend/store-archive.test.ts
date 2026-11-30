import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {executeResearchTool} from './research-tools';
import * as network from './network';
import * as preview from './store-preview';
import type {ToolContext} from './types';

const database=vi.hoisted(()=>({rows:[] as any[]}));
vi.mock('./db',()=>({baza:()=>({query:async()=>({rows:database.rows})})}));
const url='https://store.example/products/glove';
function fixture(count:number){
 const files=new Map<string,any>();const checkpoints:any[]=[];
 const ctx:ToolContext={sessionId:'session',productId:'product',callId:'call',
  saveAsset:vi.fn(async input=>{const id=String(files.size+1);const asset={id,product_id:'product',session_id:'session',kind:input.kind,name:input.name,mime_type:input.mimeType,size_bytes:8*1024*1024,url:`/api/assets/${id}`,source_url:input.sourceUrl,metadata:input.metadata??{},created_at:''};files.set(id,asset);database.rows.push(asset);return asset;}),
  getAsset:vi.fn(async id=>{if(!files.has(id))throw Error('Missing file');return {...files.get(id),absolutePath:'/unused'};}),
  checkpoint:vi.fn(async data=>{checkpoints.push(structuredClone(data));}),
 };
 const html='<html><body><main><h1>Glove</h1>'+Array.from({length:count},(_,i)=>`<img src="https://cdn.example/item-${i}.png">`).join('')+'</main></body></html>';
 const fetcher=vi.spyOn(network,'fetchPublic').mockImplementation(async source=>({url:source,bytes:Buffer.from(source===url?html:'image'),mimeType:source===url?'text/html':'image/png',status:200,headers:{}}));
 vi.spyOn(preview,'createStorePreview').mockResolvedValue({preview_asset_id:'preview',preview_url:'/api/assets/preview',stylesheet_asset_ids:[],missing_stylesheets:[]});
 const run=()=>executeResearchTool('archive_store',{url},ctx,{input:{product:{landing_page:url}}});
 return {ctx,files,checkpoints,fetcher,run,html};
}
describe('complete resumable store archive',()=>{
 beforeEach(()=>{database.rows=[];});
 afterEach(()=>vi.restoreAllMocks());
 it('downloads complete srcset URLs with commas in the filename instead of fragments on the product host',async()=>{
  const f=fixture(0),base='https://img-va.myshopline.com/image/store/123/product-photo-main';
  const html=`<main><h1>Dog seat cover</h1><img src="${base}.png" srcset="${base}_375x.png 375w, ${base}_1254x.png 1254w"></main>`;
  f.fetcher.mockImplementation(async source=>({url:source,bytes:Buffer.from(source===url?html:'image'),mimeType:source===url?'text/html':'image/png',status:200,headers:{}}));
  const result=await f.run();expect(result.missing_assets).toEqual([]);
  expect(f.fetcher.mock.calls.map(([source])=>source).sort()).toEqual([url,`${base}.png`,`${base}_1254x.png`].sort());
 });
 it('archives all 133 candidates past both the former count and total-size caps, with bounded concurrency',async()=>{
  const f=fixture(133);let active=0,maxActive=0;
  f.fetcher.mockImplementation(async source=>{active++;maxActive=Math.max(active,maxActive);await new Promise(resolve=>setTimeout(resolve,1));active--;return {url:source,bytes:Buffer.from(source===url?f.html:'image'),mimeType:source===url?'text/html':'image/png',status:200,headers:{}};});
  const result=await f.run();expect(result.assets).toHaveLength(133);expect(result.missing_assets).toEqual([]);expect(f.fetcher).toHaveBeenCalledTimes(134);expect(maxActive).toBe(3);expect(f.checkpoints.at(-1).store_archive).toMatchObject({processed:133,total:133});
 });
 it('recovers files saved before a lost checkpoint and keeps the original HTML without fetching completed files again',async()=>{
  const f=fixture(9);let checkpoints=0;f.ctx.checkpoint=async data=>{if(++checkpoints===2)throw Error('Process lost while saving checkpoint');f.ctx.checkpointData=structuredClone(data);};
  await expect(f.run()).rejects.toThrow('Process lost');expect(f.fetcher).toHaveBeenCalledTimes(4);
  f.ctx.checkpoint=vi.fn(async()=>{});const result=await f.run();expect(result.assets).toHaveLength(9);expect(result.missing_assets).toEqual([]);expect(f.fetcher).toHaveBeenCalledTimes(10);expect(f.fetcher.mock.calls.filter(([source])=>source===url)).toHaveLength(1);
 });
 it('retries transient failures and, on resume, requests only the still missing file',async()=>{
  const f=fixture(3);let temporary=0,missing=true;
  const original=f.fetcher.getMockImplementation()!;f.fetcher.mockImplementation(async(source,options)=>{if(source.endsWith('item-0.png')&&temporary++===0)throw Error('ECONNRESET');const response=await original(source,options);return {...response,status:source.endsWith('item-1.png')&&missing?404:200};});
  const first=await f.run();expect(first.assets).toHaveLength(2);expect(first.missing_assets).toHaveLength(1);expect(f.fetcher.mock.calls.filter(([source])=>source.endsWith('item-0.png'))).toHaveLength(2);expect(f.fetcher.mock.calls.filter(([source])=>source.endsWith('item-1.png'))).toHaveLength(1);
  missing=false;f.ctx.checkpointData=f.checkpoints.at(-1);const second=await f.run();expect(second.assets).toHaveLength(3);expect(second.missing_assets).toEqual([]);expect(f.fetcher).toHaveBeenCalledTimes(6);
 });
 it('honors cancellation between batches while preserving the last completed batch',async()=>{
  const f=fixture(9);let batches=0;f.ctx.assertActive=async()=>{if(++batches===2)throw Error('Cancelled');};await expect(f.run()).rejects.toThrow('Cancelled');expect(f.fetcher).toHaveBeenCalledTimes(4);expect(f.checkpoints.at(-1).store_archive.processed).toBe(3);
 });
});
