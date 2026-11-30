import {expect,it} from 'vitest';
import {competitorPageText} from './store-competitor';

it('keeps the product page information in order and drops reviews, navigation and gallery chrome',()=>{
 const html=`<html><body><header><nav>Shop All</nav></header><main>
  <button>Open media 1 in modal</button><h1>Clearloop Glove</h1>
  <p>Lifts embedded hair<br>from couches and car seats.</p>
  <ul><li>Reusable &amp; washable</li><li>Reusable &amp; washable</li></ul>
  <div class="jdgm-widget"><p>Best glove ever! — Anna</p></div>
  <details><summary>Will it work on embedded hair?</summary><p>Yes, on short coarse fur.</p></details>
  <script>var x=1</script></main><footer>Contact us</footer></body></html>`;
 expect(competitorPageText(html).split('\n')).toEqual(['Clearloop Glove','Lifts embedded hair','from couches and car seats.','Reusable & washable','Will it work on embedded hair?','Yes, on short coarse fur.']);
});

it('caps very long pages so the builder context stays bounded',()=>{
 const html='<main>'+Array.from({length:4000},(_,i)=>`<p>Paragraph ${i} about the product.</p>`).join('')+'</main>';
 expect(competitorPageText(html).length).toBeLessThanOrEqual(24000);
});

it('passes only name, logo and palette of the brand to the store builder',async()=>{
 const {storeBrand}=await import('./store-runtime');
 const brand={name:'Merila',colors:[{hex:'#F7F3EC'}],palette:{bg:'#F7F3EC'},logo_asset_id:'a',logo_mark_asset_id:'b',slogan:'Ciepło zostaje. Dom odpoczywa.',tagline:'Ciepło zostaje.',tone:'spokojny',avoid:['obietnic skuteczności'],values:['Bliskość']};
 const trimmed=storeBrand(brand);
 expect(trimmed).toMatchObject({name:'Merila',logo_asset_id:'a',logo_mark_asset_id:'b'});
 for(const key of ['slogan','tagline','tone','avoid','values'])expect(trimmed).not.toHaveProperty(key);
});
