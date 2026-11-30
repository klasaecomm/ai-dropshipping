// Biblioteka formatów kreacji (format-library.json) i zasady ich doboru (format-methodology.json).
// W panelu ai etap 2 robi na razie tylko reklamy zdjęciowe, więc do wyboru są formaty
// medium „obraz”. Oceny S–F to orientacyjna ocena trwałości formatu, nie gwarancja wyników.
import formats from './format-library.json';
import method from './format-methodology.json';

type Format={id:string;name:string;medium:string;tier:string;mechanism?:string;when?:string;avoid?:string;instruction:string;examples:string[]};
export const katalog=formats as Format[];
export const formatyMedium=(medium:string)=>katalog.filter(f=>f.medium===medium&&f.tier!=='F').map(({instruction:_i,examples:_e,...f})=>f);
export const formatyObrazow=()=>formatyMedium('obraz');
export type Wybor={id:string;powod:string;warunki:string;zrodla:string[]};
export function odczytajWybor(x:Wybor,medium:string,requested?:string):Wybor{
  const f=katalog.find(f=>f.id===x.id);
  if(!f||f.tier==='F'||f.medium!==medium||(requested&&requested!==f.id))throw Error('Nieprawidłowy format dla tej serii.');
  if(!x.powod?.trim()||!x.warunki?.trim()||!Array.isArray(x.zrodla))throw Error('Brak uzasadnienia i sprawdzenia warunków formatu.');
  if(f.id==='raw-image-ad'&&!x.zrodla.some(s=>/^https:\/\//.test(s)))throw Error('Raw Image Ad wymaga prawdziwego języka klientów z podanymi źródłami.');
  return x;
}
/**
 * Format wybrany przez operatorkę (np. „Przed i po” bez prawdziwych zdjęć przed i po). Jej wybór wiąże:
 * model ma wykonać format uczciwie, a nie odmawiać i zostawiać zlecenie bez pomysłu.
 */
export function wybranyFormat(requested:string){
  const f=katalog.find(f=>f.id===requested);
  return `OPERATORKA WYBRAŁA FORMAT „${f?.name??requested}” (id ${requested}) — użyj go, nie odmawiaj (id w odpowiedzi = ${requested}). Sprawdź jego warunki i w polu warunki napisz, czego brakuje i jak wykonasz go UCZCIWIE przy tym, co mamy. Gdy brak zdjęć rzeczywistych wyników, opinii lub pomiarów, pokaż zwykłe zastosowanie i korzyść wynikającą z potwierdzonej konstrukcji produktu, bez fikcyjnego testu, świadectwa klienta, liczb, terminów i niepotwierdzonych efektów. Uwagi o brakujących materiałach zostają wyłącznie w uzasadnieniu; nie zamieniaj ich w automatyczne podpisy lub ostrzeżenia na reklamie.`;
}
export function promptDoboru(medium:string,used:string[],requested?:string){
  const naglowek=requested?`${wybranyFormat(requested)} Nie zakładaj dostępności twórcy, magazynu, eksperta ani dowodów, jeśli ich nie podano. Oceny S–F to orientacyjna ocena trwałości formatu, nie gwarancja wyników. Nie wymyślaj faktów ani cytatów.`
    :'Wybierz JEDEN format, uwzględniając research, cel serii i dostępne materiały. Nie zakładaj dostępności twórcy, magazynu, eksperta ani dowodów, jeśli ich nie podano. Nie wybieraj formatu, którego warunki nie są spełnione. Oceny S–F to orientacyjna ocena trwałości formatu, nie gwarancja wyników. Nie wymyślaj faktów ani cytatów. W razie braku dopasowania zwróć {"error":"czego brakuje"}.';
  return `${naglowek}\n${method.skill}\nPowiązania i unikanie powtórek:\n${method.index.slice(method.index.indexOf('## Formaty, które'))}\nKandydaci (tylko ta lista):\n${JSON.stringify(katalog.filter(f=>f.tier!=='F'&&f.medium===medium&&(!requested||f.id===requested)).map(({instruction:_i,examples:_e,...f})=>f))}\nJuż użyte typy: ${used.join(', ')}. Preferuj inny mechanizm, ale nie obchodź warunków.\nZwróć JSON {"id":"slug","powod":"Dlaczego dla tego produktu i celu","warunki":"Jakie dostępne fakty i materiały spełniają warunki; jeśli brak, NIE wybieraj","zrodla":["adresy prawdziwych opinii użytych w historii"]}.`;
}
export function instrukcjaFormatu(x:Wybor){
  const f=katalog.find(f=>f.id===x.id)!;
  return `WYBRANY FORMAT: ${f.name}. Powód: ${x.powod}. Warunki: ${x.warunki}.\n${f.instruction}\n${f.examples.length?`PRZYKŁADY DO OBEJRZENIA (to obce reklamy, nie fakty o naszym produkcie): ${f.examples.map(n=>(process.env.APP_ORIGIN||'http://localhost:8080').replace(/\/+$/,'')+'/biblioteka-kreacji/'+f.id+'/'+encodeURIComponent(n)).join('\n')}\n`:''}NADRZĘDNE ZASADY DLA PANELU: zwróć JSON konceptu wymagany na końcu polecenia, zamiast struktury opisu formatu. Bez cudzych podpisów reklamowych. Nie wymyślaj klientów, członków rodziny, rezultatów, terminów ani badań, nie przypisuj opinii o konkurencji naszej marce. Brakujące materiały nazwij w uzasadnieniu (powod, warunki) — nigdy w tekstach reklamy. Nie stosuj fikcyjnej historii w pierwszej osobie jako prawdziwej opinii. Zachowaj zgodność z dowodami nawet jeśli szablon każe dopisać liczbę lub tydzień efektu.\n${f.id==='raw-image-ad'?'RAW_IMAGE_AD: image_prompt opisuje zwykłe zdjęcie bez nadrukowanych napisów, nagłówka, plakietek i dodanego logo. Pełna historia po polsku trafia do copy_pl.primary_text (600–1000 słów dla DTC), hook jest osobno do testów. W polu produkcja podaj źródła szczegółów, strategię i braki.':''}`;
}
