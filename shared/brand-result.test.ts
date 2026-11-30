import { expect,it } from 'vitest';
import { normalizeBrandResult,brandColors } from './brand-result';

it('preserves Suszek colors and unresolved checks returned as keyed objects',()=>{
 const normalized=normalizeBrandResult({name:'Suszek',colors:{primary:'#164E52',accent:'#A8C3B0'},name_checks:{domain:{name:'suszek.example',dns_exists:true,availability:'unconfirmed'},registers:[{name:'UPRP',status:'manual_check_required',url:'https://example.com/'}],public_search:'unavailable',legal_availability:'unconfirmed'}});
 expect(normalized.colors).toEqual([{role:'primary',hex:'#164E52'},{role:'accent',hex:'#A8C3B0'}]);expect(normalized.name_checks).toHaveLength(4);
 expect(normalized.name_checks[0]).toMatchObject({source:'DNS',dns_exists:true,status:'unconfirmed'});expect(normalized.name_checks[1]).toMatchObject({source:'UPRP',status:'manual_check_required'});expect(normalized.name_checks[2].status).toBe('unavailable');expect(normalized.name_checks[3].status).toBe('unconfirmed');
});
it('accepts historical labeled palette entries and does not invent missing values',()=>{
 expect(brandColors(['ciepła biel #FAF7F0',{role:'primary',hex:'#163033'}])).toEqual([{role:'0',hex:'#FAF7F0'},{role:'primary',hex:'#163033'}]);expect(brandColors({primary:'turkus',accent:'#invalid'})).toEqual([]);expect(normalizeBrandResult({name:'Name'}).name_checks).toEqual([]);
});
