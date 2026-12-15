// Hub payloads as the server serialises them: a `byte[]` is a Base64 string, a `DateTime` an
// ISO-8601 string, a dictionary an object, sessions a list of lists, flags a `", "`-joined string
// of the set names, and an enum its name. The fixtures are synthetic; the completeness of each one
// is checked by the type system (`satisfies`), so a field the SDK type drops or mistypes fails
// `bun run typecheck`, and the runtime assertions pin what a consumer actually receives.

import { describe, expect, test } from 'bun:test';
import { MT4V2SignalRClient } from '../src/signalr';
import type {
  MT4SymbolDaySessionsPayload,
  MT4SymbolSessionPayload,
  SymbolUpdatePayload,
  TradeUpdatePayload,
  UserUpdatePayload,
} from '../src/signalr';
import {
  MT5V2SignalRClient,
  type MT5ApiDataEntry,
  type MT5DealUpdatePayload,
  type MT5ExternalAccount,
  type MT5OrderUpdatePayload,
  type MT5PositionUpdatePayload,
  type MT5SymbolSessionPayload,
  type MT5SymbolUpdatePayload,
  type MT5TickPayload,
  type MT5UserUpdatePayload,
} from '../src/signalr.mt5';
import { fake } from './fake-signalr';

const base = { baseUrl: 'http://localhost:5002', allowInsecureLoopback: true, tradePlatform: 'tp', token: 't' };

const MT4_ALIGN = [1, -2, 3, -4, 5, -6, 7];
const MT4_SESSION: MT4SymbolSessionPayload = {
  openHour: 0, openMinute: 0, closeHour: 23, closeMinute: 59, align: MT4_ALIGN,
};
const MT4_DAY: MT4SymbolDaySessionsPayload = {
  dayOfWeek: 1, quoteOvernight: 0, tradeOvernight: 0, reserved: [0, 0],
  quote: [MT4_SESSION, { openHour: 0, openMinute: 0, closeHour: 0, closeMinute: 0 }],
  trade: [MT4_SESSION],
};

const TRADE_WIRE = {
  kind: 'Updated', order: 1001, login: 5001, symbol: 'EURUSD', cmd: 'Buy',
  volumeLots: 0.1, openPrice: 1.1, openTime: '2026-12-15T10:00:00',
  sl: 1, tp: 1.2, closePrice: 0, closeTime: '2026-12-15T10:05:00',
  commission: -0.5, storage: 0, profit: 3.5, taxes: 0, comment: 'synthetic',
  state: 'OpenNormal', reason: 'Client', activationType: 'None',
  magic: 0, marginRate: 1, digits: 5,
  expiration: null, timeStamp: '2026-12-15T10:05:01',
  commissionAgent: 0,
  gatewayVolume: 0, gatewayVolumeLots: 0, gatewayOrder: 0,
  gatewayOpenPrice: 0, gatewayClosePrice: 0,
  convRates: [0, 1.1, 0, 0, 0, 0, 0, 0],
  convReserv: 'AAAAAA==',
  apiData: [0, 0, 0, 0],
} satisfies TradeUpdatePayload;

const USER_WIRE = {
  kind: 'Added', login: 5001, group: 'demo\\eu', name: 'Synthetic User', country: 'Spain',
  leverage: 100, balance: 1000, credit: 0, enabled: true, readOnly: false,
  regDate: '2026-12-01T00:00:00', lastDate: '2026-12-15T10:00:00',
  email: 'user@example.test', phone: '+000', comment: '',
  // * Raw integer flags: 0 is off, any other value on, and the server also reports values above 1.
  enableFlags: 0, enableChangePassword: -1, enableOtp: 3, enableReserved: [0, 0, 0, 0],
  timeStamp: '2026-12-15T10:00:00',
  city: 'Malaga', state: 'Andalucia', zipCode: '29001', address: 'Test street 1',
  leadSource: '', id: '', status: '',
  agentAccount: 0, lastIp: 0,
  prevMonthBalance: 0, prevBalance: 1000, interestRate: 0, taxes: 0,
  prevMonthEquity: 0, prevEquity: 1000,
  // * Two 64-bit words as sixteen raw bytes, Base64 on the wire.
  reserved2: 'AAAAAAAAAAAAAAAAAAAAAA==',
  sendReports: 3, userColor: 0x123456,
  // * The platform's fixed 16-byte password and 32-byte OTP key, as Base64.
  unused: '', password: 'AAAAAAAAAAAAAAAAAAAAAA==',
  passwordInvestor: 'AAAAAAAAAAAAAAAAAAAAAA==', passwordPhone: '0000',
  otpSecret: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  apiData: '', secureReserved: '', mqid: 0,
} satisfies UserUpdatePayload;

