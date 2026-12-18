// Public surface of the @cplugin/webapi-client SDK.
//
// Primary entry point: construct a CPluginWebApiClient and access MT4/MT5 endpoints
// via the mt4 / mt5 namespaces. Use paged() to surface cursor pagination.

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------
export { CPluginWebApiClient } from './client';
export type { CPluginWebApiClientOptions, CPluginWebApiClientInit, TradePlatform } from './client';

// ---------------------------------------------------------------------------
// Environments
// ---------------------------------------------------------------------------
export { resolveEnvironment } from './environments';
export type { EnvironmentName, ResolvedEnvironment, EnvironmentSelector } from './environments';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------
export { ApiError, isOutcomeUnknown, isRetryable } from './errors';
export type {
  WebApiErrorCode,
  RequestOutcome,
  ApiErrorDetails,
  PagingMeta,
  ApiMeta,
  ApiErrorBody,
  ApiEnvelope,
} from './errors';

// ---------------------------------------------------------------------------
// Request timeouts
// ---------------------------------------------------------------------------
export {
  REQUEST_TIMEOUT_MIN_SECONDS,
  REQUEST_TIMEOUT_MAX_SECONDS,
  SERVER_ANSWER_MARGIN_MS,
} from './request-timeout';
export type { RequestOptions } from './request-timeout';
export { MT4_TEXT_ENCODING_HEADER } from './mt4-text-encoding';

// ---------------------------------------------------------------------------
// Pagination helpers
// ---------------------------------------------------------------------------
export { paginate, collectAll } from './pagination';
export type { PagedResult } from './pagination';

// ---------------------------------------------------------------------------
// Auth primitives (advanced use — most callers should use CPluginWebApiClient)
// ---------------------------------------------------------------------------
export {
  StaticTokenProvider,
  ClientCredentialsTokenProvider,
  OAuth2TokenError,
  type TokenProvider,
  type ClientCredentialsOptions,
} from './auth';

// ---------------------------------------------------------------------------
// Retry
// ---------------------------------------------------------------------------
export { defaultPolicy, type RetryPolicy } from './retry';

// ---------------------------------------------------------------------------
// SignalR — real-time streaming (MT4 v2 hub)
// ---------------------------------------------------------------------------
export {
  MT4V2SignalRClient,
  MT4V2SignalRError,
  type MT4V2SignalRClientOptions,
  type SignalRClientExtras,
  type ConnectionStatusPayload,
  type TickPayload,
  type MT4TicksBatchPayload,
  type TicksPayload,
  type BidAskPayload,
  type OhlcPayload,
  type TicksOhlcPayload,
  type MarginUpdatesPayload,
  type OnlineUpdatePayload,
  type OnlineUpdateType,
  type MarginCallPayload,
  type TradeUpdatePayload,
  type UserUpdatePayload,
  type SymbolUpdatePayload,
  type MT4SymbolDaySessionsPayload,
  type MT4SymbolSessionPayload,
  type MarginControllingType,
  type MarginLevelType,
  type MarginCalculationMode,
  type ProfitCalculationMode,
  type SymbolExecMode,
  type SwapType,
  type GTCMode,
  type ActivationType,
  type TradeRecordState,
  type TradeRecordReason,
  type TradeCommand,
  type TradeMode,
} from './signalr';

// ---------------------------------------------------------------------------
// SignalR — real-time streaming (MT5 v2 hub)
// ---------------------------------------------------------------------------
export {
  MT5V2SignalRClient,
  type MT5V2SignalRClientOptions,
  type MT5ConnectionStatusPayload,
  type MT5MarginCallPayload,
  type MT5TickPayload,
  type MT5TicksBatchPayload,
  type MT5UpdateKind,
  type MT5UserUpdateKind,
  type MT5CleanPayload,
  type MT5SyncPayload,
  type MT5ApiDataEntry,
  type MT5ExternalAccount,
  type MT5UserUpdatePayload,
  type MT5DealUpdatePayload,
  type MT5OrderUpdatePayload,
  type MT5PositionUpdatePayload,
  type MT5SymbolUpdatePayload,
  type MT5SymbolSessionPayload,
} from './signalr.mt5';
export type { RealtimeHubClient } from './signalr.core';
