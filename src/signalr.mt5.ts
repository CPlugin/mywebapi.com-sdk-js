// SignalR client for the MT5 v2 hub at `/hubs/mt5/v2`.
//
// `@microsoft/signalr` is a required runtime dependency and is externalized
// from the SDK bundle so applications can pin the official implementation.
//
// * MT5 v2 real-time scope: connection status, ticks (callback, batched and stream models),
//   the margin-call stream, and record updates of users, deals, orders, positions and symbols
//   (subscribe, then receive `OnUser` / `OnDeal` / `OnOrder` / `OnPosition` / `OnSymbol` and
//   their clean and sync markers). This matches the live hub contract in
//   `WebAPI/Hubs/MT5/v2/MT5V2.cs` and `IMT5V2HubClient.cs`.

import type { TokenProvider } from './auth';
import type { MT4V2ClientOptions } from './client';
import { RealtimeHubClient, withEnumNames } from './signalr.core';
import type { SignalRClientExtras } from './signalr.core';

// * --- Payload types (server contract) ---------------------------------------------
// * Names and shapes mirror `WebAPI/Hubs/MT5/v2/MT5V2Payloads.cs` exactly.

export interface MT5ConnectionStatusPayload {
  connected: boolean;
}

export interface MT5MarginCallPayload {
  login:     number;
  type:      string;
  direction: string;
}

export interface MT5TickPayload {
  /** Instrument name as reported by the trade server. */
  symbol: string;
  /** Best bid price of the tick. */
  bid: number;
  /** Best ask price of the tick. */
  ask: number;
  /** Price of the last committed transaction; zero when the price feed carries none. */
  last: number;
  /** ISO-8601 string when serialised over the wire; SignalR's JSON protocol
   *  does not auto-revive `Date`. Parse on the consumer side if needed. */
  lastTime: string | null;
  /** Tick volume with extended precision, as supplied by the data provider. */
  volumeExt: number;
  /** Names of the set tick flags joined by `", "`, for example `Bid, Ask`. */
  flags: string;
}

export interface MT5TicksBatchPayload {
  /** Instrument name the batch belongs to. */
  symbol: string;
  /** Ticks accumulated by the server during one flush, in arrival order. */
  ticks: MT5TickPayload[];
}

// * --- Record updates -----------------------------------------------------------------
// * Names and shapes mirror `WebAPI/Hubs/MT5/v2/MT5V2Payloads.cs`. Wire names are camelCase.
// *   Nullable server fields arrive as `null`. Times are ISO-8601 strings in the trade server's
// *   time zone. 64-bit identifiers are plain JSON numbers.

/** What happened to a record. */
export type MT5UpdateKind = 'Added' | 'Updated' | 'Deleted';
/** What happened to an account record; the trade server also reports archival and restoration. */
export type MT5UserUpdateKind = MT5UpdateKind | 'Archived' | 'Restored';

// * Older servers send the `kind` enums as numbers (declaration order of the server enums), newer ones
// *   as names; the client accepts both (names case-insensitively) and exposes the name. An unknown
// *   value is passed through as the raw value turned into a string.
const UPDATE_KIND_NAMES: readonly MT5UpdateKind[] = ['Added', 'Updated', 'Deleted'];
const USER_KIND_NAMES: readonly MT5UserUpdateKind[] = ['Added', 'Updated', 'Deleted', 'Archived', 'Restored'];

function withKindName<P extends { kind: unknown }>(payload: P, names: readonly string[]): P {
  return withEnumNames(payload, { kind: names } as { [K in keyof P]?: readonly string[] });
}

/** All cached records of one account were dropped: forget everything held for that login until fresh events arrive. */
export interface MT5CleanPayload {
  login: number;
}

/** The trade server finished pushing a full snapshot, so the view built from the events is complete. Carries no fields. */
export type MT5SyncPayload = Record<string, never>;

/** Account record change. Passwords, OTP secrets and the MetaQuotes ID are never sent. */
export interface MT5UserUpdatePayload {
  kind: MT5UserUpdateKind;
  login: number | null;
  group: string;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  middleName: string | null;
  company: string | null;
  country: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  status: string | null;
  comment: string | null;
  /** Names of the set account rights joined by `", "`, `"None"` when none is set. */
  rights: string | null;
  leverage: number;
  balance: number | null;
  credit: number | null;
  agent: number | null;
  clientId: number | null;
  language: number | null;
  registration: string | null;
  lastAccess: string | null;
  lastPassChange: string | null;
}

