import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
export function publicAddress(address:string) {
  const ip=address.toLowerCase().replace(/^::ffff:/,'');
  if(isIP(ip)===4) {const [a,b]=ip.split('.').map(Number);return !(a===0||a===10||a===127||a>=224||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===100&&b>=64&&b<=127)||(a===198&&(b===18||b===19)));}
  return isIP(ip)===6 && !(/^(::|fc|fd|fe[89ab]|ff)/.test(ip));
}
export async function fetchPublic(raw:string,options:{maxBytes?:number;timeoutMs?:number;redirects?:number;urlGuard?:(url:string)=>boolean}={}):Promise<{url:string;bytes:Buffer;mimeType:string;status:number;headers:http.IncomingHttpHeaders}> {
  const url=new URL(raw);
  if(options.urlGuard&&!options.urlGuard(url.toString()))throw new Error('Adres źródła jest niedozwolony dla tej operacji.');
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password||(url.port&&!['80','443'].includes(url.port)))throw new Error('Adres źródła musi być publicznym HTTP(S).');
  const addresses=await lookup(url.hostname,{all:true});
  if(!addresses.length||addresses.some(a=>!publicAddress(a.address)))throw new Error('Adres źródła wskazuje sieć prywatną.');
  addresses.sort((a,b)=>a.family-b.family);
  const resolved=addresses[0];
  return await new Promise((resolve,reject)=>{
    const request=(url.protocol==='https:'?https:http).get(url,{timeout:options.timeoutMs??25000,headers:{'User-Agent':'Mozilla/5.0 (compatible; ProductResearch/1.0)','Accept':'text/html,application/json,image/*,video/*;q=0.8,*/*;q=0.5','Accept-Encoding':'identity'},lookup:(_hostname,options,cb)=>{if((options as any).all)(cb as any)(null,addresses);else cb(null,resolved.address,resolved.family);}},response=>{
      if([301,302,303,307,308].includes(response.statusCode??0)&&response.headers.location){response.resume();if((options.redirects??0)>=5){reject(new Error('Za dużo przekierowań.'));return;}fetchPublic(new URL(response.headers.location,url).toString(),{...options,redirects:(options.redirects??0)+1}).then(resolve,reject);return;}
      const max=options.maxBytes??8*1024*1024;
      if(Number(response.headers['content-length'])>max){response.destroy();reject(new Error('Zasób przekracza limit wielkości.'));return;}
      const chunks:Buffer[]=[];let count=0;
      response.on('data',(chunk:Buffer)=>{count+=chunk.length;if(count>max){response.destroy(new Error('Zasób przekracza limit wielkości.'));return;}chunks.push(chunk);});
      response.on('error',reject);response.on('end',()=>resolve({url:url.toString(),bytes:Buffer.concat(chunks),mimeType:String(response.headers['content-type']??'application/octet-stream').split(';')[0],status:response.statusCode??0,headers:response.headers}));
    });request.on('timeout',()=>request.destroy(new Error('Przekroczono czas pobierania źródła.')));request.on('error',reject);
  });
}