const SYMBOL_WIRE = {
  kind: 'Updated', symbol: 'EURUSD', description: 'Euro vs US Dollar', currency: 'USD', digits: 5,
  tradeMode: 'Full', spread: 1, stopsLevel: 0, freezeLevel: 0, contractSize: 100000,
  tickValue: 1, tickSize: 0.00001, marginInitial: 1000, marginMaintenance: 500,
  source: '', type: 0, backgroundColor: 0, count: 0, countOriginal: 0, realtime: 1,
  starting: '2026-01-01T00:00:00', expiration: '2027-01-01T00:00:00',
  profitCalculationMode: 'Forex', profitReserved: 0, filter: 0, filterCounter: 0,
  filterLimit: 0, filterSmoothing: 0, filterReserved: 0, logging: 0, spreadBalance: 0,
  symbolExecMode: 'Instant', swapEnable: 1, swapType: 'Points', swapLong: 0, swapShort: 0,
  swapRollover3Days: 3, gtcMode: 'GTC', marginCalculationMode: 'Forex',
  marginHedged: 0, marginDivider: 0, percentage: 0, point: 0.00001, multiply: 1,
  bidTickValue: 1, askTickValue: 1, longOnly: 0, instantMaxVolume: 0,
  marginCurrency: 'USD', marginHedgedStrong: 0, valueDate: '2026-12-15T00:00:00',
  quotesDelay: 0, swapOpenPrice: 0, swapVariationMargin: 0,
  sessions: Array.from({ length: 7 }, (_, day) => ({ ...MT4_DAY, dayOfWeek: day })),
  unused: [0, 0, 0, 0], externalUnused: [0, 0],
} satisfies SymbolUpdatePayload;

/** Open one MT4 stream and return the value produced from `wire`. */
async function firstFrom<T>(
  stream: (client: MT4V2SignalRClient) => AsyncIterable<T>,
  wire: unknown,
): Promise<T> {
  const client = new MT4V2SignalRClient(base);
  await client.start();
  const pending = stream(client)[Symbol.asyncIterator]().next();
  fake.conn!.streams[0]!.stream.emit(wire);
  return (await pending).value as T;
}

/** Register one push handler, connect, emit `wire` on `event`, and return what the handler saw. */
async function firstEvent<T>(
  client: MT5V2SignalRClient,
  register: (handler: (payload: T) => void) => void,
  event: string,
  wire: T,
): Promise<T> {
  let seen: T | undefined;
  register((p) => { seen = p; });
  await client.start();
  fake.conn!.handlers[event]!(wire);
  return seen!;
}

const MT5_SESSION: MT5SymbolSessionPayload = {
  open: 0, openHours: 0, openMinutes: 0, close: 1439, closeHours: 23, closeMinutes: 59,
};
const MT5_SESSIONS = Array.from({ length: 7 }, () => [MT5_SESSION]);

