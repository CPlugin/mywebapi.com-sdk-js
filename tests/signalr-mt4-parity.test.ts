// MT4 hub: all-symbol ticks, OHLC candles, margin, online and symbol subscriptions, and their replay after a reconnect.
// `@microsoft/signalr` is replaced by the stub in ./fake-signalr — no socket is opened.

import { describe, expect, test } from 'bun:test';
import { MT4V2SignalRClient, MT4V2SignalRError } from '../src/signalr';
import { fake, until } from './fake-signalr';

const mt4 = () => new MT4V2SignalRClient({
  baseUrl: 'http://localhost:5002', allowInsecureLoopback: true, token: 't',
  tradePlatform: '11111111-2222-3333-4444-555555555555', reconnect: [0, 1],
});

describe('MT4 subscriptions and their counterparts', () => {
  const pairs: Array<[keyof MT4V2SignalRClient, string, keyof MT4V2SignalRClient, string]> = [
    ['subscribeToAllTicks', 'SubscribeToAllTicks', 'unsubscribeFromAllTicks', 'UnsubscribeFromAllTicks'],
    ['subscribeToMarginUpdates', 'SubscribeToMarginUpdates', 'unsubscribeFromMarginUpdates', 'UnsubscribeFromMarginUpdates'],
    ['subscribeToOnlineUpdates', 'SubscribeToOnlineUpdates', 'unsubscribeFromOnlineUpdates', 'UnsubscribeFromOnlineUpdates'],
    ['subscribeToSymbols', 'SubscribeToSymbols', 'unsubscribeFromSymbols', 'UnsubscribeFromSymbols'],
  ];
  for (const [sub, hubSub, unsub, hubUnsub] of pairs) {
    test(`${sub} / ${unsub} call the hub`, async () => {
      const c = mt4();
      await c.start();
      await (c[sub] as () => Promise<void>)();
      await (c[unsub] as () => Promise<void>)();
      expect(fake.conn!.invokes).toEqual([{ method: hubSub, args: [] }, { method: hubUnsub, args: [] }]);
    });
  }

  test('OHLC: default period 60, explicit period, unsubscribe', async () => {
    const c = mt4();
    await c.start();
    await c.subscribeToTicksOHLC();
    await c.subscribeToTicksOHLC(5);
    await c.unsubscribeFromTicksOHLC();
    expect(fake.conn!.invokes).toEqual([
      { method: 'SubscribeToTicksOHLC', args: [60] },
      { method: 'SubscribeToTicksOHLC', args: [5] },
      { method: 'UnsubscribeFromTicksOHLC', args: [] },
    ]);
  });

  test('OHLC period outside 1..60 or not whole is refused without calling the server', async () => {
    const c = mt4();
    await c.start();
    for (const bad of [0, 61, -1, 1.5, NaN])
      await expect(c.subscribeToTicksOHLC(bad)).rejects.toBeInstanceOf(MT4V2SignalRError);
    expect(fake.conn!.invokes).toEqual([]);
  });

  test('streamAllTicks opens StreamAllTicks without arguments', async () => {
    const c = mt4();
    await c.start();
    c.streamAllTicks()[Symbol.asyncIterator]();
    expect(fake.conn!.streams.map((s) => [s.method, s.args])).toEqual([['StreamAllTicks', []]]);
  });
});

describe('MT4 push handlers', () => {
  test('onTicks and onTicksOHLC deliver the payload as sent', async () => {
    const c = mt4();
    const got: unknown[] = [];
    c.onTicks((p) => got.push(p));
    c.onTicksOHLC((p) => got.push(p));
    await c.start();
    const ticks = { ticks: [{ symbol: 'EURUSD', bid: 1, ask: 2, lastTime: null }] };
    const ohlc = { ticks: [{ symbol: 'EURUSD', open: { bid: 1, ask: 2 }, maximum: { bid: 1, ask: 2 }, minimum: { bid: 1, ask: 2 }, close: { bid: 1, ask: 2 }, lastTime: null, volume: 3 }] };
    fake.conn!.handlers['OnTicks']!(ticks);
    fake.conn!.handlers['OnTicksOHLC']!(ohlc);
    expect(got).toEqual([ticks, ohlc]);
  });

  test('onMarginUpdate turns the enums of every margin into names', async () => {
    const c = mt4();
    const got: Array<{ margins: Array<Record<string, unknown>> }> = [];
    c.onMarginUpdate((p) => got.push(p as never));
    await c.start();
    fake.conn!.handlers['OnMarginUpdate']!({ margins: [{ login: 1, controllingType: 1, levelType: 'stopout' }, { login: 2, controllingType: 'Percent', levelType: 0 }] });
    expect(got[0]!.margins).toEqual([
      { login: 1, controllingType: 'Currency', levelType: 'StopOut' },
      { login: 2, controllingType: 'Percent', levelType: 'Ok' },
    ]);
  });

  test('onOnlineUpdate: number, name, lower-case name, unknown', async () => {
    const c = mt4();
    const got: unknown[] = [];
    c.onOnlineUpdate((p) => got.push(p.type));
    await c.start();
    for (const v of [0, 1, 'Delete', 'add', 99]) fake.conn!.handlers['OnOnlineUpdate']!({ type: v, login: 5 });
    expect(got).toEqual(['Add', 'Delete', 'Delete', 'Add', '99']);
  });

  test('onSymbolUpdate turns kind and tradeMode into names', async () => {
    const c = mt4();
    const got: unknown[] = [];
    c.onSymbolUpdate((p) => got.push([p.kind, p.tradeMode]));
    await c.start();
    fake.conn!.handlers['OnSymbolUpdate']!({ kind: 2, tradeMode: 2, symbol: 'X' });
    expect(got).toEqual([['Deleted', 'Full']]);
  });
});

describe('MT4 reconnect', () => {
  test('every new push subscription is replayed in call order, a repeated OHLC call replays the last period', async () => {
    const c = mt4();
    await c.start();
    await c.subscribeToAllTicks();
    await c.subscribeToTicksOHLC(10);
    await c.subscribeToTicksOHLC(5);
    await c.subscribeToMarginUpdates();
    await c.subscribeToOnlineUpdates();
    await c.subscribeToSymbols();
    await c.subscribeToMarginUpdates();
    await c.unsubscribeFromOnlineUpdates();
    const first = fake.conn!;
    first.invokes.length = 0;

    let raised = false;
    c.onReconnected(() => { raised = true; });
    first.drop();
    await until(() => raised);

    expect(first.invokes).toEqual([
      { method: 'SubscribeToAllTicks', args: [] },
      { method: 'SubscribeToTicksOHLC', args: [5] },
      { method: 'SubscribeToMarginUpdates', args: [] },
      { method: 'SubscribeToSymbols', args: [] },
    ]);
  });
});
