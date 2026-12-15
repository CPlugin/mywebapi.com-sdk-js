// SignalR client for the MT4 v2 hub at `/hubs/mt4/v2`.
//
// `@microsoft/signalr` is a required runtime dependency and is externalized
// from the SDK bundle so applications can pin the official implementation.
//
// Why a sibling class instead of bolting onto `MT4V2Client`:
//   - SignalR holds a long-lived `HubConnection` object and a reconnect loop;
//     the REST client is stateless. Mixing the two lifecycles makes the REST
//     client harder to dispose and harder to test.
//   - Consumers who want only one transport pay only for that transport's
//     dependency surface.
//   - Both clients accept the same `MT4V2ClientOptions` shape, so a typical
//     application constructs the REST one first, then passes the SAME options
//     object into `MT4V2SignalRClient` — token cache is shared via the provider.

import type { TokenProvider } from './auth';
import type { MT4V2ClientOptions } from './client';
// * The hub sends the same C# enums as the REST surface, so their members come from the generated
// *   models instead of a second hand-kept list: `bun run generate` refreshes both at once.
import { ActivationType } from './generated/model/activationType';
import { GTCMode } from './generated/model/gTCMode';
import { MarginCalculationMode } from './generated/model/marginCalculationMode';
import { MarginControllingType } from './generated/model/marginControllingType';
import { MarginLevelType } from './generated/model/marginLevelType';
import { ProfitCalculationMode } from './generated/model/profitCalculationMode';
import { SwapType } from './generated/model/swapType';
import { SymbolExecMode } from './generated/model/symbolExecMode';
import { TradeCommand } from './generated/model/tradeCommand';
import { TradeMode } from './generated/model/tradeMode';
import { TradeRecordReason } from './generated/model/tradeRecordReason';
import { TradeRecordState } from './generated/model/tradeRecordState';
import {
  MT4V2SignalRError,
  RealtimeHubClient,
  withEnumNames,
  type SignalRClientExtras,
} from './signalr.core';

export type {
  ActivationType,
  GTCMode,
  MarginCalculationMode,
  MarginControllingType,
  MarginLevelType,
  ProfitCalculationMode,
  SwapType,
  SymbolExecMode,
  TradeCommand,
  TradeMode,
  TradeRecordReason,
  TradeRecordState,
};

// * The error class and the shared options live in `signalr.core.ts`; they stay importable from here.
export { MT4V2SignalRError };
export type { SignalRClientExtras };

// * --- Payload types (server contract) ---------------------------------------------
// * Names and shapes mirror `WebAPI/Hubs/MT4/v2/MT4V2Payloads.cs` exactly. Over the hub:
// *   a `byte[]` is a Base64 string, a `DateTime` is an ISO-8601 string in the trade server's
// *   time zone, an enum is its name, and a nullable server field arrives as `null`. 64-bit
// *   numbers are plain JSON numbers, so values above 2^53 lose precision.

export interface ConnectionStatusPayload {
  connected: boolean;
}

export interface TickPayload {
  symbol: string;
  bid: number;
  ask: number;
  /** ISO-8601 string when serialised over the wire; SignalR's JSON protocol
   * does not auto-revive `Date`. Parse on the consumer side if needed. */
  lastTime: string | null;
}

export interface MT4TicksBatchPayload {
  /** Instrument name the batch belongs to. */
  symbol: string;
  /** Ticks accumulated by the server during one flush, in arrival order. */
  ticks: TickPayload[];
}

/** Ticks of one or more symbols aggregated by the server over a fixed interval, oldest first. Never empty. */
export interface TicksPayload {
  ticks: TickPayload[];
}

/** Bid and ask price of one OHLC corner. Bid and ask are aggregated separately, so the pair may not come from the same tick. */
export interface BidAskPayload {
  bid: number;
  ask: number;
}

/** One candle of a symbol, aggregated from the ticks of one sampling period. */
export interface OhlcPayload {
  symbol: string;
  /** First tick of the period. */
  open: BidAskPayload;
  /** Highest bid and highest ask of the period, taken separately. */
  maximum: BidAskPayload;
  /** Lowest bid and lowest ask of the period, taken separately. */
  minimum: BidAskPayload;
  /** Last tick of the period. */
  close: BidAskPayload;
  /** ISO-8601 time of the last tick of the period. */
  lastTime: string | null;
  /** Number of ticks the candle was built from. */
  volume: number;
}

