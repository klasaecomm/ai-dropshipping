import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({query:vi.fn(),state:vi.fn(),cancel:vi.fn(),shared:vi.fn()}));
vi.mock('./db',()=>({baza:()=>({query:mocks.query,connect:async()=>({query:mocks.query,release(){}})})}));
vi.mock('./srodowisko',()=>({stanLancucha:mocks.state,anuluj:mocks.cancel}));
vi.mock('./store-market',()=>({attachSharedDomain:mocks.shared}));
import {approveStoreDesign,advanceDesignApproval,designApprovalProblem} from './store-design-approval';
const id='d1000009-0000-4000-8000-000000000009',product='d1000010-0000-4000-8000-000000000010',hash='a'.repeat(64);
let row:any,step:any,paid:boolean;
beforeEach(()=>{
 vi.clearAllMocks();paid=false;
 row={id,build_mode:'full',sale_stage:'design',candidate_url:'https://shop/s/'+hash,candidate_hash:hash,status:'repairing',revision:7,edit_id:'edit1',design_report:null};
 step={id:'step1',gateway_session:'session1',srodowisko_run:'run1',state:'running'};
 mocks.shared.mockResolvedValue(false);mocks.cancel.mockResolvedValue({});mocks.state.mockResolvedValue({stan:'running',przebieg:'run1'});
 mocks.query.mockImplementation(async(sql:string,args:any[]=[])=>{
  if(sql.includes('JOIN store_build_drafts'))return {rows:args[1]==='ai'&&args[2]===product?[row]:[]};
  if(sql.startsWith('SELECT r.*'))return {rows:row.design_report?.kind==='operator_appearance_pending'?[row]:[]};
  if(sql.startsWith('SELECT * FROM store_build_runs'))return {rows:[row]};
  if(sql.startsWith('SELECT * FROM store_build_steps'))return {rows:step?[step]:[]};
  if(sql.startsWith('SELECT 1 FROM store_build_operations'))return {rows:paid?[{}]:[],rowCount:paid?1:0};
  if(sql.includes("SET status='blocked',design_report")){row.status='blocked';row.design_report=args[1];}
  if(sql.includes("SET sale_stage='setup'")){row.sale_stage='setup';row.design_hash=row.candidate_hash;row.design_report=args[1];row.revision++;row.status='queued';row.edit_mode=null;}
  return {rows:[],rowCount:1};
 });
});
it('pins human approval to the shown file and source without pretending to have an AI test report',async()=>{
 await expect(approveStoreDesign('ai',{build_id:id,product_id:product,base_hash:hash})).resolves.toEqual({accepted:true,pending:true});
 expect(row.design_report).toMatchObject({kind:'operator_appearance_pending',scope:'appearance_only',candidate_hash:hash,approved_by:'ai:authenticated-panel'});
 expect(row.design_report).not.toHaveProperty('passed');expect(row.sale_stage).toBe('design');
 expect(mocks.cancel).not.toHaveBeenCalled();
});
it('stops the old executor before advancing, then keeps exactly the same design and queues setup once',async()=>{
 await approveStoreDesign('ai',{build_id:id,product_id:product,base_hash:hash});
 await advanceDesignApproval();expect(mocks.cancel).toHaveBeenCalledWith('run1');expect(row.sale_stage).toBe('design');
 expect(mocks.query.mock.calls.some(([sql])=>sql.includes("SET sale_stage='setup'"))).toBe(false);
 mocks.state.mockResolvedValue({stan:'cancelled',przebieg:'run1'});
 await advanceDesignApproval();expect(row).toMatchObject({status:'queued',sale_stage:'setup',candidate_hash:hash,design_hash:hash,revision:8});
 expect(row.design_report).toMatchObject({kind:'operator_appearance_approval',scope:'appearance_only',technical_review_pending:true});
 expect(row.design_report).not.toHaveProperty('passed');
 expect(mocks.query.mock.calls.some(([sql])=>sql.includes('INSERT INTO store_launches'))).toBe(true);
 await approveStoreDesign('ai',{build_id:id,product_id:product,base_hash:hash});await advanceDesignApproval();expect(row.revision).toBe(8);
 expect(mocks.query.mock.calls.filter(([sql])=>sql.includes("SET sale_stage='setup'"))).toHaveLength(1);
});
it('refuses a stale preview, a foreign product/source and unresolved provider operations',async()=>{
 await expect(approveStoreDesign('ai',{build_id:id,product_id:product,base_hash:'b'.repeat(64)})).rejects.toThrow('Podgląd zmienił');
 await expect(approveStoreDesign('other',{build_id:id,product_id:product,base_hash:hash})).rejects.toThrow('Nieznany sklep');
 paid=true;await expect(approveStoreDesign('ai',{build_id:id,product_id:product,base_hash:hash})).rejects.toThrow('rozlicz');expect(row.design_report).toBeNull();
});
it('does not advance after a changed candidate or a new unresolved operation while stopping',async()=>{
 await approveStoreDesign('ai',{build_id:id,product_id:product,base_hash:hash});mocks.state.mockResolvedValue({stan:'cancelled',przebieg:'run1'});
 row.candidate_hash='b'.repeat(64);await advanceDesignApproval();expect(row.sale_stage).toBe('design');
 row.candidate_hash=hash;paid=true;await advanceDesignApproval();expect(row.sale_stage).toBe('design');
});
it('does not apply appearance approval to an already live/sale, translated, test or leased build',()=>{
 for(const patch of [{sale_stage:'sale'},{build_mode:'visual_preview'},{translation_of:'other'},{trial_batch:'batch'},{lease_until:new Date(Date.now()+100000).toISOString()},{published_hash:hash}])expect(designApprovalProblem({...row,...patch},hash)).toBeTruthy();
});
