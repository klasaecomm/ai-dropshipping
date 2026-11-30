// Bez długich myślników w sklepach. Ta sama zasada co w tekstach reklam (ad-text.ts), ale dla plików sklepu:
// HTML, skryptów i danych paczki. Generowane sklepy mają dużo „—” i „–” (w widocznym tekście, a do tego
// og:title, opisy, aria-label i teksty w skryptach). Pliki paczki zostają niezmienione (hash wersji, dowody odbioru); serwer podmienia
// znaki przy wyświetleniu, więc dotyczy to od razu każdej wersji — opublikowanej, w odbiorze i podglądu roboczego.

// „—”, „–” oraz ich zapisy w HTML (&mdash; &ndash; &#8212; &#x2014;…) i w JS/JSON (—, –).
const DLUGI=String.raw`(?:—|–|&mdash;|&ndash;|&#821[12];|&#x201[34];|\\u201[34])`;
const ZAKRES=new RegExp(String.raw`(\d)[ \t ]*${DLUGI}[ \t ]*(?=\d)`,'gi');
const MYSLNIK=new RegExp(String.raw`[ \t ]*${DLUGI}[ \t ]*`,'gi');

/**
 * „—” i „–” → zwykły „-”. Zakres liczb bez odstępów („2–10 dni” → „2-10 dni”), poza tym „ - ” jak w reklamach. Celowo bez
 * zamiany „--” z ad-text.ts: w plikach sklepu to komentarze HTML (<!-- -->), zmienne CSS (--kolor) i dekrementacja w JS.
 */
export function bezDlugichMyslnikowWSklepie(tekst:string):string{
 return tekst.replace(ZAKRES,'$1-').replace(MYSLNIK,' - ');
}

const TEKSTOWE=/\.(?:html?|m?js|json|txt)$/i;
/** Plik sklepu do wysłania klientowi: strony, skrypty i dane paczki bez długich myślników; obrazy, filmy, fonty i CSS bez zmian. */
export function plikSklepuBezDlugichMyslnikow<T extends Uint8Array>(bytes:T,sciezka:string):T{
 if(!TEKSTOWE.test(sciezka))return bytes;
 const tekst=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength).toString('utf8');
 if(!new RegExp(DLUGI,'i').test(tekst))return bytes;
 return Buffer.from(bezDlugichMyslnikowWSklepie(tekst),'utf8') as unknown as T;
}

/** Zasada dla budującego w każdym kroku (budowa, poprawka, uwagi, wersja językowa); serwer i tak podmienia znaki przy wyświetleniu. */
export const STORE_DASH_RULE='MYŚLNIKI: we wszystkich tekstach sklepu — strona, strony prawne, title, og:title, opisy, alt, aria-label, teksty w skryptach i JSON, commerce.product_name — używaj wyłącznie zwykłego krótkiego „-”. Nigdy długich „—” ani „–” (także &mdash;, &ndash;). Zakres liczb pisz „2-10 dni”.';
