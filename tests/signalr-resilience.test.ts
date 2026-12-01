// Reconnect, subscription replay, stream continuation and MT5 record events of the hub clients.
// `@microsoft/signalr` is replaced by the stub in ./fake-signalr — no socket is opened.

import { describe, expect, test } from 'bun:test';
import type { TokenProvider } from '../src/auth';
import { MT4V2SignalRClient } from '../src/signalr';
import { MT5V2SignalRClient } from '../src/signalr.mt5';
import { fake, until } from './fake-signalr';

const base = {
  baseUrl: 'http://localhost:5002',
  allowInsecureLoopback: true,
  tradePlatform: '11111111-2222-3333-4444-555555555555',
  token: 'eyJ.fake.token',
};

const mt4 = (extra: Record<string, unknown> = {}) =>
  new MT4V2SignalRClient({ ...base, reconnect: [0, 1], ...extra });
const mt5 = (extra: Record<string, unknown> = {}) =>
  new MT5V2SignalRClient({ ...base, reconnect: [0, 1], ...extra });

const conn = () => fake.conn!;
const connected = () => conn().state === 'Connected';

describe('reconnect', () => {
  test('a lost connection is restarted; reconnecting then reconnected fire, closed does not', async () => {
    const c = mt4();
    const seen: string[] = [];
    c.onReconnecting((e) => seen.push(`reconnecting:${e?.message}`));
    c.onReconnected(() => seen.push('reconnected'));
    c.onClosed(() => seen.push('closed'));
    await c.start();
    const first = conn();

    first.drop(new Error('boom'));
    await until(() => seen.includes('reconnected'));

    expect(seen).toEqual(['reconnecting:boom', 'reconnected']);
    // * The same HubConnection is restarted, so its handlers stay attached.
    expect(conn()).toBe(first);
    expect(first.startCalls).toBe(2);
    expect(connected()).toBe(true);
  });

  test('keeps retrying past the end of the delay list until the server answers', async () => {
    const c = mt4({ reconnect: [0, 1, 1] });
    let reconnected = false;
    c.onReconnected(() => { reconnected = true; });
    await c.start();
    conn().failStarts = 6;

    conn().drop();
    await until(() => reconnected);

    // * initial start + 6 refused attempts + 1 successful attempt: more attempts than the list has entries
    expect(conn().startCalls).toBe(8);
  });

  test('every attempt asks the token provider again', async () => {
    let calls = 0;
    const tokenProvider: TokenProvider = { getToken: async () => `tok-${++calls}` };
    const c = new MT4V2SignalRClient({
      baseUrl: base.baseUrl, allowInsecureLoopback: true, tradePlatform: base.tradePlatform, tokenProvider,
    });
    await c.start();
    const factory = fake.builder!.accessTokenFactory!;
    expect(await factory()).toBe('tok-1');
    expect(await factory()).toBe('tok-2');
  });

  test('reconnect: false does not restart; closed fires with the error', async () => {
    const c = mt4({ reconnect: false });
    const closed: Array<Error | undefined> = [];
    c.onClosed((e) => closed.push(e));
    await c.start();
    const boom = new Error('boom');

    conn().drop(boom);
    await new Promise((r) => setTimeout(r, 10));

    expect(conn().startCalls).toBe(1);
    expect(closed).toEqual([boom]);
  });

  test('stop() during an outage ends the loop, raises closed once and starts nothing more', async () => {
    const c = mt4({ reconnect: [5, 5] });
    const seen: string[] = [];
    c.onReconnecting(() => seen.push('reconnecting'));
    c.onReconnected(() => seen.push('reconnected'));
    c.onClosed(() => seen.push('closed'));
    await c.start();
    const first = conn();
    first.failStarts = 1000;

    first.drop();
    await until(() => first.startCalls >= 2);
    await c.stop();
    const starts = first.startCalls;
    await new Promise((r) => setTimeout(r, 30));

    expect(first.startCalls).toBe(starts);
    expect(seen).toEqual(['reconnecting', 'closed']);
  });

  test('stop() raises closed once', async () => {
    const c = mt4();
    let closed = 0;
    c.onClosed(() => closed++);
    await c.start();
    await c.stop();
    expect(closed).toBe(1);
  });

  test('handlers registered before the first start() survive stop() and a new start()', async () => {
    const c = mt5();
    c.onTick(() => {});
    await c.start();
    await c.stop();
    const before = fake.conn;
    await c.start();
    expect(fake.conn).not.toBe(before);
    expect(Object.keys(conn().handlers)).toContain('OnTick');
  });

  test('a throwing listener does not break the reconnect', async () => {
    const c = mt4();
    let reconnected = false;
    c.onReconnecting(() => { throw new Error('listener bug'); });
    c.onReconnected(() => { reconnected = true; });
    await c.start();
    conn().drop();
    await until(() => reconnected);
  });

  test('invalid delays are rejected', () => {
    expect(() => mt4({ reconnect: [0, -1] })).toThrow();
    expect(() => mt4({ reconnect: [Number.NaN] })).toThrow();
  });
});