/** Deal record change. */
export interface MT5DealUpdatePayload {
  kind: MT5UpdateKind;
  deal: number;
  externalId: string | null;
  login: number | null;
  dealer: number | null;
  partyId: number | null;
  order: number | null;
  positionId: number | null;
  action: string | null;
  entry: string | null;
  reason: string | null;
  time: string | null;
  timeMsc: string | null;
  symbol: string | null;
  digits: number | null;
  digitsCurrency: number | null;
  contractSize: number | null;
  price: number | null;
  priceSl: number | null;
  priceTp: number | null;
  pricePosition: number | null;
  volume: number | null;
  volumeExt: number | null;
  volumeClosed: number | null;
  volumeClosedExt: number | null;
  profit: number | null;
  profitRaw: number | null;
  value: number | null;
  storage: number | null;
  commission: number | null;
  fee: number | null;
  rateProfit: number | null;
  rateMargin: number | null;
  tickValue: number | null;
  tickSize: number | null;
  expertId: number | null;
  comment: string | null;
  gateway: string | null;
  flags: number | null;
}

/** Order record change. */
export interface MT5OrderUpdatePayload {
  kind: MT5UpdateKind;
  order: number | null;
  externalId: string | null;
  login: number | null;
  dealer: number | null;
  partyId: number | null;
  symbol: string | null;
  digits: number | null;
  digitsCurrency: number | null;
  contractSize: number | null;
  state: string | null;
  reason: string | null;
  type: string | null;
  typeFill: string | null;
  typeTime: string | null;
  timeSetup: string | null;
  timeExpiration: string | null;
  timeDone: string | null;
  timeSetupMsc: string | null;
  timeDoneMsc: string | null;
  priceOrder: number | null;
  priceTrigger: number | null;
  priceCurrent: number | null;
  priceSl: number | null;
  priceTp: number | null;
  volumeInitial: number | null;
  volumeCurrent: number | null;
  volumeInitialExt: number | null;
  volumeCurrentExt: number | null;
  expertId: number | null;
  positionId: number | null;
  comment: string | null;
  rateMargin: number | null;
}

/** Position record change. */
export interface MT5PositionUpdatePayload {
  kind: MT5UpdateKind;
  position: number | null;
  externalId: string | null;
  login: number | null;
  symbol: string | null;
  action: string | null;
  reason: string | null;
  timeCreate: string | null;
  timeUpdate: string | null;
  timeCreateMsc: string | null;
  timeUpdateMsc: string | null;
  priceOpen: number | null;
  priceCurrent: number | null;
  priceSl: number | null;
  priceTp: number | null;
  volume: number | null;
  volumeExt: number | null;
  profit: number | null;
  storage: number | null;
  rateProfit: number | null;
  rateMargin: number | null;
  expertId: number | null;
  expertPositionId: number | null;
  comment: string | null;
  dealer: number | null;
  activationMode: string | null;
  activationTime: string | null;
  activationPrice: number | null;
  /** Names of the set modification flags joined by `", "`, `"None"` when none is set. */
  modificationFlags: string | null;
}

/** Symbol-configuration change. For live prices use the tick events instead. */
export interface MT5SymbolUpdatePayload {
  kind: MT5UpdateKind;
  symbol: string | null;
  path: string | null;
  description: string | null;
  currencyBase: string | null;
  currencyProfit: string | null;
  currencyMargin: string | null;
  digits: number | null;
  tradeMode: string | null;
  calcMode: string | null;
  execMode: string | null;
  gtcMode: string | null;
  spread: number | null;
  spreadBalance: number | null;
  spreadDiff: number | null;
  spreadDiffBalance: number | null;
  tickValue: number | null;
  tickSize: number | null;
  contractSize: number | null;
  stopsLevel: number | null;
  freezeLevel: number | null;
  volumeMin: number | null;
  volumeMax: number | null;
  volumeStep: number | null;
  volumeLimit: number | null;
  volumeMinExt: number | null;
  volumeMaxExt: number | null;
  volumeStepExt: number | null;
  volumeLimitExt: number | null;
  marginInitial: number | null;
  marginMaintenance: number | null;
  marginLong: number | null;
  marginShort: number | null;
  marginLimit: number | null;
  swapMode: string | null;
  swapLong: number | null;
  swapShort: number | null;
  swap3Day: string | null;
  timeStart: string | null;
  timeExpiration: string | null;
}

