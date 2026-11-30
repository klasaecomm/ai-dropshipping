import {it,expect} from 'vitest';
import {writeSessionAds,sessionImagePrompt} from './session-studio';
const product={description:'Actual set of two stretch silicone lids.',components:['Small lid','Large lid']};
const copy={id:'c1',angle:'Szarpanie się z folią nad miską',voice:'direct',visible_text:['Folia znowu skleiła się, zanim przykryłeś miskę?','Naciągnij pokrywkę na brzeg.'],primary_text:''};
const placement={slot:'k1',copy_id:'c1',execution:'Mały packshot',graphic_language:'A small photographic product arrangement at upper right, generous empty space, and quiet typography below at left.',scene:'One small and one large actual lid rest on a pale supported surface, their ribbed rims clearly recognizable.'};
const original={...copy,image_prompt:'Existing accepted photograph with two silicone lids.',editorial:{fast:{execution:'Zaakceptowane zdjęcie',branding:'logo'}}};
function run(replies:any,slots:any[]=[{key:'k1'}]){
 const calls:any[]=[];
 return {calls,promise:writeSessionAds({context:{research:{report:'Full report'},brand:{name:'Marka'},request:{}},refs:['sku','logo'],slots,offerGuidance:'',active:async()=>{},progress:async()=>{},ask:async(key,o)=>{calls.push({key,...o});return o.parse(replies[key]);}})};
}
const drafts={product,drafts:[{source:'Research, habit of covering bowls with cling film',motivation:'Replace that habit with a reusable lid.',copy}]};
it.each([{...placement,copy_id:'invented'},{...placement,slot:'other'},{...placement,visible_text:['Przepisane słowa']}])('rejects invalid assignments or rewritten art copy before rendering: %j',async p=>{
 const r=run({'session-copy-v1':drafts,'session-art-v1':{placements:[p]}});await expect(r.promise).rejects.toThrow();
});
it('graphic edits carry only locked original words to the art task',async()=>{
 const r=run({'session-copy-v1':{product},'session-art-v1':{placements:[placement]}},[{key:'k1',reuse:true,original}]);
 const v=await r.promise;expect(v.ads[0].visible_text).toEqual(copy.visible_text);
 expect(r.calls[0].prompt).toContain('locked_copy');expect(r.calls[1].prompt).toContain(copy.visible_text[0]);
});
it('copy edits keep the complete original scene without an unnecessary art rewrite',async()=>{
 const r=run({'session-copy-v1':drafts},[{key:'k1',copyOnly:true,original}]);const v=await r.promise;
 expect(r.calls.map(c=>c.key)).toEqual(['session-copy-v1']);expect(v.ads[0].image_prompt).toBe(original.image_prompt);
});
it('empty locked image copy stays a photograph with no added caption',async()=>{
 const r=run({'session-copy-v1':{product},'session-art-v1':{placements:[placement]}},[{key:'k1',reuse:true,original:{...original,visible_text:[],editorial:{fast:{branding:'none'}}}}]);
 const v=await r.promise;const prompt=sessionImagePrompt({aspect:'4:5',copy:v.ads[0],product,brand:{}});
 expect(prompt).toContain('NO overlaid words');expect(prompt).not.toContain('EXACT NEW CAPTION');
});
it('regeneration: the art task sees the original words without a selectable copy id',async()=>{
 const fresh={...copy,id:'d1'};
 const r=run({'session-copy-v1':{product,drafts:[{source:'Research',motivation:'New words for the same slot.',copy:fresh}]},'session-art-v1':{placements:[{...placement,copy_id:'d1'}]}},[{key:'k1',original}]);
 const v=await r.promise;expect(v.ads[0].copy_id).toBe('d1');
 const art=JSON.parse(r.calls[1].prompt.slice(r.calls[1].prompt.indexOf('\n')+1));
 expect(art.slots[0].original.copy.visible_text).toEqual(copy.visible_text);expect(art.slots[0].original.copy).not.toHaveProperty('id');
});
