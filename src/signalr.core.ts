// Shared machinery of the MT4 and MT5 hub clients: connection lifecycle,
// reconnect loop, subscription replay and resumable server streams.
//
// `@microsoft/signalr` is a required runtime dependency and is externalized
// from the SDK bundle so applications can pin the official implementation.
//
// * Why the SDK runs its own reconnect loop instead of `withAutomaticReconnect`:
// *   - the built-in policy gives up after its retry list, and SignalR never
// *     reconnects a connection the server closed on purpose (for example when
// *     the access token expired) — the client would stay dead;
// *   - after a reconnect the server has forgotten every subscription of the old
// *     connection, so the SDK must replay them before telling the caller that the
// *     connection is back.
// *   One loop on top of `onclose` covers all of these cases the same way.
//
// ! Events that happen while the connection is down are NOT replayed by the
// !   server. A caller that needs a gap-free view reconciles with the REST reads
// !   when `onReconnected` fires.

import type {
  HubConnection,
  HubConnectionBuilder as HubConnectionBuilderType,
} from '@microsoft/signalr';
import {
  type ClientCredentialsOptions,
  ClientCredentialsTokenProvider,
  StaticTokenProvider,
  type TokenProvider,
} from './auth';
import type { MT4V2ClientOptions } from './client';
import { validateServiceUrl } from './environments';

// * --- Options & errors ------------------------------------------------------------

/** SignalR-specific overrides layered on top of the REST-client options shape. */
export interface SignalRClientExtras {
  /** Defaults to `${baseUrl}/hubs/mt4/v2` (`/hubs/mt5/v2` for MT5). Override only for non-standard deployments. */
  hubUrl?: string;
  /** Optional logger sink — same shape `@microsoft/signalr` accepts.
   * Pass `LogLevel.Information` from the package, or any object with a `log(level, message)` method. */
  logger?: unknown;
  /** Reconnect delays in milliseconds, one per attempt; the last value repeats until
   * the connection is back or `stop()` is called. Pass `false` to disable reconnecting.
   * Default: `[0, 2_000, 10_000, 30_000]`, then a retry every 30 s. Every attempt asks the
   * token provider for a token again, and subscriptions are replayed before `onReconnected` fires. */
  reconnect?: number[] | false;
  /** OAuth and transport deadline in milliseconds. Defaults to 30 seconds. */
  timeoutMs?: number;
  /** Only tests may use plain HTTP for loopback endpoints. */
  allowInsecureLoopback?: boolean;
}

/** Reconnect delays used when `reconnect` is not set: immediately, 2 s, 10 s, 30 s, then every 30 s. */
export const DEFAULT_RECONNECT_INTERVALS: readonly number[] = [0, 2_000, 10_000, 30_000];

export class MT4V2SignalRError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = 'MT4V2SignalRError';
  }
}

/** Options shared by the MT4 and MT5 hub clients. */
export type RealtimeClientOptions =
  | ({ tokenProvider: TokenProvider; baseUrl: string; tradePlatform: string } & SignalRClientExtras)
  | (MT4V2ClientOptions & SignalRClientExtras);

// * --- Enum values of hub payloads ------------------------------------------------------
// * The v2 hubs sent enums as numbers (declaration order) until the server switched to names; a
// *   client must work before and after that deploy, so both are accepted and ONE value is exposed:
// *   the name. A name is matched case-insensitively and returned in its canonical spelling.
// *   A value the client does not know (a number past the end of the list, an unknown name) is passed
// *   through as the raw value turned into a string (`"7"`) and never throws.

/** Turn a number or a name received from a hub into the canonical name from `names`. */
export function enumName<N extends string>(value: unknown, names: readonly N[]): N {
  if (typeof value === 'number') return (names[value] ?? String(value)) as N;
  if (typeof value === 'string') {
    const lower = value.toLowerCase();
    return (names.find((n) => n.toLowerCase() === lower) ?? value) as N;
  }
  return value as N;
}

/** Copy of `payload` whose listed fields went through `enumName`. A payload that is not an object is returned as is. */
export function withEnumNames<P extends object>(payload: P, fields: { [K in keyof P]?: readonly string[] }): P {
  if (payload === null || typeof payload !== 'object') return payload;
  const copy = { ...payload } as Record<string, unknown>;
  for (const [field, names] of Object.entries(fields) as Array<[string, readonly string[]]>) {
    if (field in copy) copy[field] = enumName(copy[field], names);
  }
  return copy as P;
}