describe('subscription replay', () => {
  test('active subscriptions are replayed in call order before reconnected fires', async () => {
    const c = mt4();
    await c.start();
    await c.subscribeToTicks('EURUSD');
    await c.subscribeToTicksBatch('GBPUSD', 500, 50);
    await c.subscribeToTicks('USDJPY');
    const first = conn();
    first.invokes.length = 0;

    let replayedWhenRaised: string[] = [];
    c.onReconnected(() => { replayedWhenRaised = first.invokes.map((i) => i.method); });
    first.drop();
    await until(() => replayedWhenRaised.length > 0);

    expect(first.invokes).toEqual([
      { method: 'SubscribeToTicks', args: ['EURUSD'] },
      { method: 'SubscribeToTicksBatch', args: ['GBPUSD', 500, 50] },
      { method: 'SubscribeToTicks', args: ['USDJPY'] },
    ]);
    expect(replayedWhenRaised).toEqual(['SubscribeToTicks', 'SubscribeToTicksBatch', 'SubscribeToTicks']);
  });

  test('unsubscribe removes the replay record', async () => {
    const c = mt4();
    let reconnected = false;
    c.onReconnected(() => { reconnected = true; });
    await c.start();
    await c.subscribeToTicks('EURUSD');
    await c.subscribeToTicks('GBPUSD');
    await c.subscribeToTicksBatch('USDJPY');
    await c.unsubscribeFromTicks('EURUSD');
    await c.unsubscribeFromTicksBatch('USDJPY');
    conn().invokes.length = 0;

    conn().drop();
    await until(() => reconnected);

    expect(conn().invokes).toEqual([{ method: 'SubscribeToTicks', args: ['GBPUSD'] }]);
  });

  test('a subscribe the server refused is not remembered', async () => {
    const c = mt4();
    let reconnected = false;
    c.onReconnected(() => { reconnected = true; });
    await c.start();
    conn().failInvoke.add('SubscribeToTicks');
    await expect(c.subscribeToTicks('NOPE')).rejects.toThrow();
    conn().failInvoke.clear();
    conn().invokes.length = 0;

    conn().drop();
    await until(() => reconnected);

    expect(conn().invokes).toEqual([]);
  });

  test('MT4: repeating a batch subscription replaces the remembered policy', async () => {
    const c = mt4();
    let reconnected = false;
    c.onReconnected(() => { reconnected = true; });
    await c.start();
    await c.subscribeToTicksBatch('EURUSD', 100, 10);
    await c.subscribeToTicksBatch('EURUSD', 900, 90);
    conn().invokes.length = 0;
    conn().drop();
    await until(() => reconnected);
    expect(conn().invokes).toEqual([{ method: 'SubscribeToTicksBatch', args: ['EURUSD', 900, 90] }]);
  });

  test('MT5: the server keeps the first batch policy, so does the replay', async () => {
    const c = mt5();
    let reconnected = false;
    c.onReconnected(() => { reconnected = true; });
    await c.start();
    await c.subscribeToTicksBatch('EURUSD', 100, 10);
    await c.subscribeToTicksBatch('EURUSD', 900, 90);
    conn().invokes.length = 0;
    conn().drop();
    await until(() => reconnected);
    expect(conn().invokes).toEqual([{ method: 'SubscribeToTicksBatch', args: ['EURUSD', 100, 10] }]);
  });

  test('a replay the server refuses is retried; reconnected waits for it', async () => {
    const c = mt5();
    let reconnected = false;
    c.onReconnected(() => { reconnected = true; });
    await c.start();
    await c.subscribeToUsers();
    conn().drop();
    conn().failInvoke.add('SubscribeToUsers');
    await until(() => conn().startCalls >= 4);
    expect(reconnected).toBe(false);

    conn().failInvoke.clear();
    await until(() => reconnected);
    expect(connected()).toBe(true);
  });

  test('during an outage a subscribe is recorded and replayed, an unsubscribe is forgotten', async () => {
    const c = mt5({ reconnect: [20, 20] });
    let reconnected = false;
    c.onReconnected(() => { reconnected = true; });
    await c.start();
    await c.subscribeToDeals();
    conn().invokes.length = 0;

    conn().drop();
    await c.subscribeToOrders();          // recorded only
    await c.unsubscribeFromDeals();       // forgotten, nothing to cancel on a dead connection
    await until(() => reconnected);

    expect(conn().invokes).toEqual([{ method: 'SubscribeToOrders', args: [] }]);
  });

  test('stop() forgets the subscriptions: a later start() replays nothing', async () => {
    const c = mt5();
    await c.start();
    await c.subscribeToDeals();
    await c.stop();
    await c.start();
    conn().drop();
    await until(() => conn().startCalls >= 2);
    expect(conn().invokes).toEqual([]);
  });
});

