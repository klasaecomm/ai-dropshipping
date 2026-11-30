import { describe, expect, it } from 'vitest';
import { kluczNiszy, kolejkaWzorow, splaszczNisze, wybierzInspiracje } from './inspirations';
import { STYLE_WIZUALNE, kolejnyStyl } from './visual-styles';
import { inspirationSearchArgs } from '../research-tools';

describe('biblioteka inspiracji i style wizualne', () => {
  it('nisze GetHookd w dowolnym kształcie odpowiedzi: id, nazwa i ścieżka podniszy', () => {
    expect(splaszczNisze({data:[{id:5,name:'Pets',sub_niches:[{id:'51',title:'Dogs'}]},{id:9,label:'Home'},{name:'bez id'}]}))
      .toEqual([{id:'5',name:'Pets'},{id:'51',name:'Pets › Dogs'},{id:'9',name:'Home'}]);
    expect(splaszczNisze(null)).toEqual([]);
  });

  it('do biblioteki tylko zdjęciowe reklamy, każda raz, najwyżej dwie jednej marki — także z tym, co już jest', () => {
    const ad=(id:number,marka:string,media:any)=>({id,brand:{name:marka},performance_score:'71',primary_media:media});
    const out=wybierzInspiracje([
      ad(1,'A',{type:'image',url:'https://x/1.jpg'}),ad(2,'A',{type:'image',url:'https://x/2.jpg'}),ad(3,'a',{type:'image',url:'https://x/3.jpg'}),
      ad(4,'B',{type:'video',url:'https://x/4.mp4'}),ad(5,'B',{type:'image',url:'https://x/1.jpg'}),ad(6,'C',{url:'https://x/6.webp?w=1'}),ad(7,'D',{type:'image',url:'http://x/7.jpg'}),ad(8,'E',null),
    ],[{ad_id:'9',brand_name:'C',media_url:'https://x/9.jpg'}]);
    expect(out.map(x=>x.ad_id)).toEqual(['1','2','6']);
    expect(out[0]).toMatchObject({brand_name:'A',performance_score:71,media_url:'https://x/1.jpg'});
  });

  it('kolejka wzorów: dwa z biblioteki, jeden z marki źródłowej; użyte na końcu, najdawniej użyte pierwsze', () => {
    expect(kolejkaWzorow(['a','b','c'],['7','8'],[]).map(w=>w.ref)).toEqual(['lib:a','lib:b','ad:7','lib:c','ad:8']);
    expect(kolejkaWzorow(['a','b','c'],[],['lib:b','lib:a']).map(w=>w.ref)).toEqual(['lib:c','lib:b','lib:a']);
    expect(kolejkaWzorow([],['7'],[null,'ad:7']).map(w=>w.ref)).toEqual(['ad:7']);
  });

  it('klucz biblioteki: identyfikatory nisz albo nazwa niszy bez listy GetHookd', () => {
    expect(kluczNiszy(['51','5','5','x'],'Zwierzęta')).toBe('5,51');
    expect(kluczNiszy([],'Zwierzęta domowe i łąki')).toBe('q:zwierzeta-domowe-i-laki');
    expect(kluczNiszy([],'')).toBe('');
  });

  it('style: najpierw nieużyte, styl pasujący do typu konceptu wygrywa, dopóki nie jest nadużyty', () => {
    expect(kolejnyStyl([],'przed i po').id).toBe('przed-po');
    expect(kolejnyStyl(['przed-po'],'przed i po').id).toBe('ugc-telefon');
    expect(kolejnyStyl(['ugc-telefon'],null).id).toBe('przed-po');
    const used:string[]=[];for(let i=0;i<STYLE_WIZUALNE.length;i++)used.push(kolejnyStyl(used,'humor').id);
    expect(new Set(used).size).toBe(STYLE_WIZUALNE.length);
  });

  it('wyszukiwanie biblioteki: sortowanie skutecznością, 2 reklamy na markę, bez ręcznego obejścia filtrów', () => {
    expect(inspirationSearchArgs({niche:'5',query:' pet hair ',page:9,limit:50,ads_per_brand_limit:0})).toEqual({query:'pet hair',niche:'5',limit:15,page:3,sort_column:'performance_score',sort_direction:'desc',status:'active',ads_per_brand_limit:2,collapse_variants:true,personalize:false,compact:false});
    expect(()=>inspirationSearchArgs({})).toThrow('Podaj niszę albo zapytanie');
    expect(()=>inspirationSearchArgs({niche:'5;DROP'})).toThrow('Nieprawidłowy parametr niche');
  });
});