// * --- Hub method arguments ---------------------------------------------------------
// * ASP.NET Core SignalR does not apply C# default parameter values: a hub method must be invoked with
// *   every parameter, positionally. This table is the one place that knows the full parameter list of the
// *   hub methods that have optional parameters; `hubArgs` pads a call with the server's defaults
// *   (`null` for an optional symbol). Methods not listed here have no optional parameters.
const HUB_DEFAULT_ARGS: Readonly<Record<string, readonly unknown[]>> = {
  StreamTicks: [null],                     // symbol?
  SubscribeToTicksBatch: [undefined, 200, 200], // symbol (required), intervalMs, maxBatchSize
  SubscribeToTicksOHLC: [60],              // periodSeconds
};

/** The arguments to send for `method`: the given ones, with omitted optional parameters filled in and
 *  an explicit `undefined` replaced by the parameter's default. */
export function hubArgs(method: string, args: readonly unknown[]): unknown[] {
  const defaults = HUB_DEFAULT_ARGS[method];
  if (!defaults) return [...args];
  return defaults.map((d, i) => (args[i] === undefined ? d : args[i]));
}

// * --- Resumable stream ------------------------------------------------------------

interface StreamHost {
  /** The current hub connection. */
  connection(): HubConnection;
  /** Number of connection closes seen so far — a stream compares it with its own to learn that the connection it was opened on is gone. */
  generation(): number;
  /** `true` when a dropped connection will be re-established. */
  canResume(): boolean;
  /** `true` after `stop()`. */
  stopped(): boolean;
  track(stream: ResumableStream<unknown>): void;
  untrack(stream: ResumableStream<unknown>): void;
}

/** Async iterator over one server stream that survives a reconnect: when the connection drops it
 *  waits, and after the reconnect the SDK re-invokes the stream method and keeps yielding into the
 *  same iterator. It ends when the caller leaves the loop, the client is stopped, the server
 *  completes the stream, or the server reports an error on a healthy connection. */
class ResumableStream<T> implements AsyncIterableIterator<T> {
  private readonly queue: T[] = [];
  private waiter: { resolve: (value: IteratorResult<T>) => void; reject: (reason: unknown) => void } | null = null;
  private failure: { reason: unknown } | null = null;
  private done = false;
  private sub: { dispose(): void } | null = null;
  // * Identifies the current server stream; callbacks of an earlier one (before a resume) are ignored.
  private openCount = 0;
  /** `true` while the connection is down and the stream waits for `resume()`. */
  suspended = false;

  constructor(
    private readonly host: StreamHost,
    private readonly method: string,
    private readonly args: unknown[],
    private readonly map?: (item: T) => T,
  ) {
    host.track(this as ResumableStream<unknown>);
    this.open();
  }

  [Symbol.asyncIterator](): AsyncIterableIterator<T> { return this; }

  /** (Re)invoke the stream method on the current connection. */
  open(): void {
    if (this.done) return;
    const token = ++this.openCount;
    this.suspended = false;
    const conn = this.host.connection();
    const generation = this.host.generation();

    let result;
    try {
      result = conn.stream<T>(this.method, ...hubArgs(this.method, this.args));
    } catch (e) {
      this.fail(e);
      return;
    }

    const live = () => token === this.openCount && !this.done;
    this.sub = result.subscribe({
      next: (raw) => {
        if (!live()) return;
        const item = this.map ? this.map(raw) : raw;
        if (this.waiter) {
          const current = this.waiter;
          this.waiter = null;
          current.resolve({ value: item, done: false });
        } else {
          this.queue.push(item);
        }
      },
      complete: () => {
        if (!live()) return;
        this.finish();
      },
      error: (reason) => {
        if (!live()) return;
        // * On a dropped connection SignalR fails every open stream first and only then reports the
        // *   close, so the verdict "connection lost or server error?" waits one microtask.
        queueMicrotask(() => {
          if (!live()) return;
          const lost = this.host.generation() !== generation || conn.state !== 'Connected';
          if (lost && this.host.stopped()) { this.finish(); return; }
          if (lost && this.host.canResume()) {
            this.suspended = true;
            try { this.sub?.dispose(); } catch { /* best effort */ }
            this.sub = null;
            return;
          }
          this.fail(reason);
        });
      },
    });
  }

