import type { CPluginWebApiClient, CPluginWebApiClientInit } from '@mywebapi.com/sdk';
import { ApiError, isOutcomeUnknown, isRetryable, MT4V2SignalRClient, StaticTokenProvider } from '@mywebapi.com/sdk';
import type { RequestOutcome } from '@mywebapi.com/sdk';

const init: CPluginWebApiClientInit = {
  env: 'custom',
  apiBaseUrl: 'https://api.example.test',
  authority: 'https://identity.example.test',
  clientId: 'fixture-client',
  clientSecret: 'fixture-secret',
  timeoutMs: 5_000,
  requestTimeout: 20,
};
const client = null as unknown as CPluginWebApiClient;
const time: Promise<string> = client.mt4.getServerTime('fixture-platform');
const timed: Promise<string> = client.mt4.getServerTime('fixture-platform', { requestTimeout: 2.5 });
const trade = client.mt4.postTradeTransaction('fixture-platform', { symbol: 'EURUSD' }, {
  requestTimeout: 10,
  headers: { 'Idempotency-Key': 'fixture-key' },
});
const patched = client.mt4.patchUserRecordLogin('fixture-platform', 817542, { comment: 'updated' }, { requestTimeout: 15 });
// @ts-expect-error requestTimeout is a number of seconds
void client.mt4.getServerTime('fixture-platform', { requestTimeout: '10' });
const outcome: RequestOutcome | undefined = new ApiError({ code: 'Busy' }, null, 200).outcome;
const flags: boolean[] = [isOutcomeUnknown(null), isRetryable(null)];
const realtime = new MT4V2SignalRClient({
  baseUrl: 'https://api.example.test',
  tradePlatform: 'fixture-platform',
  tokenProvider: new StaticTokenProvider('fixture-token'),
});
// * A restore is a partial update of the stored record: the reserved blocks travel as Base64 bytes,
// * and an omitted field keeps the value the trade server holds.
const restore = client.mt4.postBackupRestoreUsers('fixture-platform', [{
  login: 817542,
  apiData: 'AAAAAAAAAAAAAAAAAAAAAA==',
  enableReserved: [0],
  reserved2: 'AAAAAAAAAAAAAAAAAAAAAA==',
  unused: 'AAAAAAAAAAAAAAAAAAAAAA==',
}], { confirm: true }, { requestTimeout: 20 });
// * The group-symbol read is a main-API MT5 operation, part of the same document as the rest of MT5.
const groupSymbols = client.mt5.getGroupSymbolsGroup('fixture-platform', 'demo\\eu');
// * Records publish the per-application ApiData and the external-system links; 64-bit identifiers are strings.
const userRead = client.mt5.getUserGetLogin('fixture-platform', 817542);
const visitorId: Promise<string | null | undefined> = userRead.then((user) => user.visitorID);
const gatewayId: Promise<string | null | undefined> =
  userRead.then((user) => user.externalAccounts?.[0]?.gatewayId);
const apiBits: Promise<string | null | undefined> = userRead.then((user) => user.apiData?.[0]?.bits);
// * A news topic carries the body it was published with and what the server proved about it.
const newsTopic = client.mt4.getNewsTopicGetPos('fixture-platform', 0);
const bodyState: Promise<'NotReported' | 'NotIncluded' | 'Available' | 'Malformed' | undefined> =
  newsTopic.then((topic) => topic.bodyState);
const bodyText: Promise<string | null | undefined> = newsTopic.then((topic) => topic.body);
const reportedLength: Promise<number | null | undefined> =
  newsTopic.then((topic) => topic.reportedBodyByteLength);
void init;
void time;
void timed;
void trade;
void patched;
void outcome;
void flags;
void realtime;
void restore;
void groupSymbols;
void visitorId;
void gatewayId;
void apiBits;
void bodyState;
void bodyText;
void reportedLength;