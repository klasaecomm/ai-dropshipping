import {afterEach,expect,it,vi} from 'vitest';
import {spawnSync} from 'node:child_process';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const fleet=vi.hoisted(()=>({pytanie:vi.fn()}));
const net=vi.hoisted(()=>({fetchPublic:vi.fn()}));
vi.mock('./fleet',()=>({pytanie:fleet.pytanie}));
vi.mock('./network',async(orig)=>({...(await orig() as any),fetchPublic:net.fetchPublic}));
import {executeResearchTool} from './research-tools';
import {photoCheckedMatches} from './workflow';

const png=(w:number,h:number,color='gray')=>spawnSync('ffmpeg',['-v','error','-f','lavfi','-i',`color=c=${color}:s=${w}x${h}`,'-frames:v','1','-f','image2pipe','-c:v','png','pipe:1']).stdout as Buffer;
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();fleet.pytanie.mockReset();net.fetchPublic.mockReset();});

// Agent bez obejrzenia zdjęć uznał wariant C za „inny wzór”. Aplikacja porównuje zdjęcie operatorki
// z najlepszymi wariantami i dopisuje photo_check; zdjęcie spoza „Dodaj własny produkt” nie jest sprawdzane.
it('adds photo_check to the best image search variants for an operator photo, without offer titles',async()=>{
 vi.stubEnv('ALIEXPRESS_BFF_URL','https://bff.test');vi.stubEnv('ALIEXPRESS_BFF_AUTH_TOKEN','test');
 const dir=await mkdtemp(join(tmpdir(),'photo-check-'));await writeFile(join(dir,'op.png'),png(400,400));
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({products:[
  {productId:'1005000000000115',skuId:'12000000000900011',imageUrl:'https://ae-pic-a1.aliexpress-media.com/kf/C.jpg',title:'Festive LED Wall Garland Decor',similarity:'0.75'},
  {productId:'1005000000000113',skuId:'12000000000900007',imageUrl:'https://ae-pic-a1.aliexpress-media.com/kf/J.jpg',title:'Holiday Glow Path Wall Lamp',similarity:'0.62'},
  {productId:'1005000000000101',title:'bez SKU',imageUrl:'https://a/x.jpg'}],count:3})));
 net.fetchPublic.mockImplementation(async(url:string)=>({url,bytes:png(300,300,'white'),mimeType:'image/png',status:200,headers:{}}));
 fleet.pytanie.mockResolvedValue({dane:{results:[{image:2,same_product:true,note:'Wieża z wodospadem i łódką.'},{image:3,same_product:false,note:'Pociąg i renifery.'}]}});
 const ctx=(meta:any)=>({getAsset:async()=>({mime_type:'image/png',absolutePath:join(dir,'op.png'),metadata:meta})}) as any;
 const out:any=await executeResearchTool('aliexpress_image_search',{asset_id:'op',count:30},ctx({manual_upload:true}),{} as any);
 const task=fleet.pytanie.mock.calls[0][0];
 expect(task.images).toHaveLength(3);expect(task.images.every((i:any)=>i.url.startsWith('data:image/jpeg;base64,'))).toBe(true);
 expect(task.prompt).not.toContain('Christmas');
 expect(out.data.products[0].photo_check).toMatchObject({same_product:true,by:'aplikacja'});
 expect(out.data.products[1].photo_check).toMatchObject({same_product:false});
 expect(out.data.products[2].photo_check).toBeUndefined();
 expect(photoCheckedMatches([{tool:'aliexpress_image_search',result:out}]).map((p:any)=>p.skuId)).toEqual(['12000000000900011']);
 // Zdjęcie spoza „Dodaj własny produkt” — bez porównania; błąd modelu zostawia wyniki.
 fleet.pytanie.mockClear();
 const plain:any=await executeResearchTool('aliexpress_image_search',{asset_id:'op',count:30},ctx({}),{} as any);
 expect(fleet.pytanie).not.toHaveBeenCalled();expect(plain.data.products[0].photo_check).toBeUndefined();
 fleet.pytanie.mockRejectedValue(new Error('model niedostępny'));
 const failed:any=await executeResearchTool('aliexpress_image_search',{asset_id:'op',count:30},ctx({manual_upload:true}),{} as any);
 expect(failed.data.products).toHaveLength(3);expect(failed.photo_check_error).toContain('model niedostępny');
},30000);
