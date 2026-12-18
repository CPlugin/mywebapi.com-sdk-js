// CPluginWebApiClient — unified entry point for the v2 MT4/MT5 SDK.
//
// Usage:
//   const client = new CPluginWebApiClient({ env: 'staging', clientId, clientSecret });
//   const time = await client.mt4.getServerTime('my-tp');
//   const page = await client.paged(() =>
//     client.mt4.getUserRecordsRequest('my-tp'),
//   );

import {
  ClientCredentialsTokenProvider,
  type TokenProvider,
} from './auth';
import { MT4V2SignalRClient, type SignalRClientExtras } from './signalr';
import { MT5V2SignalRClient } from './signalr.mt5';
import type { RetryPolicy } from './retry';
import { defaultPolicy } from './retry';
import { resolveEnvironment, type EnvironmentSelector } from './environments';
import { withRequestContext, type RequestContext } from './mutator.context';
import { authenticatedFetch, pagingFromResult, type UnwrapEnvelope } from './mutator';
import type { PagedResult } from './pagination';
import { ApiError, codeForHttpStatus } from './errors';
import { validateRequestTimeout, type RequestOptions } from './request-timeout';

// ---------------------------------------------------------------------------
// TradePlatform — discovery type for GET /api/TradePlatforms
// ---------------------------------------------------------------------------

/** A trade platform the authenticated principal can access.
 *
 *  Shape mirrors the server `TradePlatform` entity (serialized camelCase by STJ).
 *  Known fields confirmed against a live server response (2026-06-26).
 *  The index signature absorbs extra fields so client code does not break
 *  if the server adds properties in future versions. */
export interface TradePlatform {
  /** Platform GUID — pass as `tradePlatform` to every MT4/MT5 endpoint. */
  id: string;
  /** Human-readable display name (e.g. "Demo MT4 London"). */
  name?: string | null;
  // * "MT4" or "MT5" (string enum on the server, serialized to string by STJ).
  //   Typed as union to survive undocumented enum additions gracefully.
  type?: string | number | null;
  /** Manager login used for this platform connection. */
  login?: number | null;
  /** Organization (tenant) GUID this platform belongs to. */
  organizationId?: string | null;
  /** Nested organization object — id + name + created timestamp. */
  organization?: { id: string; name: string; created: string } | null;
  /** ISO 8601 creation timestamp of this platform record. */
  created?: string | null;
  [key: string]: unknown;
}
// ---------------------------------------------------------------------------
// Generated per-tag endpoint modules — MT4
// ---------------------------------------------------------------------------
import * as mt4AccountPasswords from './generated/mt4-v2-account-passwords';
import * as mt4BackupDestructive from './generated/mt4-v2-backup-destructive';
import * as mt4Backup from './generated/mt4-v2-backup';
import * as mt4Common from './generated/mt4-v2-common';
import * as mt4Config from './generated/mt4-v2-config';
import * as mt4Dealer from './generated/mt4-v2-dealer';
import * as mt4Groups from './generated/mt4-v2-groups';
import * as mt4History from './generated/mt4-v2-history';
import * as mt4Mail from './generated/mt4-v2-mail';
import * as mt4Margins from './generated/mt4-v2-margins';
import * as mt4News from './generated/mt4-v2-news';
import * as mt4Online from './generated/mt4-v2-online';
import * as mt4Plugins from './generated/mt4-v2-plugins';
import * as mt4Prices from './generated/mt4-v2-prices';
import * as mt4Reports from './generated/mt4-v2-reports';
import * as mt4ServerAdminDestructive from './generated/mt4-v2-server-admin-destructive';
import * as mt4ServerAdmin from './generated/mt4-v2-server-admin';
import * as mt4Symbols from './generated/mt4-v2-symbols';
import * as mt4Trades from './generated/mt4-v2-trades';
import * as mt4Users from './generated/mt4-v2-users';

// ---------------------------------------------------------------------------
// Generated per-tag endpoint modules — MT4 x86 sidecar (WINE 32-bit process)
// ---------------------------------------------------------------------------
import * as mt4SidecarMessaging from './generated/mt4-v2-sidecar-messaging';
import * as mt4SidecarPlugins from './generated/mt4-v2-sidecar-plugins';
import * as mt4SidecarBatchReads from './generated/mt4-v2-sidecar-batch-reads';
import * as mt4SidecarExternalCommand from './generated/mt4-v2-sidecar-externalcommand';

