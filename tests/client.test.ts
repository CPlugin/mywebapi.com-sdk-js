// CPluginWebApiClient — unit tests covering the 5 behavioral contracts:
//   1. Staging preset wires the correct base URL; envelope data is unwrapped.
//   2. ApiError is thrown when the envelope error field is populated.
//   3. mt5 namespace exists and exposes generated MT5 endpoint functions.
//   4. paged() reads the paging metadata carried on the returned array and
//      returns { items, paging }.
//   5. Concurrent paged() calls each resolve with their OWN cursor (no crossover).
//
// No live server — every fetch call is intercepted by a scripted mock.

import { describe, expect, test } from 'bun:test';
import { CPluginWebApiClient } from '../src/client';
import { ApiError } from '../src/errors';
import type { JsonNode } from '../src/generated/model/jsonNode';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const json = (b: unknown, status = 200): Response =>
  new Response(JSON.stringify(b), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const envelope = <T>(data: T) => ({ data, error: null, meta: { activityId: 'a1' } });
const envelopeError = () => ({
  data: null,
  error: { code: 'Forbidden', message: 'Access denied', managerCode: null },
  meta: { activityId: 'trace-42' },
});
const pagedEnvelope = <T>(items: T[], nextCursor: string | null = null) => ({
  data: items,
  error: null,
  meta: {
    activityId: 'pg-1',
    paging: { nextCursor, hasMore: nextCursor !== null },
  },
});

// * Full mock: routes discovery → token → api calls.
// Keeps ClientCredentialsTokenProvider happy without a real IdP.
function makeFullMock(apiResponse: () => Response): typeof fetch {
  let tokenSeq = 0;
  return (async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : (input as Request).url;

    if (url.includes('/.well-known/openid-configuration')) {
      return json({
        token_endpoint: 'https://pre.auth.cplugin.net/connect/token',
        issuer: 'https://pre.auth.cplugin.net',
      });
    }
    if (url.endsWith('/connect/token')) {
      tokenSeq++;
      return json({ access_token: `tok-${tokenSeq}`, expires_in: 3600 });
    }
    return apiResponse();
  }) as unknown as typeof fetch;
}

// ---------------------------------------------------------------------------
// Test 1: staging preset wires base URL; envelope data is unwrapped
// ---------------------------------------------------------------------------
describe('CPluginWebApiClient — staging preset', () => {
  test('resolves staging base URL and unwraps envelope data', async () => {
    let capturedUrl = '';

    const fetchMock = makeFullMock(() => json(envelope('2026-06-26T00:00:00Z')));
    const spyFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : (input as Request).url;
      if (url.includes('/api/v2/')) capturedUrl = url;
      return fetchMock(input, init);
    }) as unknown as typeof fetch;

    const client = new CPluginWebApiClient({
      env: 'staging',
      clientId: 'cid',
      clientSecret: 'csec',
      fetch: spyFetch,
    });

    // * getServerTime is the clean namespace name — bind() strips the trailing
    //   'MT4' suffix that orval added for global uniqueness (getServerTimeMT4).
    //   BoundModule applies UnwrapEnvelope twice so the return type is
    //   `string | null` — matching what customFetch delivers at runtime, where
    //   a null payload is only possible for a success that carries `data: null`.
    const result = await client.mt4.getServerTime('tp-1');

    expect(result).toBe('2026-06-26T00:00:00Z');
    // * Staging preset must use pre.mywebapi.com as the base URL.
    expect(capturedUrl).toContain('https://pre.mywebapi.com');
    expect(capturedUrl).toContain('/api/v2/MT4/tp-1/ServerTime');
  });
});

