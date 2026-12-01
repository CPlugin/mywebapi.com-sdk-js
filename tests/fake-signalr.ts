// Shared stub of `@microsoft/signalr` for the hub client tests. `mock.module` is process-wide in
// bun, so the stub lives in one module that every SignalR test file imports: importing it installs
// the mock once. Nothing here opens a socket.

import { afterEach, mock } from 'bun:test';

export interface StreamSubscriber<T> {
  next: (item: T) => void;
  complete: () => void;
  error: (e: unknown) => void;
}

export class FakeStreamResult<T> {
  private subscriber: StreamSubscriber<T> | null = null;
  disposed = false;
  subscribe(s: StreamSubscriber<T>) {
    this.subscriber = s;
    return { dispose: () => { this.disposed = true; } };
  }
  emit(item: T)    { this.subscriber?.next(item); }
  complete()       { this.subscriber?.complete(); }
  fail(e: unknown) { this.subscriber?.error(e); }
}

export class FakeHubConnection {
  state = 'Disconnected';
  startCalls = 0;
  stopCalls  = 0;
  invokes:  Array<{ method: string; args: unknown[] }> = [];
  streams:  Array<{ method: string; args: unknown[]; stream: FakeStreamResult<unknown> }> = [];
  handlers: Record<string, (...args: unknown[]) => void> = {};
  closeHandlers: Array<(error?: Error) => void> = [];

  /** Make the next `start()` calls fail; each failure consumes one count. */
  failStarts = 0;
  /** Make `invoke` of these methods fail while the set holds them. */
  failInvoke = new Set<string>();
  /** Events in call order, across start/invoke/stream, for ordering assertions. */
  log: string[] = [];

  async start() {
    this.startCalls++;
    this.log.push('start');
    if (this.failStarts > 0) { this.failStarts--; throw new Error('negotiation failed'); }
    this.state = 'Connected';
  }
  async stop() {
    this.stopCalls++;
    const wasDisconnected = this.state === 'Disconnected';
    this.state = 'Disconnected';
    if (!wasDisconnected) this.fireClose(undefined);
  }
  on(event: string, handler: (...args: unknown[]) => void) { this.handlers[event] = handler; }
  onclose(handler: (error?: Error) => void) { this.closeHandlers.push(handler); }
  async invoke(method: string, ...args: unknown[]) {
    this.log.push(`invoke:${method}`);
    if (this.failInvoke.has(method)) throw new Error(`${method} refused`);
    if (this.state !== 'Connected') throw new Error('not connected');
    this.invokes.push({ method, args });
  }
  stream<T>(method: string, ...args: unknown[]) {
    const s = new FakeStreamResult<T>();
    this.log.push(`stream:${method}`);
    this.streams.push({ method, args, stream: s as FakeStreamResult<unknown> });
    // * SignalR fails a stream started on a connection that is not connected.
    if (this.state !== 'Connected')
      queueMicrotask(() => s.fail(new Error("Cannot send data if the connection is not in the 'Connected' State.")));
    return s;
  }

  /** Simulate a lost connection the way SignalR reports it: open streams fail first, then `onclose` fires. */
  drop(error: Error = new Error('connection lost')) {
    this.state = 'Disconnected';
    for (const s of this.streams) if (!s.stream.disposed) s.stream.fail(error);
    this.fireClose(error);
  }
  private fireClose(error: Error | undefined) {
    for (const h of this.closeHandlers) h(error);
  }
}

export class FakeHubConnectionBuilder {
  url:                string | null                                  = null;
  accessTokenFactory: (() => string | Promise<string>) | null         = null;
  reconnectIntervals: number[] | undefined                            = undefined;
  loggerCfg:          unknown                                         = undefined;
  constructor() { fake.builder = this; }
  withUrl(url: string, opts?: { accessTokenFactory?: () => string | Promise<string> }) {
    this.url                = url;
    this.accessTokenFactory = opts?.accessTokenFactory ?? null;
    return this;
  }
  withAutomaticReconnect(intervals?: number[]) { this.reconnectIntervals = intervals; return this; }
  configureLogging(level: unknown)             { this.loggerCfg          = level;     return this; }
  build(): FakeHubConnection {
    fake.conn = new FakeHubConnection();
    return fake.conn;
  }
}

/** The builder and the connection created last. */
export const fake: { builder: FakeHubConnectionBuilder | null; conn: FakeHubConnection | null } = {
  builder: null,
  conn:    null,
};

const FakeLogLevel = { Trace: 0, Debug: 1, Information: 2, Warning: 3, Error: 4, Critical: 5, None: 6 };

mock.module('@microsoft/signalr', () => ({
  HubConnectionBuilder: FakeHubConnectionBuilder,
  LogLevel:             FakeLogLevel,
}));

afterEach(() => {
  fake.builder = null;
  fake.conn    = null;
});

/** Poll until `cond` holds; the reconnect loop runs on timers and microtasks. */
export async function until(cond: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 1));
  }
}
