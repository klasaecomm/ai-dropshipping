// Zwykły „-” zamiast długich myślników w plikach sklepu (store-dashes.ts).
import {describe,expect,it} from 'vitest';
import {bezDlugichMyslnikowWSklepie,plikSklepuBezDlugichMyslnikow} from './store-dashes';

describe('myślniki w sklepie',()=>{
 it('„—” i „–” w tekście, atrybutach i encjach → „ - ”, zakres liczb bez odstępów',()=>{
  expect(bezDlugichMyslnikowWSklepie('Wavio — słuchawka z filtrem')).toBe('Wavio - słuchawka z filtrem');
  expect(bezDlugichMyslnikowWSklepie('<meta property="og:title" content="Merila – rękawice">')).toBe('<meta property="og:title" content="Merila - rękawice">');
  expect(bezDlugichMyslnikowWSklepie('Dostawa 2–10 dni, 7 – 64 cm, rok 2024—2025')).toBe('Dostawa 2-10 dni, 7-64 cm, rok 2024-2025');
  expect(bezDlugichMyslnikowWSklepie('A&mdash;B, C &ndash; D, E&#8212;F, G&#x2013;H')).toBe('A - B, C - D, E - F, G - H');
  expect(bezDlugichMyslnikowWSklepie('t("Kolor \\u2014 zmień")')).toBe('t("Kolor - zmień")');
  expect(bezDlugichMyslnikowWSklepie('słowo—słowo\n— punkt')).toBe('słowo - słowo\n - punkt');
 });
 it('kod sklepu bez zmian: komentarze HTML, zmienne CSS, dekrementacja i zwykłe dywizy',()=>{
  const code='<!-- sekcja --><style>:root{--kolor:#fff}</style><script>i--;const e="e-mail 8w1";</script>';
  expect(bezDlugichMyslnikowWSklepie(code)).toBe(code);
 });
 it('plik: strony, skrypty i JSON tak; obrazy, CSS i pliki bez myślników — te same bajty',()=>{
  const html=Buffer.from('<h1>Brisa — szczotka</h1>');
  expect(plikSklepuBezDlugichMyslnikow(html,'index.html').toString()).toBe('<h1>Brisa - szczotka</h1>');
  expect(plikSklepuBezDlugichMyslnikow(Buffer.from('const t="a — b";'),'js/app.js').toString()).toBe('const t="a - b";');
  expect(plikSklepuBezDlugichMyslnikow(Buffer.from('{"name":"Róż – jasny"}'),'product-variants.json').toString()).toBe('{"name":"Róż - jasny"}');
  const css=Buffer.from('a::after{content:"—"}');expect(plikSklepuBezDlugichMyslnikow(css,'css/style.css')).toBe(css);
  const img=Buffer.from([0xe2,0x80,0x94]);expect(plikSklepuBezDlugichMyslnikow(img,'img/a.webp')).toBe(img);
  const clean=Buffer.from('<p>bez</p>');expect(plikSklepuBezDlugichMyslnikow(clean,'index.html')).toBe(clean);
 });
});