  /** Called by the client after a successful reconnect. */
  resume(): void {
    if (this.suspended && !this.done) this.open();
  }

  next(): Promise<IteratorResult<T>> {
    if (this.queue.length) return Promise.resolve({ value: this.queue.shift()!, done: false });
    if (this.failure) {
      const { reason } = this.failure;
      return Promise.reject(reason);
    }
    if (this.done) return Promise.resolve({ value: undefined as never, done: true });
    return new Promise<IteratorResult<T>>((resolve, reject) => { this.waiter = { resolve, reject }; });
  }

  return(): Promise<IteratorResult<T>> {
    this.finish();
    return Promise.resolve({ value: undefined as never, done: true });
  }

  /** End the stream normally (caller left the loop, client stopped, server completed). */
  finish(): void {
    if (this.done) return;
    this.release();
    if (this.waiter) {
      const current = this.waiter;
      this.waiter = null;
      current.resolve({ value: undefined as never, done: true });
    }
  }

  private fail(reason: unknown): void {
    if (this.done) return;
    this.release();
    if (this.waiter && !this.queue.length) {
      const current = this.waiter;
      this.waiter = null;
      current.reject(reason);
    } else {
      this.failure = { reason };
    }
  }

  private release(): void {
    this.done = true;
    this.suspended = false;
    try { this.sub?.dispose(); } catch { /* best effort */ }
    this.sub = null;
    this.host.untrack(this as ResumableStream<unknown>);
  }
}

// * --- Client base -----------------------------------------------------------------

interface SubscriptionRecord {
  method: string;
  args: unknown[];
}

/** Base of `MT4V2SignalRClient` and `MT5V2SignalRClient`.
 *
 * Lifecycle:
 * 1. Construct — resolves the token provider and the hub URL, opens no socket.
 * 2. Register callbacks (`onTick`, …) — before or after `start()`; registering before is
 *    recommended so no early server push is missed.
 * 3. `await start()` — opens the connection. A failure of this first attempt is thrown.
 * 4. From then on a lost connection is re-established automatically (unless `reconnect: false`):
 *    `onReconnecting` fires, the SDK retries with the configured delays, replays every active
 *    `subscribeTo…` call, re-opens every stream being consumed, and then fires `onReconnected`.
 * 5. `await stop()` — closes the connection, ends open streams and forgets the subscriptions.
 */
export abstract class RealtimeHubClient {
  private readonly hubUrl: string;
  private readonly tokenProvider: TokenProvider;
  private readonly reconnectIntervals: number[] | false;
  private readonly logger?: unknown;
  private readonly statusEvent: string;

  private connection: HubConnection | null = null;
  // * Every registered callback, kept for the lifetime of the client: it is attached to each
  // *   HubConnection that `start()` builds, BEFORE the socket opens, so no server push is missed.
  private readonly handlers: Array<(conn: HubConnection) => void> = [];

  // * Active `SubscribeTo…` calls in call order, keyed by method and subject (for example `SubscribeToTicks:EURUSD`).
  private readonly subscriptions = new Map<string, SubscriptionRecord>();
  private readonly streams = new Set<ResumableStream<unknown>>();

  private readonly reconnectingHandlers: Array<(error?: Error) => void> = [];
  private readonly reconnectedHandlers: Array<() => void> = [];
  private readonly closedHandlers: Array<(error?: Error) => void> = [];

  private userStopped = false;
  private reconnecting = false;
  private reconnectLoop: Promise<void> | null = null;
  private cancelSleep: (() => void) | null = null;
  private closedRaised = false;
  private generation = 0;

  private readonly streamHost: StreamHost = {
    connection: () => this.getConnection(),
    generation: () => this.generation,
    canResume: () => this.reconnectIntervals !== false && !this.userStopped,
    stopped: () => this.userStopped,
    track: (s) => { this.streams.add(s); },
    untrack: (s) => { this.streams.delete(s); },
  };

