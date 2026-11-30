import {describe,it,expect} from 'vitest';
import {screenshotAccount} from './instagram-screenshot';
const screens=[{asset_id:'our-screen'}];
const account={handle:'brand.example',profile_url:'https://www.instagram.com/brand.example/',screenshot_asset_id:'our-screen',confidence:'high',visible_on_screenshot:true,verified_product:true};
describe('konto autora ze screena produktu',()=>{
 it('przyjmuje dokładne konto potwierdzone na własnym screenie i zgodny produkt',()=>{
  expect(screenshotAccount(account,screens)).toMatchObject({handle:'brand.example',source:'screenshot'});
 });
 it('nie zgaduje konta, nie bierze obcego screena ani domeny podszywającej się pod Instagram',()=>{
  for(const patch of [{confidence:'low'},{visible_on_screenshot:false},{verified_product:false},{screenshot_asset_id:'foreign'},{profile_url:'https://instagram.com.evil.test/brand.example/'},{profile_url:'https://www.instagram.com/someone-else/'},{handle:'../../secret'},{handle:'reels'}])expect(screenshotAccount({...account,...patch},screens)).toBeNull();
  expect(screenshotAccount(null,screens)).toBeNull();
 });
 it('nieczytelny podpis może doprecyzować tylko dokładny link do profilu podany przez operatorkę',()=>{
  const linked={...account,visible_on_screenshot:false,source:'operator_link'};
  expect(screenshotAccount(linked,screens,[account.profile_url])).toMatchObject({source:'operator_link'});
  expect(screenshotAccount(linked,screens,['https://www.instagram.com/other/'])).toBeNull();
  expect(screenshotAccount(linked,screens)).toBeNull();
 });
});