/** Candles of every symbol that ticked during one sampling period. Never empty. */
export interface TicksOhlcPayload {
  ticks: OhlcPayload[];
}

// * --- Enum values -------------------------------------------------------------------
// * Every enum field below is delivered by NAME. Older servers sent the number (declaration order);
// *   the client accepts both and case-insensitive names, and exposes the canonical name. A value it
// *   does not know is passed through as the raw value turned into a string (for example `"7"`).

export type OnlineUpdateType = 'Add' | 'Delete' | 'Update' | 'ChangeGrp';

const KIND_NAMES: readonly string[] = ['Added', 'Updated', 'Deleted'];
const ONLINE_TYPE_NAMES: readonly OnlineUpdateType[] = ['Add', 'Delete', 'Update', 'ChangeGrp'];
const CONTROLLING_TYPE_NAMES = Object.values(MarginControllingType);
const LEVEL_TYPE_NAMES = Object.values(MarginLevelType);
const TRADE_COMMAND_NAMES = Object.values(TradeCommand);
const TRADE_MODE_NAMES = Object.values(TradeMode);
const RECORD_STATE_NAMES = Object.values(TradeRecordState);
const RECORD_REASON_NAMES = Object.values(TradeRecordReason);
const ACTIVATION_TYPE_NAMES = Object.values(ActivationType);
const PROFIT_CALC_MODE_NAMES = Object.values(ProfitCalculationMode);
const SYMBOL_EXEC_MODE_NAMES = Object.values(SymbolExecMode);
const SWAP_TYPE_NAMES = Object.values(SwapType);
const GTC_MODE_NAMES = Object.values(GTCMode);
const MARGIN_CALC_MODE_NAMES = Object.values(MarginCalculationMode);

const marginEnumNames = <P extends object>(p: P): P =>
  withEnumNames(p, { controllingType: CONTROLLING_TYPE_NAMES, levelType: LEVEL_TYPE_NAMES } as { [K in keyof P]?: readonly string[] });
const tradeRecordEnumNames = <P extends object>(p: P): P =>
  withEnumNames(p, {
    kind: KIND_NAMES,
    cmd: TRADE_COMMAND_NAMES,
    state: RECORD_STATE_NAMES,
    reason: RECORD_REASON_NAMES,
    activationType: ACTIVATION_TYPE_NAMES,
  } as { [K in keyof P]?: readonly string[] });
const symbolEnumNames = <P extends object>(p: P): P =>
  withEnumNames(p, {
    kind: KIND_NAMES,
    tradeMode: TRADE_MODE_NAMES,
    profitCalculationMode: PROFIT_CALC_MODE_NAMES,
    symbolExecMode: SYMBOL_EXEC_MODE_NAMES,
    swapType: SWAP_TYPE_NAMES,
    gtcMode: GTC_MODE_NAMES,
    marginCalculationMode: MARGIN_CALC_MODE_NAMES,
  } as { [K in keyof P]?: readonly string[] });

export interface MarginCallPayload {
  login: number;
  group: string | null;
  leverage: number;
  updated: number;
  balance: number;
  equity: number;
  volumeLots: number;
  margin: number;
  free: number;
  level: number;
  /** How the margin level is measured. Arrives as a name; a number from an older server is accepted and turned into the name. */
  controllingType: MarginControllingType;
  /** Margin state of the account. Arrives as a name; a number from an older server is accepted and turned into the name. */
  levelType: MarginLevelType;
}

export type TradeUpdateKind = 'Added' | 'Updated' | 'Deleted';

