import {expect,it} from 'vitest';
import {addressRejection} from './address-rejection';

const noBuilding='BFF 422: {"status":"ALIEXPRESS_ADDRESS_CONFIDENCE_TOO_LOW","message":"Shipping address confidence 80.0% is below required 92.0%","checks":["postal_city:matched","street:matched","building:missing"],"retryable":true,"fields":[{"field":"shippingAddress.zipCode","message":"Verify the postal code for the selected city"}]}';

it('odmowa adresu z wyniku sprawdzenia, nie z listy pól (brak numeru domu, nie kod pocztowy)',()=>{
 expect(addressRejection(noBuilding)).toMatch(/^Brak numeru domu/);
 expect(addressRejection(noBuilding.replace('building:missing','building:not_matched'))).toBe('Pod tą ulicą nie ma takiego numeru domu.');
 expect(addressRejection(noBuilding.replace('"postal_city:matched","street:matched","building:missing"','"postal_city:not_matched"'))).toBe('Kod pocztowy nie pasuje do miasta.');
 expect(addressRejection('BFF 422: {"status":"ALIEXPRESS_ADDRESS_CONFIDENCE_TOO_LOW"')).toBe('Dostawca nie potwierdził adresu dostawy.');
 // BFF zatrzymuje tylko adres niepełny albo bez województwa (jeden powód); resztę ocenia AliExpress.
 expect(addressRejection('BFF 422: {"status":"ALIEXPRESS_EXCHANGE_UPSTREAM_ERROR","upstreamBody":{"status":"ALIEXPRESS_ADDRESS_REJECTED"}}')).toMatch(/^AliExpress nie przyjął adresu/);
 expect(addressRejection(noBuilding.replace('"postal_city:matched","street:matched","building:missing"','"province:unknown"'))).toMatch(/^Nie udało się ustalić województwa/);
 expect(addressRejection('BFF 500: {"x":1}')).toBeNull();
 expect(addressRejection(null)).toBeNull();
});
