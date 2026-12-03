// ASP.NET Core SignalR does not apply C# default parameter values, so every hub call must carry all
// parameters positionally. These tests pin the exact argument arrays, including replay after a reconnect.

import { describe, expect, test } from 'bun:test';
import { MT4V2SignalRClient } from '../src/signalr';
import { MT5V2SignalRClient } from '../src/signalr.mt5';
import { fake, until } from './fake-signalr';

const opts = {
  baseUrl: 'http://localhost:5002', allowInsecureLoopback: true, token: 't',
  tradePlatform: '11111111-2222-3333-4444-555555555555', reconnect: [0, 1],
};
const hubs = [
  ['MT4', () => new MT4V2SignalRClient(opts)],
  ['MT5', () => new MT5V2SignalRClient(opts)],
] as const;

for (const [name, make] of hubs) {
  describe(`${name} hub arguments`, () => {
    test('StreamTicks always carries the symbol: null when omitted', async () => {
      const c = make();
      await c.start();
      c.streamTicks()[Symbol.asyncIterator]();
      c.streamTicks('EURUSD')[Symbol.asyncIterator]();
      expect(fake.conn!.streams.map((s) => [s.method, s.args])).toEqual([
        ['StreamTicks', [null]],
        ['StreamTicks', ['EURUSD']],
      ]);
    });

    test('SubscribeToTicksBatch carries symbol, interval and size', async () => {
      const c = make();
      await c.start();
      await c.subscribeToTicksBatch('EURUSD');
      await c.subscribeToTicksBatch('GBPUSD', 500);
      await c.subscribeToTicksBatch('USDJPY', 500, 50);
      expect(fake.conn!.invokes.map((i) => i.args)).toEqual([
        ['EURUSD', 200, 200], ['GBPUSD', 500, 200], ['USDJPY', 500, 50],
      ]);
    });

    test('streams reopened after a reconnect and replayed subscriptions keep the full argument lists', async () => {
      const c = make();
      await c.start();
      await c.subscribeToTicksBatch('EURUSD');
      c.streamTicks()[Symbol.asyncIterator]();
      const first = fake.conn!;
      first.invokes.length = 0;
      let raised = false;
      c.onReconnected(() => { raised = true; });
      first.drop();
      await until(() => raised && first.streams.length === 2);
      expect(first.invokes).toEqual([{ method: 'SubscribeToTicksBatch', args: ['EURUSD', 200, 200] }]);
      expect(first.streams.map((s) => [s.method, s.args])).toEqual([['StreamTicks', [null]], ['StreamTicks', [null]]]);
    });

    test('a handler return value is not handed back to SignalR', async () => {
      const c = make();
      c.onTick(() => 'result' as never);
      await c.start();
      expect(fake.conn!.handlers['OnTick']!({ symbol: 'X' })).toBeUndefined();
    });
  });
}

describe('MT4 OHLC arguments', () => {
  test('period is sent, default 60, and replayed', async () => {
    const c = new MT4V2SignalRClient(opts);
    await c.start();
    await c.subscribeToTicksOHLC();
    expect(fake.conn!.invokes).toEqual([{ method: 'SubscribeToTicksOHLC', args: [60] }]);
    const first = fake.conn!;
    first.invokes.length = 0;
    let raised = false;
    c.onReconnected(() => { raised = true; });
    first.drop();
    await until(() => raised);
    expect(first.invokes).toEqual([{ method: 'SubscribeToTicksOHLC', args: [60] }]);
  });

  test('mapped handlers (margin, online, symbol) return nothing either', async () => {
    const c = new MT4V2SignalRClient(opts);
    c.onMarginUpdate(() => 1 as never);
    c.onOnlineUpdate(() => 1 as never);
    c.onSymbolUpdate(() => 1 as never);
    await c.start();
    for (const e of ['OnMarginUpdate', 'OnOnlineUpdate', 'OnSymbolUpdate'])
      expect(fake.conn!.handlers[e]!({ margins: [], type: 0, kind: 0 })).toBeUndefined();
  });
});