  protected constructor(opts: RealtimeClientOptions, hubPath: string, statusEvent: string) {
    if (!opts.tradePlatform)
      throw new MT4V2SignalRError('tradePlatform is required');
    if (!opts.baseUrl)
      throw new MT4V2SignalRError('baseUrl is required');

    // * Resolve token provider — three branches in priority order:
    // *   1. Injected provider from CPluginWebApiClient.realtime — reuse its token cache directly.
    // *   2. Static token string — wrap in StaticTokenProvider.
    // *   3. Client-credentials tuple — build a new ClientCredentialsTokenProvider.
    if ('tokenProvider' in opts && opts.tokenProvider) {
      this.tokenProvider = opts.tokenProvider;
    } else if ('token' in opts && opts.token) {
      this.tokenProvider = new StaticTokenProvider(opts.token);
    } else if ('clientId' in opts && 'clientSecret' in opts && 'identityUrl' in opts) {
      const cco: ClientCredentialsOptions = {
        clientId:     opts.clientId,
        clientSecret: opts.clientSecret,
        identityUrl:  opts.identityUrl,
        ...(opts.scopes ? { scopes: opts.scopes } : {}),
        ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
        ...(opts.allowInsecureLoopback ? { allowInsecureLoopback: true } : {}),
      };
      this.tokenProvider = new ClientCredentialsTokenProvider(cco);
    } else {
      throw new MT4V2SignalRError(
        'opts must include either `tokenProvider`, `token`, or { clientId, clientSecret, identityUrl }');
    }

    // * The hub URL carries the tradePlatform query parameter; SignalR appends `access_token=…`
    // *   for the WebSocket handshake and the server accepts it through the JwtBearer events.
    const allowInsecureLoopback = opts.allowInsecureLoopback === true;
    const serviceBase = validateServiceUrl(opts.baseUrl, 'baseUrl', allowInsecureLoopback);
    const base = validateServiceUrl(opts.hubUrl ?? `${serviceBase}${hubPath}`, 'hubUrl', allowInsecureLoopback);
    const sep = base.includes('?') ? '&' : '?';
    this.hubUrl = `${base}${sep}tradePlatform=${encodeURIComponent(opts.tradePlatform)}`;

    this.reconnectIntervals = RealtimeHubClient.resolveReconnect(opts.reconnect);
    this.logger = opts.logger;
    this.statusEvent = statusEvent;
  }

  private static resolveReconnect(value: number[] | false | undefined): number[] | false {
    if (value === false) return false;
    if (value === undefined || value.length === 0) return [...DEFAULT_RECONNECT_INTERVALS];
    if (value.some((ms) => !Number.isFinite(ms) || ms < 0))
      throw new MT4V2SignalRError('reconnect delays must be non-negative numbers of milliseconds');
    return [...value];
  }

  // * --- Test / diagnostic accessors -----------------------------------------------

  /** The resolved hub URL including the `tradePlatform` query parameter.
   *  Intended for tests and diagnostic tooling. */
  get hubUrlForTest(): string { return this.hubUrl; }

  /** The reconnect delays in effect, or `false` when reconnecting is disabled.
   *  Intended for tests and diagnostic tooling. */
  get reconnectIntervalsForTest(): readonly number[] | false { return this.reconnectIntervals; }

  /** Resolve a token via this client's token provider.
   *  Intended for tests to verify that the shared provider is wired correctly. */
  tokenForTest(): Promise<string> { return this.tokenProvider.getToken(); }

  // * --- Lifecycle -------------------------------------------------------------------

  /** Lazy-load `@microsoft/signalr`. Throws a clear error if the dependency is missing. */
  private async loadSignalRModule(): Promise<typeof import('@microsoft/signalr')> {
    try {
      return await import('@microsoft/signalr');
    } catch (e) {
      throw new MT4V2SignalRError(
        'The required `@microsoft/signalr` dependency could not be loaded. ' +
        'Run `npm install @microsoft/signalr` (or `bun add @microsoft/signalr`) and retry.',
        e);
    }
  }

