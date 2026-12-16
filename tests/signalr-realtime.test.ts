import { describe, expect, test } from 'bun:test';
import { CPluginWebApiClient } from '../src/client';
import { MT4V2SignalRClient } from '../src/signalr';
import { MT5V2SignalRClient } from '../src/signalr.mt5';

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

// * A mock fetch that satisfies OIDC discovery + token endpoint so the shared
// *   provider can mint a token without touching the network.
function authMockFetch(): typeof fetch {
  return ((url: string) => {
    if (url.endsWith('/.well-known/openid-configuration'))
      return json({ token_endpoint: 'https://pre.auth.cplugin.net/connect/token' });
    if (url.endsWith('/connect/token')) return json({ access_token: 'tok-shared', expires_in: 3600 });
    return json({ data: null, error: null, meta: null });
  }) as unknown as typeof fetch;
}

describe('CPluginWebApiClient.realtime', () => {
  test('mt4() returns an MT4V2SignalRClient bound to the shared provider and base URL', async () => {
    const client = new CPluginWebApiClient({
      env: 'staging',
      clientId: 'cid',
      clientSecret: 'csec',
      fetch: authMockFetch(),
    });
    const tp = '3029d415-d0a6-4710-a9c1-8cb063ef872f';
    const rt = client.realtime.mt4(tp);
    expect(rt).toBeInstanceOf(MT4V2SignalRClient);
    // * Hub URL is derived from the SDK's apiBaseUrl + tradePlatform parameter.
    expect(rt.hubUrlForTest).toBe(`https://pre.mywebapi.com/hubs/mt4/v2?tradePlatform=${tp}`);
    // * The accessor shares the SDK's token provider — the same cached token is minted.
    expect(await rt.tokenForTest()).toBe('tok-shared');
  });

  test('mt4() requires a non-empty tradePlatform', () => {
    const client = new CPluginWebApiClient({ env: 'prod', clientId: 'c', clientSecret: 's' });
    expect(() => client.realtime.mt4('')).toThrow();
  });

  test('mt5() returns an MT5V2SignalRClient on the /hubs/mt5/v2 route', () => {
    const client = new CPluginWebApiClient({ env: 'staging', clientId: 'c', clientSecret: 's', fetch: authMockFetch() });
    const tp = '57e1d286-2780-41a3-9bb2-aa69191cad56';
    const rt = client.realtime.mt5(tp);
    expect(rt).toBeInstanceOf(MT5V2SignalRClient);
    // * Hub URL is derived from the SDK's apiBaseUrl + tradePlatform parameter.
    expect(rt.hubUrlForTest).toBe(`https://pre.mywebapi.com/hubs/mt5/v2?tradePlatform=${tp}`);
  });

  test('mt5() requires a non-empty tradePlatform', () => {
    const client = new CPluginWebApiClient({ env: 'prod', clientId: 'c', clientSecret: 's' });
    expect(() => client.realtime.mt5('')).toThrow();
  });
});

// * The realtime accessor must inherit the client-wide insecure-loopback policy: a REST client that
// *   was allowed to talk to a loopback endpoint over plain HTTP must build its hub clients with the
// *   same allowance, and strict HTTPS stays the default. An explicit per-client value wins either way.
describe('CPluginWebApiClient.realtime — insecure loopback policy', () => {
  const loopback = {
    env: 'custom' as const,
    apiBaseUrl: 'http://127.0.0.1:5002',
    authority: 'http://127.0.0.1:5001',
    clientId: 'c',
    clientSecret: 's',
  };

  test('default: strict HTTPS — a plain-HTTP loopback client is refused at construction', () => {
    expect(() => new CPluginWebApiClient(loopback)).toThrow(/HTTPS/i);
    expect(() => new CPluginWebApiClient({ ...loopback, allowInsecureLoopback: false })).toThrow(/HTTPS/i);
  });

  test('default: the realtime hub URL of an HTTPS client is HTTPS', () => {
    const client = new CPluginWebApiClient({
      env: 'custom', apiBaseUrl: 'https://api.example.test', authority: 'https://identity.example.test',
      clientId: 'c', clientSecret: 's',
    });
    expect(client.realtime.mt4('tp').hubUrlForTest).toBe('https://api.example.test/hubs/mt4/v2?tradePlatform=tp');
    expect(client.realtime.mt5('tp').hubUrlForTest).toBe('https://api.example.test/hubs/mt5/v2?tradePlatform=tp');
  });

  test('allowInsecureLoopback: true reaches both hubs without extra options', () => {
    const client = new CPluginWebApiClient({ ...loopback, allowInsecureLoopback: true });
    expect(client.realtime.mt4('tp').hubUrlForTest).toBe('http://127.0.0.1:5002/hubs/mt4/v2?tradePlatform=tp');
    expect(client.realtime.mt5('tp').hubUrlForTest).toBe('http://127.0.0.1:5002/hubs/mt5/v2?tradePlatform=tp');
  });

  test('an explicit false override keeps the hub client on strict HTTPS', () => {
    const client = new CPluginWebApiClient({ ...loopback, allowInsecureLoopback: true });
    expect(client.realtime.mt4('tp').hubUrlForTest).toContain('http://127.0.0.1:5002/');
    expect(() => client.realtime.mt4('tp', { allowInsecureLoopback: false })).toThrow(/HTTPS/i);
    expect(() => client.realtime.mt5('tp', { allowInsecureLoopback: false })).toThrow(/HTTPS/i);
    expect(client.realtime.mt5('tp', { allowInsecureLoopback: true }).hubUrlForTest)
      .toBe('http://127.0.0.1:5002/hubs/mt5/v2?tradePlatform=tp');
  });

  test('the flag never permits a non-loopback plain-HTTP host', () => {
    expect(() => new CPluginWebApiClient({
      env: 'custom', apiBaseUrl: 'http://api.example.test', authority: 'https://identity.example.test',
      clientId: 'c', clientSecret: 's', allowInsecureLoopback: true,
    })).toThrow(/HTTPS|loopback/i);
  });
});