export interface TradeUpdatePayload {
  kind: TradeUpdateKind;
  order: number;
  login: number;
  symbol: string;
  /** Trade command. Arrives as a name; a number from an older server is accepted and turned into the name. */
  cmd: TradeCommand;
  volumeLots: number;
  openPrice: number;
  openTime: string;
  /** Stop-loss price; 0 when none is set. */
  sl: number;
  /** Take-profit price; 0 when none is set. */
  tp: number;
  closePrice: number;
  closeTime: string;
  commission: number;
  storage: number;
  profit: number;
  taxes: number;
  comment: string;
  /** State of the order as reported by the trade server. */
  state?: TradeRecordState;
  /** Why the order was created. */
  reason?: TradeRecordReason;
  /** How a pending order is activated. */
  activationType?: ActivationType;
  /** Magic number assigned by the expert advisor; 0 when none is set. */
  magic?: number;
  /** Margin rate applied to the order. */
  marginRate?: number;
  /** Price precision of the instrument at the time of the event. */
  digits?: number;
  /** Expiration time of a pending order; null when the order does not expire. */
  expiration?: string | null;
  /** When the trade server last changed the record. */
  timeStamp?: string;
  /** Agent commission charged. */
  commissionAgent?: number;
  /** Volume executed at the gateway, in the server's units. */
  gatewayVolume?: number;
  /** Volume executed at the gateway, in lots. */
  gatewayVolumeLots?: number;
  /** Order number assigned by the gateway. */
  gatewayOrder?: number;
  /** Open price assigned by the gateway. */
  gatewayOpenPrice?: number;
  /** Close price assigned by the gateway. */
  gatewayClosePrice?: number;
  /** Currency conversion rates recorded with the order. */
  convRates?: number[];
  /** Reserved conversion bytes recorded with the order, as a Base64 string (the wire form of a byte array). */
  convReserv?: string;
  /** API data blocks recorded with the order. */
  apiData?: number[];
}

export type UserUpdateKind = 'Added' | 'Updated' | 'Deleted';

export interface UserUpdatePayload {
  kind: UserUpdateKind;
  login: number;
  group: string;
  name: string;
  country: string;
  leverage: number;
  balance: number;
  credit: number;
  enabled: boolean;
  /** `true` when the account may log in but not trade. */
  readOnly: boolean;
  regDate: string;
  lastDate: string;
  email: string;
  phone: string;
  comment: string;
  /** Raw enable-flags bitfield of the account. */
  enableFlags?: number;
  /** Raw password-change flag of the account record: 0 disallows, any other value allows (the trade server
   *  also reports values above 1). */
  enableChangePassword?: number;
  /** Raw one-time-password flag of the account record: 0 disabled, any other value enabled (the trade
   *  server also reports values above 1). */
  enableOtp?: number;
  /** Reserved enable-flag words of the account record. */
  enableReserved?: number[];
  /** When the account record was last changed. */
  timeStamp?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  address?: string;
  leadSource?: string;
  /** Additional identifier of the account holder. */
  id?: string;
  /** Free-form account status carried by the server. */
  status?: string;
  /** Login of the agent account, 0 when the account is not an agent's client. */
  agentAccount?: number;
  /** Last known IPv4 address of the account in integer form. */
  lastIp?: number;
  prevMonthBalance?: number;
  prevBalance?: number;
  interestRate?: number;
  taxes?: number;
  prevMonthEquity?: number;
  prevEquity?: number;
  /** Reserved block of the account record: the platform's two 64-bit values as sixteen raw bytes, Base64 on
   *  the wire (the wire form of a byte array). The bits are not numbers and are published unchanged. */
  reserved2?: string;
  /** Raw report-delivery flag of the account record: 0 off, any other value on (the trade server also
   *  reports values above 1). */
  sendReports?: number;
  /** Colour assigned to the account in the manager terminal. */
  userColor?: number;
  /** Reserved bytes of the account record, as a Base64 string (the wire form of a byte array). */
  unused?: string;
  /** Account password (the platform's fixed 16 bytes), as a Base64 string. */
  password?: string;
  /** Investor (read-only) password, as a Base64 string. */
  passwordInvestor?: string;
  /** Phone password of the account. */
  passwordPhone?: string;
  /** One-time-password secret (the platform's fixed 32 bytes), as a Base64 string. */
  otpSecret?: string;
  /** API data bytes of the account record, as a Base64 string. */
  apiData?: string;
  /** Secure reserved block of the account record. */
  secureReserved?: string;
  /** MetaQuotes ID of the terminal last associated with the account. */
  mqid?: number;
}

export type SymbolUpdateKind = 'Added' | 'Updated' | 'Deleted';