  /** Open the SignalR connection. Idempotent — calling twice while already
   *  connected resolves without action. If the first attempt fails the error is thrown and
   *  nothing is retried: automatic reconnecting starts only after a connection was established. */
  async start(): Promise<void> {
    if (this.connection?.state === 'Connected') return;
    if (this.reconnecting)
      throw new MT4V2SignalRError('The connection is being re-established — call stop() before start()');

    const signalR  = await this.loadSignalRModule();
    const Builder  = signalR.HubConnectionBuilder as new () => HubConnectionBuilderType;
    const LogLevel = signalR.LogLevel;

    // * The built-in `withAutomaticReconnect` is NOT used — see the header of this file.
    let builder = new Builder()
      .withUrl(this.hubUrl, {
        accessTokenFactory: () => this.tokenProvider.getToken(),
      });

    // * Configure logger if provided; default to Warning level to keep the client quiet in production.
    if (this.logger !== undefined) {
      builder = builder.configureLogging(this.logger as never);
    } else {
      builder = builder.configureLogging(LogLevel.Warning);
    }

    const conn = builder.build();
    this.connection = conn;
    this.userStopped = false;
    this.closedRaised = false;

    // ! Every handler MUST be attached before conn.start() so it is in place before the WebSocket
    // !   handshake completes and the server pushes its post-handshake status event.
    for (const fn of this.handlers) fn(conn);

    // * The server always pushes a status event right after the handshake. Register a default sink so
    // *   stream-only consumers don't trigger a "no client method" warning. A user-registered handler
    // *   runs in addition to this (SignalR invokes all handlers registered for a method).
    conn.on(this.statusEvent, () => { /* default sink */ });

    conn.onclose((error) => this.handleClose(conn, error));

    try {
      await conn.start();
    } catch (e) {
      if (this.connection === conn) this.connection = null;
      throw e;
    }
  }

  /** Close the SignalR connection, stop reconnecting, end the open streams and forget the
   *  subscriptions (a later `start()` begins with none). Safe to call on a connection that was
   *  never started or has already been closed. */
  async stop(): Promise<void> {
    const conn = this.connection;
    if (!conn) return;
    this.userStopped = true;
    this.subscriptions.clear();
    this.cancelSleep?.();
    for (const s of [...this.streams]) s.finish();
    try {
      await conn.stop();
    } finally {
      // * A reconnect attempt in flight notices `userStopped` and ends; wait for it so nothing outlives stop().
      try { await this.reconnectLoop; } catch { /* the loop never throws */ }
      if (this.connection === conn) this.connection = null;
      this.raiseClosed(undefined);
    }
  }

  /** Returns the underlying `HubConnection` for advanced use (manual `.on`/`.invoke`
   *  calls not covered by the typed helpers). Calls made this way are NOT replayed after a
   *  reconnect. Throws if not started yet. */
  getConnection(): HubConnection {
    if (!this.connection)
      throw new MT4V2SignalRError('SignalR client not started — call start() first');
    return this.connection;
  }

  // * --- Connection notifications ----------------------------------------------------

  /** Called when the connection was lost and the SDK starts re-establishing it. The argument is
   *  the error that closed the connection, when there was one. Fires once per outage. */
  onReconnecting(handler: (error?: Error) => void): void {
    this.reconnectingHandlers.push(handler);
  }

  /** Called after the connection is back AND every active subscription was replayed and every open
   *  stream was re-opened. Events that happened while the connection was down are not replayed by
   *  the server — read the current state with the REST endpoints here if you need a gap-free view. */
  onReconnected(handler: () => void): void {
    this.reconnectedHandlers.push(handler);
  }

  /** Called once when the connection is closed for good: after `stop()`, or after a loss when
   *  `reconnect` is `false`. Never fires while the SDK is still retrying. */
  onClosed(handler: (error?: Error) => void): void {
    this.closedHandlers.push(handler);
  }

  private raise<A extends unknown[]>(handlers: Array<(...args: A) => void>, ...args: A): void {
    for (const h of [...handlers]) {
      try { h(...args); } catch { /* a throwing listener must not break the reconnect loop */ }
    }
  }

  private raiseClosed(error: Error | undefined): void {
    if (this.closedRaised) return;
    this.closedRaised = true;
    this.raise(this.closedHandlers, error);
  }

  // * --- Reconnect loop --------------------------------------------------------------

