// * Example 04 — MT5 deals and positions as they happen: one line per event, no polling.
//
// Subscribes to the MT5 hub's deal and position events and prints them until Ctrl-C.
// Events that happen while the connection is down are not replayed by the server; the
// SDK reconnects and re-subscribes by itself, and `onReconnected` is the moment to
// re-read current state over REST.
//
// Run:
//   bun examples/04-deals-and-positions.ts
//
// Required env vars (bun auto-loads .env in the project root):
//   CPLUGIN_WEBAPI_CLIENT_ID      — API key client ID
//   CPLUGIN_WEBAPI_CLIENT_SECRET  — API key client secret
//   CPLUGIN_WEBAPI_ENV            — staging or prod (default: prod)
// Optional:
//   WEBAPI_TRADE_PLATFORM — MT5 trade platform GUID (auto-selected if you have exactly one)

import { buildClientFromEnv, resolveTradePlatform } from './_shared';

const client = buildClientFromEnv();
const rt = client.realtime.mt5(await resolveTradePlatform(client));

rt.onDeal((d) => console.log(`deal      ${d.kind}  #${d.deal}  login=${d.login}  ${d.symbol}  ${d.action}/${d.entry}  vol=${d.volume}  price=${d.price}  profit=${d.profit}`));
rt.onPosition((p) => console.log(`position  ${p.kind}  #${p.position}  login=${p.login}  ${p.symbol}  ${p.action}  vol=${p.volume}  profit=${p.profit}`));
rt.onReconnected(() => console.log('reconnected: re-read current positions over REST here'));

await rt.start();
await rt.subscribeToDeals();
await rt.subscribeToPositions();
console.log('Listening for deals and positions. Press Ctrl-C to stop.');

process.on('SIGINT', () => {
  void rt.stop().then(() => process.exit(0));
});