describe('stream continuation', () => {
  const tick = (bid: number) => ({ symbol: 'EURUSD', bid, ask: bid + 0.1, lastTime: null });

  test('the same iterator keeps yielding after a reconnect, on a re-invoked stream method', async () => {
    const c = mt4();
    await c.start();
    const it = c.streamTicks('EURUSD')[Symbol.asyncIterator]();
    conn().streams[0]!.stream.emit(tick(1.1));
    expect(await it.next()).toEqual({ value: tick(1.1), done: false });

    const pending = it.next();
    conn().drop();
    await until(() => conn().streams.length === 2);
    expect(conn().streams[1]).toMatchObject({ method: 'StreamTicks', args: ['EURUSD'] });
    conn().streams[1]!.stream.emit(tick(1.2));

    expect(await pending).toEqual({ value: tick(1.2), done: false });
  });

  test('the stream is re-invoked after the subscriptions were replayed', async () => {
    const c = mt4();
    await c.start();
    await c.subscribeToTicks('EURUSD');
    c.streamTrades()[Symbol.asyncIterator]().next();
    conn().log.length = 0;

    conn().drop();
    await until(() => conn().streams.length === 2);

    expect(conn().log).toEqual(['start', 'invoke:SubscribeToTicks', 'stream:StreamTrades']);
  });

  test('a stream created during an outage waits and starts after the reconnect', async () => {
    const c = mt5({ reconnect: [20, 20] });
    await c.start();
    conn().drop();

    const it = c.streamMarginCallUpdates()[Symbol.asyncIterator]();
    const pending = it.next();
    await until(() => conn().streams.length === 2);
    const payload = { login: 7, type: 'MarginCall', direction: 'Add' };
    conn().streams[1]!.stream.emit(payload);

    expect(await pending).toEqual({ value: payload, done: false });
  });

  test('several streams all continue', async () => {
    const c = mt4();
    await c.start();
    const a = c.streamTrades()[Symbol.asyncIterator]();
    const b = c.streamMarginCallUpdates()[Symbol.asyncIterator]();
    const pa = a.next();
    const pb = b.next();

    conn().drop();
    await until(() => conn().streams.length === 4);
    conn().streams.filter((s) => s.method === 'StreamTrades')[1]!.stream.emit({ order: 1 });
    conn().streams.filter((s) => s.method === 'StreamMarginCallUpdates')[1]!.stream.emit({ login: 2 });

    expect((await pa).value).toEqual({ order: 1 });
    expect((await pb).value).toEqual({ login: 2 });
  });

  test('stop() ends a waiting iterator normally', async () => {
    const c = mt4();
    await c.start();
    const pending = c.streamTicks()[Symbol.asyncIterator]().next();
    await c.stop();
    expect((await pending).done).toBe(true);
  });

  test('breaking out during an outage ends the stream; nothing is re-invoked for it', async () => {
    const c = mt4({ reconnect: [20, 20] });
    let reconnected = false;
    c.onReconnected(() => { reconnected = true; });
    await c.start();
    const it = c.streamTicks()[Symbol.asyncIterator]();
    it.next();
    conn().drop();
    await it.return!();
    await until(() => reconnected);
    expect(conn().streams.length).toBe(1);
  });

  test('a server error on a healthy connection still ends the stream with that error', async () => {
    const c = mt4();
    await c.start();
    const it = c.streamTicks()[Symbol.asyncIterator]();
    const pending = it.next();
    const reason = new Error('hub refused');
    conn().streams[0]!.stream.fail(reason);
    await expect(pending).rejects.toBe(reason);
    expect(conn().streams.length).toBe(1);
  });

  test('with reconnect disabled a dropped connection fails the stream', async () => {
    const c = mt4({ reconnect: false });
    await c.start();
    const pending = c.streamTicks()[Symbol.asyncIterator]().next();
    const boom = new Error('boom');
    conn().drop(boom);
    await expect(pending).rejects.toBe(boom);
  });

  test('items buffered before the failure are delivered first', async () => {
    const c = mt4();
    await c.start();
    const it = c.streamTicks()[Symbol.asyncIterator]();
    const s = conn().streams[0]!.stream;
    s.emit(tick(1));
    s.emit(tick(2));
    const reason = new Error('hub refused');
    s.fail(reason);
    await new Promise((r) => setTimeout(r, 0));
    expect((await it.next()).value).toEqual(tick(1));
    expect((await it.next()).value).toEqual(tick(2));
    await expect(it.next()).rejects.toBe(reason);
  });
});