export interface SymbolUpdatePayload {
  kind: SymbolUpdateKind;
  symbol: string;
  description: string;
  currency: string;
  digits: number;
  /** Trading permission of the symbol. Arrives as a name; a number from an older server is accepted and turned into the name. */
  tradeMode: TradeMode;
  spread: number;
  stopsLevel: number;
  freezeLevel: number;
  contractSize: number;
  tickValue: number;
  tickSize: number;
  marginInitial: number;
  marginMaintenance: number;
  /** Data feed the quotes of the symbol come from. */
  source?: string;
  /** Symbol type identifier as reported by the trade server. */
  type?: number;
  /** Background colour of the symbol in the terminal, as a BGR integer. */
  backgroundColor?: number;
  /** Tick counter of the symbol. */
  count?: number;
  /** Tick counter of the symbol as the data feed reports it. */
  countOriginal?: number;
  /** Whether quotes arrive in real time; 0 when they are delayed. */
  realtime?: number;
  /** When quoting of the symbol starts. */
  starting?: string;
  /** When quoting of the symbol expires. */
  expiration?: string;
  /** How profit and margin are calculated for the symbol. */
  profitCalculationMode?: ProfitCalculationMode;
  /** Reserved profit-calculation word of the symbol record. */
  profitReserved?: number;
  /** Tick filter type of the symbol. */
  filter?: number;
  filterCounter?: number;
  /** Tick filter price-change limit. */
  filterLimit?: number;
  /** Tick filter smoothing factor. */
  filterSmoothing?: number;
  /** Reserved tick-filter value of the symbol record. */
  filterReserved?: number;
  /** Whether the trade server logs events of the symbol. */
  logging?: number;
  /** Spread balance in points. */
  spreadBalance?: number;
  /** Order execution mode of the symbol. */
  symbolExecMode?: SymbolExecMode;
  /** 0 = swaps disabled, non-zero = enabled. */
  swapEnable?: number;
  /** How swaps are charged on the symbol. */
  swapType?: SwapType;
  swapLong?: number;
  swapShort?: number;
  /** Weekday (1-7) the triple swap is charged on. */
  swapRollover3Days?: number;
  /** How good-till-cancelled orders are handled. */
  gtcMode?: GTCMode;
  /** How margin is calculated for the symbol. */
  marginCalculationMode?: MarginCalculationMode;
  /** Hedged margin per lot. */
  marginHedged?: number;
  /** Divider applied when calculating margin. */
  marginDivider?: number;
  /** Percentage charged as commission on the symbol. */
  percentage?: number;
  /** Size of one point in price units. */
  point?: number;
  /** Price multiplier applied to the symbol's quotes. */
  multiply?: number;
  bidTickValue?: number;
  askTickValue?: number;
  /** 0 = long and short positions allowed, non-zero = long only. */
  longOnly?: number;
  /** Maximum volume of one instant-execution request; 0 = unlimited. */
  instantMaxVolume?: number;
  /** Currency margin is calculated in, when it differs from the deposit currency. */
  marginCurrency?: string;
  /** Strong hedged margin per lot. */
  marginHedgedStrong?: number;
  /** Value date of the instrument. */
  valueDate?: string;
  /** Quotes delay in seconds; 0 = real time. */
  quotesDelay?: number;
  /** 0 = standard swap charging, non-zero = use the open price. */
  swapOpenPrice?: number;
  /** 0 = swap, non-zero = variation margin. */
  swapVariationMargin?: number;
  /** Quote and trade sessions of the symbol, one entry per weekday, Sunday first. */
  sessions?: MT4SymbolDaySessionsPayload[];
  /** Reserved words of the symbol record. */
  unused?: number[];
  /** Reserved words of the symbol record used by external systems. */
  externalUnused?: number[];
}

/** Quote and trade sessions of a symbol for one weekday. */
export interface MT4SymbolDaySessionsPayload {
  /** Weekday: 0 = Sunday, 1 = Monday, …, 6 = Saturday. */
  dayOfWeek: number;
  /** Whether quote sessions roll over midnight. */
  quoteOvernight: number;
  /** Whether trade sessions roll over midnight. */
  tradeOvernight: number;
  /** Reserved words of the weekday record. */
  reserved: number[];
  /** Quote (price) session windows of the day, in the server's positional order; unused slots are present as zeroed windows. */
  quote: MT4SymbolSessionPayload[];
  /** Trade (order acceptance) session windows of the day, in the server's positional order; unused slots are present as zeroed windows. */
  trade: MT4SymbolSessionPayload[];
}

/** One open/close window of a symbol's quoting or trading session. */
export interface MT4SymbolSessionPayload {
  /** Session opens at this hour (0-23). */
  openHour: number;
  /** Session opens at this minute (0-59). */
  openMinute: number;
  /** Session closes at this hour (0-23). */
  closeHour: number;
  /** Session closes at this minute (0-59). */
  closeMinute: number;
  /** Alignment block the platform carries with the window, returned exactly as stored; always 7 elements. */
  align?: number[];
}

