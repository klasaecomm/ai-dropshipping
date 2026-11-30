import {afterEach,expect,it,vi} from 'vitest';
import {payPrompt,supplierPayCard} from './commerce-supplier-pay';

afterEach(()=>vi.unstubAllEnvs());

it('agent płaci zapisaną kartą ••4242 i nie sięga po inną',()=>{
 expect(supplierPayCard()).toBe('4242');
 const prompt=payPrompt([{id:'o1',aliexpress_order_id:'3000000000000003',limit:10292,currency:'pln',cost:8577,import_fee:2631,card:supplierPayCard()}]);
 expect(prompt).toContain('Zapłać zapisaną kartą kończącą się na 4242');
 expect(prompt).toContain('nie płać inną');
 expect(prompt).toContain('wybór zapisanej karty przy płatności jest dozwolony');
});

it('kartę zmienia SUPPLIER_PAY_CARD (cztery cyfry); inna wartość nie podmienia karty',()=>{
 vi.stubEnv('SUPPLIER_PAY_CARD','1111');expect(supplierPayCard()).toBe('1111');
 vi.stubEnv('SUPPLIER_PAY_CARD','visa');expect(supplierPayCard()).toBe('4242');
});
