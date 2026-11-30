// Dodawany tylko do podglądu otwartego przez panel, nigdy do zapisanej paczki ani zwykłego sklepu klienta.
export function withStoreStudio(html:Buffer,req:Request){
 const channel=new URL(req.url).searchParams.get('__studio');
 if(!channel||!/^[a-f0-9-]{36}$/.test(channel))return Buffer.from(html);
 const origin=new URL(process.env.APP_ORIGIN||'http://localhost:8080').origin;
 const script=`(()=>{const channel=${JSON.stringify(channel)},origin=${JSON.stringify(origin)};if(parent===window)return;let active=false,last=null;
 const mark=document.createElement('div');mark.style.cssText='position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #7962ce;background:#7962ce18;display:none;box-sizing:border-box';document.body.append(mark);
 const send=(type,data={})=>parent.postMessage({type,channel,...data},origin);
 const selector=e=>{let parts=[];for(let n=e;n&&n!==document.documentElement&&parts.length<8;n=n.parentElement){if(n.id){parts.unshift('#'+CSS.escape(n.id));break;}let s=n.localName;if(n.parentElement){const all=[...n.parentElement.children].filter(x=>x.localName===n.localName);if(all.length>1)s+=':nth-of-type('+(all.indexOf(n)+1)+')';}parts.unshift(s);}return parts.join(' > ').slice(0,1500)};
 const show=e=>{if(!e||e===mark)return;last=e;const r=e.getBoundingClientRect();Object.assign(mark.style,{display:'block',left:r.x+'px',top:r.y+'px',width:r.width+'px',height:r.height+'px'})};
 addEventListener('message',e=>{if(e.source!==parent||e.origin!==origin||e.data?.channel!==channel||e.data.type!=='store-studio-mode')return;active=e.data.enabled===true;mark.style.display='none';document.documentElement.style.cursor=active?'crosshair':''});
 addEventListener('pointermove',e=>{if(active)show(e.target)},true);
 addEventListener('click',e=>{if(!active||!(e.target instanceof Element))return;e.preventDefault();e.stopImmediatePropagation();const el=e.target,r=el.getBoundingClientRect();show(el);active=false;document.documentElement.style.cursor='';send('store-studio-target',{target:{selector:selector(el),tag:el.localName,text:(el.innerText||el.getAttribute('aria-label')||el.getAttribute('alt')||'').slice(0,1200),viewport:{width:innerWidth,height:innerHeight},scroll:{x:scrollX,y:scrollY},rect:{x:r.x,y:r.y,width:r.width,height:r.height},point:{x:e.clientX,y:e.clientY}}})},true);
 addEventListener('keydown',e=>{if(e.key==='Escape'){active=false;mark.style.display='none';document.documentElement.style.cursor='';send('store-studio-cancel')}});
 addEventListener('scroll',()=>{if(last&&mark.style.display!=='none')show(last)},{passive:true});send('store-studio-ready');})();`;
 const tag='<script data-store-studio>'+script+'</script>',text=html.toString('utf8'),at=text.search(/<\/body>/i);
 return Buffer.from(at<0?text+tag:text.slice(0,at)+tag+text.slice(at));
}
