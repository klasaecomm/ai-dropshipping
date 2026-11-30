export const facts={audience:'Rodzice małych dzieci',pains:['Strach przed ciemnością'],desires:['Spokojna noc'],objections:['Jasność światła'],beliefs:['Wierzę, że łagodne światło pomaga dziecku.'],ad_angles:['Spokojny wieczór']};
export const researchReply=[
 '<!-- research:analiza -->','Nagłówek przedstawia produkt, ale nie pokazuje zastosowania. Nie potwierdzono wpływu produktu na sen ani skuteczności. '.repeat(3),
 '<!-- research:raport -->','Klienci szukają łagodnego światła i łatwej obsługi. Ustalono obiekcje związane z jasnością i zasilaniem. Brak danych o wieku i dochodzie. '.repeat(14)+'\nŹródło: https://example.org/reviews',
 '<!-- research:awatar -->','Rodzic szukający wygodnego rozwiązania do wieczornej rutyny. Wiek i dochód nieustalone; opis sytuacji jest hipotezą wymagającą sprawdzenia. '.repeat(3),
 '<!-- research:oferta -->','Propozycja komunikacji: łagodne światło przy wieczornej rutynie. Parametry, cena i warunki dostawy nieustalone; nie obiecujemy poprawy snu. '.repeat(3),
 '<!-- research:przekonania -->','Wierzę, że mogę wybrać światło odpowiednie do wieczornej rutyny. Wierzę, że łatwa obsługa jest ważniejsza od dodatkowych funkcji.',
 '<!-- research:fakty -->',JSON.stringify(facts),
 '<!-- research:koniec -->',
].join('\n\n');
