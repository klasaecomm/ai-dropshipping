import {describe,it,expect} from 'vitest';
import {LockedCopy,Portfolio,executionPrompt} from './portfolio';
import {CUSTOMER_COPY_POLICY,validateMarketingCopy,usesBrandLogo} from './customer-copy';
import {renderArgs} from './chain';

const argument={id:'a1',audience:'osoby z roślinami doniczkowymi',context:'podlewanie kwiatów w domu',annoyance:'podlewanie według kalendarza i żółknące liście',stakes:'przelana roślina',mechanism:'sonda mierzy wilgotność ziemi przy korzeniach',benefit:'sprawdzenie ziemi przed podlaniem',sources:[{source:'report',quote:'podlewam co niedzielę, a liście i tak żółkną'}]};
const slot={key:'k1',argument_id:'a1',execution:'plakat przy parapecie',copy_form:'direct',composition:'duży tekst i mały produkt',text_placement:'lewy górny róg',product_scale:'mały produkt w doniczce',negative_space:'dużo wolnej przestrzeni',camera:'zdjęcie z przodu',lighting:'światło okna z lewej',branding:'subtle',cta:'soft',copy_reuse_from:null};
const portfolio=Portfolio.parse({arguments:[argument],slots:[slot]});
const marketing={argument_id:'a1',source:argument.sources[0],problem_span:'liście i tak żółkną',benefit_span:'Sprawdź wilgotność przy korzeniach',purchase_reason:'Właściciel roślin chce przestać przelewać kwiaty przez podlewanie według dnia tygodnia.',alternatives:[{hook:'Twoja roślina nie powie, że ma dość.',why_weaker:'Personifikacja rośliny wymaga tłumaczenia i nie nazywa przelanych korzeni.'}],why_this_hook:'Podlewanie co niedzielę i żółknące liście to zachowanie i rezultat rozpoznawalne bez tłumaczenia metafory.'};
const copy=()=>LockedCopy.parse({key:'k1',angle:'przelewanie przez podlewanie według kalendarza',slogan:'Podlewasz co niedzielę, a liście i tak żółkną?',copy_pl:{headline:'Podlewasz co niedzielę, a liście i tak żółkną?',primary_text:'Sprawdź wilgotność przy korzeniach zamiast podlewać według kalendarza.'},visible_text:['Podlewasz co niedzielę, a liście i tak żółkną?','Sprawdź wilgotność przy korzeniach zamiast podlewać według kalendarza.'],image_prompt:'Doniczka z wsuniętą sondą, czytelny plakat przy parapecie.',review:{relevant:true,natural:true,grounded:true,reason:'Konkretny problem kupującego i funkcja pomiaru wilgotności ziemi.',marketing}});
describe('Redakcja haka z konkretnym argumentem i oryginalny znak marki',()=>{
  it('same deklaracje poprawności nie zastępują redakcji końcowego tekstu',()=>{
    const c=copy();delete c.review.marketing;
    expect(()=>validateMarketingCopy(c,portfolio.slots[0],portfolio)).toThrow(/review.marketing/);
    expect(()=>validateMarketingCopy(copy(),portfolio.slots[0],portfolio)).not.toThrow();
  });
  it('wiąże cytat i ocenę z wybranym argumentem, a nie innym produktem lub angle’em',()=>{
    const c=copy();c.review.marketing!.argument_id='a2';expect(()=>validateMarketingCopy(c,portfolio.slots[0],portfolio)).toThrow(/innego argumentu/);
    c.review.marketing!.argument_id='a1';c.review.marketing!.source.quote='wymyślona potrzeba odbiorcy';expect(()=>validateMarketingCopy(c,portfolio.slots[0],portfolio)).toThrow(/dosłowny cytat/);
  });
  it('wymaga problemu i korzyści w reklamie; uzasadnienie i opis obrazu nie wystarczają',()=>{
    const c=copy();c.review.marketing!.benefit_span='gwarantuje zdrową roślinę';c.image_prompt+=' gwarantuje zdrową roślinę';
    expect(()=>validateMarketingCopy(c,portfolio.slots[0],portfolio)).toThrow(/końcowych tekstów/);
    c.copy_pl.hidden='gwarantuje zdrową roślinę';expect(()=>validateMarketingCopy(c,portfolio.slots[0],portfolio)).toThrow(/niewidocznego pola/);
  });
  it('odrzucona alternatywa musi rzeczywiście różnić się od wybranego haka',()=>{
    const c=copy();c.review.marketing!.alternatives[0].hook=c.slogan;
    expect(()=>validateMarketingCopy(c,portfolio.slots[0],portfolio)).toThrow(/inną propozycją/);
  });
  it('subtle dołącza oryginalny plik logo i paletę; historyczny render pozostaje bez zmian',()=>{
    const ctx={facts:{photo_asset_id:'sku'},logo:'logo',brand:{name:'Grano',palette:{primary:'#C93B2B'}},rules:[]};
    const concept={image_prompt:copy().image_prompt,format_id:null,aspect:'4:5',pattern_asset_id:null,typ:'portfolio',inspiration_ref:null,visible_text:copy().visible_text,execution:portfolio.slots[0]};
    const old=renderArgs({},ctx as any,concept,1,'r');expect(old.reference_asset_ids).toEqual(['sku']);
    const current=renderArgs({input:{options:{own_marketing_policy:CUSTOMER_COPY_POLICY}}},ctx as any,concept,1,'r');
    expect(current.reference_asset_ids).toEqual(['sku','logo']);expect(current.prompt).toContain('Reference image 2 — ZNAK MARKI');expect(current.prompt).toContain('#C93B2B');expect(current.prompt).toContain('małego i dyskretnego');
    expect(()=>renderArgs({input:{options:{own_marketing_policy:CUSTOMER_COPY_POLICY}}},{...ctx,logo:null} as any,concept,1,'r')).toThrow(/pliku logo/);
    expect(executionPrompt(portfolio.slots[0])).not.toContain('ORYGINALNEGO logo');
  });
  it('none i post/story nie otrzymują logo ani wymuszonej palety',()=>{
    const ctx={facts:{photo_asset_id:'sku'},logo:'logo',brand:{name:'Grano',palette:{primary:'#C93B2B'}},rules:[]};
    const s={input:{options:{own_marketing_policy:CUSTOMER_COPY_POLICY}}};
    for(const form of ['direct','post','story']){
      const execution={...portfolio.slots[0],branding:'none' as const,copy_form:form as any};
      const req=renderArgs(s,ctx as any,{image_prompt:copy().image_prompt,format_id:null,aspect:'4:5',pattern_asset_id:null,typ:'portfolio',inspiration_ref:null,visible_text:[],execution},1,'r');
      expect(usesBrandLogo(execution,true)).toBe(false);expect(req.reference_asset_ids).toEqual(['sku']);expect(req.prompt).not.toContain('#C93B2B');expect(req.prompt).not.toContain('ZNAK MARKI');
    }
  });
});