/** Margin-level snapshots of several accounts, sent once per sampling period. */
export interface MarginUpdatesPayload {
  margins: MarginCallPayload[];
}

/** An account went online (`Add`) or offline (`Delete`). Arrives as a name; a number from an older server is accepted and turned into the name. */
export interface OnlineUpdatePayload {
  type: OnlineUpdateType;
  login: number;
}

// * --- Options ---------------------------------------------------------------------
// * MT4V2ClientOptions is a discriminated union (`{token}` vs `{clientId,…}`);
// *   TypeScript forbids `interface extends` on union types, so we union the
// *   intersection of each branch with the extras.
// *
// * Three option branches exist:
// *   1. `{ tokenProvider, baseUrl }` — injected provider (shared from CPluginWebApiClient).
// *      Checked FIRST so the SDK's cached provider takes priority over the legacy forms.
// *   2. `{ token }` — static bearer string.
// *   3. `{ clientId, clientSecret, identityUrl }` — client-credentials flow.
// *
// * All branches additionally accept `SignalRClientExtras` (hubUrl override, logger, reconnect).
export type MT4V2SignalRClientOptions =
  | ({ tokenProvider: TokenProvider; baseUrl: string; tradePlatform: string } & SignalRClientExtras)
  | (MT4V2ClientOptions & SignalRClientExtras);

// * --- Client class ----------------------------------------------------------------

/**
 * SignalR wrapper around `/hubs/mt4/v2`. Holds a single `HubConnection` and exposes
 * typed callback and stream helpers.
 *
 * Lifecycle:
 * 1. `new MT4V2SignalRClient(opts)` — synchronous; resolves the token provider and
 *    pre-computes the hub URL but does NOT open a socket.
 * 2. Register callbacks via `onMT4ConnectionStatus()` / `onTick()` — MAY be called
 *    before `start()`. Registering before `start()` is recommended so no early
 *    server push (e.g. the post-handshake `OnMT4ConnectionStatus`) is missed.
 * 3. `await client.start()` — opens the connection. Auth token is fetched via the
 *    provider's `getToken()`; `tradePlatform` is appended to the URL. All callbacks
 *    registered before `start()` are attached to the `HubConnection` before the socket
 *    opens, guaranteeing they are in place before any server push arrives.
 * 4. Use `streamTicks()` / `streamMarginCallUpdates()` / etc. to consume server
 *    streams. Each helper returns an `AsyncIterable<T>` for easy `for await` use.
 *    Stream helpers require an open connection — call them after `start()`.
 * 5. A lost connection is re-established automatically: see `onReconnecting`,
 *    `onReconnected` and `onClosed`. Active `subscribeTo…` calls are replayed and open
 *    streams continue; events that happened during the outage are not replayed by the
 *    server, so reconcile with the REST reads when `onReconnected` fires.
 * 6. `await client.stop()` — closes the connection.
 */
export class MT4V2SignalRClient extends RealtimeHubClient {
  constructor(opts: MT4V2SignalRClientOptions) {
    super(opts, '/hubs/mt4/v2', 'OnMT4ConnectionStatus');
  }

  // * --- Callback-style ticks ----------------------------------------------------

  /** Subscribe to `OnTick` callbacks. Pair with `subscribeToTicks(symbol)`.
   *  May be called before or after `start()` — registering before is recommended
   *  so no early server push is missed. */
  onTick(handler: (payload: TickPayload) => void): void {
    this.listen('OnTick', handler);
  }

  /** Subscribe to `OnTicksBatch` callbacks. Pair with `subscribeToTicksBatch(symbol)`.
   *  A batch carries every tick the server accumulated during one interval; a
   *  connection subscribed to batches does not receive per-tick `OnTick` events.
   *  May be called before or after `start()` — registering before is recommended
   *  so no early batch is missed. */
  onTicksBatch(handler: (payload: MT4TicksBatchPayload) => void): void {
    this.listen('OnTicksBatch', handler);
  }

  /** Subscribe to `OnTicks` callbacks. Pair with `subscribeToAllTicks()`. Each event carries the ticks of every
   *  symbol the server aggregated over one interval. */
  onTicks(handler: (payload: TicksPayload) => void): void {
    this.listen('OnTicks', handler);
  }

