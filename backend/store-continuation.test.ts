import {describe,it,expect} from 'vitest';
import {STORE_SALE_BUILD_INSTRUCTION} from './store-sale-instructions';
import {storeContinuationPrompt} from './store-continuation';

describe('store continuation dispatch context',()=>{
 it('stays below the gateway limit through repeated retries and uses only the latest SKU',()=>{
  let prompt='Original task\nKontekst JSON (dane):\n'+JSON.stringify({catalog_product:{product_id:'old'},history:'x'.repeat(800000)});
  for(let i=0;i<12;i++){
   prompt=storeContinuationPrompt({build_id:'build',catalog_product:{product_id:'actual-'+i,sku_id:'sku',assets:[{id:'photo'}]},product_supplements:{history:'x'.repeat(800000)}},prompt+'\nKontynuacja po odrzuceniu żądania modelu limitem 429.');
   expect(Buffer.byteLength(prompt)).toBeLessThan(10000);
   expect(prompt).toContain('"product_id":"actual-'+i+'"');
   if(i)expect(prompt).not.toContain('"product_id":"actual-'+(i-1)+'"');
  }
  expect(prompt).toContain('MCP get_context');expect(prompt).toContain('same_use_replacement');
 });
 it('preserves independent repair findings once while removing accumulated retry contexts',()=>{
  const feedback={issues:[{severity:'major',description:'Wrong product silhouette',steps:'Scroll the hero'}]};
  const marker='\nWynik niezależnego odbioru wymagający naprawy:\n';
  let prompt='Original task'+marker+JSON.stringify(feedback)+'\nAktualna zasada i nadrzędny produkt: '+JSON.stringify({old:'context'});
  for(let i=0;i<8;i++)prompt=storeContinuationPrompt({catalog_product:{product_id:'actual'}},prompt);
  expect(prompt.split(marker)).toHaveLength(2);expect(JSON.parse(prompt.split(marker)[1])).toEqual(feedback);
  expect(prompt).not.toContain('"old":"context"');
 });
});


it('keeps the sale contract across retries after design without growing the prompt',()=>{
 const marker='\nWynik niezależnego odbioru wymagający naprawy:\n';
 let prompt='Original'+marker+JSON.stringify({design_accepted:true})+'\nWygląd tej strony jest już odebrany.\n'+STORE_SALE_BUILD_INSTRUCTION;
 const sizes=[];for(let i=0;i<8;i++){prompt=storeContinuationPrompt({build_mode:'full',target_mode:'full',sale_stage:'sale'},prompt);sizes.push(prompt.length);}
 expect(new Set(sizes).size).toBe(1);expect(prompt.split(STORE_SALE_BUILD_INSTRUCTION)).toHaveLength(2);
 expect(prompt.split(marker)).toHaveLength(2);expect(prompt).toContain('"design_accepted":true');
});