// * --- Options type ----------------------------------------------------------------
//
// * MT5V2SignalRClientOptions reuses MT4V2ClientOptions as the base union (same
//   credential shapes: token / clientCredentials) and adds the injected-provider
//   branch for use through CPluginWebApiClient.realtime. SignalRClientExtras adds
//   the optional hubUrl / logger / reconnect overrides.
//
// * The union is declared with the injected-provider branch as a standalone member
//   rather than as an intersection with MT4V2ClientOptions branches, because
//   TypeScript cannot narrow a union member from the inner union — we need the
//   full `tradePlatform` field to be present in all branches; MT4V2ClientOptions
//   already carries it; the injected branch adds it explicitly.

export type MT5V2SignalRClientOptions =
  | ({ tokenProvider: TokenProvider; baseUrl: string; tradePlatform: string } & SignalRClientExtras)
  | (MT4V2ClientOptions & SignalRClientExtras);

// * --- Client class ----------------------------------------------------------------

/**
 * SignalR wrapper around `/hubs/mt5/v2`. Holds a single `HubConnection` and
 * exposes typed helpers for the MT5 real-time scope: connection status, ticks,
 * margin calls, and record updates of users, deals, orders, positions and symbols.
 *
 * Lifecycle:
 * 1. `new MT5V2SignalRClient(opts)` — synchronous; resolves the token provider
 *    and pre-computes the hub URL but does NOT open a socket.
 * 2. Register callbacks via `onMT5ConnectionStatus()` / `onTick()` / `onDeal()` … — MAY be
 *    called before `start()`. Registering before `start()` is recommended so the initial
 *    post-handshake `OnMT5ConnectionStatus` push is never missed.
 * 3. `await client.start()` — opens the WebSocket connection. All callbacks
 *    registered before `start()` are attached to the `HubConnection` before the
 *    socket opens, guaranteeing they are in place before any server push arrives.
 * 4. Call `subscribeToUsers()` / `subscribeToDeals()` / … to receive record events, or use
 *    `streamTicks()` / `streamMarginCallUpdates()` to consume streams (requires an open connection).
 * 5. A lost connection is re-established automatically: see `onReconnecting`,
 *    `onReconnected` and `onClosed`. Active `subscribeTo…` calls are replayed and open
 *    streams continue; events that happened during the outage are not replayed by the
 *    server, so reconcile with the REST reads when `onReconnected` fires.
 * 6. `await client.stop()` — closes the connection.
 */
export class MT5V2SignalRClient extends RealtimeHubClient {
  constructor(opts: MT5V2SignalRClientOptions) {
    super(opts, '/hubs/mt5/v2', 'OnMT5ConnectionStatus');
  }

  // * --- Callback-style helpers -------------------------------------------------------

  /** Subscribe to `OnTick` callbacks. Pair with `subscribeToTicks(symbol)`.
   *  May be called before or after `start()` — registering before is recommended
   *  so no early server push is missed. */
  onTick(handler: (payload: MT5TickPayload) => void): void {
    this.register(c => c.on('OnTick', handler));
  }

  /** Subscribe to `OnTicksBatch` callbacks. Pair with `subscribeToTicksBatch(symbol)`.
   *  A batch carries every tick the server accumulated during one interval; a
   *  connection subscribed to batches does not receive per-tick `OnTick` events.
   *  May be called before or after `start()` — registering before is recommended
   *  so no early batch is missed. */
  onTicksBatch(handler: (payload: MT5TicksBatchPayload) => void): void {
    this.register(c => c.on('OnTicksBatch', handler));
  }

  /** Subscribe to `OnMT5ConnectionStatus` callbacks. The server pushes one such
   *  event right after the handshake completes, including after every reconnect.
   *  May be called before or after `start()` — registering before `start()` is
   *  strongly recommended to avoid missing the initial post-handshake push. */
  onMT5ConnectionStatus(handler: (payload: MT5ConnectionStatusPayload) => void): void {
    this.register(c => c.on('OnMT5ConnectionStatus', handler));
  }

  /** `OnUser`: an account was added, changed, deleted, archived or restored. Pair with `subscribeToUsers()`. */
  onUser(handler: (payload: MT5UserUpdatePayload) => void): void {
    this.register(c => c.on('OnUser', (p: MT5UserUpdatePayload) => handler(withKindName(p, USER_KIND_NAMES))));
  }

