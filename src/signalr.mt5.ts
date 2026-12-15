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
// * Names and shapes mirror `WebAPI/Hubs/MT5/v2/MT5V2Payloads.cs` exactly. Over the hub:
// *   a `byte[]` is a Base64 string, a `DateTime` is an ISO-8601 string in the trade server's
// *   time zone, an enum or flags value is its name (`FlagsEnumContract` joins the set bit names
// *   with `", "`), a nullable server field arrives as `null`, and a dictionary arrives as an
// *   object keyed by the dictionary's key. 64-bit numbers are plain JSON numbers, so values
// *   above 2^53 lose precision.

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
  /** Tick time in the trade server's time zone, as an ISO-8601 string; SignalR's JSON protocol
   *  does not auto-revive `Date`. Kept nullable as in 0.9.0: a current server always sends a time
   *  (`0001-01-01T00:00:00` when the feed reports none), an earlier one sent `null`. */
  lastTime: string | null;
  /** Tick volume with extended precision, as supplied by the data provider. */
  volumeExt: number;
  /** Names of the set tick flags joined by `", "`, for example `Bid, Ask`. */
  flags: string;
  /** Reserved words of the tick record exactly as the trade server reported them; always 26 elements.
   *  The platform sets the block aside for future use, and a broker build may put its own data in it. */
  reserved?: number[];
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

/** One parameter of the platform's per-application ApiData store, attached to a user, deal, order or position. */
export interface MT5ApiDataEntry {
  /** Identifier of the application that owns the parameter (1–4095). */
  appId: number;
  /** Identifier of the parameter inside the application (1–15). */
  id: number;
  /** The stored 64 bits as exactly 16 lowercase hexadecimal digits, for example `"40934a456d5cfaad"`.
   *  It is a string because a JSON number cannot carry every 64-bit pattern through a JavaScript client
   *  unchanged, and the platform keeps no type tag: interpret the bits in the owning application's
   *  convention (signed or unsigned integer, floating-point value). */
  bits: string;
}

