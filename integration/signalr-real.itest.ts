// Integration test of the hub clients against a REAL `@microsoft/signalr` client talking to a minimal
// SignalR server (JSON protocol over WebSocket) that runs inside this test. Nothing is mocked here.
//
// Run it as its own process: `bun run test:integration`. It is not named `*.test.ts` on purpose —
// the unit tests replace `@microsoft/signalr` with a stub (`mock.module` is process-wide in bun),
// and the stub must never reach this file.
//
// Locally the suite is skipped when the dependency or the bun server API is missing; in CI (`CI` is
// set) a missing dependency fails the run instead of skipping it.

import { describe, expect, test } from 'bun:test';
import type { TokenProvider } from '../src/auth';
import { MT4V2SignalRClient } from '../src/signalr';

const RS = '\x1e';

let signalrAvailable = true;
try { await import('@microsoft/signalr'); } catch { signalrAvailable = false; }
const canRun = signalrAvailable && typeof Bun !== 'undefined' && typeof Bun.serve === 'function';
const suite = canRun || process.env.CI ? describe : describe.skip;

interface Conn { ws: { send(s: string): void; close(): void; terminate(): void }; streams: string[]; handshaken: boolean; }

function startHub() {
  const log: string[] = [];
  const negotiateAuth: string[] = [];
  const wsAuth: string[] = [];
  const invocations: Array<{ target: string; args: unknown[] }> = [];
  const conns = new Set<Conn>();
  let nextId = 0;

  const server = Bun.serve<{ conn?: Conn }>({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname.endsWith('/negotiate')) {
        negotiateAuth.push((req.headers.get('authorization') ?? '').replace(/^Bearer /, ''));
        log.push('negotiate');
        const token = `ct-${++nextId}`;
        return Response.json({
          negotiateVersion: 1, connectionId: `c-${nextId}`, connectionToken: token,
          availableTransports: [{ transport: 'WebSockets', transferFormats: ['Text', 'Binary'] }],
        });
      }
      // * the token travels in the query (browsers) or in the Authorization header (Node, bun)
      wsAuth.push(url.searchParams.get('access_token') ?? (req.headers.get('authorization') ?? '').replace(/^Bearer /, ''));
      return srv.upgrade(req, { data: {} }) ? undefined : new Response('upgrade failed', { status: 400 });
    },
    websocket: {
      open(ws) {
        const conn: Conn = { ws, streams: [], handshaken: false };
        ws.data.conn = conn;
        conns.add(conn);
      },
      message(ws, raw) {
        const conn = ws.data.conn!;
        for (const frame of String(raw).split(RS).filter(Boolean)) {
          const msg = JSON.parse(frame);
          if (!conn.handshaken) { conn.handshaken = true; ws.send(`{}${RS}`); continue; }
          if (msg.type === 1) {
            log.push(`invoke:${msg.target}`);
            invocations.push({ target: msg.target, args: msg.arguments });
            if (msg.invocationId) ws.send(JSON.stringify({ type: 3, invocationId: msg.invocationId }) + RS);
          } else if (msg.type === 4) {
            log.push(`stream:${msg.target}`);
            conn.streams.push(msg.invocationId);
          }
        }
      },
      close(ws) { conns.delete(ws.data.conn!); },
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    log, negotiateAuth, wsAuth, invocations,
    openStreams: () => [...conns].reduce((n, c) => n + c.streams.length, 0),
    push(item: unknown) {
      for (const c of conns)
        for (const id of c.streams) c.ws.send(JSON.stringify({ type: 2, invocationId: id, item }) + RS);
    },
    /** Cut the TCP connection without a SignalR close message. */
    dropAll() { for (const c of [...conns]) c.ws.terminate(); },
    /** Orderly close: a SignalR Close message, then the socket. */
    closeClean() {
      for (const c of [...conns]) { c.ws.send(JSON.stringify({ type: 7 }) + RS); c.ws.close(); }
    },
    stop: () => server.stop(true),
  };
}

async function until(cond: () => boolean, ms = 5_000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const tick = (bid: number) => ({ symbol: 'EURUSD', bid, ask: bid + 0.1, lastTime: null });

suite('real SignalR client against a local SignalR server', () => {
  async function scenario(cut: (hub: ReturnType<typeof startHub>) => void) {
    const hub = startHub();
    let tokens = 0;
    const tokenProvider: TokenProvider = { getToken: async () => `tok-${++tokens}` };
    const c = new MT4V2SignalRClient({
      baseUrl: hub.url, allowInsecureLoopback: true, tradePlatform: 'tp-1', tokenProvider, reconnect: [0, 20],
    });
    c.onReconnecting(() => hub.log.push('reconnecting'));
    c.onReconnected(() => hub.log.push('reconnected'));
    try {
      await c.start();
      await c.subscribeToTicks('EURUSD');

      const received: number[] = [];
      const loop = (async () => { for await (const t of c.streamTicks('EURUSD')) received.push(t.bid); })();
      await until(() => hub.openStreams() === 1);
      hub.push(tick(1.1));
      await until(() => received.length === 1);

      hub.log.length = 0;
      cut(hub);
      await until(() => hub.log.includes('reconnected'));
      await until(() => hub.log.filter((e) => e === 'stream:StreamTicks').length === 1);

      // * a fresh token was requested for the new negotiate and the new socket
      // *   (the provider is asked once per negotiate and once per socket, so only the difference is asserted)
      expect(hub.negotiateAuth.length).toBe(2);
      expect(hub.negotiateAuth[1]).not.toBe(hub.negotiateAuth[0]);
      expect(hub.wsAuth.length).toBe(2);
      expect(hub.wsAuth[1]).not.toBe(hub.wsAuth[0]);
      // * order: negotiate, replayed subscription, then reconnected; the stream is re-invoked
      expect(hub.log.indexOf('negotiate')).toBeLessThan(hub.log.indexOf('invoke:SubscribeToTicks'));
      expect(hub.log.indexOf('invoke:SubscribeToTicks')).toBeLessThan(hub.log.indexOf('reconnected'));
      expect(hub.invocations.filter((i) => i.target === 'SubscribeToTicks')).toEqual([
        { target: 'SubscribeToTicks', args: ['EURUSD'] },
        { target: 'SubscribeToTicks', args: ['EURUSD'] },
      ]);

      // * the same for-await loop keeps receiving
      hub.push(tick(1.2));
      await until(() => received.length === 2);
      expect(received).toEqual([1.1, 1.2]);

      await c.stop();
      await loop;
    } finally {
      await c.stop();
      hub.stop();
    }
  }

  test('connection cut by the server: token refreshed, subscription replayed, stream continues', async () => {
    await scenario((hub) => hub.dropAll());
  }, 20_000);

  test('server-initiated clean close is re-established the same way', async () => {
    await scenario((hub) => hub.closeClean());
  }, 20_000);
});