// ---------------------------------------------------------------------------
// Generated per-tag endpoint modules — MT5
// ---------------------------------------------------------------------------
import * as mt5Common from './generated/mt5-v2-common';
import * as mt5Communications from './generated/mt5-v2-communications';
import * as mt5Config from './generated/mt5-v2-config';
import * as mt5Configuration from './generated/mt5-v2-configuration';
import * as mt5Clients from './generated/mt5-v2-clients';
import * as mt5Dealer from './generated/mt5-v2-dealer';
import * as mt5Groups from './generated/mt5-v2-groups';
import * as mt5MarketData from './generated/mt5-v2-market-data';
import * as mt5MarketInsight from './generated/mt5-v2-market-insight';
import * as mt5Reports from './generated/mt5-v2-reports';
import * as mt5Subscriptions from './generated/mt5-v2-subscriptions';
import * as mt5TradeOperations from './generated/mt5-v2-trade-operations';
import * as mt5Trading from './generated/mt5-v2-trading';
import * as mt5HistoryData from './generated/mt5-v2-history-data';
import * as mt5Managers from './generated/mt5-v2-managers';
import * as mt5Symbols from './generated/mt5-v2-symbols';
import * as mt5Trades from './generated/mt5-v2-trades';
import * as mt5Users from './generated/mt5-v2-users';

// ---------------------------------------------------------------------------
// Legacy type — kept for MT4V2SignalRClient backwards compatibility.
// MT4V2SignalRClient in signalr.ts uses this discriminated union as its base
// options type. It is NOT exported from index.ts (new code uses CPluginWebApiClientInit).
// ---------------------------------------------------------------------------

export type MT4V2ClientOptions =
  | {
      baseUrl: string;
      tradePlatform: string;
      token: string;
      fetch?: typeof fetch;
      retry?: Partial<RetryPolicy>;
    }
  | {
      baseUrl: string;
      tradePlatform: string;
      clientId: string;
      clientSecret: string;
      identityUrl: string;
      scopes?: readonly string[];
      fetch?: typeof fetch;
      retry?: Partial<RetryPolicy>;
    };

// ---------------------------------------------------------------------------
// Public option types
// ---------------------------------------------------------------------------

export interface CPluginWebApiClientOptions {
  clientId: string;
  clientSecret: string;
  scopes?: readonly string[];
  /** Inject a custom fetch implementation (testing / Bun / Node polyfill). */
  fetch?: typeof fetch;
  /** Override individual retry-policy fields. */
  retry?: Partial<RetryPolicy>;
  /**
   * Minimum client deadline per request in milliseconds, covering token acquisition,
   * the request and the response body. Defaults to 30 seconds. For operations with a
   * server timeout the deadline is extended automatically to that timeout plus 30 s,
   * so the server's `Timeout` / `OutcomeUnknown` / `Busy` answer is received rather
   * than cut off by a local abort.
   */
  timeoutMs?: number;
  /**
   * Client-wide server timeout in seconds (1–300), sent as `X-Request-Timeout` to every
   * operation that accepts it. A per-call `requestTimeout` overrides it. Omit to use each
   * operation's server default (trade 5 s, read 10 s, change 15 s, history 30 s,
   * maintenance 60 s).
   */
  requestTimeout?: number;
  /**
   * Client-wide text encoding of the 8-bit strings MT4 v2 calls read and write, for example
   * `windows-1251` or `utf-8`, sent as `X-MT4-Text-Encoding` on MT4 v2 calls only (never on MT5
   * or v1 calls). A per-call `mt4TextEncoding` or an explicit `X-MT4-Text-Encoding` header
   * overrides it. Omit to use the codec configured on the trade platform connection. The name
   * is not validated by the SDK; the server answers `Validation` for an empty or unsupported one.
   */
  mt4TextEncoding?: string;
}

/** Combine environment selector with client credentials. */
export type CPluginWebApiClientInit = EnvironmentSelector & CPluginWebApiClientOptions;

// ---------------------------------------------------------------------------
// Namespace type utilities — strip redundant platform token from method names.
// ---------------------------------------------------------------------------

