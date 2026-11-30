const record=(value:unknown):value is Record<string,any>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const hex=(value:unknown)=>typeof value==='string'?value.match(/#[a-f\d]{8}\b|#[a-f\d]{6}\b|#[a-f\d]{4}\b|#[a-f\d]{3}\b/i)?.[0]:undefined;

/** Canonicalize saved model output without creating colors or verification claims. */
export function brandColors(value:unknown):{role:string;hex:string}[]{
 const entries=Array.isArray(value)?value.map((item,index)=>[String(index),item] as const):record(value)?Object.entries(value):[];
 return entries.flatMap(([key,item])=>{const color=hex(record(item)?item.hex??item.value:item);return color?[{role:record(item)&&typeof item.role==='string'?item.role:key,hex:color}]:[];});
}
export function brandNameChecks(value:unknown):Record<string,any>[]{
 if(Array.isArray(value))return value.filter(record);
 if(!record(value))return [];
 if(Array.isArray(value.name_checks))return brandNameChecks(value.name_checks);
 if(typeof value.source==='string')return [value];
 const checks:Record<string,any>[]=[];
 if(record(value.domain)&&typeof value.domain.name==='string')checks.push({...value.domain,source:'DNS',url:`https://${value.domain.name}`,status:value.domain.availability??'unconfirmed'});
 if(Array.isArray(value.registers))for(const entry of value.registers)if(record(entry))checks.push({...entry,source:entry.source??entry.name??'Rejestr'});
 if(typeof value.public_search==='string')checks.push({source:'Publiczne wyniki wyszukiwania',status:value.public_search});
 if(typeof value.legal_availability==='string')checks.push({source:'Dostępność prawna nazwy',status:value.legal_availability});
 return checks.map(check=>({...check,...(value.checked_at?{checked_at:value.checked_at}:{})}));
}
export function normalizeBrandResult<T extends Record<string,any>>(result:T){return {...result,colors:brandColors(result.colors),name_checks:brandNameChecks(result.name_checks)};}
export function brandTypography(value:unknown){
 if(typeof value==='string')return value;
 if(!record(value))return null;
 const fonts=[value.headings??value.heading,value.body].flatMap(font=>typeof font==='string'?[font]:record(font)&&typeof font.family==='string'?[font.family]:[]);
 return [...new Set(fonts)].join(' · ')||null;
}