const MT5_USER_WIRE = {
  kind: 'Restored', login: 5001, group: 'demo\\eu', name: 'Synthetic User',
  firstName: 'Syn', lastName: 'Thetic', middleName: null, company: null,
  country: 'Spain', city: 'Malaga', state: 'Andalucia', zipCode: '29001',
  address: 'Test street 1', phone: '+000', email: 'user@example.test',
  status: null, comment: '', rights: 'Trader, Manager',
  leverage: 100, balance: 1000, credit: 0, agent: 0, clientId: 1, language: 0,
  registration: '2026-12-01T00:00:00', lastAccess: '2026-12-15T10:00:00',
  lastPassChange: null, certSerialNumber: 0, account: null, id: null, color: 0x123456,
  interestRate: 0, commissionDaily: 0, commissionMonthly: 0,
  commissionAgentDaily: 0, commissionAgentMonthly: 0,
  balancePrevDay: 1000, balancePrevMonth: 900,
  equityPrevDay: 1000, equityPrevMonth: 900,
  lastIp: '203.0.113.10', leadCampaign: null, leadSource: null,
  phonePassword: '0000', otpSecret: null, mqid: null,
  apiData: [
    { appId: 1, id: 1, bits: '40934a456d5cfaad' },
    { appId: 4095, id: 15, bits: 'ffffffffffffffff' },
  ],
  externalAccounts: [
    { gatewayId: '18446744073709551615', account: 'EXT-EXACT-7' },
    { gatewayId: '00000000000000000042', account: 'EXT-EXACT-8' },
  ],
  visitorID: '18446744073709551615',
  limitOrders: 25,
  limitPositionsValue: 100000,
} satisfies MT5UserUpdatePayload;

const MT5_DEAL_WIRE = {
  kind: 'Added', deal: 9001, externalId: null, login: 5001, dealer: 0, partyId: null,
  order: 1001, positionId: 7001, action: 'Buy', entry: 'In', reason: 'Client',
  time: '2026-12-15T10:00:00', timeMsc: '2026-12-15T10:00:00.123',
  symbol: 'EURUSD', digits: 5, digitsCurrency: 2, contractSize: 100000,
  price: 1.1, priceSl: 0, priceTp: 0, pricePosition: 0,
  volume: 1000000, volumeExt: 1000000, volumeClosed: 0, volumeClosedExt: 0,
  profit: 0, profitRaw: 0, value: 0, storage: 0, commission: -0.5, fee: 0,
  rateProfit: 1, rateMargin: 1, tickValue: 1, tickSize: 0.00001, expertId: 0,
  comment: 'synthetic', gateway: null, flags: 0,
  obsoleteValue: 0, priceGateway: 0, actionGateway: 0, volumeGatewayExt: 0,
  marketBid: 1.0999, marketAsk: 1.1001, marketLast: 1.1,
  modificationFlags: 'Price, Volume',
  apiData: [{ appId: 2, id: 3, bits: '8000000000000001' }],
} satisfies MT5DealUpdatePayload;

const MT5_ORDER_WIRE = {
  kind: 'Updated', order: 1001, externalId: null, login: 5001, dealer: 0, partyId: null,
  symbol: 'EURUSD', digits: 5, digitsCurrency: 2, contractSize: 100000,
  state: 'Placed', reason: 'Client', type: 'BuyLimit', typeFill: 'Return',
  typeTime: 'GTC', timeSetup: '2026-12-15T10:00:00', timeExpiration: null,
  timeDone: null, timeSetupMsc: '2026-12-15T10:00:00.123', timeDoneMsc: null,
  priceOrder: 1.09, priceTrigger: 0, priceCurrent: 1.1, priceSl: 0, priceTp: 0,
  volumeInitial: 1000000, volumeCurrent: 1000000,
  volumeInitialExt: 1000000, volumeCurrentExt: 1000000,
  expertId: 0, positionId: 7001, comment: '', rateMargin: 1,
  activationMode: 0, activationTime: null, activationPrice: 0,
  activationFlags: 'Price, Time', positionById: 7001, modificationFlags: 'Price',
  apiData: null,
} satisfies MT5OrderUpdatePayload;