// * Strips a trailing platform token (e.g. 'MT4' / 'MT5') from a key string.
//   Used so that client.mt4.getServerTimeMT4 is exposed as client.mt4.getServerTime —
//   the platform is already implied by which namespace the caller is in.
type StripPlatform<K, P extends string> = K extends `${infer Base}${P}` ? Base : K;

// * Re-maps all keys of M, stripping the trailing platform token P from any that carry it.
//   Non-suffixed keys pass through unchanged.
type CleanNamespace<M, P extends string> = {
  [K in keyof M as StripPlatform<K & string, P>]: M[K];
};

// ---------------------------------------------------------------------------
// Namespace type unions — every MT4 / MT5 tag module spread together.
// BoundModule<M> is used so every endpoint function resolves to the unwrapped
// data type (via UnwrapEnvelope) rather than the raw ResponseSuccess envelope.
// CleanNamespace strips the trailing platform suffix from the 3 cross-platform
// methods (getServerTime, patchGroupRecordGroup, patchUserRecordLogin) so the
// caller sees clean names without the redundant MT4/MT5 token.
// ---------------------------------------------------------------------------

type MT4Namespace = CleanNamespace<
  BoundModule<typeof mt4AccountPasswords> &
  BoundModule<typeof mt4BackupDestructive> &
  BoundModule<typeof mt4Backup> &
  BoundModule<typeof mt4Common> &
  BoundModule<typeof mt4Config> &
  BoundModule<typeof mt4Dealer> &
  BoundModule<typeof mt4Groups> &
  BoundModule<typeof mt4History> &
  BoundModule<typeof mt4Mail> &
  BoundModule<typeof mt4Margins> &
  BoundModule<typeof mt4News> &
  BoundModule<typeof mt4Online> &
  BoundModule<typeof mt4Plugins> &
  BoundModule<typeof mt4Prices> &
  BoundModule<typeof mt4Reports> &
  BoundModule<typeof mt4ServerAdminDestructive> &
  BoundModule<typeof mt4ServerAdmin> &
  BoundModule<typeof mt4Symbols> &
  BoundModule<typeof mt4Trades> &
  BoundModule<typeof mt4Users> &
  BoundModule<typeof mt4SidecarMessaging> &
  BoundModule<typeof mt4SidecarPlugins> &
  BoundModule<typeof mt4SidecarBatchReads> &
  BoundModule<typeof mt4SidecarExternalCommand>,
  'MT4'
>;

type MT5Namespace = CleanNamespace<
  BoundModule<typeof mt5Common> &
  BoundModule<typeof mt5Communications> &
  BoundModule<typeof mt5Config> &
  BoundModule<typeof mt5Configuration> &
  BoundModule<typeof mt5Clients> &
  BoundModule<typeof mt5Dealer> &
  BoundModule<typeof mt5Groups> &
  BoundModule<typeof mt5HistoryData> &
  BoundModule<typeof mt5Managers> &
  BoundModule<typeof mt5MarketData> &
  BoundModule<typeof mt5MarketInsight> &
  BoundModule<typeof mt5Reports> &
  BoundModule<typeof mt5Subscriptions> &
  BoundModule<typeof mt5Symbols> &
  BoundModule<typeof mt5TradeOperations> &
  BoundModule<typeof mt5Trading> &
  BoundModule<typeof mt5Trades> &
  BoundModule<typeof mt5Users>,
  'MT5'
>;

// ---------------------------------------------------------------------------
// bind() helper — wraps every exported function so it runs inside a context
// and exposes the unwrapped data type as the return type.
//
// The generated functions return Promise<ResponseSuccess> at the type level
// but customFetch returns the unwrapped envelope.data at runtime. bind() bridges
// the gap: BoundModule<M> maps every async function in M so its return type
// resolves through UnwrapEnvelope twice (orval outer + v2 inner) — matching
// what callers actually receive.
//
// Each generated operation receives a fresh explicit RequestContext through its
// final RequestInit argument; concurrent browser calls never share mutable state.
// Pagination metadata travels on the returned payload rather than a global slot.
// ---------------------------------------------------------------------------

