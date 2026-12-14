# Changelog

All notable changes to `@mywebapi.com/sdk`. The package follows [semver](https://semver.org/); while it is at `0.x`, a minor release may contain breaking changes.

## [0.9.0] - 2026-12-14

Regenerated from the WebAPI v2 document of 14.12.2026 (main x64 and the MT4 x86 companion host, 455 operations).

### Changed

- **Breaking:** the 28 `CfgDelete*`, `CfgShift*` and `CfgUpdate*` operations identify the entry by its own fields instead of a `{pos}` path position. The generated method names lose the `Pos` suffix (`postCfgShiftAccessPos` becomes `postCfgShiftAccess`), and those fields are sent as query parameters (the `params` argument) instead of the URL path.
- **Breaking:** 44 query parameters are now required, as the server has always required them: calls without them were refused (HTTP 400 model-binding or a Validation envelope). Generated methods take a mandatory `params` argument for the affected operations — for example `getSettingGet` (`section`, `key`), `getGeoResolve` (`address`), `getLoggerServerRequest` and the reports reads (`from`, `to`), `getSymbolInfoGet` and `getTradesGetBySymbol` (`symbol`), and the `CfgDelete*`/`CfgShift*`/`CfgUpdate*` identity fields.
- `TickInfoLast` (MT4) now returns the last tick actually observed for each symbol. Both `getTickInfoLast` and `getTickInfoLastSymbol` are served from the platform's stored newest quote per symbol, not from a fresh snapshot of the trade server's latest batch: a live symbol answers the same last bid/ask on every call instead of alternating between a tick and `OutcomeUnknown`, and the all-symbols call returns one entry per symbol, sorted by symbol name and never repeated. A symbol with no observed quote answers `NotFound` (single) and is absent from the list; a list with no observed quotes at all is empty rather than an error, while an unusable platform still answers `NoConnect`. The stored value is the newest quote seen on the connection and can lag the trade server by a moment — for sub-second prices use the SignalR tick stream.
- `MT5TickV2` is renamed `MT5MarketTickShort`; its JSON fields and their types are unchanged.
- The five MT5 colour fields — `MT5Symbol.color` and `.colorBackground`, `MT5User.color`, `MT5UserAddRequest.color`, `MT5UserUpdate.color` — are documented as `int64`. They stay `number` in TypeScript, and values above the 32-bit range are now part of the contract.
- `ApiError.code` and `WebApiErrorCode` include `Conflict` — the request's identity matches more than one row. Nothing was changed; narrow the identity and repeat.
- Mail reads (`MT4MailBox`) gain `bodyState` (`Mt4BodyState`: `NotReported`, `NotIncluded`, `Available`, `Malformed`) and `reportedBodyByteLength` (`number | null`). `bodyState` distinguishes a genuinely empty body from one that exists but was not part of the record; both fields are optional.
- `postExternalCommandJSON` resolves to `JsonNode | null`: an empty plugin answer and a JSON `null` answer are successful calls with no payload, not an error. Every other generated method still promises a payload — the shared envelope marks `data` nullable, but only this operation answers `null` on success.

### Removed

- **Breaking:** the MT5 `SelectedShift` operation and its `MT5SelectedShiftRequest` model are removed, so the generated `postSelectedShift` method no longer exists.

### Fixed

- `client.mt5.getGroupRequestArrayMask` and `client.mt5.getSymbolRequestArrayMask` are now bound on the client namespace; the generated module was never wired in. A test now fails when an operation from the document is not reachable through the client.
- **Transport failures keep a stable code.** A non-2xx answer that carries no v2 envelope maps 400/422 to `Validation` (previously `Internal`), 401/403 to `Forbidden`, 404 to `NotFound` and anything else to `Internal`; `description` keeps the ProblemDetails title and field errors, and the envelope metadata (including `meta.activityId`) survives when the body has one. A v2 envelope in the body still wins: its `error.code` and `message` are reported as sent. A 2xx answer whose body is not the envelope is the new client-side code `InvalidResponse` — a proxy page no longer looks like an empty success. Aligned with the Python SDK.

## [0.8.0] - 2026-12-02

Realtime parity: the MT4 hub client now offers every public subscription of the v2 hub, and the README lists what each platform streams.

### Added

- **MT4 push subscriptions**, each with its `unsubscribeFrom…` counterpart and replayed after a reconnect like the existing ones:
  - `subscribeToAllTicks()` → `onTicks` (ticks of every symbol, batched by the server);
  - `subscribeToTicksOHLC(periodSeconds = 60)` → `onTicksOHLC` (candles of every symbol that ticked; the period must be a whole number from 1 to 60, as the server requires, otherwise `MT4V2SignalRError` is thrown before any call);
  - `subscribeToMarginUpdates()` → `onMarginUpdate`;
  - `subscribeToOnlineUpdates()` → `onOnlineUpdate` (account online / offline);
  - `subscribeToSymbols()` → `onSymbolUpdate`.
- `streamAllTicks()` on the MT4 client.
- New exported types: `TicksPayload`, `BidAskPayload`, `OhlcPayload`, `TicksOhlcPayload`, `MarginUpdatesPayload`, `OnlineUpdatePayload`, `OnlineUpdateType`. `OnlineUpdatePayload.type` and the enums inside `MarginUpdatesPayload` and `SymbolUpdatePayload` are delivered by name, like the other hub enums.
- Example `examples/04-deals-and-positions.ts`: MT5 deals and positions as they happen, one line per event, clean stop on Ctrl-C.
- README: a table of everything each platform can stream.

### Fixed

- **`streamTicks()` without a symbol failed on both hubs** ("Failed to invoke 'StreamTicks' due to an error on the server"), so streaming all MT5 symbols did not work. ASP.NET Core SignalR does not apply C# default parameter values: a hub method must receive every parameter. The SDK now sends every parameter positionally — `null` for an omitted symbol, `200` / `200` for the batch interval and size, `60` for the candle period — on the first call, on replay after a reconnect, and when a stream is reopened. One table in the shared client code holds those parameter lists.
- A handler passed to an `on…` method no longer has its return value handed back to the SignalR client ("Result given for 'onticks' method but server is not expecting a result"); the SDK's callbacks always return nothing.

### Changed

- Examples read `CPLUGIN_WEBAPI_CLIENT_ID` and `CPLUGIN_WEBAPI_CLIENT_SECRET` (the names the guide uses) and pick the environment with `CPLUGIN_WEBAPI_ENV` (`staging` or `prod`, default `prod`) instead of `WEBAPI_BASE_URL`, `WEBAPI_AUTH_SERVER`, `WEBAPI_CLIENT_ID` and `WEBAPI_CLIENT_SECRET`. `.env.example` follows.
- `examples/01-hello.ts` no longer reads `build` and `version` from the common settings: the type has no such fields.

### Tests

- `tests/signalr-mt4-parity.test.ts`: every new subscribe / unsubscribe pair, the OHLC range check, the new handlers and their enum names, and replay of all new subscriptions after a reconnect.
- `tests/signalr-hub-args.test.ts`: exact argument arrays sent for `StreamTicks`, `SubscribeToTicksBatch` and `SubscribeToTicksOHLC`, on first call and after a reconnect, and handlers returning nothing.
- `tests/signalr.test.ts` resets the stub connection before each test, so the "no connection yet" assertions no longer depend on which test file ran before.

## [0.7.1]

### Changed

- Hub enum fields are delivered by name. The v2 hubs are moving from numbers to names; the SDK accepts both, so it works before and after the server change. Names are matched case-insensitively. A value the SDK does not know (a number past the end of the list, an unknown name) is passed through as the raw value turned into a string (for example `"7"`) and never ends the stream.
  - MT4: `TradeUpdatePayload.kind` and `.cmd`, `UserUpdatePayload.kind`, `SymbolUpdatePayload.kind` and `.tradeMode`, `MarginCallPayload.controllingType` and `.levelType`. New types `TradeCommand`, `TradeMode`, `MarginControllingType`, `MarginLevelType`; the `kind` types keep their names.
  - MT5: the five `kind` fields (`onUser`, `onDeal`, `onOrder`, `onPosition`, `onSymbol`) get the same case-insensitive handling and pass-through.
- **Type change:** `cmd`, `tradeMode`, `controllingType` and `levelType` were typed `number` and are now string unions. The change is safe to ship because the server is about to send names for these fields anyway, so code comparing them with numbers would stop matching at that deploy regardless; with 0.7.1 it fails to compile instead of silently failing. Compare with the names (`p.cmd === 'Sell'`).

### Tests

- `tests/signalr-enums.test.ts`: each field with a number, a name, a lower-case name, an upper-case name and an unknown value.

## [0.7.0]

Realtime resilience and the full MT5 realtime surface. Minor release: existing calls keep working; the one behaviour change is that a hub connection no longer gives up after its retry list.

### Added

- **Automatic reconnect that does not give up.** After a lost connection the realtime clients retry after 0 s, 2 s, 10 s and 30 s, then every 30 s until the connection is back or `stop()` is called. Every attempt asks the token provider for a token again. The `reconnect` option takes the delays (the last one repeats) or `false` to turn reconnecting off. A connection the server closed on purpose (for example when the token expired) is re-established the same way.
- **Subscriptions survive a reconnect.** The client remembers every active `subscribeTo…` call with its arguments and replays them, in order, before it reports the connection as back. `unsubscribeFrom…` removes the record; `stop()` clears all records. A subscribe made during an outage is recorded and replayed.
- **Streams survive a reconnect.** `streamTicks()`, `streamTrades()`, `streamMarginCallUpdates()`, `streamUserUpdates()` and `streamSymbolUpdates()` keep yielding into the same `for await` loop: the SDK invokes the stream method again on the new connection. A stream ends when the loop is left, when `stop()` is called (the loop now finishes normally instead of throwing), or when the server reports an error on a healthy connection. Items buffered before an error are delivered first.
- **Connection notifications** on `MT4V2SignalRClient` and `MT5V2SignalRClient`: `onReconnecting(handler)`, `onReconnected(handler)` and `onClosed(handler)`.
- **MT5 record events**: `subscribeToUsers`, `subscribeToDeals`, `subscribeToOrders`, `subscribeToPositions`, `subscribeToSymbols` with their `unsubscribeFrom…` counterparts, `subscribeToAllTicks` / `unsubscribeFromAllTicks`, and the handlers `onUser`, `onDeal`, `onDealClean`, `onOrder`, `onOrderClean`, `onOrderSync`, `onPosition`, `onPositionClean`, `onPositionSync`, `onSymbol`, `onSymbolSync`. New payload types `MT5UserUpdatePayload`, `MT5DealUpdatePayload`, `MT5OrderUpdatePayload`, `MT5PositionUpdatePayload`, `MT5SymbolUpdatePayload`, `MT5CleanPayload`, `MT5SyncPayload`, `MT5UpdateKind`, `MT5UserUpdateKind`. The `kind` field is delivered as a name (`Added`, `Updated`, `Deleted`, and for accounts `Archived`, `Restored`).

### Changed

- The retry list of the `reconnect` option no longer ends with giving up: its last delay repeats. Handlers registered before `start()` are also kept across `stop()` and a later `start()`.

### Notes

- Events that happen while the connection is down are not replayed by the server. Reconcile with the REST reads when `onReconnected` fires (see the README, "Reconnecting and resubscribing").
- Calls made directly on `getConnection()` are not remembered or replayed.

### Tests

- `tests/signalr-resilience.test.ts` covers reconnect, replay, unsubscribe, stream continuation and MT5 event wiring against a stub connection.
- `integration/signalr-real.itest.ts` (`bun run test:integration`, a separate CI step) runs the real `@microsoft/signalr` client against a local SignalR server: a connection cut by the server and a server-initiated clean close each trigger a reconnect with a fresh token, the subscription is replayed before `onReconnected`, and the same `for await` loop keeps receiving.

## [0.6.1]

### Fixed

- Release re-cut: `MyWebApi.Sdk` 0.6.0 did not reach nuget.org while `MyWebApi.Sdk.Models` 0.6.0 did, so the four SDKs move to 0.6.1 together. The API surface is identical to 0.6.0.

## 0.6.0

Regenerated from the WebAPI v2 specification of 24.11.2026 (x64 stand plus the 13 MT4 x86 sidecar operations, 456 in total). Minor release: the operation catalog and every method name and signature are unchanged; two models gain an optional field.

### Added

- `MT5ConSubscription.priceCost` (`number`, nullable) — the real cost of the subscription, the amount the client is actually charged, alongside the existing `price`, `pricePro` and `priceCurrency`.
- `MT5SubscriptionHistory.time` (`number`, nullable) — the time of the action in seconds since the Unix epoch (1970-01-01), as published by the trade server.

### Tests

- `tests/generated-shape.test.ts` pins `priceCost` and `time` so a spec regression shows up in CI.

## 0.5.1

Regenerated from the WebAPI v2 specification of 23.11.2026 (x64 stand plus the 13 MT4 x86 sidecar operations, 456 in total). Patch release: the operation catalog and the names of every method are unchanged; only the types of the subscription contract and the payload of two models moved to what the server now publishes.

### Changed

- Subscriptions describe their codes by name instead of a number. `MT5Subscription.status` is now `MT5SubscriptionStatus` (`Active`, `Suspended`, `Canceled`) and `MT5SubscriptionHistory.action` is `MT5SubscriptionAction` (`Subscribe`, `Renewal`, `Suspend`, `Cancel`, `Deleted`); `MT5Subscription.flags` and `MT5ConSubscription.flags` are a string of the set bit names (`FreePeriod`), `"None"` when none is set, and `MT5ConSubscription` takes `controlMode` (`Full`, `Unsubscribe`, `View`, `Hidden`), `type` (`Subscription`, `Folder`), `periodMode` (`Once`, `Daily`, `Weekly`, `Monthly`, `Quarterly`, `Annual`, `Custom`) and `periodFreeMode` (`None`, `Day`, `Week`, `Month`, `Quarter`, `Year`, `Custom`) as those named types. The server still accepts the numeric value on input, so a numeric payload keeps working; reading a subscription now yields names.
- `MT5ConSubscriptionSymbol.level` takes `MT5SubscriptionSymbolLevel` (`Delayed`, `RealtimeLevel1`, `RealtimeLevel2`) and `MT5SubscriptionHistory.tickHistory` takes `MT5SubscriptionTickHistory` (`None` through `All`).
- `MT5MarketTickStat` carries the option greeks — `priceGreeksDelta`, `priceGreeksGamma`, `priceGreeksOmega`, `priceGreeksRho`, `priceGreeksTheta`, `priceGreeksVega` — and `priceSensitivity`.
- `MT5News.time` and `MT5NewsSendRequest.time` are the trade server's wall-clock time, not UTC: the platform stores the value without a zone. The type stays `string`; only the documented meaning changed.

### Tests

- `tests/generated-shape.test.ts` pins the subscription enums to their names and checks that `MT5MarketTickStat` exposes the greeks.

## 0.5.0

Regenerated from the WebAPI v2 specification of 23.11.2026, which adds the groups v2 still lacked for MT5 management and the MT4 dealer tools. Minor release: the catalog grows from 224 to 456 operations and no existing method changes signature or name.

### Added

- MT4 dealer: `getExposureGet`, `getExposureValueGetCurrency`, `postLogsMode`, `postLogsOut`, `getSummaryCurrency`, `getSummaryGetSymbol`, `getSummaryGetAll`, `getSummaryGetByCountCount`, `getSummaryGetByTypeSecType`, plus their POST variants — exposure, dealer journal and per-symbol/currency summary.
- MT5 subscriptions: `getSubscriptionCfgGetName`, `getSubscriptionCfgRequestName`, `getSubscriptionCfgGetByIDId`, `getSubscriptionCfgRequestByIDId`, `getSubscriptionRequestLogin`, `getSubscriptionRequestByGroupMask`, `postSubscriptionUpdate`, `postSubscriptionUpdateBatch`, `postSubscriptionDeleteId`, `postSubscriptionDeleteBatch`, `postSubscriptionJoin`, `postSubscriptionCancel`, subscription-history calls and the batch-array variants.
- MT5 configuration and config-trade: `postGroupUpdateGroup` / `postGroupUpdateBatch`, `getLeverageGetName` / `getLeverageRequestName` / `getLeverageRequestArray`, plugin configuration (`getPluginGetName`, `postPluginUpdate`), symbol existence and the rest of the 11 operations on the configuration-trading controller.
- MT5 reports: daily, daily-light, exposure and margin reports in per-login, per-group and per-logins variants (14 operations).
- MT5 market insight: order book (`getBookGetSymbol`), online sessions (`getOnlineGetLogin`, `getOnlineRequest`, disconnects), selected symbols (`postSelectedAdd`, `postSelectedAddAll`, `postSelectedAddBatch`) and the rest of the group.
- MT5 communications: custom command, geo resolution, licence check, logger calls (`getLoggerServerRequest`, `postLoggerFlush`, `postLoggerOut`, `postLoggerOutString`) — 26 operations.
- MT5 clients: attachments (`getAttachmentRequest`, `postAttachmentAdd` and batch variants) alongside the account, document and comment calls, 42 operations in total.
- MT5 trading: `postDealAdd`, `postDealPerform`, `postDealDeleteTicket`, `getDealRequestByLogins`, `getDealRequestByLoginsSymbolSymbol` and the batch variants — 41 operations over orders, deals and positions.
- MT5 trade operations: dealer answers (`postDealerAnswer`, `postDealerStart`, `postDealerStop`, `postDealerLockId`), `getRequestGetAll` / `getRequestGetId`, `postTradeAccountSet` and the request/dealer batch calls.
- MT5 market data: `getTickLastSymbol`, `getTickLastRawSymbol`, `getTickStatSymbol`, `getTickHistoryRequestRawSymbol`, tick add/replace and chart delete/replace/split/update.
- MT5 users extras: `getUserCertGetLogin`, `postUserCertConfirmLogin`, `postUserCertUpdateLogin`, `postUserCertDeleteLogin` and the account/subscription helpers on the users-extras controller.
- `lib`: nothing else — every new operation is reachable from `client.mt4` / `client.mt5`, with `ApiResponse<T>` unwrapping and the server timeout already applied.

### Changed

- The generated catalog covers 456 operations (443 from the x64 v2 specification plus the 13 MT4 x86 sidecar operations the SDK already exposed).
- `src/request-timeouts.generated.ts` now carries the server timeout of all 456 operations.

### Tests

- `tests/new-groups.test.ts` — one typed round-trip per new group: MT4 dealer, MT5 subscriptions, configuration, config-trade, reports, market insight, communications, clients, trading, trade operations, market data and users extras.

## 0.4.0

Regenerated from the WebAPI v2 specification of 23.11.2026. v2 now carries the same operation names as v1 and the operations v2 was missing, so a client no longer needs v1 for MT5 management. Minor release with breaking changes: every renamed or removed call is listed under Changed and Removed.

### Added

- The MT5 management surface v2 did not publish: accounts and users (`getUsersGet`, `getUserRequestLogin`, `getUserGetByGroupMask`, `getUserGetByLogins`, `getUserAccountGetLogin`, `getUserAccountRequestLogin`, `postUserAdd`, `postUserUpdate`, `postUserDeleteLogin`, `postUserPasswordChangeLoginType`, `postUserPasswordCheckLoginType`), clients (`getClientRequestClientId`, `postClientAdd`, `postClientDeleteClientId`, `postClientUserAddClientIdLogin`), orders (`getOrderGetTicket`, `getOrderGetByGroupMask`, `getOrderGetByLogins`, `getOrderGetBySymbolMaskSymbol`, `getOrderGetByTickets`, `postOrderRequestByTickets`, `postOrderDeleteBatch`), deals and history (`getDealRequestLogin`, `getDealRequestByGroupMask`, `getDealRequestByGroupSymbolMaskSymbol`, `getDealRequestByLogins`, `getDealRequestByTickets`, `getDealRequestByTicketTicket`, `postDealRequestByTickets`, `postDealUpdate`, `postDealDeleteBatch`, `getHistoryRequestLogin`, `getHistoryRequestByGroupMask`, `postHistoryRequestByTickets`), positions (`getPositionGetLogin`, `getPositionGetByLogins`, `getPositionGetBySymbolMaskSymbol`, `getPositionGetByTickets`, `postPositionDeleteBatch`), dealer calls (`postDealerBalance`, `postDealerBalanceRaw`, `postDealerSend`) and the symbol and group arrays (`getSymbolRequestArrayMask`, `getGroupRequestGroup`, `getGroupRequestArrayMask`).
- `client.mt4.getManagerCommonEx` — the full server record. `getManagerCommon` keeps answering the short one and `getCfgRequestCommon` the complete one, as on the server.
- MT4 reads that v2 did not publish: `getUsersGet`, `getSymbolsGetAll` (and `getSymbolsGetAllSymbol`), `getCfgRequestSymbolGroup` (symbol groups, live configuration) and `getCfgRequestGroup`.
- Partial updates: `postUserRecordUpdate` (MT4, body `MT4UserUpdate`), `postUserUpdate` (MT5, body `MT5UserUpdate`), `postSymbolUpdateSymbol` (MT5) and `postCfgUpdateGroup` (MT4, body `MT4GroupUpdate`). Their bodies now carry only the fields being changed: an omitted field keeps its server value, and an empty body is refused with `Validation`. `MT4UserUpdate` and `MT4GroupUpdate` follow: every field is optional, and an optional field marked nullable can be cleared with `null`.
- Regenerated from the current server spec: 224 operations.

### Changed

- `client.mt5.getServerTime` → `client.mt5.getTimeServer` — the operation takes v1's name (`ServerTime` became `TimeServer`). `client.mt4.getServerTime` is unchanged.
- The MT5 group queries take v1's names: `getOrderByGroupMask` → `getOrderGetByGroupMask`, `getDealByGroupMask` → `getDealRequestByGroupMask`, `getPositionByGroupMask` → `getPositionRequestByGroupMask`.
- Realtime: `onConnectionStatus` is now `onMT4ConnectionStatus` on `MT4V2SignalRClient` and `onMT5ConnectionStatus` on `MT5V2SignalRClient`. The hubs send one event each — `OnMT4ConnectionStatus` on `/hubs/mt4/v2`, `OnMT5ConnectionStatus` on `/hubs/mt5/v2` — so each client registers its own. The transition is delivered for the whole life of the connection, not only right after the handshake.
- The server checks rights by the effect of the operation: `AdmBalanceFix`, `SymbolAdd`, `SymbolHide` and `SymbolsRefresh` now need the Update right (Request before), `TradeTransaction` needs Update (Create before), and MT5 `getDealRequestByTicketTicket` is checked against the order right. A call that the previous check allowed is answered `Forbidden` until the API client is granted the right.
- The number of operations the SDK exposes grew from 174 to 224; `src/request-timeouts.generated.ts` carries the server timeout of each.

### Removed

- `client.mt4.getSymbolsGroupsGet` — the pump-cached symbol-group list. Symbol groups are read with `getCfgRequestSymbolGroup`.
- `client.mt4.postGroupRecordUpdateGroup` — use `postCfgUpdateGroup` with the fields that change, or `patchGroupRecordGroup` for JSON Merge Patch.
- `client.mt4.postUserRecordUpdateLogin` — use `postUserRecordUpdate`.
- The GET twins of mutations: a mutation in v2 is a POST, so the duplicated `GET` variants are gone.

### Documentation

- README and the landing page show the new method and event names.
- TypeDoc reference regenerated.

## 0.3.5

Dependency maintenance; no change to the API surface, to the request and response types, or to behaviour.

### Changed

- `@microsoft/signalr` 10.0.0 → 10.0.11. The JavaScript package bundles its own transport code and does not depend on the .NET `Microsoft.AspNetCore.SignalR.Common` library, so this update is routine — it does not address the .NET advisory that affected the C# and PowerShell SDKs.
- Development tooling: `orval` 8.38.0 → 8.45.0, `typedoc` 0.28.19 → 0.28.20, `@types/bun` 1.3.14 → 1.4.4.
- `typescript` stays on 5.9.x: TypeDoc 0.28 does not support the 7.x compiler and fails the documentation build, so the major upgrade is deferred until a TypeDoc release supports it.

## 0.3.4

MT5 market history over REST, real-time ticks on the MT5 v2 hub and batched ticks on both v2 hubs.

### Added

- `GET /api/v2/MT5/{tradePlatform}/ChartRequest/{symbol}` — `client.mt5.getChartRequestSymbol(tradePlatform, symbol, { period?, from?, to?, limit? })`. Returns OHLC bars ordered by time ascending, with `total` and `truncated`; `period` is `M1`, `M5`, `M15`, `M30`, `H1`, `H4` or `D1` (default `M1`); `limit` 0 means the whole window. Bars coarser than a minute are aggregated from the server's minute history on the boundaries of its trading time.
- `GET /api/v2/MT5/{tradePlatform}/TicksHistory/{symbol}` — `client.mt5.getTicksHistorySymbol(tradePlatform, symbol, { from?, to?, limit? })`. Returns ticks ordered by time ascending with `total` and `truncated`; `limit` 0 means the whole window. Times are the trade server's trading times, not UTC.
- New types: `MT5ChartBarPage`, `MT5ChartBarV2`, `MT5ChartPeriod`, `MT5TickPage`, `MT5TickV2` and their response envelopes.
- `MT5V2SignalRClient`: `onTick(handler)`, `subscribeToTicks(symbol)`, `unsubscribeFromTicks(symbol)` and `streamTicks(symbol?)` for the `OnTick` / `SubscribeToTicks` / `UnsubscribeFromTicks` / `StreamTicks` methods of `/hubs/mt5/v2`, plus the `MT5TickPayload` type (`symbol`, `bid`, `ask`, `last`, `lastTime`, `volumeExt`, `flags`). The margin-call stream is unchanged.
- `MT4V2SignalRClient` and `MT5V2SignalRClient`: `onTicksBatch(handler)`, `subscribeToTicksBatch(symbol, intervalMs?, maxBatchSize?)` and `unsubscribeFromTicksBatch(symbol)` for the `OnTicksBatch` / `SubscribeToTicksBatch` / `UnsubscribeFromTicksBatch` methods of `/hubs/mt4/v2` and `/hubs/mt5/v2`, plus the `MT4TicksBatchPayload` and `MT5TicksBatchPayload` types (`symbol`, `ticks`). A batch carries the same tick shape as `OnTick`. `intervalMs` is 20–60000 (default 200) and `maxBatchSize` is 1–10000 (default 200); out-of-range values are rejected by the server.
- While a symbol is subscribed to batches, its per-tick `OnTick` events are not delivered. Batch subscriptions last until `unsubscribeFromTicksBatch(symbol)` or until the connection closes.

### Changed

- Regenerated from the current server specification: 174 operations. The 13 MT4 x86 sidecar operations, which the current x64 specification does not list, are preserved in `spec/v2.json` with their schemas.
- The MT4 chart-bars operation keeps its name on both SDK layers: `client.mt4.getChartRequestSymbol` is unchanged, and the two `/ChartRequest` operations are now told apart by their parameter types (`GetChartRequestSymbolMT4Params`, `GetChartRequestSymbolMT5Params`).

## 0.3.3

Regenerated from the WebAPI v2 specification of 05.10.2026; no change to the API surface or to the request and response types.

### Changed

- The specification header (`info.description`) and the operation and schema descriptions in the generated code and in the API reference no longer name the server's internal library. The header now describes the API itself: it works with MetaTrader 4 and MetaTrader 5 trade servers and keeps a live connection to each of them.
- Documentation only; no change in behaviour.

## 0.3.2

### Fixed

- Package description shortened to fit npm's 255-character limit: the registry cut the 0.3.1 description mid-word and dropped its trademark notice. The release check (`ci/check-version.mjs`) now refuses a longer description. No code changes.

## 0.3.1

Regenerated from the WebAPI v2 specification of 03.10.2026; no change to the API surface or to the request and response types.

### Changed

- The MT4 enum fields of `MT4TradeTransaction` (`tradeTransactionType`, `tradeCommand`, `tradeRequestFlags`, used by `postTradeTransaction` and `postTradeCheckStops`) and `MT4UsersGroupOp.command` now document the values the server accepts; the old descriptions listed names such as `ModifyTrade` and `BalanceAdd` that the server does not know. Values are case-insensitive, and the numeric value is accepted too.
- An unknown value in `tradeTransactionType`, `tradeCommand` or `MT4UsersGroupOp.command` is now refused by the server with an `ApiError` whose `code` is `Validation`; until 03.10.2026 it was silently replaced by the enum's default. The behaviour belongs to the server, so it applies to every SDK version; check code that builds these values from user input.

### Documentation

- README: "What brokers do with it" — eight common back-office tasks (open positions of a group, trade stream, account creation, deposits and withdrawals, group and leverage changes, trade history, margin levels, symbol swaps), each with the SDK call that performs it; links to the product site, API reference and pricing.
- Package metadata: `homepage` is now <https://mywebapi.com>; the description and keywords name the compatible trading platforms (MetaTrader 4 and MetaTrader 5).
- Landing page (`docs/index.html`): the quick-start snippet called a `fromEnvironment()` factory that does not exist and read `time.data.timestamp` from an already unwrapped value; both corrected. The footer no longer shows a stale version and carries the trademark notice.

## 0.3.0

Support for server-side request timeouts. Servers released before this feature do not read `X-Request-Timeout` and never send the new codes, so the SDK keeps working against them.

### Added

- `requestTimeout` (seconds, 1–300) — per call in the options argument of every generated method, and client-wide in `CPluginWebApiClient` options. Sent as `X-Request-Timeout`; out-of-range values throw a `TypeError` before anything is sent.
- The client deadline is extended automatically to `server timeout + 30 s` (requested value, or the operation's default from the spec; the margin covers the up to 20 s the server may spend opening the platform connection), so the server's own answer is received instead of a local abort. `timeoutMs` is now the minimum deadline: reads now wait up to 40 s instead of 30 s.
- Error codes `Timeout`, `OutcomeUnknown` and `Busy` in `WebApiErrorCode`.
- `ApiError.outcome` (`X-Request-Outcome`: `timeout`, `unknown`, `not-started`, `in-progress`) and `ApiError.appliedTimeout` (`X-Request-Timeout-Applied`).
- `isOutcomeUnknown(err)` and `isRetryable(err)` helpers; `RequestOptions`, `RequestOutcome`, `REQUEST_TIMEOUT_MIN_SECONDS`, `REQUEST_TIMEOUT_MAX_SECONDS`, `SERVER_ANSWER_MARGIN_MS` exports.
- README section "Timeouts and retries": defaults per operation kind, error codes, safe recovery with `Idempotency-Key`.

### Changed

- The six v2 `PATCH` methods (`patchUserRecordLogin`, `patchGroupRecordGroup` on both platforms, `patchSymbolConfigSymbol`, `patchSymbolRecordSymbol`) now take the patch object — only the fields to change — as a typed argument before `options`, and send it as `application/json`. Before, the spec did not describe the body, so these methods could not send one. `postExternalCommandJSON` takes its command the same way. Calls written as `(tradePlatform, key, options)` must insert the patch object.

- Regenerated from the current server spec: every guarded operation documents its default timeout in JSDoc.
- The 13 MT4 x86 sidecar methods (`getPluginsGet`, `getPluginParamGetPos`, `getCfgRequestPlugin`, `postPluginUpdate`, `postCfgUpdatePlugin`, `getMailsRequest`, `postMailSend`, `postNewsSend`, `getUsersSnapshot`, `getUsersSyncRead`, `getTradesSnapshot`, `getTradesSyncRead`, `postExternalCommandBinary`) now have server timeouts too: they receive the client-wide `requestTimeout`, and their deadline is extended to the server default (10–60 s) plus the 30 s margin.
- Flag types (for example `UsersRights`, `GroupRights`, `EnTradeRightsFlags`) are now `string` — the names of the set bits joined by `", "` — instead of a union of single names, which could not represent a combination. Code comparing such a field with one name must check for membership instead.
- Calls that previously timed out locally at 30 s (history 30 s and maintenance 60 s server defaults) now wait for the server's answer.
- The `options` argument of every generated method is typed as the SDK's own call options (including `requestTimeout`) instead of plain `RequestInit`, and headers passed there as a `Headers` object or an array of pairs are now kept when the method adds its own `Content-Type` — before, spreading a `Headers` object dropped them.

### Unchanged on purpose

- `POST` and `PATCH` are never repeated automatically — not on `OutcomeUnknown`, not on `in-progress`, not on network errors or aborts. Envelope errors, including `Busy` and `Timeout`, are never repeated automatically either; the helpers leave that decision to the caller.

### Fixed

- Development: the code generator (orval) is updated from 8.19.0 to 8.38.0, which fixes code-execution flaws triggered by a malicious OpenAPI document at generation time. The published package never contained the generator.

- README idempotency example passed the key in a form the transport ignores; it now uses `{ headers: { 'Idempotency-Key': … } }`.
