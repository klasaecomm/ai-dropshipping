import {beforeEach,it,expect,vi} from 'vitest';
const db=vi.hoisted(()=>({query:vi.fn()}));
vi.mock('./db',()=>({baza:()=>db}));
vi.mock('./assets',()=>({getAsset:vi.fn()}));
vi.mock('./srodowisko',()=>({plikWejsciowy:vi.fn()}));
vi.mock('node:fs/promises',()=>({readFile:vi.fn().mockResolvedValue(Buffer.from('screenshot-only'))}));
import {instagramScreens} from './instagram-screenshot';
import {getAsset} from './assets';
import {plikWejsciowy} from './srodowisko';
let saved:any;
beforeEach(()=>{
 vi.clearAllMocks();saved=null;
 db.query.mockImplementation(async(sql:string,args:any[])=>{
  if(sql.startsWith('SELECT id,mime_type'))return {rows:[{id:'mine',mime_type:'image/png'}]};
  if(sql.startsWith('SELECT input'))return {rows:[{files:saved}]};
  if(sql.startsWith('UPDATE'))saved=JSON.parse(args[2]);return {rows:[]};
 });
 vi.mocked(getAsset).mockResolvedValue({absolutePath:'/owned/screenshot.png'} as any);vi.mocked(plikWejsciowy).mockResolvedValue('input-id');
});
it('po wznowieniu używa tego samego pliku wejściowego; odczyt jest ograniczony do produktu i ręcznych zdjęć',async()=>{
 const session={id:'session',product_id:'product',input:{options:{ads_instagram_screenshot:true}}};
 const first=await instagramScreens(session);expect(first).toEqual([{asset_id:'mine',file_id:'input-id',path:'wejscie/instagram-screen-1.png'}]);
 expect(await instagramScreens(session)).toEqual(first);expect(plikWejsciowy).toHaveBeenCalledTimes(1);
 expect(getAsset).toHaveBeenCalledWith('mine','product');
 expect(db.query.mock.calls[0][0]).toContain("metadata->>'manual_upload'='true'");expect(db.query.mock.calls[0][1]).toEqual(['product']);
});
it('zwykłe pobieranie materiałów nie wysyła żadnych screenów',async()=>{
 expect(await instagramScreens({id:'s',product_id:'p',input:{options:{}}})).toEqual([]);
 expect(db.query).not.toHaveBeenCalled();expect(plikWejsciowy).not.toHaveBeenCalled();
});