// * Maps a generated module type: every async function has its resolved return
//   type unwrapped through UnwrapEnvelope TWICE — once for the orval outer
//   envelope ({ data: XxxApiResponse; status; headers }) and once for our v2
//   inner envelope (XxxApiResponse = { data?: <payload>; error?; meta? }).
//   The optionality (`undefined`) is dropped and the payload is promised non-null,
//   except where the action's payload type is itself nullable: today only
//   `ExternalCommandJSON`, whose plugin may answer nothing or JSON `null`.
//   For void/primitive results the second application is a no-op because a
//   primitive does not extend { data? }, so UnwrapEnvelope returns it as-is.
type BoundModule<M> = {
  [K in keyof M]: M[K] extends (...args: infer A) => Promise<infer R>
    ? (...args: WithRequestOptions<A>) => Promise<UnwrapEnvelope<UnwrapEnvelope<R>>>
    : M[K];
};

// * Exact type identity — structural assignability would also match request bodies
//   whose fields happen to be optional.
type IsExactly<X, Y> = (<T>() => T extends X ? 1 : 2) extends (<T>() => T extends Y ? 1 : 2) ? true : false;

// * Replaces the generated trailing `options?: RequestInit` with RequestOptions, which
//   adds the per-call `requestTimeout`. Optionality of each position is preserved.
type WithRequestOptions<A extends unknown[]> = {
  [I in keyof A]: IsExactly<NonNullable<A[I]>, RequestInit> extends true ? RequestOptions | undefined : A[I];
};



// Immutable connection config shared by this client instance.
type BaseContext = RequestContext;

// * Bind a generated module to a base context, optionally stripping a trailing
//   platform suffix (e.g. 'MT4') from exported function names. This keeps the
//   generated code untouched while exposing clean names at the namespace layer:
//     getServerTimeMT4 → getServerTime  (inside client.mt4)
//     getServerTimeMT5 → getServerTime  (inside client.mt5)
//   Only an exact trailing match is stripped; all other names pass through as-is.
//
//   The return type is CleanNamespace<BoundModule<M>, P> when a suffix is given,
//   so the TypeScript-visible keys already carry the stripped names and the
//   caller's `as MT4Namespace` cast succeeds without widening through `unknown`.
function bind<M extends Record<string, unknown>>(
  mod: M,
  base: BaseContext,
): BoundModule<M>;
function bind<M extends Record<string, unknown>, P extends string>(
  mod: M,
  base: BaseContext,
  platformSuffix: P,
): CleanNamespace<BoundModule<M>, P>;
function bind<M extends Record<string, unknown>>(
  mod: M,
  base: BaseContext,
  platformSuffix?: string,
): BoundModule<M> {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(mod)) {
    const key = platformSuffix && name.endsWith(platformSuffix)
      ? name.slice(0, -platformSuffix.length)
      : name;
    if (typeof value !== 'function') {
      out[key] = value;
      continue;
    }
    out[key] = (...args: never[]) => {
      const callArgs = [...args] as unknown[];
      const optionsIndex = value.length - 1;
      while (callArgs.length < optionsIndex) callArgs.push(undefined);
      callArgs[optionsIndex] = withRequestContext(callArgs[optionsIndex] as RequestInit | undefined, base);
      return (value as (...values: unknown[]) => Promise<unknown>)(...callArgs);
    };
  }
  return out as BoundModule<M>;
}


// ---------------------------------------------------------------------------
// CPluginWebApiClient
// ---------------------------------------------------------------------------

/**
 * Unified entry point for the CPlugin SaaS WebAPI v2 — MT4 and MT5 trading platform management.
 *
 * Client credentials (ID and secret) and trade platform configuration are managed in the CPlugin Toolbox
 * (staging: https://pre.toolbox.cplugin.com, production: https://toolbox.cplugin.com).
 * Once configured, access all MT4 and MT5 endpoints via the `mt4` and `mt5` namespaces and discover
 * available platforms via `listTradePlatforms()`. Token management (OAuth2 client credentials flow) is
 * handled automatically.
 */
export class CPluginWebApiClient {
  /** All MT4 v2 endpoint functions, pre-wired to this client's context. */
  readonly mt4: MT4Namespace;
  /** All MT5 v2 endpoint functions, pre-wired to this client's context. */
  readonly mt5: MT5Namespace;

  // * Real-time SignalR accessor — shares the OAuth token provider so REST and
  // *   SignalR clients use the same cached bearer token with no second OAuth round-trip.
  readonly realtime: {
    /** Create an `MT4V2SignalRClient` for the given trade platform, wired to this
     *  client's shared token provider and base URL. Call `start()` on the result
     *  to open the WebSocket connection. */
    mt4(tradePlatform: string, extras?: SignalRClientExtras): MT4V2SignalRClient;
    /** Create an `MT5V2SignalRClient` for the given trade platform, wired to this
     *  client's shared token provider and base URL. Call `start()` on the result
     *  to open the WebSocket connection. */
    mt5(tradePlatform: string, extras?: SignalRClientExtras): MT5V2SignalRClient;
  };