  /** Subscribe to `OnTicksOHLC` callbacks. Pair with `subscribeToTicksOHLC(periodSeconds)`. */
  onTicksOHLC(handler: (payload: TicksOhlcPayload) => void): void {
    this.listen('OnTicksOHLC', handler);
  }

  /** Subscribe to `OnMarginUpdate` callbacks. Pair with `subscribeToMarginUpdates()`. */
  onMarginUpdate(handler: (payload: MarginUpdatesPayload) => void): void {
    this.listen<MarginUpdatesPayload>('OnMarginUpdate', handler, (p) =>
      p && Array.isArray(p.margins) ? { ...p, margins: p.margins.map(marginEnumNames) } : p);
  }

  /** Subscribe to `OnOnlineUpdate` callbacks. Pair with `subscribeToOnlineUpdates()`. */
  onOnlineUpdate(handler: (payload: OnlineUpdatePayload) => void): void {
    this.listen<OnlineUpdatePayload>('OnOnlineUpdate', handler, (p) => withEnumNames(p, { type: ONLINE_TYPE_NAMES }));
  }

  /** Subscribe to `OnSymbolUpdate` callbacks. Pair with `subscribeToSymbols()`. */
  onSymbolUpdate(handler: (payload: SymbolUpdatePayload) => void): void {
    this.listen('OnSymbolUpdate', handler, symbolEnumNames);
  }

  /** Subscribe to `OnMT4ConnectionStatus` callbacks. The server pushes one such
   *  event right after the handshake completes, including after every reconnect.
   *  May be called before or after `start()` — registering before `start()` is
   *  strongly recommended to avoid missing the initial post-handshake push. */
  onMT4ConnectionStatus(handler: (payload: ConnectionStatusPayload) => void): void {
    this.listen('OnMT4ConnectionStatus', handler);
  }

  /** Subscribe the connection to a per-symbol tick stream. Server will push
   *  `OnTick` callbacks for every tick of that symbol until unsubscribed. The subscription is
   *  replayed after a reconnect. */
  async subscribeToTicks(symbol: string): Promise<void> {
    await this.subscribeTo(`SubscribeToTicks:${symbol}`, 'SubscribeToTicks', [symbol]);
  }

  async unsubscribeFromTicks(symbol: string): Promise<void> {
    await this.unsubscribeFrom(`SubscribeToTicks:${symbol}`, 'UnsubscribeFromTicks', [symbol]);
  }

  /** Subscribe the connection to batched ticks of one symbol. The server sends
   *  one `OnTicksBatch` event every `intervalMs` milliseconds (20–60000, default 200)
   *  or as soon as `maxBatchSize` ticks are buffered (1–10000, default 200).
   *  While subscribed, per-tick `OnTick` events are not delivered for that symbol.
   *  Repeating the call for the same symbol replaces the previous subscription, so
   *  the new interval and size take effect. The subscription lasts until
   *  `unsubscribeFromTicksBatch(symbol)` or `stop()`, and is replayed after a reconnect.
   *  Out-of-range values are rejected by the server. */
  async subscribeToTicksBatch(symbol: string, intervalMs = 200, maxBatchSize = 200): Promise<void> {
    await this.subscribeTo(
      `SubscribeToTicksBatch:${symbol}`, 'SubscribeToTicksBatch', [symbol, intervalMs, maxBatchSize]);
  }

  /** Stop the batched tick stream started by `subscribeToTicksBatch(symbol)`. */
  async unsubscribeFromTicksBatch(symbol: string): Promise<void> {
    await this.unsubscribeFrom(`SubscribeToTicksBatch:${symbol}`, 'UnsubscribeFromTicksBatch', [symbol]);
  }

  /** Subscribe the connection to the ticks of every symbol of the trade platform. The server batches them
   *  and sends `OnTicks` events (see `onTicks`). Repeating the call changes nothing. The subscription is
   *  replayed after a reconnect. */
  async subscribeToAllTicks(): Promise<void> {
    await this.subscribeTo('SubscribeToAllTicks', 'SubscribeToAllTicks');
  }

  /** Stop the all-symbol tick subscription. Per-symbol subscriptions stay in place. */
  async unsubscribeFromAllTicks(): Promise<void> {
    await this.unsubscribeFrom('SubscribeToAllTicks', 'UnsubscribeFromAllTicks');
  }