const MT5_POSITION_WIRE = {
  kind: 'Deleted', position: 7001, externalId: null, login: 5001, symbol: 'EURUSD',
  action: 'Buy', reason: 'Client', timeCreate: '2026-12-15T10:00:00',
  timeUpdate: '2026-12-15T11:00:00', timeCreateMsc: '2026-12-15T10:00:00.123',
  timeUpdateMsc: '2026-12-15T11:00:00.456',
  priceOpen: 0, priceCurrent: 0, priceSl: 0, priceTp: 0,
  volume: 0, volumeExt: 0, profit: 0, storage: 0, rateProfit: 1, rateMargin: 1,
  expertId: 0, expertPositionId: 0, comment: '', dealer: 0,
  activationMode: 'None', activationTime: null, activationPrice: 0,
  modificationFlags: 'None', digits: 5, digitsCurrency: 2, contractSize: 100000,
  obsoleteValue: 0, activationFlags: 'None', actionGateway: 0, priceGateway: 0,
  volumeGatewayExt: 0,
  apiData: [{ appId: 4095, id: 15, bits: '0000000000000000' }],
} satisfies MT5PositionUpdatePayload;

const MT5_SYMBOL_WIRE = {
  kind: 'Added', symbol: 'EURUSD', path: 'Forex\\EURUSD', description: 'Euro vs US Dollar',
  currencyBase: 'EUR', currencyProfit: 'USD', currencyMargin: 'EUR', digits: 5,
  tradeMode: 'Full', calcMode: 'Forex', execMode: 'Market', gtcMode: 'GTC',
  spread: 1, spreadBalance: 0, spreadDiff: 0, spreadDiffBalance: 0,
  tickValue: 1, tickSize: 0.00001, contractSize: 100000,
  stopsLevel: 0, freezeLevel: 0,
  volumeMin: 100000, volumeMax: 100000000, volumeStep: 100000, volumeLimit: 1000000000,
  volumeMinExt: 100000, volumeMaxExt: 100000000, volumeStepExt: 100000, volumeLimitExt: 1000000000,
  marginInitial: 0, marginMaintenance: 0, marginLong: 0, marginShort: 0, marginLimit: 0,
  marginRateInitial: { Forex: 0.5, CFDIndex: 0.2 }, marginRateMaintenance: { Forex: 0.25 },
  swapMode: 'Points', swapLong: 0, swapShort: 0, swap3Day: 'Wednesday',
  timeStart: '2026-01-01T00:00:00', timeExpiration: '2027-01-01T00:00:00',
  isin: null, international: null, basis: null, source: 'Feed', page: null,
  currencyBaseDigits: 2, currencyProfitDigits: 2, currencyMarginDigits: 2,
  color: 0x123456, colorBackground: 0xffffff, point: 0.00001, multiply: 1,
  tickFlags: 'Bid, Ask', tickBookDepth: 10,
  filterSoft: 0, filterSoftTicks: 0, filterHard: 0, filterHardTicks: 0,
  filterDiscard: 0, filterSpreadMax: 0, filterSpreadMin: 0,
  fillFlags: 'FillOrKill, ImmediateOrCancel', expirFlags: 'GTC, Day',
  quotesTimeout: 0, marginFlags: 'None', marginStop: 0, marginStopLimit: 0,
  sessionQuote: MT5_SESSIONS, sessionTrade: MT5_SESSIONS,
  reFlags: 'None', reTimeout: 0, ieCheckMode: 'BidAsk', ieTimeout: 0,
  ieSlipProfit: 0, ieSlipLosing: 0, ieVolumeMax: 0,
  priceSettle: 0, priceLimitMax: 0, priceLimitMin: 0,
  tradeFlags: 'Full, LongOnly', orderFlags: 'None', optionsMode: 'None',
  priceStrike: 0, marginRateLiquidity: 0, faceValue: 0, accruedInterest: 0,
  spliceType: 'None', spliceTimeType: 'None', spliceTimeDays: 0,
  marginHedged: 0, marginRateCurrency: 0, filterGap: 0, filterGapTicks: 0,
  chartMode: 'Bid', ieFlags: 'None', ieVolumeMaxExt: 0,
  category: 'Forex', exchange: null, cfi: 'MRCXXX', sector: null, industry: null,
  country: null, subscriptionsDelay: 0, swapYearDays: 360, swapFlags: 'None',
  swapRateSunday: 0, swapRateMonday: 0, swapRateTuesday: 0, swapRateWednesday: 0,
  swapRateThursday: 0, swapRateFriday: 0, swapRateSaturday: 0,
} satisfies MT5SymbolUpdatePayload;

