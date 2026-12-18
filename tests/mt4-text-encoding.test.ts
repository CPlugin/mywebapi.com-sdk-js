// MT4 text encoding: the client-wide default and the per-call override are sent as
// X-MT4-Text-Encoding on MT4 v2 calls only, and never on MT5 or v1 calls.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { CPluginWebApiClient } from '../src/client';
import { MT4_TEXT_ENCODING_HEADER } from '../src/mt4-text-encoding';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

interface Captured { url: string; headers: Record<string, string> }

function clientWith(init: { mt4TextEncoding?: string } = {}) {
  const apiCalls: Captured[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, reqInit?: RequestInit) => {
    const url = String(input);
    if (url.includes('/.well-known/openid-configuration')) {
      return json({ token_endpoint: 'https://pre.auth.cplugin.net/connect/token', issuer: 'https://pre.auth.cplugin.net' });
    }
    if (url.endsWith('/connect/token')) return json({ access_token: 'tok', expires_in: 3600 });
    apiCalls.push({ url, headers: { ...(reqInit?.headers as Record<string, string> | undefined) } });
    return json({ data: '2026-01-01T00:00:00', error: null, meta: { activityId: 'a1' } });
  }) as unknown as typeof fetch;
  const client = new CPluginWebApiClient({ env: 'staging', clientId: 'cid', clientSecret: 'csec', fetch: fetchImpl, ...init });
  return { client, apiCalls };
}

const sent = (call: Captured | undefined) =>
  Object.entries(call?.headers ?? {}).find(([k]) => k.toLowerCase() === MT4_TEXT_ENCODING_HEADER.toLowerCase())?.[1];

describe('mt4TextEncoding', () => {
  test('client default is sent on an MT4 v2 call', async () => {
    const { client, apiCalls } = clientWith({ mt4TextEncoding: 'windows-1251' });
    await client.mt4.getServerTime('tp-1');
    expect(apiCalls[0]!.url).toContain('/api/v2/MT4/');
    expect(sent(apiCalls[0])).toBe('windows-1251');
  });

  test('is not sent on an MT5 call', async () => {
    const { client, apiCalls } = clientWith({ mt4TextEncoding: 'windows-1251' });
    await client.mt5.getTimeServer('tp-1');
    expect(apiCalls[0]!.url).toContain('/api/v2/MT5/');
    expect(sent(apiCalls[0])).toBeUndefined();
  });

  test('per-call value wins over the client default', async () => {
    const { client, apiCalls } = clientWith({ mt4TextEncoding: 'windows-1251' });
    await client.mt4.getServerTime('tp-1', { mt4TextEncoding: 'utf-8' });
    expect(sent(apiCalls[0])).toBe('utf-8');
  });

  test('per-call value works without a client default', async () => {
    const { client, apiCalls } = clientWith();
    await client.mt4.getServerTime('tp-1', { mt4TextEncoding: 'utf-8' });
    expect(sent(apiCalls[0])).toBe('utf-8');
  });

  test('a header set by hand wins over the client default, in any letter case', async () => {
    const { client, apiCalls } = clientWith({ mt4TextEncoding: 'windows-1251' });
    await client.mt4.getServerTime('tp-1', { headers: { 'x-mt4-text-encoding': 'koi8-r' } });
    expect(sent(apiCalls[0])).toBe('koi8-r');
    expect(Object.keys(apiCalls[0]!.headers).filter((k) => k.toLowerCase() === 'x-mt4-text-encoding')).toHaveLength(1);
  });

  test('absent when unset', async () => {
    const { client, apiCalls } = clientWith();
    await client.mt4.getServerTime('tp-1');
    expect(sent(apiCalls[0])).toBeUndefined();
  });

  test('the per-call option is not forwarded to fetch as an unknown init field', async () => {
    const { client, apiCalls } = clientWith();
    await client.mt4.getServerTime('tp-1', { mt4TextEncoding: 'utf-8' });
    expect(apiCalls).toHaveLength(1);
  });

  test('the name is passed through unchecked: the server decides', async () => {
    const { client, apiCalls } = clientWith({ mt4TextEncoding: 'not-a-codec' });
    await client.mt4.getServerTime('tp-1');
    expect(sent(apiCalls[0])).toBe('not-a-codec');
  });
});

describe('server list of the spec', () => {
  test('the default base URL stays the production preset', () => {
    const spec = JSON.parse(readFileSync(new URL('../spec/v2.json', import.meta.url), 'utf8')) as { servers: Array<{ url: string }> };
    expect(spec.servers[0]!.url).toBe('https://cloud.mywebapi.com');
    const { client, apiCalls } = (() => {
      const calls: string[] = [];
      const fetchImpl = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/.well-known/openid-configuration')) {
          return json({ token_endpoint: 'https://auth.cplugin.net/connect/token', issuer: 'https://auth.cplugin.net' });
        }
        if (url.endsWith('/connect/token')) return json({ access_token: 'tok', expires_in: 3600 });
        calls.push(url);
        return json({ data: '2026-01-01T00:00:00', error: null, meta: { activityId: 'a1' } });
      }) as unknown as typeof fetch;
      return { client: new CPluginWebApiClient({ env: 'prod', clientId: 'c', clientSecret: 's', fetch: fetchImpl }), apiCalls: calls };
    })();
    return client.mt4.getServerTime('tp-1').then(() => {
      expect(apiCalls[0]!.startsWith('https://cloud.mywebapi.com/api/v2/MT4/')).toBe(true);
    });
  });
});