  /** `OnDeal`: a deal was added, changed or deleted. Pair with `subscribeToDeals()`. */
  onDeal(handler: (payload: MT5DealUpdatePayload) => void): void {
    this.register(c => c.on('OnDeal', (p: MT5DealUpdatePayload) => handler(withKindName(p, UPDATE_KIND_NAMES))));
  }

  /** `OnDealClean`: all cached deals of one account were dropped. Pair with `subscribeToDeals()`. */
  onDealClean(handler: (payload: MT5CleanPayload) => void): void {
    this.register(c => c.on('OnDealClean', handler));
  }

  /** `OnOrder`: an order was added, changed or deleted. Pair with `subscribeToOrders()`. */
  onOrder(handler: (payload: MT5OrderUpdatePayload) => void): void {
    this.register(c => c.on('OnOrder', (p: MT5OrderUpdatePayload) => handler(withKindName(p, UPDATE_KIND_NAMES))));
  }

  /** `OnOrderClean`: all cached orders of one account were dropped. Pair with `subscribeToOrders()`. */
  onOrderClean(handler: (payload: MT5CleanPayload) => void): void {
    this.register(c => c.on('OnOrderClean', handler));
  }

  /** `OnOrderSync`: the trade server finished pushing the full order snapshot. Pair with `subscribeToOrders()`. */
  onOrderSync(handler: (payload: MT5SyncPayload) => void): void {
    this.register(c => c.on('OnOrderSync', handler));
  }

  /** `OnPosition`: a position was opened, changed or closed. Pair with `subscribeToPositions()`. */
  onPosition(handler: (payload: MT5PositionUpdatePayload) => void): void {
    this.register(c => c.on('OnPosition', (p: MT5PositionUpdatePayload) => handler(withKindName(p, UPDATE_KIND_NAMES))));
  }

  /** `OnPositionClean`: all cached positions of one account were dropped. Pair with `subscribeToPositions()`. */
  onPositionClean(handler: (payload: MT5CleanPayload) => void): void {
    this.register(c => c.on('OnPositionClean', handler));
  }

  /** `OnPositionSync`: the trade server finished pushing the full position snapshot. Pair with `subscribeToPositions()`. */
  onPositionSync(handler: (payload: MT5SyncPayload) => void): void {
    this.register(c => c.on('OnPositionSync', handler));
  }

  /** `OnSymbol`: a symbol configuration was added, changed or deleted. Pair with `subscribeToSymbols()`. */
  onSymbol(handler: (payload: MT5SymbolUpdatePayload) => void): void {
    this.register(c => c.on('OnSymbol', (p: MT5SymbolUpdatePayload) => handler(withKindName(p, UPDATE_KIND_NAMES))));
  }

  /** `OnSymbolSync`: the trade server finished pushing the full symbol snapshot. Pair with `subscribeToSymbols()`. */
  onSymbolSync(handler: (payload: MT5SyncPayload) => void): void {
    this.register(c => c.on('OnSymbolSync', handler));
  }

  // * --- Tick subscription ------------------------------------------------------------

  /** Subscribe the connection to a per-symbol tick stream. Server will push
   *  `OnTick` callbacks for every tick of that symbol until unsubscribed. The subscription is
   *  replayed after a reconnect. */
  async subscribeToTicks(symbol: string): Promise<void> {
    await this.subscribeTo(`SubscribeToTicks:${symbol}`, 'SubscribeToTicks', [symbol]);
  }

  /** Stop the per-symbol tick stream started by `subscribeToTicks(symbol)`. */
  async unsubscribeFromTicks(symbol: string): Promise<void> {
    await this.unsubscribeFrom(`SubscribeToTicks:${symbol}`, 'UnsubscribeFromTicks', [symbol]);
  }

  /** Subscribe the connection to the ticks of every symbol of the trade platform; `OnTick`
   *  callbacks carry the same payload as `subscribeToTicks`. Repeating the call changes nothing. */
  async subscribeToAllTicks(): Promise<void> {
    await this.subscribeTo('SubscribeToAllTicks', 'SubscribeToAllTicks');
  }

  /** Stop the all-symbol tick subscription. Per-symbol subscriptions stay in place. */
  async unsubscribeFromAllTicks(): Promise<void> {
    await this.unsubscribeFrom('SubscribeToAllTicks', 'UnsubscribeFromAllTicks');
  }

