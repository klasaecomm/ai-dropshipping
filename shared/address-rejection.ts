// Odmowa adresu przez BFF (ALIEXPRESS_ADDRESS_CONFIDENCE_TOO_LOW) jednym zdaniem z wyniku sprawdzenia w PRG („checks”).
// Szukanie słów w surowej odpowiedzi trafiałoby w listę pól („zipCode”), więc brak numeru domu wyglądałby jak
// „Zły kod pocztowy”, a „Wymaga uwagi” pokazywałoby cały JSON.
const CHECKS:[string,string][]=[
 ['postal_city:missing','Brak kodu pocztowego albo miasta.'],
 ['postal_city:not_matched','Kod pocztowy nie pasuje do miasta.'],
 ['province:unknown','Nie udało się ustalić województwa dla tego kodu pocztowego i miasta.'],
 ['street:missing','Brak ulicy w adresie.'],
 ['street:not_matched','Nie ma takiej ulicy pod tym kodem i miastem.'],
 ['building:missing','Brak numeru domu — wpisz go razem z ulicą, np. „ul. Polna 7/2”.'],
 ['building:not_matched','Pod tą ulicą nie ma takiego numeru domu.'],
];
export function addressRejection(raw:string|null|undefined):string|null{
 if(!raw)return null;
 // BFF nie zatrzymuje adresu, którego nie zna spis — zgodność miasta z województwem ocenia AliExpress.
 if(/ALIEXPRESS_ADDRESS_(REJECTED|NOT_FOUND)/.test(raw))return 'AliExpress nie przyjął adresu dostawy — sprawdź z klientem miasto i kod pocztowy.';
 if(!/ADDRESS_CONFIDENCE_TOO_LOW/.test(raw))return null;
 return CHECKS.find(([check])=>raw.includes(check))?.[1]??'Dostawca nie potwierdził adresu dostawy.';
}
