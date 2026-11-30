import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({query:vi.fn(),getAsset:vi.fn(),release:vi.fn()}));
vi.mock('./db',async original=>({...await original<typeof import('./db')>(),baza:()=>({query:mocks.query,connect:async()=>({query:mocks.query,release:mocks.release})})}));
vi.mock('./assets',async original=>({...await original<typeof import('./assets')>(),getAsset:mocks.getAsset}));
import {revalidateSupplierSession,validateResult} from './workflow';
// Sesja: odczyt bez blokady przed sprawdzeniem i ponowny pod blokadą tuż przed zapisem — to samo zapytanie z odciskiem wyniku.
const sessionRead=(sql:string)=>sql.includes('result_fp');

let session:any,archive:any;
beforeEach(()=>{
 vi.clearAllMocks();
 session={id:'s1',product_id:'p1',stage:'store',status:'partial',input:{product:{},options:{}},result:{source_mode:'download_v1',summary:'Pobrano stronę produktu.',sources:[],warnings:[],rendered_preview_asset_id:'render',assets:[{asset_id:'photo'}],missing_requirements:['Stary brak pikselu'],rendered_media_missing:['https://bat.bing.net/action/0?ti=123:']}};
 archive={session_id:'s1',tool:'archive_store',result:{snapshot_asset_id:'snapshot',missing_assets:[]}};
 mocks.query.mockImplementation(async(sql:string)=>({rows:sessionRead(sql)?[session]:sql.includes('JOIN app_sessions')?[archive]:[],rowCount:0}));
 mocks.getAsset.mockImplementation(async(id:string)=>({id,name:id,kind:'source',mime_type:id==='snapshot'?'text/html':'image/png'}));
});

it('rechecks saved store evidence without downloading and removes obsolete gaps and retry state',async()=>{
 expect(await revalidateSupplierSession('s1')).toMatchObject({id:'s1',status:'completed'});
 const update=mocks.query.mock.calls.find(([sql])=>String(sql).startsWith('UPDATE app_sessions'))!;
 expect(update[1][1]).toMatchObject({missing_requirements:[],media_download:{status:'completed',missing:[]}});
 expect(update[1][1].warnings.join(' ')).toContain('bat.bing.net');
 expect(update[1][2]).toBe('completed');
 expect(update[0]).toContain('auto_recovery=NULL');
 expect(mocks.release).toHaveBeenCalledOnce();
 // Zapis pod blokadą sesji, ponowne sprawdzenie tym samym połączeniem.
 expect(mocks.query.mock.calls.some(([sql])=>String(sql).includes('FOR NO KEY UPDATE OF s'))).toBe(true);
});
it('wynik zmieniony w trakcie sprawdzania (inny odcisk pod blokadą): bez zapisu, prośba o ponowne sprawdzenie',async()=>{
 let reads=0;
 mocks.query.mockImplementation(async(sql:string)=>({rows:sessionRead(sql)?[{...session,result_fp:String(++reads)}]:sql.includes('JOIN app_sessions')?[archive]:[],rowCount:0}));
 await expect(revalidateSupplierSession('s1')).rejects.toThrow('zmienił się w trakcie sprawdzania');
 expect(mocks.query.mock.calls.some(([sql])=>String(sql).startsWith('UPDATE app_sessions'))).toBe(false);
});

it('a missing preview remains a concrete blocking requirement after removing non-media gaps',async()=>{
 delete session.result.rendered_preview_asset_id;
 session.result.missing_assets=['https://shop.example/bad.png: Adres nie zwrócił multimedia (text/html).'];
 const checked=await validateResult(session,session.result);
 expect(checked.status).toBe('partial');
 expect(checked.result.missing_requirements).toEqual(['Nie przygotowano rzeczywistego podglądu sklepu.']);
});

it('a missing actual product image stays blocking and cannot be dismissed as a tracking failure',async()=>{
 archive.result.missing_assets=['https://cdn.example/product.png: HTTP 404'];
 const checked=await validateResult(session,session.result);
 expect(checked.status).toBe('partial');
 expect(checked.result.missing_requirements).toEqual(['Niepobrany materiał sklepu: https://cdn.example/product.png: HTTP 404']);
});

it('does not revalidate a running store or one with an unresolved paid operation',async()=>{
 session.status='running';await expect(revalidateSupplierSession('s1')).rejects.toThrow('nie zmienia trwającej sesji');
 session.status='partial';
 mocks.query.mockImplementation(async(sql:string)=>({rows:sessionRead(sql)?[session]:[],rowCount:sql.includes('paid=true')?1:0}));
 await expect(revalidateSupplierSession('s1')).rejects.toThrow('nieznaną operację');
 expect(mocks.query.mock.calls.some(([sql])=>String(sql).startsWith('UPDATE app_sessions'))).toBe(false);
});
