import { describe, expect, it } from 'vitest';
import { previewLoginRedirect, previewReturnPath } from './preview-access';

const asset = '/api/assets/d1000005-0000-4000-8000-000000000005';
describe('opening saved previews without a session', () => {
  it('sends browser navigation to login with the original asset destination', () => {
    const response = previewLoginRedirect(new Request('https://ai.example.test' + asset, {
      headers: { 'sec-fetch-dest': 'document', accept: 'text/html' },
    }));
    expect(response?.status).toBe(303);
    const login = new URL(response!.headers.get('location')!, 'https://ai.example.test');
    expect(login.pathname).toBe('/');
    expect(previewReturnPath(login.searchParams.get('returnTo'))).toBe(asset);
    expect(response?.headers.get('cache-control')).toBe('no-store');
  });
  it('preserves API, embedded image and iframe requests as unauthorized API responses', () => {
    for (const headers of [{accept:'application/json'}, {'sec-fetch-dest':'image',accept:'text/html'}, {'sec-fetch-dest':'iframe',accept:'text/html'}]) {
      expect(previewLoginRedirect(new Request('https://ai.example.test' + asset, {headers}))).toBeNull();
    }
    expect(previewLoginRedirect(new Request('https://ai.example.test/api/products', {headers:{accept:'text/html'}}))).toBeNull();
    expect(previewLoginRedirect(new Request('https://ai.example.test' + asset, {method:'POST',headers:{accept:'text/html'}}))).toBeNull();
  });
  it('recognizes ordinary Safari HTML navigation without fetch metadata', () => {
    expect(previewLoginRedirect(new Request('https://ai.example.test' + asset,{headers:{accept:'text/html,application/xhtml+xml'}}))?.status).toBe(303);
  });
  it('never redirects after login to external URLs or arbitrary app operations', () => {
    for (const value of [null,'https://evil.test','//evil.test','/api/logout','/api/assets/../logout','/api/assets/id?next=evil','/api/assets/id#x','/api/assets/id\\evil','/api/assets/id\n']) expect(previewReturnPath(value)).toBeNull();
  });
});
