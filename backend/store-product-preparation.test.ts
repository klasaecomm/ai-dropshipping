import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({query:vi.fn(),validate:vi.fn()}));
vi.mock('./db',()=>({baza:()=>({query:mocks.query})}));
vi.mock('./workflow',()=>({brandApproved:(b:any)=>!b.approval||b.approval.status==='approved',validateResult:mocks.validate}));
import {preparedStoreProduct} from './store-product-preparation';
let sessions:any[],assets:any[];
beforeEach(()=>{
 const selected={ready:true,product_id:'ali',sku_id:'sku',details:{title:'Actual product'}};
 sessions=['ads','store','supplier','research','brand'].map(stage=>({id:stage,stage,status:'completed',result:{summary:'Ready',missing_requirements:[]},input:{options:{}}}));
 sessions[2].result.selected_product=selected;sessions[4].result={...sessions[4].result,name:'Our brand',logo_mark_asset_id:'mark',logo_asset_id:'logo',colors:[{hex:'#000'}],approval:{status:'approved'}};
 assets=[{id:'mark',kind:'generated',sha256:'mark-hash'},{id:'logo',kind:'generated',sha256:'logo-hash'},{id:'own',kind:'generated',sha256:'own-hash'},{id:'competitor',kind:'source',sha256:'source-hash'}];
 mocks.query.mockImplementation(async(sql:string)=>({rows:sql.includes('app_sessions')?sessions:assets}));mocks.validate.mockReset();mocks.validate.mockImplementation(async(s:any)=>({status:'completed',result:s.result}));
});
it('blocks the historical partial brand even with complete AliExpress',async()=>{
 sessions[4].status='queued';sessions[4].result.logo_asset_id='';
 expect(await preparedStoreProduct('p')).toMatchObject({ready:false,missing:['marka i logo'],product:null});expect(mocks.validate).not.toHaveBeenCalled();
});
it('requires brand approval and a ready AliExpress SKU',async()=>{
 sessions[4].result.approval.status='pending';sessions[2].result.selected_product.ready=false;
 expect((await preparedStoreProduct('p')).missing).toEqual(['zatwierdzenie marki','pełne dane faktycznego SKU AliExpress']);
});
it('explains that the competitor page download failed instead of asking the operator to enter its data again',async()=>{
 sessions[1].status='partial';sessions[1].result={source_mode:'download_v1',summary:'Pobrano zdjęcia',assets:[{asset_id:'photo'}],missing_requirements:['Nie przygotowano rzeczywistego podglądu sklepu.']};
 const prepared=await preparedStoreProduct('p');
 expect(prepared.ready).toBe(false);expect(prepared.missing).toEqual([expect.stringContaining('sklep konkurencji: brak gotowego podglądu strony')]);
 expect(prepared.missing[0]).toContain('wznów pobieranie');
});
it('no longer waits for own multimedia: a partial media session does not block the store',async()=>{
 sessions.push({id:'media',stage:'media',status:'partial',result:{items:[],missing_requirements:['Brakuje 10 z 18']},input:{}});
 const prepared=await preparedStoreProduct('p');expect(prepared.ready).toBe(true);expect(prepared.product).not.toHaveProperty('media');
});
it('keeps the completed research when a later research attempt was cancelled',async()=>{
 sessions.splice(3,0,{id:'research-retry',stage:'research',status:'cancelled',result:null,input:{}});
 const prepared=await preparedStoreProduct('p');expect(prepared.ready).toBe(true);expect(prepared.product?.sessions.map(s=>s.id)).toEqual(['research','brand']);
});
it('rechecks physical files and visual assessments instead of trusting completed labels',async()=>{
 mocks.validate.mockImplementation(async(s:any)=>s.stage==='brand'?{status:'partial',result:{missing_requirements:['Logo file missing']}}:{status:'completed',result:s.result});
 expect(await preparedStoreProduct('p')).toMatchObject({ready:false,missing:expect.arrayContaining(['marka i logo: Logo file missing'])});
});
it('exports the persisted identity and both logos, and changes the fingerprint when a logo changes',async()=>{
 const a=await preparedStoreProduct('p');expect(a.ready).toBe(true);expect(a.product?.assets.map(x=>x.id)).toEqual(['mark','logo']);expect(a.product?.brand.name).toBe('Our brand');
 assets[1].sha256='new-logo-file';expect((await preparedStoreProduct('p')).product?.fingerprint).not.toBe(a.product?.fingerprint);
});
it('does not wait for competitor ads, and keeps the fingerprint of a product whose ads are complete',async()=>{
 const before=await preparedStoreProduct('p');
 sessions[0].status='partial';sessions[0].result.missing_requirements=['Znaleziono 8 pasujących marek — wybierz właściwą.'];
 const partial=await preparedStoreProduct('p');expect(partial.ready).toBe(true);expect(partial.missing).toEqual([]);
 sessions.splice(0,1);expect((await preparedStoreProduct('p')).ready).toBe(true);
 expect(before.product?.fingerprint).toBeTruthy();
});
it('keeps the last ready AliExpress choice when later operator links failed (szlafrok 2026-11-09: three FR links „nie wysyła do Polski”)',async()=>{
 const failed=(id:string)=>({id,stage:'supplier',status:'partial',result:{summary:'Link',missing_requirements:['Oferta wskazana przez operatorkę (1005000000500240) nie przeszła sprawdzenia'],selected_product:null},input:{options:{}}});
 sessions.splice(2,0,failed('link-3'),failed('link-2'),failed('link-1'));
 const prepared=await preparedStoreProduct('p');
 expect(prepared).toMatchObject({ready:true,missing:[]});
 // Bez żadnego gotowego wyboru — dalej brak.
 sessions=sessions.filter(s=>s.id!=='supplier');
 expect((await preparedStoreProduct('p')).missing).toEqual(expect.arrayContaining(['pełne dane faktycznego SKU AliExpress']));
});
it('powód odrzuconego linku operatorki przy obecnym wyborze nie zmienia odcisku',async()=>{
 const before=(await preparedStoreProduct('p')).product!.fingerprint;
 // Kopia dostawcy z pierwszej wersji (operator_check) liczy się jak dotąd — wdrożenie nie zmienia odcisku trwającej budowy.
 sessions[2].result.operator_check={product_id:'1005000000500240',problem:'nie wysyła do Polski',checked_at:'2026-11-09T18:00:00Z'};
 const copy=(await preparedStoreProduct('p')).product!.fingerprint;
 expect(copy).not.toBe(before);
 // Kolejne złe linki (link_checks) nie zmieniają odcisku — ani zwykłego wyboru, ani kopii z pierwszej wersji.
 sessions[2].result.link_checks=[{product_id:'1005000000500200',problem:'nie wysyła do Polski',session_id:'c2'}];
 expect((await preparedStoreProduct('p')).product!.fingerprint).toBe(copy);
 delete sessions[2].result.operator_check;
 expect((await preparedStoreProduct('p')).product!.fingerprint).toBe(before);
 // Zmiana samego wyboru dalej zmienia odcisk.
 sessions[2].result.selected_product.sku_id='other';
 expect((await preparedStoreProduct('p')).product!.fingerprint).not.toBe(before);
});