  /** Subscribe the connection to batched ticks of one symbol. The server sends
   *  one `OnTicksBatch` event every `intervalMs` milliseconds (20–60000, default 200)
   *  or as soon as `maxBatchSize` ticks are buffered (1–10000, default 200).
   *  While subscribed, per-tick `OnTick` events are not delivered for that symbol.
   *  Subscribing twice to the same symbol keeps the first subscription and its
   *  policy. The subscription lasts until `unsubscribeFromTicksBatch(symbol)` or
   *  `stop()`, and is replayed after a reconnect with the first call's policy.
   *  Out-of-range values are rejected by the server. */
  async subscribeToTicksBatch(symbol: string, intervalMs = 200, maxBatchSize = 200): Promise<void> {
    await this.subscribeTo(
      `SubscribeToTicksBatch:${symbol}`, 'SubscribeToTicksBatch', [symbol, intervalMs, maxBatchSize], true);
  }

  /** Stop the batched tick stream started by `subscribeToTicksBatch(symbol)`. */
  async unsubscribeFromTicksBatch(symbol: string): Promise<void> {
    await this.unsubscribeFrom(`SubscribeToTicksBatch:${symbol}`, 'UnsubscribeFromTicksBatch', [symbol]);
  }

  // * --- Record subscriptions ---------------------------------------------------------
  // * One subscription per record type for the whole trade platform; each is replayed after a reconnect.

  /** Receive `OnUser` events for every account change on the trade platform. */
  async subscribeToUsers(): Promise<void> {
    await this.subscribeTo('SubscribeToUsers', 'SubscribeToUsers');
  }

  /** Stop `OnUser` events. */
  async unsubscribeFromUsers(): Promise<void> {
    await this.unsubscribeFrom('SubscribeToUsers', 'UnsubscribeFromUsers');
  }

  /** Receive `OnDeal` and `OnDealClean` events for every deal change on the trade platform. */
  async subscribeToDeals(): Promise<void> {
    await this.subscribeTo('SubscribeToDeals', 'SubscribeToDeals');
  }

  /** Stop `OnDeal` and `OnDealClean` events. */
  async unsubscribeFromDeals(): Promise<void> {
    await this.unsubscribeFrom('SubscribeToDeals', 'UnsubscribeFromDeals');
  }

  /** Receive `OnOrder`, `OnOrderClean` and `OnOrderSync` events for every order change on the trade platform. */
  async subscribeToOrders(): Promise<void> {
    await this.subscribeTo('SubscribeToOrders', 'SubscribeToOrders');
  }

  /** Stop `OnOrder`, `OnOrderClean` and `OnOrderSync` events. */
  async unsubscribeFromOrders(): Promise<void> {
    await this.unsubscribeFrom('SubscribeToOrders', 'UnsubscribeFromOrders');
  }

  /** Receive `OnPosition`, `OnPositionClean` and `OnPositionSync` events for every position change on the trade platform. */
  async subscribeToPositions(): Promise<void> {
    await this.subscribeTo('SubscribeToPositions', 'SubscribeToPositions');
  }

  /** Stop `OnPosition`, `OnPositionClean` and `OnPositionSync` events. */
  async unsubscribeFromPositions(): Promise<void> {
    await this.unsubscribeFrom('SubscribeToPositions', 'UnsubscribeFromPositions');
  }

  /** Receive `OnSymbol` and `OnSymbolSync` events for every symbol-configuration change on the trade platform. */
  async subscribeToSymbols(): Promise<void> {
    await this.subscribeTo('SubscribeToSymbols', 'SubscribeToSymbols');
  }

  /** Stop `OnSymbol` and `OnSymbolSync` events. */
  async unsubscribeFromSymbols(): Promise<void> {
    await this.unsubscribeFrom('SubscribeToSymbols', 'UnsubscribeFromSymbols');
  }

  // * --- Stream-style helpers --------------------------------------------------------
  // * Each stream continues after a reconnect: the SDK invokes the stream method again on the
  // *   new connection and keeps yielding into the same iterator.

  /** Returns an `AsyncIterable<MT5TickPayload>`. When `symbol` is omitted, every
   *  symbol's ticks flow through. */
  streamTicks(symbol?: string): AsyncIterable<MT5TickPayload> {
    return this.streamOf<MT5TickPayload>('StreamTicks', symbol !== undefined ? [symbol] : []);
  }

  /** Returns an `AsyncIterable<MT5MarginCallPayload>` backed by the server-side
   *  `StreamMarginCallUpdates` stream. Use in a `for await` loop. */
  streamMarginCallUpdates(): AsyncIterable<MT5MarginCallPayload> {
    return this.streamOf<MT5MarginCallPayload>('StreamMarginCallUpdates');
  }
}