// * The platform's tick record always carries 26 reserved words; broker builds may store their own data.
const MT5_TICK_RESERVED = Array.from({ length: 26 }, (_, i) => (i === 0 ? 4294967295 : i * 65536));

const MT5_TICK_WIRE = {
  symbol: 'EURUSD', bid: 1.1, ask: 1.1001, last: 1.1,
  lastTime: '2026-12-15T10:00:00', volumeExt: 3, flags: 'Bid, Ask',
  reserved: MT5_TICK_RESERVED,
} satisfies MT5TickPayload;

describe('MT4 payload wire forms', () => {
  test('a trade record arrives complete, byte arrays as Base64 and enums as names', async () => {
    expect(await firstFrom((c) => c.streamTrades(), TRADE_WIRE)).toEqual(TRADE_WIRE);
  });

  test('a user record carries the credentials and reserved blocks as Base64 strings', async () => {
    const seen = await firstFrom<UserUpdatePayload>((c) => c.streamUserUpdates(), USER_WIRE);
    expect(seen).toEqual(USER_WIRE);
    expect(seen.password).toBe('AAAAAAAAAAAAAAAAAAAAAA==');
    // * The reserved block and the flag words keep the server's exact values: bytes stay Base64,
    // * an integer flag is not flattened to a boolean.
    expect(typeof seen.reserved2).toBe('string');
    expect(seen.reserved2).toBe('AAAAAAAAAAAAAAAAAAAAAA==');
    expect(seen.enableChangePassword).toBe(-1);
    expect(seen.enableOtp).toBe(3);
    expect(seen.sendReports).toBe(3);
  });

  test('a symbol record carries the nested weekday sessions and the enum fields', async () => {
    const seen = await firstFrom<SymbolUpdatePayload>((c) => c.streamSymbolUpdates(), SYMBOL_WIRE);
    expect(seen).toEqual(SYMBOL_WIRE);
    expect(seen.sessions).toHaveLength(7);
    expect(seen.sessions![1]!.quote[0]).toEqual(MT4_SESSION);
    expect(seen.sessions![1]!.quote[0]!.align).toEqual(MT4_ALIGN);
    // * A zeroed window the platform pads the day with carries no alignment block.
    expect(seen.sessions![1]!.quote[1]!.align).toBeUndefined();
  });

  test('the new enum fields accept a number, a name and a lowercase name', async () => {
    const tradeCases: Array<[keyof TradeUpdatePayload, unknown, string]> = [
      ['state', 0, 'OpenNormal'],
      ['state', 'closednormal', 'ClosedNormal'],
      ['reason', 2, 'Dealer'],
      ['activationType', 1, 'SL'],
    ];
    for (const [field, wire, expected] of tradeCases) {
      const seen = await firstFrom((c) => c.streamTrades(), { ...TRADE_WIRE, [field]: wire });
      expect(seen[field]).toBe(expected);
    }

    const symbolCases: Array<[keyof SymbolUpdatePayload, unknown, string]> = [
      ['profitCalculationMode', 2, 'Futures'],
      ['symbolExecMode', 1, 'Instant'],
      ['swapType', 3, 'MarginCurrency'],
      ['gtcMode', 2, 'DailyNoStops'],
      ['marginCalculationMode', 4, 'CFDLeverage'],
      ['swapType', 'not-a-swap', 'not-a-swap'],
    ];
    for (const [field, wire, expected] of symbolCases) {
      const seen = await firstFrom<SymbolUpdatePayload>(
        (c) => c.streamSymbolUpdates(), { ...SYMBOL_WIRE, [field]: wire });
      expect(seen[field]).toBe(expected);
    }
  });
});

