import {describe,it,expect,beforeEach} from 'vitest';
import {authRoute,authenticated,allowedOrigin} from './auth';
beforeEach(()=>{process.env.APP_PASSWORD='fixture-password';process.env.APP_SESSION_SECRET='test-session-secret';process.env.APP_ORIGIN='https://ai.example.test';});
describe('ochrona danych i operacji płatnych',()=>{
 it('nie wpuszcza bez sesji ani ze sfałszowanym cookie',()=>{
  expect(authenticated(new Request('https://ai.example.test/api/products'))).toBe(false);
  expect(authenticated(new Request('https://ai.example.test/api/products',{headers:{cookie:'dropshipping_ai_session=9999999999999.nonce.fake'}}))).toBe(false);
 });
 it('sesja jest podpisana, a zmiana sekretu ją unieważnia',async()=>{
  const res=await authRoute(new Request('https://ai.example.test/api/login',{method:'POST',body:JSON.stringify({password:'fixture-password'})}),'fixture');
  expect(res?.status).toBe(200);const cookie=res!.headers.get('set-cookie')!.split(';')[0];
  expect(res!.headers.get('set-cookie')).toContain('SameSite=Lax');
  expect(res!.headers.get('content-type')).toBe('application/json; charset=utf-8');
  const req=new Request('https://ai.example.test/api/products',{headers:{cookie}});
  expect(authenticated(req)).toBe(true);process.env.APP_SESSION_SECRET='rotated';expect(authenticated(req)).toBe(false);
 });
 it('blokuje obce źródło uruchomienia i nie działa bez konfiguracji',async()=>{
  expect(allowedOrigin(new Request('https://ai.example.test/api/run',{method:'POST',headers:{origin:'https://other.test'}}))).toBe(false);
  delete process.env.APP_PASSWORD;
  expect((await authRoute(new Request('https://ai.example.test/api/login',{method:'POST',body:'{}'}),'unconfigured'))?.status).toBe(503);
 });
});