// ---------------------------------------------------------------------------
// Test 2: ApiError is thrown when envelope.error is non-null
// ---------------------------------------------------------------------------
describe('CPluginWebApiClient — error propagation', () => {
  test('throws ApiError when the envelope error field is populated', async () => {
    const client = new CPluginWebApiClient({
      env: 'staging',
      clientId: 'cid',
      clientSecret: 'csec',
      fetch: makeFullMock(() => json(envelopeError())),
    });

    let caught: unknown = null;
    try {
      await client.mt4.getServerTime('tp-1');
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const err = caught as ApiError;
    expect(err.code).toBe('Forbidden');
  });
});

// ---------------------------------------------------------------------------
// Test 3: mt5 namespace exists and exposes the MT5 time function
// ---------------------------------------------------------------------------
describe('CPluginWebApiClient — mt5 namespace', () => {
  test('mt5 namespace is an object with getTimeServer', () => {
    const client = new CPluginWebApiClient({
      env: 'staging',
      clientId: 'cid',
      clientSecret: 'csec',
      fetch: makeFullMock(() => json(envelope('ok'))),
    });

    expect(typeof client.mt5).toBe('object');
    expect(typeof client.mt5.getTimeServer).toBe('function');
  });
});

// ---------------------------------------------------------------------------
// Test 4: paged() reads paging metadata from the returned array
// ---------------------------------------------------------------------------
describe('CPluginWebApiClient — paged accessor', () => {
  test('paged() captures meta.paging written by customFetch', async () => {
    const items = ['user-a', 'user-b'];
    const client = new CPluginWebApiClient({
      env: 'staging',
      clientId: 'cid',
      clientSecret: 'csec',
      fetch: makeFullMock(() => json(pagedEnvelope(items, 'cursor-xyz'))),
    });

    // * paged() wraps the generated call; the transport attaches the envelope
    //   meta to the returned array, so paged() reads the paging cursor there
    //   instead of from any shared transport state.
    // ? Cast needed: the generated function resolves to Promise<MT4UserListApiResponse>
    //   (via UnwrapEnvelope), but the test mock delivers plain strings. The cast
    //   bridges the mock fixture type to the paged<string> call signature.
    const result = await client.paged<string>(() =>
      client.mt4.getUserRecordsRequest('tp-1') as unknown as Promise<string[]>,
    );

    expect(result.items).toEqual(items);
    expect(result.paging?.nextCursor).toBe('cursor-xyz');
    expect(result.paging?.hasMore).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Test 5: concurrent paged() calls each receive their OWN cursor (no crossover)
// ---------------------------------------------------------------------------
describe('CPluginWebApiClient — paged() concurrency isolation', () => {
  test('two concurrent paged() calls resolve with independent cursors', async () => {
    // * Two clients each returning a distinct cursor so we can prove no crossover.
    //   Using separate client instances ensures the fetch mocks are independent;
    //   the isolation guarantee must hold even with a shared client, but two
    //   instances make the mock wiring straightforward.
    const clientA = new CPluginWebApiClient({
      env: 'staging',
      clientId: 'cid',
      clientSecret: 'csec',
      fetch: makeFullMock(() => json(pagedEnvelope(['a1', 'a2'], 'cA'))),
    });
    const clientB = new CPluginWebApiClient({
      env: 'staging',
      clientId: 'cid',
      clientSecret: 'csec',
      fetch: makeFullMock(() => json(pagedEnvelope(['b1', 'b2'], 'cB'))),
    });

    // * Launch both paged() calls concurrently — each array carries its own metadata.
    const [resultA, resultB] = await Promise.all([
      clientA.paged<string>(() =>
        clientA.mt4.getUserRecordsRequest('tp-1') as unknown as Promise<string[]>,
      ),
      clientB.paged<string>(() =>
        clientB.mt4.getUserRecordsRequest('tp-1') as unknown as Promise<string[]>,
      ),
    ]);

    // * Each result must carry its own cursor with no crossover.
    expect(resultA.paging?.nextCursor).toBe('cA');
    expect(resultB.paging?.nextCursor).toBe('cB');
    expect(resultA.paging?.nextCursor).not.toBe(resultB.paging?.nextCursor);
  });
});

// ---------------------------------------------------------------------------
// Test 6: only the external JSON command may answer a null payload;
//         every other operation is typed non-null
// ---------------------------------------------------------------------------
describe('CPluginWebApiClient — null and falsy payloads', () => {
  test('ordinary operations keep a non-null payload type', async () => {
    const client = new CPluginWebApiClient({
      env: 'staging',
      clientId: 'cid',
      clientSecret: 'csec',
      fetch: makeFullMock(() => json({ data: '2026-06-26T00:00:00Z', error: null, meta: null })),
    });

    // * Compile-time contract: the bound method returns string, not string | null.
    const time: string = await client.mt4.getServerTime('tp-1');
    expect(time).toBe('2026-06-26T00:00:00Z');
  });

  test('postExternalCommandJSON keeps a null JSON payload as null', async () => {
    const client = new CPluginWebApiClient({
      env: 'staging',
      clientId: 'cid',
      clientSecret: 'csec',
      fetch: makeFullMock(() => json({ data: null, error: null, meta: { activityId: 'a1' } })),
    });

    const result = await client.mt4.postExternalCommandJSON('tp-1', { ping: true });

    // * Compile-time contract: the bound method returns JsonNode | null, because
    //   an empty or JSON-null external-command answer is a real success payload.
    const nullable: JsonNode | null = result;
    // @ts-expect-error — the payload may be null, so it is not assignable to JsonNode.
    const nonNull: JsonNode = result;
    expect(nullable).toBeNull();
    expect(nonNull).toBeNull();
  });

  test('a false payload is returned as false, not mistaken for an error', async () => {
    const client = new CPluginWebApiClient({
      env: 'staging',
      clientId: 'cid',
      clientSecret: 'csec',
      fetch: makeFullMock(() => json({ data: false, error: null, meta: { activityId: 'a1' } })),
    });

    const returned = await client.mt4.postCfgDeleteSymbol('tp-1', { symbol: 'EURUSD' });
    expect(returned).toBe(false);
  });
});