describe('MT5 payload wire forms', () => {
  test('OnUser arrives complete, credentials included', async () => {
    const client = new MT5V2SignalRClient(base);
    const seen = await firstEvent<MT5UserUpdatePayload>(client, (h) => client.onUser(h), 'OnUser', MT5_USER_WIRE);
    expect(seen).toEqual(MT5_USER_WIRE);
    expect(seen.kind).toBe('Restored');
    // * The wire names keep the server's spelling, including the capital `ID` of `visitorID`.
    expect(Object.keys(seen)).toContain('visitorID');
    expect(seen.visitorID).toBe('18446744073709551615');
    expect(typeof seen.visitorID).toBe('string');
    expect(seen.limitOrders).toBe(25);
    expect(seen.limitPositionsValue).toBe(100000);
    expect(seen.externalAccounts).toEqual([
      { gatewayId: '18446744073709551615', account: 'EXT-EXACT-7' },
      { gatewayId: '00000000000000000042', account: 'EXT-EXACT-8' },
    ]);
    expect(typeof seen.externalAccounts![0]!.gatewayId).toBe('string');
  });

  test('OnDeal arrives complete with the gateway and market fields', async () => {
    const client = new MT5V2SignalRClient(base);
    const seen = await firstEvent<MT5DealUpdatePayload>(client, (h) => client.onDeal(h), 'OnDeal', MT5_DEAL_WIRE);
    expect(seen).toEqual(MT5_DEAL_WIRE);
    expect(seen.modificationFlags).toBe('Price, Volume');
  });

  test('OnOrder arrives complete with the activation fields', async () => {
    const client = new MT5V2SignalRClient(base);
    const seen = await firstEvent<MT5OrderUpdatePayload>(client, (h) => client.onOrder(h), 'OnOrder', MT5_ORDER_WIRE);
    expect(seen).toEqual(MT5_ORDER_WIRE);
    expect(seen.positionById).toBe(7001);
  });

  test('OnPosition arrives complete with the instrument fields', async () => {
    const client = new MT5V2SignalRClient(base);
    const seen = await firstEvent<MT5PositionUpdatePayload>(
      client, (h) => client.onPosition(h), 'OnPosition', MT5_POSITION_WIRE);
    expect(seen).toEqual(MT5_POSITION_WIRE);
    expect(seen.digitsCurrency).toBe(2);
  });

  test('OnSymbol keeps dictionaries, 2-D session lists and flag names', async () => {
    const client = new MT5V2SignalRClient(base);
    const seen = await firstEvent<MT5SymbolUpdatePayload>(
      client, (h) => client.onSymbol(h), 'OnSymbol', MT5_SYMBOL_WIRE);
    expect(seen).toEqual(MT5_SYMBOL_WIRE);
    expect(seen.marginRateInitial).toEqual({ Forex: 0.5, CFDIndex: 0.2 });
    expect(seen.sessionQuote).toHaveLength(7);
    expect(seen.sessionQuote![3]![0]!.closeMinutes).toBe(59);
    expect(seen.tickFlags).toBe('Bid, Ask');
  });

  test('apiData keeps the 16-digit hex bit pattern as a string and stays null when empty', async () => {
    const userClient = new MT5V2SignalRClient(base);
    const user = await firstEvent<MT5UserUpdatePayload>(
      userClient, (h) => userClient.onUser(h), 'OnUser', MT5_USER_WIRE);
    expect(user.apiData).toEqual([
      { appId: 1, id: 1, bits: '40934a456d5cfaad' },
      { appId: 4095, id: 15, bits: 'ffffffffffffffff' },
    ]);
    for (const entry of user.apiData!) {
      expect(typeof entry.bits).toBe('string');
      expect(entry.bits).toMatch(/^[0-9a-f]{16}$/);
    }

    const dealClient = new MT5V2SignalRClient(base);
    const deal = await firstEvent<MT5DealUpdatePayload>(
      dealClient, (h) => dealClient.onDeal(h), 'OnDeal', MT5_DEAL_WIRE);
    expect(deal.apiData).toEqual([{ appId: 2, id: 3, bits: '8000000000000001' }]);

    const positionClient = new MT5V2SignalRClient(base);
    const position = await firstEvent<MT5PositionUpdatePayload>(
      positionClient, (h) => positionClient.onPosition(h), 'OnPosition', MT5_POSITION_WIRE);
    expect(position.apiData![0]!.bits).toBe('0000000000000000');

    const orderClient = new MT5V2SignalRClient(base);
    const order = await firstEvent<MT5OrderUpdatePayload>(
      orderClient, (h) => orderClient.onOrder(h), 'OnOrder', MT5_ORDER_WIRE);
    expect(order.apiData).toBeNull();
  });

  test('a tick carries a non-null time, a 64-bit volume and the flag names', async () => {
    const client = new MT5V2SignalRClient(base);
    const seen = await firstEvent<MT5TickPayload>(client, (h) => client.onTick(h), 'OnTick', MT5_TICK_WIRE);
    expect(seen).toEqual(MT5_TICK_WIRE);
    expect(seen.reserved).toHaveLength(26);
    expect(seen.reserved![0]).toBe(4294967295);
  });
});

