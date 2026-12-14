// Query parameters the document marks required.
//
// The server refuses a call without them (ASP.NET model binding answers 400, or
// the action answers a Validation envelope), so the generated method must not
// accept a call that omits them. The compile-time assertions below are checked
// by `bun run typecheck`; the runtime test proves the values reach the URL.

import { describe, expect, test } from 'bun:test';
import { CPluginWebApiClient } from '../src/client';

const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

// ---------------------------------------------------------------------------
// Compile-time contract
// ---------------------------------------------------------------------------

// * Never called: `tsc` checks the body, the test only keeps it referenced.
function acceptsDocumentedCalls(client: CPluginWebApiClient): void {
  // @ts-expect-error — section and key are required
  void client.mt5.getSettingGet('tp-1');
  // @ts-expect-error — from and to are required
  void client.mt5.getLoggerServerRequest('tp-1');
  // @ts-expect-error — symbol is required
  void client.mt4.getSymbolInfoGet('tp-1');
  // @ts-expect-error — address is required
  void client.mt5.getGeoResolve('tp-1');

  // * The same calls with the values the document requires compile.
  void client.mt5.getSettingGet('tp-1', { section: 'news', key: 'index.ini' });
  void client.mt5.getLoggerServerRequest('tp-1', { from: 0, to: 1_700_000_000 });
  void client.mt4.getSymbolInfoGet('tp-1', { symbol: 'EURUSD' });
  void client.mt5.getGeoResolve('tp-1', { address: '203.0.113.7' });
}

describe('required query parameters', () => {
  test('are part of the method signature', () => {
    expect(typeof acceptsDocumentedCalls).toBe('function');
  });

  test('are sent in the request URL', async () => {
    const urls: string[] = [];
    const fetchMock = (async (input: RequestInfo | URL) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : (input as Request).url;

      if (url.includes('/.well-known/openid-configuration')) {
        return json({ token_endpoint: 'https://pre.auth.cplugin.net/connect/token', issuer: 'https://pre.auth.cplugin.net' });
      }
      if (url.endsWith('/connect/token')) return json({ access_token: 'tok', expires_in: 3600 });
      urls.push(url);
      return json({ data: {}, error: null, meta: null });
    }) as unknown as typeof fetch;

    const client = new CPluginWebApiClient({
      env: 'staging',
      clientId: 'cid',
      clientSecret: 'csec',
      fetch: fetchMock,
    });

    await client.mt5.getSettingGet('tp-1', { section: 'news', key: 'index.ini' });
    await client.mt5.getLoggerServerRequest('tp-1', { from: 10, to: 20 });

    expect(urls[0]).toContain('/SettingGet?');
    expect(urls[0]).toContain('section=news');
    expect(urls[0]).toContain('key=index.ini');
    expect(urls[1]).toContain('/LoggerServerRequest?');
    expect(urls[1]).toContain('from=10');
    expect(urls[1]).toContain('to=20');
  });
});
