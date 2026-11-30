import { describe,it,expect,vi } from 'vitest';
import { runBrand, logoEditPrompt } from './visual-brand';
import { logoBackground } from './brand-chain';
import type { ChainDeps } from './fleet-chain';
import { KnownToolError } from './types';
import { missingResponseRecoveryInfo } from './response-recovery';

const config:any={name:'Łuna',palette:{primary:'#224455',secondary:'#556677',accent:'#EEAA33',bg:'#FFFFFF',text:'#112233',light:'#EEEEEE',dark:'#111111'},logo_types:['minimalistyczny','geometryczny','organiczny'],logo_idea:'Księżyc'};
function harness(change?:any,base?:any){
  const calls:any[]=[];let finished:any;let active=0,maxActive=0;
  const session:any={id:'s',product_id:'p',input:{product:{name:'Lampka',brand_name:'Konkurent'},previous:{research:{key_facts:{audience:'Rodzice',pain:'Strach przed ciemnością'}}},options:{brand_flow:'research_v2',...(change?{change,from_session:'old'}:{})}}};
  const deps={
    reserve:vi.fn(async(_s,tool,args)=>{const old=calls.find(c=>JSON.stringify(c.args)===JSON.stringify(args));if(old)return {...old,cached:true};const c={id:'c'+calls.length,tool,args,status:'reserved',paid:true};calls.push(c);return c;}),
    complete:vi.fn(async(call,result)=>{Object.assign(call,{status:'complete',result});}),
    failCall:vi.fn(async(call,error,known)=>{Object.assign(call,{status:known?'failed':'uncertain',error:error.message});}),
    discard:vi.fn(async(ids,error)=>{for(const id of ids)Object.assign(calls.find(c=>c.id===id),{status:'failed',error});}),
    settleFailed:vi.fn(async(call,result,error)=>{Object.assign(call,{status:'failed',result,error});}),
    progress:vi.fn(),getSession:vi.fn(async()=>({result:base})),finishResult:vi.fn(async(_s,result)=>{finished=result;}),
    toolCall:vi.fn(async(_s,tool,args)=>{expect(tool).toBe('generate_image');const id='img'+deps.toolCall.mock.calls.length;active++;maxActive=Math.max(maxActive,active);await new Promise(resolve=>setTimeout(resolve,2));active--;return {assets:[{id}]};}),
    fleet:{pytanie:vi.fn(async()=>{expect(calls[0].status).toBe('reserved');return {dane:config,kosztUsd:0.01};}),zacznijSesje:vi.fn(),dopiszDoSesji:vi.fn()},
  };
  return {deps:deps as unknown as ChainDeps,mocks:deps,session,calls,get finished(){return finished;},get maxActive(){return maxActive;}};
}
describe('marka: tylko logo i paleta',()=>{
  it('uses one short direct structured question, then three concurrent complete logos, with no agent or assessment',async()=>{
    const h=harness();await runBrand(h.session,h.deps);
    expect(h.mocks.fleet.pytanie).toHaveBeenCalledTimes(1);expect(h.mocks.fleet.zacznijSesje).not.toHaveBeenCalled();
    const question=(h.mocks.fleet.pytanie.mock.calls as any)[0][0];expect(question.schema.required).toEqual(['name','palette_options','chosen_palette','logo_types','logo_idea','name_options']);expect(question.prompt.length).toBeLessThan(2600);expect(question.prompt).toContain('Rodzice');
    expect(h.mocks.toolCall).toHaveBeenCalledTimes(3);expect(h.maxActive).toBe(3);
    for(const [, ,args] of h.mocks.toolCall.mock.calls)expect(args.prompt).toContain('Place the brand name "Łuna" once');
    expect(h.finished).toMatchObject({brand_scope:'visual_v1',logo_generation_mode:'variants_only',logo_asset_id:'img1',approval:{status:'pending'}});
    expect(h.finished.directions).toBeUndefined();expect(h.finished.personas).toBeUndefined();expect(h.finished.name_checks).toBeUndefined();
  });
  it('reuses a completed palette response after restart without another model call',async()=>{
    const h=harness();await runBrand(h.session,h.deps);await runBrand(h.session,h.deps);expect(h.mocks.fleet.pytanie).toHaveBeenCalledTimes(1);
  });
  it('selects a saved logo without any paid operation',async()=>{
    const base={...config,brand_scope:'visual_v1',logo_candidates:[{asset_id:'a',style:'minimalistyczny'},{asset_id:'b',style:'organiczny'}]};
    const h=harness({kind:'logo',asset_id:'b'},base);await runBrand(h.session,h.deps);
    expect(h.mocks.reserve).not.toHaveBeenCalled();expect(h.mocks.toolCall).not.toHaveBeenCalled();expect(h.mocks.fleet.pytanie).not.toHaveBeenCalled();expect(h.finished.logo_asset_id).toBe('b');
  });
  it('rejects a logo outside the saved variants',async()=>{
    const h=harness({kind:'logo',asset_id:'alien'},{...config,logo_candidates:[]});await expect(runBrand(h.session,h.deps)).rejects.toThrow('nie należy');expect(h.mocks.reserve).not.toHaveBeenCalled();
  });
  it('„Popraw logo”: poprawia obecne logo (bez trzech nowych), poprzednie zostaje do wyboru',async()=>{
    const base={...config,logo_asset_id:'old',logo_mark_asset_id:'old',logo_style:'geometryczny',logo_candidates:[{asset_id:'old',style:'geometryczny'},{asset_id:'v2',style:'organiczny'}],approval:{status:'approved'}};
    const h=harness({kind:'remark',part:'logo',text:'Pogrub nazwę'},base);await runBrand(h.session,h.deps);
    expect(h.mocks.fleet.pytanie).not.toHaveBeenCalled();expect(h.mocks.toolCall).toHaveBeenCalledTimes(1);
    const args=(h.mocks.toolCall.mock.calls[0] as any)[2];
    expect(args).toMatchObject({purpose:'logo',reference_asset_ids:['old'],aspect_ratio:'1:1'});expect(args.prompt).toContain('Requested change (written in Polish by the operator — apply exactly this): Pogrub nazwę');
    expect(args.prompt).not.toContain('Brand colors after the change');
    expect(h.finished).toMatchObject({logo_asset_id:'img1',logo_mark_asset_id:'img1',palette:config.palette,approval:{status:'pending'},change:{kind:'remark',part:'logo'}});
    expect(h.finished.logo_candidates.map((c:any)=>c.asset_id)).toEqual(['img1','old','v2']);
  });

  it('„zmień czerwony na zielony”: dobiera też kolory marki i podaje je przy poprawce logo',async()=>{
    const green={...config.palette,primary:'#2E7D4F',accent:'#7BC47F'};
    const base={...config,logo_asset_id:'old',logo_mark_asset_id:'old',logo_candidates:[{asset_id:'old',style:'geometryczny'}]};
    const h=harness({kind:'remark',part:'logo',text:'zmień czerwony na zielony'},base);
    h.mocks.fleet.pytanie.mockResolvedValueOnce({dane:{...config,name:'Inna',palette:green,name_options:['Sowa','Iskra','Zorza']},kosztUsd:0.01} as any);
    await runBrand(h.session,h.deps);
    expect(h.mocks.fleet.pytanie).toHaveBeenCalledTimes(1);
    expect((h.mocks.toolCall.mock.calls[0] as any)[2].prompt).toContain('Brand colors after the change: main #2E7D4F, accent #7BC47F');
    expect(h.finished).toMatchObject({name:'Łuna',palette:green,logo_asset_id:'img1'});
    expect(h.finished.colors).toContainEqual({role:'primary',hex:'#2E7D4F'});
  });

  it('regenerates only logos for a logo remark using saved colors and name',async()=>{
    const h=harness({kind:'remark',part:'logo',text:'Prostszy znak'},config);await runBrand(h.session,h.deps);expect(h.mocks.fleet.pytanie).not.toHaveBeenCalled();expect(h.finished.palette).toEqual(config.palette);expect(h.mocks.toolCall).toHaveBeenCalledTimes(3);
  });
  it('limits a palette correction to colors even if the model changes the name and motif',async()=>{
    const h=harness({kind:'remark',part:'kolory',text:'Cieplej'},config);
    h.mocks.fleet.pytanie.mockResolvedValueOnce({dane:{...config,name:'Inna',logo_idea:'Inny motyw',palette:{...config.palette,primary:'#AA1122'}},kosztUsd:0.01});
    await runBrand(h.session,h.deps);expect(h.finished.name).toBe('Łuna');expect(h.finished.logo_idea).toBe('Księżyc');expect(h.finished.palette.primary).toBe('#AA1122');
  });
  it('does not repeat a lost response and exposes explicit operator recovery',async()=>{
    const h=harness();h.mocks.fleet.pytanie.mockRejectedValueOnce(new Error('timeout'));
    await expect(runBrand(h.session,h.deps)).rejects.toThrow('timeout');await expect(runBrand(h.session,h.deps)).rejects.toThrow('Nieznany wynik');expect(h.mocks.fleet.pytanie).toHaveBeenCalledTimes(1);
    expect(missingResponseRecoveryInfo({status:'interrupted',reserved_usd:1.5,budget_usd:15,step:1,max_steps:24},h.calls).can_restart_after_missing_response).toBe(true);
  });
  it('records a malformed paid answer, with no automatic formatting correction',async()=>{
    const h=harness();h.mocks.fleet.pytanie.mockResolvedValueOnce({dane:{} as any,kosztUsd:0.01});
    await expect(runBrand(h.session,h.deps)).rejects.toThrow('Nie uruchomiono automatycznej poprawki');expect(h.mocks.complete).toHaveBeenCalledTimes(1);expect(h.calls[0].status).toBe('failed');expect(h.mocks.fleet.pytanie).toHaveBeenCalledTimes(1);expect(h.mocks.toolCall).not.toHaveBeenCalled();
  });
  it('waits for other paid logo operations before surfacing an unknown failure',async()=>{
    const h=harness();let settled=0;
    h.mocks.toolCall.mockImplementation(async(_s,_tool,args)=>{if(args.name.startsWith('logo-1'))throw new Error('unknown');await new Promise(resolve=>setTimeout(resolve,5));settled++;return {assets:[{id:'ok'}]};});
    await expect(runBrand(h.session,h.deps)).rejects.toThrow('unknown');expect(settled).toBe(2);
  });
  it('retains successful variants when one generation is a known failure',async()=>{
    const h=harness();h.mocks.toolCall.mockRejectedValueOnce(new KnownToolError('Rejected'));await runBrand(h.session,h.deps);expect(h.finished.logo_candidates).toHaveLength(2);expect(h.finished.warnings).toHaveLength(1);
  });
  it('proposes several names besides the main one, without duplicates',async()=>{
    const h=harness();h.mocks.fleet.pytanie.mockResolvedValueOnce({dane:{...config,name_options:['Nocka','łuna','Sowa','Nocka','Iskra']},kosztUsd:0.01});
    await runBrand(h.session,h.deps);expect(h.finished.name).toBe('Łuna');expect(h.finished.name_options).toEqual(['Nocka','Sowa','Iskra']);
    expect((h.mocks.fleet.pytanie.mock.calls as any)[0][0].prompt).toContain('zaproponuj 4 inne nazwy');
  });
  it('new name proposals keep the logo and palette and draw nothing',async()=>{
    const base={...config,name_options:['Nocka'],brand_scope:'visual_v1',logo_asset_id:'a',logo_mark_asset_id:'a',logo_candidates:[{asset_id:'a',style:'minimalistyczny'}]};
    const h=harness({kind:'names'},base);h.mocks.fleet.pytanie.mockResolvedValueOnce({dane:{...config,name:'Zmiana',name_options:['Sowa','Łuna','Iskra','Zorza']},kosztUsd:0.01});
    await runBrand(h.session,h.deps);
    expect((h.mocks.fleet.pytanie.mock.calls as any)[0][0].prompt).toContain('zaproponuj 4 NOWE nazwy, różne od ["Łuna","Nocka"]');
    expect(h.mocks.toolCall).not.toHaveBeenCalled();
    expect(h.finished).toMatchObject({name:'Łuna',logo_asset_id:'a',palette:config.palette,name_options:['Sowa','Iskra','Zorza'],approval:{status:'pending'},change:{kind:'names'}});
  });
  it('a chosen or typed name redraws three logos with it and keeps the old name as an option',async()=>{
    const h=harness({kind:'name',name:'Sowa'},{...config,name_options:['Nocka','Sowa']});await runBrand(h.session,h.deps);
    expect(h.mocks.fleet.pytanie).not.toHaveBeenCalled();expect(h.mocks.toolCall).toHaveBeenCalledTimes(3);
    for(const [, ,args] of h.mocks.toolCall.mock.calls)expect(args.prompt).toContain('Place the brand name "Sowa" once');
    expect(h.finished).toMatchObject({name:'Sowa',palette:config.palette,name_options:['Łuna','Nocka'],approval:{status:'pending'}});
  });
  it('new name proposals for an approved brand keep it approved, without another automatic copy',async()=>{
    const h=harness({kind:'names'},{...config,approval:{status:'approved',approved_at:'2026-10-06',auto_copy:true}});
    h.mocks.fleet.pytanie.mockResolvedValueOnce({dane:{...config,name_options:['Sowa','Iskra','Zorza']},kosztUsd:0.01});
    await runBrand(h.session,h.deps);expect(h.finished.approval).toEqual({status:'approved',approved_at:'2026-10-06',auto_copy:false});
  });
  it('nazwa w logo zawsze czarna na jasnym tle (zasada operatorki), także przy poprawce logo',async()=>{
    const h=harness();await runBrand(h.session,h.deps);
    const prompt=(h.mocks.toolCall.mock.calls[0] as any)[2].prompt as string;
    expect(prompt).toContain('color #111111 (black — always, whatever the palette)');expect(prompt).not.toContain(`color ${config.palette.text}`);
    expect(logoBackground('#171A1D')).toBe('#FFFFFF');expect(logoBackground('#f4f1ea')).toBe('#F4F1EA');
    expect(logoEditPrompt({name:'Nimo',text:'zmień czerwony na zielony',palette:{...config.palette,bg:'#0D0F11'}})).toContain('always written in black #111111 on a light background');
    expect(logoEditPrompt({name:'Nimo',text:'x',palette:{...config.palette,bg:'#0D0F11'}})).toContain('background #FFFFFF');
  });

  // Logo w kilku różnorodnych paletach do wyboru, nie w jednej.
  const opcje=[
    {nazwa:'Ciepła glina',nastroj:'ziemista, przytulna',palette:{primary:'#B4532A',secondary:'#E9C46A',accent:'#2A9D8F',bg:'#FFF8F0',text:'#2B1D14',light:'#FBEBDD',dark:'#3D2416'}},
    {nazwa:'Mięta',nastroj:'chłodna, świeża',palette:{primary:'#3BB273',secondary:'#C7F0D8',accent:'#7B61FF',bg:'#F4FFF8',text:'#14281D',light:'#E3F9EC',dark:'#0F3D26'}},
    {nazwa:'Neon',nastroj:'odważna, kontrastowa',palette:{primary:'#E63977',secondary:'#FFD23F',accent:'#3A86FF',bg:'#FFFFFF',text:'#1A1A2E',light:'#FFF0F5',dark:'#1A1A2E'}},
  ];
  it('nowa marka: trzy zestawy — każda paleta z własnym logo narysowanym w jej kolorach; AI wskazuje zestaw, prompt zna kolory innych naszych marek',async()=>{
    const h=harness();h.session.input.options.used_palettes=['#146B73/#E9AD54','#176B63/#E8B44D'];
    h.mocks.fleet.pytanie.mockImplementation(async()=>({dane:{name:'Łuna',name_options:['Miko','Nava','Pela'],palette_options:opcje,chosen_palette:2,logo_types:['minimalistyczny','geometryczny','organiczny'],logo_idea:'Księżyc'},kosztUsd:.01}));
    await runBrand(h.session,h.deps);
    const prompt=(h.mocks.fleet.pytanie.mock.calls as any)[0][0].prompt;
    expect(prompt).toContain('#146B73/#E9AD54');expect(prompt).toContain('INNEJ rodziny barw');expect(prompt).toContain('NIE używaj zestawu');
    // Jedno logo na zestaw, każde w palecie swojego zestawu i z typem znaku zestawu.
    const prompts=h.mocks.toolCall.mock.calls.map((c:any)=>c[2].prompt as string);
    expect(prompts).toHaveLength(3);opcje.forEach((o,i)=>{expect(prompts[i]).toContain(`${o.palette.primary} as the main color`);});
    expect(prompts[1]).toContain('geometric');
    const r=h.finished;
    expect(r.sets.map((x:any)=>[x.palette_name,x.palette.primary,x.logo_asset_id,x.logo_style])).toEqual([['Ciepła glina','#B4532A','img1','minimalistyczny'],['Mięta','#3BB273','img2','geometryczny'],['Neon','#E63977','img3','organiczny']]);
    // Wybrany zestaw w dotychczasowych polach (sklep, kopie i własne kreacje czytają palette i logo).
    expect(r).toMatchObject({chosen_set:2,palette:opcje[2].palette,palette_name:'Neon',logo_asset_id:'img3',logo_mark_asset_id:'img3',logo_style:'organiczny',approval:{status:'pending'}});
    expect(r.colors).toContainEqual({role:'primary',hex:'#E63977'});
    expect(r.palette_options).toEqual(opcje);
    expect(r.logo_candidates.map((c:any)=>[c.asset_id,c.set,c.palette.primary])).toEqual([['img1',0,'#B4532A'],['img2',1,'#3BB273'],['img3',2,'#E63977']]);
  });
  it('wybór palety przemalowuje obecne logo (jedna grafika), poprzednie zostaje do wyboru; bez pytania do AI',async()=>{
    const base={...config,palette_options:opcje,brand_scope:'visual_v1',logo_asset_id:'old',logo_mark_asset_id:'old',logo_style:'minimalistyczny',logo_candidates:[{asset_id:'old',style:'minimalistyczny'}],approval:{status:'approved'}};
    const h=harness({kind:'palette',index:1},base);await runBrand(h.session,h.deps);
    expect(h.mocks.fleet.pytanie).not.toHaveBeenCalled();expect(h.mocks.toolCall).toHaveBeenCalledTimes(1);
    const args=(h.mocks.toolCall.mock.calls as any)[0][2];expect(args.reference_asset_ids).toEqual(['old']);expect(args.prompt).toContain('#3BB273');
    expect(h.finished).toMatchObject({palette:opcje[1].palette,palette_name:'Mięta',approval:{status:'pending'}});
    expect(h.finished.logo_candidates.map((c:any)=>c.asset_id)).toEqual([h.finished.logo_asset_id,'old']);
  });
  // Zestawy: wybór zestawu nic nie rysuje; „Nowe zestawy” to trzy nowe palety z własnymi logo.
  const set=(i:number,id:string)=>({palette_name:opcje[i].nazwa,mood:opcje[i].nastroj,palette:opcje[i].palette,logo_asset_id:id,logo_style:'minimalistyczny',logo_idea:'Księżyc'});
  const setBrand=(extra:any={})=>{const sets=[set(0,'a'),set(1,'b'),set(2,'c')];
    return {...config,name_options:['Nocka'],brand_scope:'visual_v1',sets,chosen_set:0,palette:opcje[0].palette,palette_name:opcje[0].nazwa,palette_options:opcje,
      logo_asset_id:'a',logo_mark_asset_id:'a',logo_style:'minimalistyczny',logo_candidates:sets.map((x,i)=>({asset_id:x.logo_asset_id,style:x.logo_style,set:i,palette_name:x.palette_name,palette:x.palette})),approval:{status:'approved'},...extra};};
  it('„Nowe zestawy”: trzy nowe palety, każda z logo w swoich kolorach; nazwa zostaje, wcześniejsze logo do przywrócenia',async()=>{
    const fresh=[{nazwa:'Śliwka',nastroj:'głęboka',palette:{...opcje[0].palette,primary:'#5B2A86'}},{nazwa:'Piasek',nastroj:'ciepła',palette:{...opcje[1].palette,primary:'#C2A878'}},{nazwa:'Koral',nastroj:'żywa',palette:{...opcje[2].palette,primary:'#FF6F59'}}];
    const h=harness({kind:'palettes'},setBrand());
    h.mocks.fleet.pytanie.mockImplementation(async()=>({dane:{...config,name:'Inna',palette_options:fresh,chosen_palette:0,name_options:['Miko','Nava','Pela']},kosztUsd:.01}));
    await runBrand(h.session,h.deps);
    expect((h.mocks.fleet.pytanie.mock.calls as any)[0][0].prompt).toContain('3 NOWE palety');
    const prompts=h.mocks.toolCall.mock.calls.map((c:any)=>c[2].prompt as string);
    expect(prompts).toHaveLength(3);fresh.forEach((o,i)=>{expect(prompts[i]).toContain(`${o.palette.primary} as the main color`);expect(prompts[i]).toContain('"Łuna"');});
    expect(h.finished).toMatchObject({name:'Łuna',name_options:['Nocka'],chosen_set:0,palette:fresh[0].palette,palette_name:'Śliwka',logo_asset_id:'img1',approval:{status:'pending'},change:{kind:'palettes'}});
    expect(h.finished.sets.map((x:any)=>x.palette_name)).toEqual(['Śliwka','Piasek','Koral']);
    expect(h.finished.logo_candidates.map((c:any)=>c.asset_id)).toEqual(['img1','img2','img3','a','b','c']);
  });
  // Nowa nazwa i nowe logo z paletami to jedno zlecenie, nie dwie płatne generacje po kolei.
  it('„Nowe zestawy” z nową nazwą: jedno zlecenie — trzy palety, logo każdego zestawu od razu z nową nazwą; stara nazwa w propozycjach',async()=>{
    const fresh=[{nazwa:'Śliwka',nastroj:'głęboka',palette:{...opcje[0].palette,primary:'#5B2A86'}},{nazwa:'Piasek',nastroj:'ciepła',palette:{...opcje[1].palette,primary:'#C2A878'}},{nazwa:'Koral',nastroj:'żywa',palette:{...opcje[2].palette,primary:'#FF6F59'}}];
    const h=harness({kind:'palettes',name:'Sowa'},setBrand());
    h.mocks.fleet.pytanie.mockImplementation(async()=>({dane:{...config,name:'Inna',palette_options:fresh,chosen_palette:0,name_options:['Miko']},kosztUsd:.01}));
    await runBrand(h.session,h.deps);
    expect(h.mocks.fleet.pytanie).toHaveBeenCalledTimes(1);
    const prompts=h.mocks.toolCall.mock.calls.map((c:any)=>c[2].prompt as string);
    expect(prompts).toHaveLength(3);fresh.forEach((o,i)=>{expect(prompts[i]).toContain(`${o.palette.primary} as the main color`);expect(prompts[i]).toContain('"Sowa"');expect(prompts[i]).not.toContain('"Łuna"');});
    expect(h.finished).toMatchObject({name:'Sowa',name_options:['Łuna','Nocka'],palette_name:'Śliwka',logo_asset_id:'img1',approval:{status:'pending'},change:{kind:'palettes',name:'Sowa'},summary:'Logo i paleta „Sowa” czekają na zatwierdzenie.'});
    // Logo starej nazwy nie wraca do „Wcześniejszych wersji” nowej nazwy (zostaje w poprzedniej wersji marki).
    expect(h.finished.logo_candidates.map((c:any)=>c.asset_id)).toEqual(['img1','img2','img3']);
  });
  it('wybór zestawu: logo i paleta zestawu bez żadnego wywołania (bez przemalowania)',async()=>{
    const h=harness({kind:'palette',index:2},setBrand());await runBrand(h.session,h.deps);
    expect(h.mocks.reserve).not.toHaveBeenCalled();expect(h.mocks.toolCall).not.toHaveBeenCalled();expect(h.mocks.fleet.pytanie).not.toHaveBeenCalled();
    expect(h.finished).toMatchObject({chosen_set:2,palette:opcje[2].palette,palette_name:'Neon',logo_asset_id:'c',logo_mark_asset_id:'c',approval:{status:'pending'},change:{kind:'palette',index:2}});
    expect(h.finished.colors).toContainEqual({role:'primary',hex:'#E63977'});expect(h.finished.sets).toEqual(setBrand().sets);
  });
  it('„Popraw logo” zestawu: zmienia tylko logo wybranego zestawu, przy uwadze o kolorach także jego paletę',async()=>{
    const green={...opcje[1].palette,primary:'#2E7D4F'};
    const h=harness({kind:'remark',part:'logo',text:'zmień kolor na zielony'},setBrand({chosen_set:1,palette:opcje[1].palette,logo_asset_id:'b',logo_mark_asset_id:'b'}));
    h.mocks.fleet.pytanie.mockResolvedValueOnce({dane:{...config,palette:green,name_options:['Sowa','Iskra','Zorza']},kosztUsd:0.01} as any);
    await runBrand(h.session,h.deps);
    expect(h.mocks.toolCall).toHaveBeenCalledTimes(1);expect((h.mocks.toolCall.mock.calls[0] as any)[2].reference_asset_ids).toEqual(['b']);
    expect(h.finished).toMatchObject({chosen_set:1,palette:green,logo_asset_id:'img1'});
    expect(h.finished.sets.map((x:any)=>x.logo_asset_id)).toEqual(['a','img1','c']);expect(h.finished.sets[0]).toEqual(set(0,'a'));expect(h.finished.sets[1].palette).toEqual(green);
    expect(h.finished.logo_candidates[0]).toMatchObject({asset_id:'img1',set:1,edited_from:'b',palette:green});
    expect(h.finished.logo_candidates.map((c:any)=>c.asset_id)).toEqual(['img1','a','b','c']);
  });
  it('przywrócenie wcześniejszego logo: wraca do wybranego zestawu razem z paletą, w której powstało',async()=>{
    const base=setBrand();base.logo_candidates.push({asset_id:'old',style:'organiczny',set:0,palette_name:'Neon',palette:opcje[2].palette});
    const h=harness({kind:'logo',asset_id:'old'},base);await runBrand(h.session,h.deps);
    expect(h.mocks.toolCall).not.toHaveBeenCalled();
    expect(h.finished).toMatchObject({chosen_set:0,logo_asset_id:'old',palette:opcje[2].palette,palette_name:'Neon',logo_style:'organiczny'});
    expect(h.finished.sets.map((x:any)=>x.logo_asset_id)).toEqual(['old','b','c']);
    // Logo innego zestawu z listy to po prostu wybór tego zestawu.
    const pick=harness({kind:'logo',asset_id:'c'},setBrand());await runBrand(pick.session,pick.deps);expect(pick.finished).toMatchObject({chosen_set:2,logo_asset_id:'c',palette:opcje[2].palette});
  });
  it('nowa nazwa w zestawach: logo każdego zestawu od nowa, każde w palecie swojego zestawu',async()=>{
    const h=harness({kind:'name',name:'Sowa'},setBrand({chosen_set:1,logo_asset_id:'b'}));await runBrand(h.session,h.deps);
    const prompts=h.mocks.toolCall.mock.calls.map((c:any)=>c[2].prompt as string);
    expect(prompts).toHaveLength(3);opcje.forEach((o,i)=>{expect(prompts[i]).toContain(`${o.palette.primary} as the main color`);expect(prompts[i]).toContain('Place the brand name "Sowa" once');});
    expect(h.finished).toMatchObject({name:'Sowa',chosen_set:1,logo_asset_id:'img2',palette:opcje[1].palette});
    expect(h.finished.logo_candidates.map((c:any)=>c.asset_id)).toEqual(['img1','img2','img3']);
  });
});
