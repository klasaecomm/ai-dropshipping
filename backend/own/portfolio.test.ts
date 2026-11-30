import {describe,it,expect} from 'vitest';
import {Portfolio,LegacyPortfolio,PortfolioOptions,LockedCopy,validatePortfolio,validateCopy,digest,executionPrompt,blokPomyslu,blokPomysluScen,wymusHak} from './portfolio';
import {validatePortfolioReview,editScope} from './session-portfolio';
import {renderArgs} from './chain';
import {parseOpusWords,opusVisibleText,opusAdPrompt} from './opus-author';

export const argument={id:'a1',audience:'osoby pakujące walizkę',context:'pakowanie w domu przed lotem',annoyance:'nie wiadomo czy walizka jest za ciężka',stakes:'wyjmowanie rzeczy przy odprawie',mechanism:'waga podwieszona za uchwyt bagażu',benefit:'ważenie bagażu jeszcze w domu',sources:[{source:'report',quote:'walizka jest za ciężka'}]};
export const slot=(key='k1',execution='typographic')=>({key,argument_id:'a1',execution,copy_form:execution==='phone-photo'?'post':['reel-story','phone-note','photo-diary'].includes(execution)?'story':'direct',composition:`${key} układ asymetryczny z pionowym pasem`,text_placement:`${key} tekst z lewej w dużym bloku`,product_scale:`${key} produkt na 25% kadru`,negative_space:`${key} wolna przestrzeń po prawej`,camera:`${key} ujęcie z poziomu oczu`,lighting:`${key} naturalne okno z boku`,branding:['phone-photo','reel-story','phone-note','photo-diary'].includes(execution)?'none':'logo',cta:'none',copy_reuse_from:null});
export const copy=(key='k1')=>({key,angle:'ważenie walizki przed podróżą',slogan:'Za ciężka walizka przy odprawie?',copy_pl:{hook:'Za ciężka walizka przy odprawie?',headline:'Zważ bagaż jeszcze w domu'},image_prompt:'Plakat z wagą bagażową i walizką, tekst w lewej części kadru.',visible_text:['Za ciężka walizka przy odprawie?','Zważ bagaż jeszcze w domu'],review:{relevant:true,natural:true,grounded:true,reason:'Konkretny problem pakowania i prawdziwa funkcja produktu.'}});
describe('Portfolio — źródła, copy i niezależne wykonania',()=>{
  it('wykorzystuje jeden argument w różnych oprawach, zamiast wymyślać nowe bóle',()=>{
    const p=Portfolio.parse({arguments:[argument],slots:['phone-photo','reel-story','typographic','minimal','collage','macro'].map((e,i)=>slot(`k${i+1}`,e))});
    expect(()=>validatePortfolio(p,p.slots.map(x=>x.key),PortfolioOptions.parse({}),{report:'Nie wiadomo czy walizka jest za ciężka.'})).not.toThrow();
    expect(()=>validatePortfolio({...p,slots:p.slots.map(x=>({...x,execution:'typographic',copy_form:'direct',branding:'logo'}))},p.slots.map(x=>x.key),PortfolioOptions.parse({}),{report:'walizka jest za ciężka'})).toThrow(/różnych wykonań/);
  });
  it('odrzuca wymyślony cytat i brakujące/zdublowane pozycje przed renderem',()=>{
    const p=Portfolio.parse({arguments:[argument],slots:[slot()]});
    expect(()=>validatePortfolio(p,['k1'],PortfolioOptions.parse({}),{report:'inny produkt'})).toThrow(/cytat/);
    expect(()=>validatePortfolio(p,['k1','k2'],PortfolioOptions.parse({}),{report:'walizka jest za ciężka'})).toThrow(/wszystkich pozycji/);
  });
  it('krótka historia pozostaje całą historią, bez 500 słów i plakatu z CTA',()=>{
    const execution=Portfolio.parse({arguments:[argument],slots:[slot('k1','reel-story')]}).slots[0];
    const lines=['trzy dni do wyjazdu, a walizka stoi w przedpokoju','pakuję, wyjmuję i znowu pakuję, bo nie wiem, ile waży','więc ważę ją od razu i mam spokój'];
    const c=LockedCopy.parse({...copy(),copy_pl:{primary_text:lines.join(' '),story_lines:lines},visible_text:lines});
    expect(()=>validateCopy(c,execution)).not.toThrow();
    expect(()=>validateCopy(c,execution,true)).toThrow(/pierwszej osobie/);
    expect(()=>validateCopy({...c,review:{...c.review,voice:'casual-first-person'}},execution,true)).not.toThrow();
    expect(()=>validateCopy({...c,visible_text:lines.slice(1)},execution)).toThrow(/cała krótka historia/);
    expect(()=>validateCopy({...c,copy_pl:{...c.copy_pl,cta:'Kup teraz'}},execution)).toThrow(/CTA/);
  });
  it('fotografia ma tekst posta osobno i żadnego logo ani CTA w renderze',()=>{
    const execution=Portfolio.parse({arguments:[argument],slots:[slot('k1','phone-photo')]}).slots[0];
    const c=LockedCopy.parse({...copy(),copy_pl:{primary_text:'trzy dni do wyjazdu, a ja codziennie przekładam rzeczy z walizki. ważę ją od razu i mam spokój'},visible_text:[]});
    expect(()=>validateCopy(c,execution)).not.toThrow();
    const req=renderArgs({}, {facts:{photo_asset_id:'sku'},logo:'brand-logo',brand:{name:'Vesora',palette:{primary:'#123456'}},rules:[]} as any,{image_prompt:c.image_prompt,format_id:'native-photo',aspect:'4:5',pattern_asset_id:null,typ:'portfolio',inspiration_ref:null,visible_text:[],execution},1,'r');
    expect(req.reference_asset_ids).toEqual(['sku']);expect(req.prompt).toContain('ZERO dodanych napisów');expect(req.prompt).not.toContain('Umieść go na kreacji jako logo');expect(req.prompt).not.toContain('#123456');
    expect(executionPrompt(execution)).toContain('całą głowę');
  });
  it('ocena całej serii wymaga każdej pozycji i rzeczywistych wymiarów różnicy',()=>{
    const a={images:[{key:'k1',asset_id:'00000000-0000-4000-8000-000000000001'},{key:'k2',asset_id:'00000000-0000-4000-8000-000000000002'}],diverse:true,issues:[],observations:[{key:'k1',what:'Duży blok typografii nad małym produktem.'},{key:'k2',what:'Naturalne zdjęcie telefonu z małym podpisem.'}],comparisons:[{a:'k1',b:'k2',differences:['composition','camera','text_placement'] as any,reason:'Plakat i zwykła fotografia mają inną hierarchię i kadr.'}]};
    expect(()=>validatePortfolioReview(a,['k1','k2'])).not.toThrow();
    expect(()=>validatePortfolioReview({...a,comparisons:[{...a.comparisons[0],differences:['lighting']}]},['k1','k2'])).toThrow(/3 wymiarach/);
    expect(()=>validatePortfolioReview({...a,comparisons:[{...a.comparisons[0],differences:['composition']}]},['k1','k2'],true)).not.toThrow();
    expect(()=>validatePortfolioReview({...a,comparisons:[{...a.comparisons[0],differences:[]}]},['k1','k2'],true)).toThrow(/widoczną różnicę/);
    expect(()=>validatePortfolioReview({...a,images:a.images.map(x=>({...x,asset_id:a.images[0].asset_id}))},['k1','k2'],true)).toThrow(/ten sam obraz/);
    expect(()=>validatePortfolioReview({...a,images:a.images.slice(1)},['k1','k2'])).toThrow(/wszystkie/);
  });
  it('hash jest stabilny po JSONB, a zakres poprawki oddziela tekst od grafiki',()=>{
    expect(digest({a:1,b:{d:2,c:3}})).toBe(digest({b:{c:3,d:2},a:1}));
    expect(editScope({job:'correct',text:'popraw tekst'})).toBe('copy');expect(editScope({job:'correct',scope:'graphic',text:'cokolwiek'})).toBe('graphic');
    expect(editScope({job:'variations',mode:'inny_angle'})).toBe('angle');
  });
  it('kontrakt fizycznego użycia i natywnej relacji trafia do renderera; stary kontrakt zachowuje polecenie',()=>{
    const old=Portfolio.parse({arguments:[argument],slots:[slot('k1','reel-story')]}).slots[0];
    const detailed={...old,physical_use:{in_use:true,setup:'Sonda głęboko w środku grubego kawałka, na zewnątrz tylko uchwyt.',checks:['Tylko krótka metalowa szyjka poza mięsem.','Booster na chłodnym blacie poza komorą.']}};
    expect(executionPrompt(old)).not.toContain('KONTRAKT FIZYCZNEGO UŻYCIA');expect(executionPrompt(detailed)).toContain('Tylko krótka metalowa szyjka');expect(executionPrompt(detailed)).toContain('nie obowiązkowe układy ani liczba wierszy');
  });
  it('v4 dopuszcza własne wykonania i różne kadry jednej rodziny bez kwot; wybór użytkownika pozostaje wiążący',()=>{
    const p=Portfolio.parse({arguments:[argument],slots:Array.from({length:6},(_,i)=>slot(`k${i+1}`,'travel-sketch'))});
    const keys=p.slots.map(x=>x.key),sources={report:'walizka jest za ciężka'};
    expect(()=>validatePortfolio(p,keys,PortfolioOptions.parse({}),sources,true)).not.toThrow();
    expect(()=>validatePortfolio(p,keys,PortfolioOptions.parse({mode:'native'}),sources,true)).not.toThrow();
    expect(()=>LegacyPortfolio.parse(p)).toThrow();
    expect(()=>validatePortfolio(p,keys,PortfolioOptions.parse({mode:'selected',executions:['minimal']}),sources,true)).toThrow(/wybranych wykonań/);
    expect(()=>validatePortfolio({...p,slots:p.slots.map(x=>({...p.slots[0],key:x.key}))},keys,PortfolioOptions.parse({}),sources,true)).toThrow(/identyczną kompozycję/);
  });
  it('własna nazwa naturalnego wykonania nie dodaje logo ani napisów do fotografii',()=>{
    const execution=Portfolio.parse({arguments:[argument],slots:[{...slot('k1','holiday-moment'),copy_form:'post',branding:'none',physical_use:{in_use:false,setup:'Waga leży na półce obok zamkniętej walizki przed pakowaniem.',checks:['Wyświetlacz wyłączony, bagaż nie jest ważony.']}}]}).slots[0];
    expect(()=>validatePortfolio({arguments:[argument as any],slots:[execution]},['k1'],PortfolioOptions.parse({}),{report:'walizka jest za ciężka'},true)).not.toThrow();
    const req=renderArgs({}, {facts:{photo_asset_id:'sku'},logo:'brand-logo',brand:{name:'Vesora',palette:{primary:'#123456'}},rules:[]} as any,{image_prompt:'Zwykłe zdjęcie w mieszkaniu podczas pakowania walizki.',format_id:null,aspect:'4:5',pattern_asset_id:null,typ:'portfolio',inspiration_ref:null,visible_text:[],execution},1,'r');
    expect(req.reference_asset_ids).toEqual(['sku']);expect(req.prompt).toContain('ZERO dodanych napisów');expect(req.prompt).not.toContain('Umieść go na kreacji jako logo');expect(req.prompt).not.toContain('#123456');
  });
});