  /** Subscribe the connection to OHLC candles of every symbol that ticked, one `OnTicksOHLC` event per
   *  `periodSeconds` (a whole number from 1 to 60, default 60; anything else throws `MT4V2SignalRError`
   *  without calling the server). Repeating the call replaces the previous period. The subscription is
   *  replayed after a reconnect. */
  async subscribeToTicksOHLC(periodSeconds = 60): Promise<void> {
    if (!Number.isInteger(periodSeconds) || periodSeconds < 1 || periodSeconds > 60)
      throw new MT4V2SignalRError('periodSeconds must be a whole number from 1 to 60');
    await this.subscribeTo('SubscribeToTicksOHLC', 'SubscribeToTicksOHLC', [periodSeconds]);
  }

  /** Stop the candle subscription started by `subscribeToTicksOHLC`. */
  async unsubscribeFromTicksOHLC(): Promise<void> {
    await this.unsubscribeFrom('SubscribeToTicksOHLC', 'UnsubscribeFromTicksOHLC');
  }

  /** Subscribe the connection to margin-level snapshots of accounts: one `OnMarginUpdate` event per
   *  sampling period. Replayed after a reconnect. */
  async subscribeToMarginUpdates(): Promise<void> {
    await this.subscribeTo('SubscribeToMarginUpdates', 'SubscribeToMarginUpdates');
  }

  /** Stop the margin subscription started by `subscribeToMarginUpdates`. */
  async unsubscribeFromMarginUpdates(): Promise<void> {
    await this.unsubscribeFrom('SubscribeToMarginUpdates', 'UnsubscribeFromMarginUpdates');
  }

  /** Subscribe the connection to accounts going online or offline (`OnOnlineUpdate`). Replayed after a reconnect. */
  async subscribeToOnlineUpdates(): Promise<void> {
    await this.subscribeTo('SubscribeToOnlineUpdates', 'SubscribeToOnlineUpdates');
  }

  /** Stop the subscription started by `subscribeToOnlineUpdates`. */
  async unsubscribeFromOnlineUpdates(): Promise<void> {
    await this.unsubscribeFrom('SubscribeToOnlineUpdates', 'UnsubscribeFromOnlineUpdates');
  }

  /** Subscribe the connection to symbol configuration changes (`OnSymbolUpdate`). Replayed after a reconnect. */
  async subscribeToSymbols(): Promise<void> {
    await this.subscribeTo('SubscribeToSymbols', 'SubscribeToSymbols');
  }

  /** Stop the subscription started by `subscribeToSymbols`. */
  async unsubscribeFromSymbols(): Promise<void> {
    await this.unsubscribeFrom('SubscribeToSymbols', 'UnsubscribeFromSymbols');
  }

  // * --- Stream-style helpers ----------------------------------------------------
  // * Each stream continues after a reconnect: the SDK invokes the stream method again on the
  // *   new connection and keeps yielding into the same iterator. It ends when the caller leaves
  // *   the loop, the client is stopped, or the server completes it or reports an error.

  /** Returns an `AsyncIterable<TickPayload>`. When `symbol` is omitted, every
   *  symbol's ticks flow through. */
  streamTicks(symbol?: string): AsyncIterable<TickPayload> {
    return this.streamOf<TickPayload>('StreamTicks', [symbol]);
  }

  /** Every tick of every symbol as an `AsyncIterable<TickPayload>` (the same feed as `streamTicks()` without a symbol). */
  streamAllTicks(): AsyncIterable<TickPayload> {
    return this.streamOf<TickPayload>('StreamAllTicks');
  }

  streamMarginCallUpdates(): AsyncIterable<MarginCallPayload> {
    return this.streamOf<MarginCallPayload>('StreamMarginCallUpdates', [], marginEnumNames);
  }

  streamTrades(): AsyncIterable<TradeUpdatePayload> {
    return this.streamOf<TradeUpdatePayload>('StreamTrades', [], tradeRecordEnumNames);
  }

  streamUserUpdates(): AsyncIterable<UserUpdatePayload> {
    return this.streamOf<UserUpdatePayload>('StreamUserUpdates', [], (p) =>
      withEnumNames(p, { kind: KIND_NAMES }));
  }

  streamSymbolUpdates(): AsyncIterable<SymbolUpdatePayload> {
    return this.streamOf<SymbolUpdatePayload>('StreamSymbolUpdates', [], symbolEnumNames);
  }
}