  // Immutable connection config; each operation gets context through RequestInit.
  private readonly base: BaseContext;
  /** The client-wide loopback policy, inherited by the realtime accessor. Strict HTTPS unless set. */
  private readonly allowInsecureLoopback: boolean;

  constructor(init: CPluginWebApiClientInit) {
    const env = resolveEnvironment(init);
    this.allowInsecureLoopback = env.allowInsecureLoopback === true;

    const tokenProvider: TokenProvider = new ClientCredentialsTokenProvider({
      clientId: init.clientId,
      clientSecret: init.clientSecret,
      // * ClientCredentialsOptions uses `identityUrl`; the environment preset
      //   exposes it as `authority`. Map explicitly.
      identityUrl: env.authority,
      ...(init.scopes ? { scopes: init.scopes } : {}),
      ...(init.fetch ? { fetch: init.fetch } : {}),
      ...(init.timeoutMs !== undefined ? { timeoutMs: init.timeoutMs } : {}),
      ...(env.allowInsecureLoopback ? { allowInsecureLoopback: true } : {}),
    });

    this.base = {
      apiBaseUrl: env.apiBaseUrl,
      tokenProvider,
      fetchImpl: init.fetch ?? globalThis.fetch.bind(globalThis),
      retryPolicy: { ...defaultPolicy, ...(init.retry ?? {}) },
      timeoutMs: init.timeoutMs ?? 30_000,
      ...(init.requestTimeout !== undefined
        ? { requestTimeout: validateRequestTimeout(init.requestTimeout) }
        : {}),
      ...(init.mt4TextEncoding !== undefined ? { mt4TextEncoding: init.mt4TextEncoding } : {}),
    };
    if (!Number.isFinite(this.base.timeoutMs) || this.base.timeoutMs <= 0) {
      throw new TypeError('timeoutMs must be a positive finite number');
    }

    // * Build each namespace by spreading all bound tag modules together.
    //   Pass the platform suffix so bind() strips it from the 3 cross-platform
    //   method names that orval suffixed for global uniqueness.
    this.mt4 = {
      ...bind(mt4AccountPasswords, this.base, 'MT4'),
      ...bind(mt4BackupDestructive, this.base, 'MT4'),
      ...bind(mt4Backup, this.base, 'MT4'),
      ...bind(mt4Common, this.base, 'MT4'),
      ...bind(mt4Config, this.base, 'MT4'),
      ...bind(mt4Dealer, this.base, 'MT4'),
      ...bind(mt4Groups, this.base, 'MT4'),
      ...bind(mt4History, this.base, 'MT4'),
      ...bind(mt4Mail, this.base, 'MT4'),
      ...bind(mt4Margins, this.base, 'MT4'),
      ...bind(mt4News, this.base, 'MT4'),
      ...bind(mt4Online, this.base, 'MT4'),
      ...bind(mt4Plugins, this.base, 'MT4'),
      ...bind(mt4Prices, this.base, 'MT4'),
      ...bind(mt4Reports, this.base, 'MT4'),
      ...bind(mt4ServerAdminDestructive, this.base, 'MT4'),
      ...bind(mt4ServerAdmin, this.base, 'MT4'),
      ...bind(mt4Symbols, this.base, 'MT4'),
      ...bind(mt4Trades, this.base, 'MT4'),
      ...bind(mt4Users, this.base, 'MT4'),
      ...bind(mt4SidecarMessaging, this.base, 'MT4'),
      ...bind(mt4SidecarPlugins, this.base, 'MT4'),
      ...bind(mt4SidecarBatchReads, this.base, 'MT4'),
      ...bind(mt4SidecarExternalCommand, this.base, 'MT4'),
    } as MT4Namespace;

    this.mt5 = {
      ...bind(mt5Common, this.base, 'MT5'),
      ...bind(mt5Communications, this.base, 'MT5'),
      ...bind(mt5Config, this.base, 'MT5'),
      ...bind(mt5Configuration, this.base, 'MT5'),
      ...bind(mt5Clients, this.base, 'MT5'),
      ...bind(mt5Dealer, this.base, 'MT5'),
      ...bind(mt5Groups, this.base, 'MT5'),
      ...bind(mt5HistoryData, this.base, 'MT5'),
      ...bind(mt5Managers, this.base, 'MT5'),
      ...bind(mt5MarketData, this.base, 'MT5'),
      ...bind(mt5MarketInsight, this.base, 'MT5'),
      ...bind(mt5Reports, this.base, 'MT5'),
      ...bind(mt5Subscriptions, this.base, 'MT5'),
      ...bind(mt5Symbols, this.base, 'MT5'),
      ...bind(mt5TradeOperations, this.base, 'MT5'),
      ...bind(mt5Trading, this.base, 'MT5'),
      ...bind(mt5Trades, this.base, 'MT5'),
      ...bind(mt5Users, this.base, 'MT5'),
    } as MT5Namespace;

    // * Wire realtime accessor — captures base so the SignalR client shares
    // *   the same tokenProvider and apiBaseUrl as the REST namespaces above.
    const base = this.base;
    const insecureLoopback = this.allowInsecureLoopback ? { allowInsecureLoopback: true as const } : {};
    this.realtime = {
      mt4: (tradePlatform, extras) =>
        new MT4V2SignalRClient({
          tokenProvider: base.tokenProvider,
          baseUrl: base.apiBaseUrl,
          tradePlatform,
          ...insecureLoopback,
          // * An explicit extras value wins over the client-wide policy in both directions.
          ...(extras ?? {}),
        }),
      mt5: (tradePlatform, extras) =>
        new MT5V2SignalRClient({
          tokenProvider: base.tokenProvider,
          baseUrl: base.apiBaseUrl,
          tradePlatform,
          ...insecureLoopback,
          ...(extras ?? {}),
        }),
    };
  }