describe('payloads from a server without the added fields', () => {
  // * Exactly the 0.9.0 shape of an MT4 trade record.
  const LEGACY_TRADE = {
    kind: 'Added', order: 1, login: 1, symbol: 'EURUSD', cmd: 'Buy',
    volumeLots: 0.1, openPrice: 1.1, openTime: '2026-12-15T10:00:00',
    sl: 0, tp: 0, closePrice: 0, closeTime: '2026-12-15T10:05:00',
    commission: 0, storage: 0, profit: 0, taxes: 0, comment: '',
  } satisfies TradeUpdatePayload;

  test('MT4 trade: the old shape arrives as sent and no default is filled in', async () => {
    const seen = await firstFrom((c) => c.streamTrades(), LEGACY_TRADE);
    expect(seen).toEqual(LEGACY_TRADE);
    expect('state' in seen).toBe(false);
  });

  test('MT5 deal: the fields added later stay absent', async () => {
    const {
      obsoleteValue, priceGateway, actionGateway, volumeGatewayExt,
      marketBid, marketAsk, marketLast, modificationFlags, apiData, ...legacy
    } = MT5_DEAL_WIRE;
    const legacyDeal: MT5DealUpdatePayload = legacy;
    const client = new MT5V2SignalRClient(base);
    const seen = await firstEvent<MT5DealUpdatePayload>(
      client, (h) => client.onDeal(h), 'OnDeal', legacyDeal);
    expect(seen).toEqual(legacyDeal);
    expect('apiData' in seen).toBe(false);
  });

  test('MT5 tick: a null time from an older server is delivered as null', async () => {
    const client = new MT5V2SignalRClient(base);
    const wire = { ...MT5_TICK_WIRE, lastTime: null };
    const seen = await firstEvent<MT5TickPayload>(client, (h) => client.onTick(h), 'OnTick', wire);
    expect(seen.lastTime).toBeNull();
  });
});

// * --- Type-level pins -------------------------------------------------------------
// * These never run; `bun run typecheck` rejects the file if a wire shape regresses.