/** One trading account the user holds in an external system, and the gateway that links it to the platform. */
export interface MT5ExternalAccount {
  /** Identifier of the gateway through which the platform interacts with the external system, as a decimal
   *  string of an unsigned 64-bit value (for example `"18446744073709551615"`). A string because a JSON
   *  number cannot carry every 64-bit value through a JavaScript client exactly. */
  gatewayId: string;
  /** The user's account number in that external system, exactly as the trade server stores it; an opaque
   *  identifier, not a login on this platform. */
  account: string;
}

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
  /** Serial number of the client certificate bound to the account, when one is bound. */
  certSerialNumber?: number | null;
  /** Account number in an external system (exchange, ECN) the server keeps for the account. */
  account?: string | null;
  /** Additional identifier of the account holder. */
  id?: string | null;
  /** Colour assigned to the account in the manager terminal, as a BGR integer. */
  color?: number | null;
  /** Annual interest rate applied to the account balance. */
  interestRate?: number | null;
  /** Commission charged to the account for the current day. */
  commissionDaily?: number | null;
  /** Commission charged to the account for the current month. */
  commissionMonthly?: number | null;
  /** Agent commission accrued for the current day. */
  commissionAgentDaily?: number | null;
  /** Agent commission accrued for the current month. */
  commissionAgentMonthly?: number | null;
  /** Account balance at the end of the previous day. */
  balancePrevDay?: number | null;
  /** Account balance at the end of the previous month. */
  balancePrevMonth?: number | null;
  /** Account equity at the end of the previous day. */
  equityPrevDay?: number | null;
  /** Account equity at the end of the previous month. */
  equityPrevMonth?: number | null;
  /** Last known IP address the account connected from. */
  lastIp?: string | null;
  /** Marketing campaign the account came from, as the server records it. */
  leadCampaign?: string | null;
  /** Lead source recorded when the account was registered. */
  leadSource?: string | null;
  /** Phone password of the account. */
  phonePassword?: string | null;
  /** One-time-password secret of the account. */
  otpSecret?: string | null;
  /** MetaQuotes ID of the terminal last associated with the account. */
  mqid?: string | null;
  /** Parameters stored for the account in the platform's per-application ApiData store; null when none. */
  apiData?: MT5ApiDataEntry[] | null;
  /** Accounts the user holds in external trading systems, each with the gateway that links it to the
   *  platform; null when the record has none. */
  externalAccounts?: MT5ExternalAccount[] | null;
  /** Platform-assigned visitor identifier of the account, as a decimal string: the platform value is an
   *  unsigned 64-bit integer, and a JSON number cannot carry every value through a JavaScript client
   *  unchanged. Parse it as a 64-bit value to get the identifier back exactly. */
  visitorID?: string;
  /** Maximum number of open orders for the account; zero means no per-account limit. */
  limitOrders?: number;
  /** Maximum total value of open positions for the account; zero means no per-account limit. */
  limitPositionsValue?: number;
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
  /** Value the trade server marks as obsolete and keeps for compatibility with older records. */
  obsoleteValue?: number | null;
  /** Price at which the gateway executed the deal. */
  priceGateway?: number | null;
  /** Gateway action code of the deal. */
  actionGateway?: number | null;
  /** Deal volume at the gateway with extended precision. */
  volumeGatewayExt?: number | null;
  /** Market bid price recorded with the deal. */
  marketBid?: number | null;
  /** Market ask price recorded with the deal. */
  marketAsk?: number | null;
  /** Market last price recorded with the deal. */
  marketLast?: number | null;
  /** Names of the set modification flags of the deal joined by `", "`, for example `Price, Volume`. */
  modificationFlags?: string | null;
  /** Parameters stored for the deal in the platform's per-application ApiData store; null when none. */
  apiData?: MT5ApiDataEntry[] | null;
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
  /** Raw activation mode code of the order. */
  activationMode?: number | null;
  /** Activation time, when the order is time-activated. */
  activationTime?: string | null;
  /** Activation price, when the order is price-activated. */
  activationPrice?: number | null;
  /** Names of the set activation flags of the order joined by `", "`. */
  activationFlags?: string | null;
  /** Position identifier the order was created by, when the server records one. */
  positionById?: number | null;
  /** Names of the set modification flags of the order joined by `", "`, for example `Price, Volume`. */
  modificationFlags?: string | null;
  /** Parameters stored for the order in the platform's per-application ApiData store; null when none. */
  apiData?: MT5ApiDataEntry[] | null;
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
  /** Price precision of the instrument at the time of the event. */
  digits?: number | null;
  /** Precision of the deposit currency. */
  digitsCurrency?: number | null;
  /** Contract size of the instrument at the time of the event. */
  contractSize?: number | null;
  /** Value the trade server marks as obsolete and keeps for compatibility with older records. */
  obsoleteValue?: number | null;
  /** Names of the set activation flags of the position joined by `", "`. */
  activationFlags?: string | null;
  /** Gateway action code of the position, when it was opened through a gateway. */
  actionGateway?: number | null;
  /** Price at which the gateway opened the position. */
  priceGateway?: number | null;
  /** Position volume at the gateway with extended precision. */
  volumeGatewayExt?: number | null;
  /** Parameters stored for the position in the platform's per-application ApiData store; null when none. */
  apiData?: MT5ApiDataEntry[] | null;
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
  /** Initial margin rate per margin type, keyed by the type's name. */
  marginRateInitial?: { [key: string]: number } | null;
  /** Maintenance margin rate per margin type, keyed by the type's name. */
  marginRateMaintenance?: { [key: string]: number } | null;
  swapMode: string | null;
  swapLong: number | null;
  swapShort: number | null;
  swap3Day: string | null;
  timeStart: string | null;
  timeExpiration: string | null;
  /** International securities identification number of the instrument. */
  isin?: string | null;
  /** International name of the instrument. */
  international?: string | null;
  /** Underlying asset of a derivative instrument. */
  basis?: string | null;
  /** Data feed the quotes of the instrument come from. */
  source?: string | null;
  /** Page address of the instrument in the price data feed. */
  page?: string | null;
  currencyBaseDigits?: number | null;
  currencyProfitDigits?: number | null;
  currencyMarginDigits?: number | null;
  /** Text colour of the instrument in the terminal, as a BGR integer. */
  color?: number | null;
  /** Background colour of the instrument in the terminal, as a BGR integer. */
  colorBackground?: number | null;
  /** Size of one point in price units. */
  point?: number | null;
  /** Price multiplier applied to the instrument's quotes. */
  multiply?: number | null;
  /** Names of the set tick flags of the instrument joined by `", "`. */
  tickFlags?: string | null;
  /** Depth of the order book the trade server sends for the instrument. */
  tickBookDepth?: number | null;
  filterSoft?: number | null;
  filterSoftTicks?: number | null;
  filterHard?: number | null;
  filterHardTicks?: number | null;
  filterDiscard?: number | null;
  filterSpreadMax?: number | null;
  filterSpreadMin?: number | null;
  /** Names of the set order-filling flags the instrument allows joined by `", "`. */
  fillFlags?: string | null;
  /** Names of the set order-expiration flags the instrument allows joined by `", "`. */
  expirFlags?: string | null;
  quotesTimeout?: number | null;
  /** Names of the set margin calculation flags joined by `", "`. */
  marginFlags?: string | null;
  marginStop?: number | null;
  marginStopLimit?: number | null;
  /** Quote sessions of the instrument, one list per weekday, Sunday first. Each list keeps the server's
   *  positional layout, so unused slots are present as zeroed sessions. */
  sessionQuote?: MT5SymbolSessionPayload[][] | null;
  /** Trade sessions of the instrument, one list per weekday, Sunday first, in the same positional layout
   *  as `sessionQuote`. */
  sessionTrade?: MT5SymbolSessionPayload[][] | null;
  /** Names of the set request-execution flags joined by `", "`. */
  reFlags?: string | null;
  reTimeout?: number | null;
  ieCheckMode?: string | null;
  ieTimeout?: number | null;
  ieSlipProfit?: number | null;
  ieSlipLosing?: number | null;
  ieVolumeMax?: number | null;
  priceSettle?: number | null;
  priceLimitMax?: number | null;
  priceLimitMin?: number | null;
  /** Names of the set trading flags of the instrument joined by `", "`. */
  tradeFlags?: string | null;
  /** Names of the set order flags of the instrument joined by `", "`. */
  orderFlags?: string | null;
  optionsMode?: string | null;
  priceStrike?: number | null;
  marginRateLiquidity?: number | null;
  faceValue?: number | null;
  accruedInterest?: number | null;
  spliceType?: string | null;
  spliceTimeType?: string | null;
  spliceTimeDays?: number | null;
  marginHedged?: number | null;
  marginRateCurrency?: number | null;
  filterGap?: number | null;
  filterGapTicks?: number | null;
  chartMode?: string | null;
  /** Names of the set instant-execution flags joined by `", "`. */
  ieFlags?: string | null;
  ieVolumeMaxExt?: number | null;
  category?: string | null;
  exchange?: string | null;
  cfi?: string | null;
  sector?: string | null;
  industry?: string | null;
  country?: string | null;
  subscriptionsDelay?: number | null;
  swapYearDays?: number | null;
  /** Names of the set swap flags joined by `", "`. */
  swapFlags?: string | null;
  swapRateSunday?: number | null;
  swapRateMonday?: number | null;
  swapRateTuesday?: number | null;
  swapRateWednesday?: number | null;
  swapRateThursday?: number | null;
  swapRateFriday?: number | null;
  swapRateSaturday?: number | null;
}

