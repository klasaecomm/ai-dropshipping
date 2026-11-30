import {describe,expect,it} from 'vitest';
import {instagramBlockedMessage,instagramLoginOf} from './instagram-login';

// Stan logowania z wyniku agenta konkurencji: wylogowanie to jawna blokada, brak pola — nie wiadomo.
describe('instagram login z wyniku agenta',()=>{
 it('zalogowane konto aplikacji to brak blokady; inne konto to wrong_account',()=>{
  expect(instagramLoginOf({logged_in:true,username:'@Ig.Operator.01'})).toMatchObject({logged_in:true,username:'ig.operator.01',blocker:null});
  expect(instagramLoginOf({logged_in:true,username:'ktos.inny'})).toMatchObject({logged_in:false,blocker:'wrong_account'});
 });
 it('niezalogowany bez powodu to login_required; podany powód zostaje',()=>{
  expect(instagramLoginOf({logged_in:false})).toMatchObject({logged_in:false,blocker:'login_required'});
  expect(instagramLoginOf({logged_in:false,blocker:'checkpoint'})?.blocker).toBe('checkpoint');
 });
 it('brak pola albo śmieci — null, bez zgadywania',()=>{
  expect(instagramLoginOf(undefined)).toBeNull();
  expect(instagramLoginOf({logged_in:'tak'})).toBeNull();
  expect(instagramLoginOf({logged_in:true})).toBeNull();
  expect(instagramLoginOf({logged_in:true,username:'not a handle'})).toBeNull();
  expect(instagramLoginOf({logged_in:true,username:null,blocker:'checkpoint'})).toMatchObject({logged_in:false,blocker:'checkpoint'});
 });
 it('komunikat mówi, co zrobić, i nie udaje pobrania',()=>{
  const text=instagramBlockedMessage('login_required');
  expect(text).toContain('wymaga zalogowania');expect(text).toContain('@ig.operator.01');expect(text).toContain('Szukaj ponownie');
 });
});