// @ts-expect-error a byte array arrives as a Base64 string, never as a number array
const convReserv: TradeUpdatePayload['convReserv'] = [1, 2];
// @ts-expect-error the order state is part of the payload
const missingState: TradeUpdatePayload = { ...TRADE_WIRE, state: undefined };
// @ts-expect-error the per-type margin rates arrive as a dictionary, not a single number
const marginRate: MT5SymbolUpdatePayload['marginRateInitial'] = 0.5;
// @ts-expect-error sessions are a list of weekday lists
const sessions: MT5SymbolUpdatePayload['sessionQuote'] = [MT5_SESSION];
// @ts-expect-error MT4 session lists are flat per weekday, not lists of lists
const mt4Sessions: SymbolUpdatePayload['sessions'] = [[MT4_SESSION]];
// @ts-expect-error bits are the hexadecimal string form of the 64 bits, not a number
const apiBits: MT5ApiDataEntry['bits'] = 4093;
// @ts-expect-error every ApiData entry carries appId, id and bits
const incompleteEntry: MT5ApiDataEntry = { appId: 1, bits: '40934a456d5cfaad' };
// @ts-expect-error apiData is a list of entries, not a single entry
const singleEntry: MT5UserUpdatePayload['apiData'] = { appId: 1, id: 1, bits: '40934a456d5cfaad' };
// * A record with no stored parameters carries null, not an empty list.
const emptyApiData: MT5UserUpdatePayload['apiData'] = null;
// @ts-expect-error the flag words are raw integers, not booleans
const boolFlag: UserUpdatePayload['enableChangePassword'] = true;
// @ts-expect-error reserved2 is the Base64 form of sixteen raw bytes, not a number array
const reservedWords: UserUpdatePayload['reserved2'] = [0, 0];
// @ts-expect-error visitorID is the decimal string of a 64-bit value, not a number
const visitorIdNumber: MT5UserUpdatePayload['visitorID'] = 42;
// @ts-expect-error gatewayId is the decimal string of a 64-bit value, not a number
const gatewayId: MT5ExternalAccount['gatewayId'] = 42;
// @ts-expect-error every external account carries the gateway and the account number
const noAccount: MT5ExternalAccount = { gatewayId: '42' };
const noExternalAccounts: MT5UserUpdatePayload['externalAccounts'] = null;

// * --- Backward compatibility ------------------------------------------------------
// * Every field added after 0.9.0 is optional, so a payload written against 0.9.0 — the shape
// * without any of them — must still satisfy the type. `LegacyShape` drops exactly the optional
// * properties; if a newly added field were made required instead, the assertions below stop
// * compiling.
type LegacyShape<T> = { [K in keyof T as {} extends Pick<T, K> ? never : K]: T[K] };

// * `Accepts<A, B>` fails to compile unless `A` is assignable to `B`.
type Accepts<A extends B, B> = A;

export type LegacyShapesAccepted = [
  Accepts<LegacyShape<TradeUpdatePayload>, TradeUpdatePayload>,
  Accepts<LegacyShape<UserUpdatePayload>, UserUpdatePayload>,
  Accepts<LegacyShape<SymbolUpdatePayload>, SymbolUpdatePayload>,
  Accepts<LegacyShape<MT5UserUpdatePayload>, MT5UserUpdatePayload>,
  Accepts<LegacyShape<MT5DealUpdatePayload>, MT5DealUpdatePayload>,
  Accepts<LegacyShape<MT5OrderUpdatePayload>, MT5OrderUpdatePayload>,
  Accepts<LegacyShape<MT5PositionUpdatePayload>, MT5PositionUpdatePayload>,
  Accepts<LegacyShape<MT5SymbolUpdatePayload>, MT5SymbolUpdatePayload>,
];
// * A 0.9.0 tick could carry a null time; that shape must still compile.
const legacyTickTime: MT5TickPayload['lastTime'] = null;

export const typePins = [
  convReserv, missingState, marginRate, sessions, mt4Sessions,
  apiBits, incompleteEntry, singleEntry, emptyApiData,
  boolFlag, reservedWords, visitorIdNumber, gatewayId, noAccount, noExternalAccounts,
  legacyTickTime,
];