/** One quoting or trading session window of a symbol. */
export interface MT5SymbolSessionPayload {
  /** Session opening time in minutes from midnight. */
  open: number | null;
  openHours: number | null;
  openMinutes: number | null;
  /** Session closing time in minutes from midnight. */
  close: number | null;
  closeHours: number | null;
  closeMinutes: number | null;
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
    this.listen('OnTick', handler);
  }

  /** Subscribe to `OnTicksBatch` callbacks. Pair with `subscribeToTicksBatch(symbol)`.
   *  A batch carries every tick the server accumulated during one interval; a
   *  connection subscribed to batches does not receive per-tick `OnTick` events.
   *  May be called before or after `start()` — registering before is recommended
   *  so no early batch is missed. */
  onTicksBatch(handler: (payload: MT5TicksBatchPayload) => void): void {
    this.listen('OnTicksBatch', handler);
  }

  /** Subscribe to `OnMT5ConnectionStatus` callbacks. The server pushes one such
   *  event right after the handshake completes, including after every reconnect.
   *  May be called before or after `start()` — registering before `start()` is
   *  strongly recommended to avoid missing the initial post-handshake push. */
  onMT5ConnectionStatus(handler: (payload: MT5ConnectionStatusPayload) => void): void {
    this.listen('OnMT5ConnectionStatus', handler);
  }

  /** `OnUser`: an account was added, changed, deleted, archived or restored. Pair with `subscribeToUsers()`. */
  onUser(handler: (payload: MT5UserUpdatePayload) => void): void {
    this.listen<MT5UserUpdatePayload>('OnUser', handler, (p) => withKindName(p, USER_KIND_NAMES));
  }

  /** `OnDeal`: a deal was added, changed or deleted. Pair with `subscribeToDeals()`. */
  onDeal(handler: (payload: MT5DealUpdatePayload) => void): void {
    this.listen<MT5DealUpdatePayload>('OnDeal', handler, (p) => withKindName(p, UPDATE_KIND_NAMES));
  }

  /** `OnDealClean`: all cached deals of one account were dropped. Pair with `subscribeToDeals()`. */
  onDealClean(handler: (payload: MT5CleanPayload) => void): void {
    this.listen('OnDealClean', handler);
  }

  /** `OnOrder`: an order was added, changed or deleted. Pair with `subscribeToOrders()`. */
  onOrder(handler: (payload: MT5OrderUpdatePayload) => void): void {
    this.listen<MT5OrderUpdatePayload>('OnOrder', handler, (p) => withKindName(p, UPDATE_KIND_NAMES));
  }

  /** `OnOrderClean`: all cached orders of one account were dropped. Pair with `subscribeToOrders()`. */
  onOrderClean(handler: (payload: MT5CleanPayload) => void): void {
    this.listen('OnOrderClean', handler);
  }

  /** `OnOrderSync`: the trade server finished pushing the full order snapshot. Pair with `subscribeToOrders()`. */
  onOrderSync(handler: (payload: MT5SyncPayload) => void): void {
    this.listen('OnOrderSync', handler);
  }

  /** `OnPosition`: a position was opened, changed or closed. Pair with `subscribeToPositions()`. */
  onPosition(handler: (payload: MT5PositionUpdatePayload) => void): void {
    this.listen<MT5PositionUpdatePayload>('OnPosition', handler, (p) => withKindName(p, UPDATE_KIND_NAMES));
  }

  /** `OnPositionClean`: all cached positions of one account were dropped. Pair with `subscribeToPositions()`. */
  onPositionClean(handler: (payload: MT5CleanPayload) => void): void {
    this.listen('OnPositionClean', handler);
  }

  /** `OnPositionSync`: the trade server finished pushing the full position snapshot. Pair with `subscribeToPositions()`. */
  onPositionSync(handler: (payload: MT5SyncPayload) => void): void {
    this.listen('OnPositionSync', handler);
  }

  /** `OnSymbol`: a symbol configuration was added, changed or deleted. Pair with `subscribeToSymbols()`. */
  onSymbol(handler: (payload: MT5SymbolUpdatePayload) => void): void {
    this.listen<MT5SymbolUpdatePayload>('OnSymbol', handler, (p) => withKindName(p, UPDATE_KIND_NAMES));
  }

  /** `OnSymbolSync`: the trade server finished pushing the full symbol snapshot. Pair with `subscribeToSymbols()`. */
  onSymbolSync(handler: (payload: MT5SyncPayload) => void): void {
    this.listen('OnSymbolSync', handler);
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
    return this.streamOf<MT5TickPayload>('StreamTicks', [symbol]);
  }

  /** Returns an `AsyncIterable<MT5MarginCallPayload>` backed by the server-side
   *  `StreamMarginCallUpdates` stream. Use in a `for await` loop. */
  streamMarginCallUpdates(): AsyncIterable<MT5MarginCallPayload> {
    return this.streamOf<MT5MarginCallPayload>('StreamMarginCallUpdates');
  }
}