// Pomysł operatorki to polecenie, nie dane; dosłowny hak pilnuje aplikacja.
describe('mój pomysł',()=>{
  it('wiąże przekaz każdej reklamy, hak dosłownie albo jako myśl, scena pokazuje pomysł',()=>{
    const p=PortfolioOptions.parse({pomysl:{tresc:'Poduszka jako prezent na święta dla mamy',hak:'Prezent, przy którym mama się wyśpi'}}).pomysl!;
    expect(p.doslownie).toBe(false);
    expect(blokPomyslu(p)).toContain('POMYSŁ OPERATORKI — WIĄŻE');expect(blokPomyslu(p)).toContain('„Poduszka jako prezent na święta dla mamy”');
    expect(blokPomyslu(p)).toContain('HAK OPERATORKI: „Prezent, przy którym mama się wyśpi”');
    expect(blokPomyslu({...p,doslownie:true})).toContain('to DOKŁADNIE: „Prezent, przy którym mama się wyśpi”');
    expect(blokPomyslu(undefined)).toBe('');expect(blokPomysluScen(p)).toContain('każda scena pokazuje ten pomysł');
    const drafts=[{voice:'direct',headline:'Inny nagłówek',caption_lines:[]},{voice:'casual',headline:'',caption_lines:['Pierwsza','Druga']}];
    expect(wymusHak(drafts,p)).toEqual(drafts);
    expect(wymusHak(drafts,{...p,doslownie:true}).map(d=>d.voice==='casual'?d.caption_lines[0]:d.headline)).toEqual(['Prezent, przy którym mama się wyśpi','Prezent, przy którym mama się wyśpi']);
    expect(PortfolioOptions.parse({pomysl:{tresc:'Prezent'}}).pomysl?.tresc).toBe('Prezent');
    expect(()=>PortfolioOptions.parse({pomysl:{tresc:'   '}})).toThrow();
  });
  it('sam hak bez body jest przyjmowany tylko przy pomyśle operatorki (zlecenia znikały)',()=>{
    const reply={cta:'Sprawdź szlafrok',drafts:[{id:'1',voice:'direct',source:'opinia klientki',motivation:'hak operatorki',headline:'Na bajkowy wieczór nigdy nie jest się za starym'},
      {id:'2',voice:'casual',source:'opinia klientki',motivation:'hak operatorki',caption_lines:['Na bajkowy wieczór nigdy nie jest się za starym']}]};
    expect(()=>parseOpusWords(reply,2)).toThrow(/wymaga headline i body/);
    const r=parseOpusWords(reply,2,true);
    expect(r.drafts.map(d=>opusVisibleText(d,{cta:r.cta} as never))).toEqual([['Na bajkowy wieczór nigdy nie jest się za starym','Sprawdź szlafrok'],['Na bajkowy wieczór nigdy nie jest się za starym']]);
    expect(()=>parseOpusWords({...reply,drafts:[{...reply.drafts[0],headline:''}]},1,true)).toThrow();
    expect(blokPomyslu(PortfolioOptions.parse({pomysl:{tresc:'Tylko hak, nie dopisuj tekstu',hak:'Hak'}}).pomysl)).toContain('body zostaw puste');
  });
});