  private handleClose(conn: HubConnection, error: Error | undefined): void {
    if (conn !== this.connection) return;
    this.generation++;
    // * A close caused by a failed attempt of the loop itself is the loop's business.
    if (this.reconnecting) return;
    if (this.userStopped || this.reconnectIntervals === false) {
      this.raiseClosed(error);
      return;
    }
    this.reconnecting = true;
    this.reconnectLoop = this.runReconnect(conn, error);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const finish = () => { clearTimeout(timer); this.cancelSleep = null; resolve(); };
      const timer = setTimeout(finish, ms);
      this.cancelSleep = finish;
    });
  }

  private async runReconnect(conn: HubConnection, cause: Error | undefined): Promise<void> {
    const intervals = this.reconnectIntervals as number[];
    this.raise(this.reconnectingHandlers, cause);

    for (let attempt = 0; !this.userStopped; attempt++) {
      const delay = intervals[Math.min(attempt, intervals.length - 1)]!;
      if (delay > 0) {
        await this.sleep(delay);
        if (this.userStopped) break;
      }

      try {
        await conn.start();
        await this.replaySubscriptions(conn);
        if (this.userStopped) break;
        // * The connection may have dropped again while the subscriptions were being replayed.
        if (conn.state !== 'Connected') throw new MT4V2SignalRError('The connection dropped while subscriptions were replayed');
        for (const s of [...this.streams]) s.resume();
        this.reconnecting = false;
        this.raise(this.reconnectedHandlers);
        return;
      } catch {
        if (this.userStopped) break;
        // * A half-open attempt is closed so the next one starts from a clean state.
        if (conn.state !== 'Disconnected') {
          try { await conn.stop(); } catch { /* best effort */ }
        }
      }
    }

    // * Stopped by the caller during the loop: stop() finishes the shutdown.
    this.reconnecting = false;
    if (conn.state !== 'Disconnected') {
      try { await conn.stop(); } catch { /* best effort */ }
    }
  }

  private async replaySubscriptions(conn: HubConnection): Promise<void> {
    // * Subscriptions added while the replay runs (they are only recorded during an outage) are picked up too.
    const replayed = new Map<string, SubscriptionRecord>();
    for (;;) {
      const next = [...this.subscriptions].find(([key, rec]) => replayed.get(key) !== rec);
      if (!next || this.userStopped) return;
      replayed.set(next[0], next[1]);
      await conn.invoke(next[1].method, ...hubArgs(next[1].method, next[1].args));
    }
  }

  // * --- Helpers for the typed clients -----------------------------------------------

  /** Attach a server-to-client handler. Applied immediately when the connection exists and to every
   *  connection `start()` builds later. */
  /** Attach a user handler to a hub event. The registered callback returns nothing: SignalR sends a
   *  callback's return value back to the server as a result, which the server does not expect. `map`
   *  prepares the payload (enum names) before the handler sees it. */
  protected listen<P>(event: string, handler: (payload: P) => unknown, map?: (payload: P) => P): void {
    this.register(c => c.on(event, (payload: P) => { handler(map ? map(payload) : payload); }));
  }

  protected register(fn: (conn: HubConnection) => void): void {
    this.handlers.push(fn);
    if (this.connection) fn(this.connection);
  }

  /** Invoke a `SubscribeTo…` hub method and remember it for replay after a reconnect.
   *  `key` identifies the subscription (method plus subject); repeating a key replaces the
   *  remembered arguments, unless `keepFirst` is set (the server keeps the first subscription).
   *  During an outage the call is only recorded — the reconnect loop replays it. */
  protected async subscribeTo(
    key: string, method: string, args: unknown[] = [], keepFirst = false,
  ): Promise<void> {
    const conn = this.getConnection();
    const previous = this.subscriptions.get(key);
    if (!(keepFirst && previous)) this.subscriptions.set(key, { method, args });
    if (this.reconnecting) return;
    try {
      await conn.invoke(method, ...hubArgs(method, args));
    } catch (e) {
      if (previous) this.subscriptions.set(key, previous); else this.subscriptions.delete(key);
      throw e;
    }
  }

  /** Invoke an `UnsubscribeFrom…` hub method and drop the replay record of the subscription it cancels. */
  protected async unsubscribeFrom(key: string, method: string, args: unknown[] = []): Promise<void> {
    const conn = this.getConnection();
    this.subscriptions.delete(key);
    // * During an outage the server holds no subscription of the lost connection, so there is nothing to cancel.
    if (this.reconnecting) return;
    await conn.invoke(method, ...hubArgs(method, args));
  }

  /** A server stream as an `AsyncIterable` that keeps yielding across reconnects. The hub method is
   *  invoked when iteration starts; `break` out of `for await` cancels the server-side stream.
   *  Backpressure: items are buffered in memory while the consumer is slower than the producer.
   *  Requires `start()` to have been called. */
  protected streamOf<T>(method: string, args: unknown[] = [], map?: (item: T) => T): AsyncIterable<T> {
    this.getConnection();
    return {
      [Symbol.asyncIterator]: () => new ResumableStream<T>(this.streamHost, method, args, map),
    };
  }
}
