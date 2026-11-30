import {expect,it} from 'vitest';
import {CONSENT_TEXT,storePixelTag,withMetaPixelCsp,withStorePixel,type StorePixel} from './store-pixel';
import {STORE_LABELS} from '../shared/markets';
import {checkoutTrace} from './store-runtime';
import {purchaseEvent} from './commerce-meta';
const pixel:StorePixel={pixelId:'1000000000000001',productId:'5f0c3a52-8d5e-4a8c-9a59-3f1a2b3c4d5e',language:'pl',page:'product',purchase:null};
const config=(html:string)=>JSON.parse(/\}\)\((\{[\s\S]*?\})\);<\/script>/.exec(html)![1]);

it('baner zgody ma komplet napisów w każdym języku sklepów (te same języki co blok ceny)',()=>{
 expect(Object.keys(CONSENT_TEXT).sort()).toEqual(Object.keys(STORE_LABELS).sort());
 const keys=Object.keys(CONSENT_TEXT.pl).sort();
 for(const [lang,t] of Object.entries(CONSENT_TEXT)){
  expect(Object.keys(t).sort(),lang).toEqual(keys);
  for(const [k,v] of Object.entries(t))expect(v.trim().length,`${lang}.${k}`).toBeGreaterThan(1);
  expect(t.accept,lang).not.toBe(t.necessary);expect(t.policy,lang).toContain('_fbp');expect(t.policy,lang).toContain('fbclid');
 }
 expect(CONSENT_TEXT.pl).toMatchObject({accept:'Akceptuję',necessary:'Tylko niezbędne'});
});

it('skrypt piksela trafia za meta charset przed skrypty paczki, a dane nie mogą zamknąć znacznika <script>',()=>{
 const page='<!doctype html><html><head><meta charset="utf-8"><script src="app.js"></script></head><body></body></html>';
 const out=withStorePixel(Buffer.from(page),pixel).toString();
 expect(out.startsWith('<!doctype html><html><head><meta charset="utf-8"><script data-store-pixel>')).toBe(true);
 expect(out.endsWith('<script src="app.js"></script></head><body></body></html>')).toBe(true);
 // Bez meta charset przed skryptami: zaraz po <head>; bez <head> — po <html>.
 expect(withStorePixel(Buffer.from('<html><head><script></script><meta charset="utf-8"></head></html>'),pixel).toString()).toMatch(/^<html><head><script data-store-pixel>/);
 expect(withStorePixel(Buffer.from('<html lang="pl"><body>x</body></html>'),pixel).toString()).toMatch(/^<html lang="pl"><script data-store-pixel>/);
 const evil=storePixelTag({...pixel,purchase:{event_id:'zakup-x',value:1,currency:'</script><script>alert(1)</script>',quantity:1}});
 expect(evil.match(/<\/script>/g)).toHaveLength(1);
 expect(config(evil).purchase.currency).toBe('</script><script>alert(1)</script>');
 expect(config(storePixelTag({...pixel,language:'de'})).text.accept).toBe('Akzeptieren');
});

it('CSP strony z pikselem dopuszcza wyłącznie hosty Meta potrzebne pikselowi, bez duplikatów',()=>{
 const base="default-src 'self'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'";
 const csp=withMetaPixelCsp(base);
 expect(csp).toBe("default-src 'self'; script-src 'self' 'unsafe-inline' https://connect.facebook.net; img-src 'self' data: https://www.facebook.com; connect-src 'self' https://www.facebook.com https://connect.facebook.net; object-src 'none'");
 expect(withMetaPixelCsp(csp)).toBe(csp);
 expect(withMetaPixelCsp("default-src 'self'")).toBe("default-src 'self'; script-src 'self' https://connect.facebook.net; img-src 'self' https://www.facebook.com; connect-src 'self' https://www.facebook.com https://connect.facebook.net");
});

it('checkout zapisuje _fbp/_fbc z nagłówków piksela tylko w formacie Meta',()=>{
 const req=(h:Record<string,string>)=>new Request('https://shops.test/d/kolodemo.example/checkout',{method:'POST',headers:h});
 expect(checkoutTrace(req({'x-meta-fbp':'fb.1.1761645600000.1234567890','x-meta-fbc':'fb.1.1761645600000.IwAR2_ab-C'})))
  .toEqual({fbp:'fb.1.1761645600000.1234567890',fbc:'fb.1.1761645600000.IwAR2_ab-C'});
 expect(checkoutTrace(req({'x-meta-fbp':'fb.1.abc.1','x-meta-fbc':'<script>'}))).toEqual({});
});

it('CAPI: fbp/fbc obok IP i przeglądarki (user_data w exchange), fbc z fbclid ma czas złożenia zamówienia',()=>{
 const event=purchaseEvent({kontoMeta:'k',zamowienieId:'o1',kwotaGrosze:12999,waluta:'pln',czas:new Date('2026-10-28T12:00:00Z'),zlozone:new Date('2026-10-28T11:59:00Z'),
  metadane:{fbclid:'IwAR2_ab-C',fbp:'fb.1.1761645600000.1234567890',utm_campaign:'120211001',klient_ip:'83.1.2.3',klient_ua:'Safari/17'}});
 expect(event).toMatchObject({eventId:'zakup-o1',value:129.99,currency:'PLN',clientIpAddress:'83.1.2.3',clientUserAgent:'Safari/17',fbp:'fb.1.1761645600000.1234567890',fbc:`fb.1.${Date.parse('2026-10-28T11:59:00Z')}.IwAR2_ab-C`,customData:{utm_campaign:'120211001'}});
 expect(event.customData).not.toHaveProperty('fbp');expect(event.customData).not.toHaveProperty('fbc');
 expect(purchaseEvent({kontoMeta:'k',zamowienieId:'o2',kwotaGrosze:100,waluta:'pln',metadane:{}})).not.toHaveProperty('fbc');
});
