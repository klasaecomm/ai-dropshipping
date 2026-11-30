import {expect,it} from 'vitest';
import {withBuildingInLine1} from './address-lines';
import {stripeAddressToAliExpress} from './commerce-webhook';
import {normalizeAddress} from './commerce-fulfillment';

it('numer domu z drugiej linii trafia do pierwszej, gdy pierwsza nie ma numeru',()=>{
 expect(withBuildingInLine1('Ul. Przykładowa','12/3')).toEqual({addressLine1:'Ul. Przykładowa 12/3'});
 expect(withBuildingInLine1('Wola Mała',' 12 ')).toEqual({addressLine1:'Wola Mała 12'});
 // Pierwsza linia z numerem albo druga bez cyfr — bez zmian.
 expect(withBuildingInLine1('ul. Przykładowa 95','m. 10')).toEqual({addressLine1:'ul. Przykładowa 95',addressLine2:'m. 10'});
 expect(withBuildingInLine1('ul. Przykładowa','klatka B')).toEqual({addressLine1:'ul. Przykładowa',addressLine2:'klatka B'});
 expect(withBuildingInLine1('ul. Przykładowa 95',null)).toEqual({addressLine1:'ul. Przykładowa 95'});
});

it('adres z kasy Stripe i z formularza „Popraw adres” idzie do dostawcy z numerem w pierwszej linii',()=>{
 const shipping={name:'Jan Testowy',phone:'+48500000000',address:{line1:'Ul. Przykładowa',line2:'12/3',city:'Testowo',postal_code:'00-001',country:'PL'}};
 const a=stripeAddressToAliExpress(shipping,{email:'a@example.com'});
 expect(a).toMatchObject({addressLine1:'Ul. Przykładowa 12/3',zipCode:'00-001',city:'Testowo'});
 expect(a?.addressLine2).toBeUndefined();
 const n=normalizeAddress({fullName:'Jan Testowy',phoneNumber:'+48500000000',email:'a@example.com',countryIsoCode:'pl',city:'Testowo',addressLine1:'Ul. Przykładowa',addressLine2:'12/3',zipCode:'00-001'});
 expect(n).toMatchObject({addressLine1:'Ul. Przykładowa 12/3',countryIsoCode:'PL'});
 expect(n.addressLine2).toBeUndefined();
});