describe('MT5 record events', () => {
  test('every subscribe and unsubscribe method invokes the matching hub method', async () => {
    const c = mt5();
    await c.start();
    await c.subscribeToUsers();     await c.unsubscribeFromUsers();
    await c.subscribeToDeals();     await c.unsubscribeFromDeals();
    await c.subscribeToOrders();    await c.unsubscribeFromOrders();
    await c.subscribeToPositions(); await c.unsubscribeFromPositions();
    await c.subscribeToSymbols();   await c.unsubscribeFromSymbols();
    await c.subscribeToAllTicks();  await c.unsubscribeFromAllTicks();

    expect(conn().invokes.map((i) => i.method)).toEqual([
      'SubscribeToUsers', 'UnsubscribeFromUsers',
      'SubscribeToDeals', 'UnsubscribeFromDeals',
      'SubscribeToOrders', 'UnsubscribeFromOrders',
      'SubscribeToPositions', 'UnsubscribeFromPositions',
      'SubscribeToSymbols', 'UnsubscribeFromSymbols',
      'SubscribeToAllTicks', 'UnsubscribeFromAllTicks',
    ]);
  });

  test('each on… registers the server event of its name', async () => {
    const c = mt5();
    const noop = () => {};
    c.onUser(noop);
    c.onDeal(noop);   c.onDealClean(noop);
    c.onOrder(noop);  c.onOrderClean(noop);  c.onOrderSync(noop);
    c.onPosition(noop); c.onPositionClean(noop); c.onPositionSync(noop);
    c.onSymbol(noop); c.onSymbolSync(noop);
    await c.start();

    expect(Object.keys(conn().handlers).sort()).toEqual([
      'OnDeal', 'OnDealClean', 'OnMT5ConnectionStatus', 'OnOrder', 'OnOrderClean', 'OnOrderSync',
      'OnPosition', 'OnPositionClean', 'OnPositionSync', 'OnSymbol', 'OnSymbolSync', 'OnUser',
    ]);
  });

  test('clean and sync payloads reach the handler unchanged', async () => {
    const c = mt5();
    const got: unknown[] = [];
    c.onDealClean((p) => got.push(p));
    c.onOrderSync((p) => got.push(p));
    await c.start();
    conn().handlers.OnDealClean!({ login: 1001 });
    conn().handlers.OnOrderSync!({});
    expect(got).toEqual([{ login: 1001 }, {}]);
  });

  test('numeric kinds from the hub become names; a name passes through', async () => {
    const c = mt5();
    const kinds: string[] = [];
    c.onUser((p) => kinds.push(p.kind));
    c.onDeal((p) => kinds.push(p.kind));
    c.onOrder((p) => kinds.push(p.kind));
    c.onPosition((p) => kinds.push(p.kind));
    c.onSymbol((p) => kinds.push(p.kind));
    await c.start();
    const h = conn().handlers;
    h.OnUser!({ kind: 3, login: 5, group: 'g' });   // Archived
    h.OnUser!({ kind: 'Restored', login: 5, group: 'g' });
    h.OnDeal!({ kind: 0, deal: 9 });                // Added
    h.OnOrder!({ kind: 1, order: 9 });              // Updated
    h.OnPosition!({ kind: 2, position: 9 });        // Deleted
    h.OnSymbol!({ kind: 1, symbol: 'EURUSD' });
    expect(kinds).toEqual(['Archived', 'Restored', 'Added', 'Updated', 'Deleted', 'Updated']);
  });

  test('the rest of the payload is delivered untouched', async () => {
    const c = mt5();
    let got: unknown;
    c.onPosition((p) => { got = p; });
    await c.start();
    const payload = { kind: 0, position: 77, login: 1001, symbol: 'EURUSD', priceOpen: 1.1, modificationFlags: null };
    conn().handlers.OnPosition!(payload);
    expect(got).toEqual({ ...payload, kind: 'Added' });
  });

  test('record subscriptions are replayed after a reconnect', async () => {
    const c = mt5();
    let reconnected = false;
    c.onReconnected(() => { reconnected = true; });
    await c.start();
    await c.subscribeToUsers();
    await c.subscribeToPositions();
    conn().invokes.length = 0;

    conn().drop();
    await until(() => reconnected);

    expect(conn().invokes.map((i) => i.method)).toEqual(['SubscribeToUsers', 'SubscribeToPositions']);
  });
});
