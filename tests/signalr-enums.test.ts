// Enum fields of hub payloads arrive as numbers (older servers) or names (newer ones); the clients
// expose the canonical name, accept names case-insensitively, and pass an unknown value through as a string.

import { describe, expect, test } from 'bun:test';
import { MT4V2SignalRClient } from '../src/signalr';
import { MT5V2SignalRClient } from '../src/signalr.mt5';
import { fake } from './fake-signalr';

const base = { baseUrl: 'http://localhost:5002', allowInsecureLoopback: true, tradePlatform: 'tp', token: 't' };

async function firstOf<T>(method: 'streamTrades' | 'streamUserUpdates' | 'streamSymbolUpdates' | 'streamMarginCallUpdates', wire: object): Promise<T> {
  const c = new MT4V2SignalRClient(base);
  await c.start();
  const pending = (c[method]() as AsyncIterable<T>)[Symbol.asyncIterator]().next();
  fake.conn!.streams[0]!.stream.emit(wire);
  return (await pending).value as T;
}

// field, stream, other fields of the payload, names in declaration order
const MT4_FIELDS: Array<[string, Parameters<typeof firstOf>[0], string[]]> = [
  ['kind', 'streamTrades', ['Added', 'Updated', 'Deleted']],
  ['cmd', 'streamTrades', ['Buy', 'Sell', 'BuyLimit', 'SellLimit', 'BuyStop', 'SellStop', 'Balance', 'Credit']],
  ['kind', 'streamUserUpdates', ['Added', 'Updated', 'Deleted']],
  ['kind', 'streamSymbolUpdates', ['Added', 'Updated', 'Deleted']],
  ['tradeMode', 'streamSymbolUpdates', ['No', 'Close', 'Full']],
  ['controllingType', 'streamMarginCallUpdates', ['Percent', 'Currency']],
  ['levelType', 'streamMarginCallUpdates', ['Ok', 'MarginCall', 'StopOut']],
];

describe('MT4 hub enums', () => {
  for (const [field, stream, names] of MT4_FIELDS) {
    const last = names.length - 1;
    const read = async (value: unknown) =>
      ((await firstOf<Record<string, unknown>>(stream, { login: 5, [field]: value }))[field]);

    test(`${stream}.${field}: number, name, lower-case name, unknown`, async () => {
      expect(await read(0)).toBe(names[0]);
      expect(await read(last)).toBe(names[last]);
      expect(await read(names[last])).toBe(names[last]);
      expect(await read(names[last]!.toLowerCase())).toBe(names[last]);
      expect(await read(names[last]!.toUpperCase())).toBe(names[last]);
      expect(await read(99)).toBe('99');
      expect(await read('Bogus')).toBe('Bogus');
    });
  }

  test('other fields of the payload are delivered untouched', async () => {
    const wire = { kind: 0, order: 12, login: 5, symbol: 'EURUSD', cmd: 1, profit: 3.5 };
    expect(await firstOf('streamTrades', wire))
      .toEqual({ ...wire, kind: 'Added', cmd: 'Sell' });
  });
});

describe('MT5 hub enums', () => {
  const cases: Array<[string, string[], string]> = [
    ['OnUser', ['Added', 'Updated', 'Deleted', 'Archived', 'Restored'], 'onUser'],
    ['OnDeal', ['Added', 'Updated', 'Deleted'], 'onDeal'],
    ['OnOrder', ['Added', 'Updated', 'Deleted'], 'onOrder'],
    ['OnPosition', ['Added', 'Updated', 'Deleted'], 'onPosition'],
    ['OnSymbol', ['Added', 'Updated', 'Deleted'], 'onSymbol'],
  ];
  for (const [event, names, method] of cases) {
    test(`${event}.kind: number, name, lower-case name, unknown`, async () => {
      const c = new MT5V2SignalRClient(base);
      const got: unknown[] = [];
      (c as unknown as Record<string, (h: (p: { kind: unknown }) => void) => void>)[method]!((p) => got.push(p.kind));
      await c.start();
      const last = names.length - 1;
      for (const v of [0, last, names[last], names[last]!.toLowerCase(), 99, 'Bogus'])
        fake.conn!.handlers[event]!({ kind: v });
      expect(got).toEqual([names[0], names[last], names[last], names[last], '99', 'Bogus']);
    });
  }
});