  // * Run a generated paged endpoint and surface { items, paging }.
  //   Metadata is carried on the array payload, so concurrent paged calls remain isolated.
  async paged<T>(call: () => Promise<T[]>): Promise<PagedResult<T>> {
    const items = await call();
    return {
      items: Array.isArray(items) ? (items as T[]) : [],
      paging: pagingFromResult(items)?.paging ?? null,
    };
  }

  // ---------------------------------------------------------------------------
  // * Trade platform discovery — GET /api/TradePlatforms
  // ---------------------------------------------------------------------------
  //
  // Returns the list of trade platforms the authenticated principal has access to.
  // This endpoint lives OUTSIDE the v2 envelope surface (no {data,error,meta} wrapper)
  // at the unversioned path /api/TradePlatforms — it is handled here as a hand-written
  // helper rather than a generated endpoint.
  //
  // Use the returned `id` values as the `tradePlatform` argument for all MT4/MT5 calls.
  //
  // ! On HTTP 401 the method force-refreshes the token once and retries.
  //   Any non-2xx response after that throws ApiError.
  /**
   * Discover trade platforms available to the authenticated principal.
   *
   * Trade platforms are managed in the CPlugin Toolbox (staging: https://pre.toolbox.cplugin.com,
   * production: https://toolbox.cplugin.com). Use the returned platform `id` values as the
   * `tradePlatform` parameter for all MT4 and MT5 endpoint calls.
   *
   * @returns Array of trade platforms the authenticated user can access.
   * @throws ApiError if authentication fails or the API request returns an error.
   */
  async listTradePlatforms(): Promise<TradePlatform[]> {
    return authenticatedFetch(this.base, '/api/TradePlatforms', { method: 'GET' }, async (response, signal) => {
      if (!response.ok) {
        throw new ApiError(
          { code: codeForHttpStatus(response.status), message: 'GET /api/TradePlatforms returned HTTP ' + response.status },
          null,
          response.status,
        );
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch (error) {
        if (signal.aborted) throw signal.reason ?? error;
        throw new ApiError(
          { code: 'Internal', message: 'GET /api/TradePlatforms returned malformed JSON' },
          null,
          response.status,
        );
      }
      if (!Array.isArray(payload)) {
        throw new ApiError(
          { code: 'Internal', message: 'GET /api/TradePlatforms returned an invalid payload' },
          null,
          response.status,
        );
      }
      return payload as TradePlatform[];
    });
  }
}
