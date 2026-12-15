import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { CPluginWebApiClient } from '../src/client';
import { MT5SubscriptionAction } from '../src/generated/model/mT5SubscriptionAction';
import { MT5SubscriptionStatus } from '../src/generated/model/mT5SubscriptionStatus';

const GEN = join(import.meta.dir, '..', 'src', 'generated');

function collectTs(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...collectTs(p));
    else if (e.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

describe('orval generated output', () => {
  test('generated directory exists with model + endpoint files', () => {
    expect(existsSync(GEN)).toBe(true);
    // * tags mode emits one file per tag group plus a model directory
    expect(readdirSync(GEN).length).toBeGreaterThan(1);
  });

  test('every operation in the spec is bound on the client namespace', () => {
    // * The spec is the single source of truth for the surface: one generated
    //   function per operation, and every one of them reachable through the
    //   client. A module generated under a second tag (for example
    //   "MT5 v2 :: Config") is easy to forget in the namespace wiring.
    const spec = JSON.parse(
      readFileSync(join(import.meta.dir, '..', 'spec', 'v2.json'), 'utf8'),
    ) as { paths: Record<string, Record<string, unknown>> };
    const OPERATION_VERBS: Record<string, true> = {
      get: true, post: true, put: true, patch: true, delete: true,
    };
    let operations = 0;
    for (const item of Object.values(spec.paths)) {
      for (const verb of Object.keys(item)) if (OPERATION_VERBS[verb]) operations += 1;
    }

    // * Generated modules export a URL builder next to each operation; both are
    //   bound, so the pairing itself is checked, not just the count.
    const generatedMt4: string[] = [];
    const generatedMt5: string[] = [];
    let generatedOperations = 0;
    for (const file of collectTs(GEN).filter((f) => !f.includes(join(GEN, 'model')))) {
      const names = [...readFileSync(file, 'utf8').matchAll(/^export const (\w+) = async/gm)].map((m) => m[1]!);
      const platform = file.includes(`${join(GEN, 'mt5-')}`) ? generatedMt5 : generatedMt4;
      for (const name of names) {
        generatedOperations += 1;
        platform.push(name.endsWith('MT5') || name.endsWith('MT4') ? name.slice(0, -3) : name);
      }
    }
    expect(generatedOperations).toBe(operations);

    const client = new CPluginWebApiClient({
      env: 'custom',
      apiBaseUrl: 'https://api.example.test',
      authority: 'https://identity.example.test',
      clientId: 'fixture-client',
      clientSecret: 'fixture-secret',
    });
    const bound = (ns: object) => Object.entries(ns)
      .map(([name, value]) => [name, value] as const)
      .filter(([, value]) => typeof value === 'function')
      .map(([name]) => name)
      .filter((name) => !(name.startsWith('get') && name.endsWith('Url')));

    // * A duplicate would silently shadow another operation in the same namespace.
    const mt4 = bound(client.mt4);
    const mt5 = bound(client.mt5);
    expect(mt4.sort()).toEqual(generatedMt4.sort());
    expect(mt5.sort()).toEqual(generatedMt5.sort());
  });

  test('every generated source routes through customFetch, never axios/ky', () => {
    const all = collectTs(GEN);
    expect(all.length).toBeGreaterThan(0);
    const blob = all.map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(blob).toContain('customFetch');
    expect(blob).not.toContain("from 'axios'");
    expect(blob).not.toContain('import ky');
  });

  test('carries OpenAPI summaries as JSDoc (Get server time)', () => {
    const blob = collectTs(GEN).map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(blob).toContain('Get server time');
  });

  test('subscription status and action are name-based enums', () => {
    // * The v2 spec of 23.11.2026 describes the subscription enums by name
    //   instead of a numeric code, so the generated contract must carry the
    //   member names as literal values.
    expect(MT5SubscriptionStatus).toEqual({
      Active: 'Active',
      Suspended: 'Suspended',
      Canceled: 'Canceled',
    });
    expect(MT5SubscriptionAction).toEqual({
      Subscribe: 'Subscribe',
      Renewal: 'Renewal',
      Suspend: 'Suspend',
      Cancel: 'Cancel',
      Deleted: 'Deleted',
    });
  });

  test('subscription cost and history time are present', () => {
    // * Both fields were added to the 24.11.2026 spec as optional numbers.
    const con = readFileSync(join(GEN, 'model', 'mT5ConSubscription.ts'), 'utf8');
    expect(con).toContain('priceCost?: number');
    const history = readFileSync(join(GEN, 'model', 'mT5SubscriptionHistory.ts'), 'utf8');
    expect(history).toContain('time?: number');
  });

  test('MT5MarketTickStat carries the option greeks', () => {
    const source = readFileSync(join(GEN, 'model', 'mT5MarketTickStat.ts'), 'utf8');
    for (const field of [
      'priceGreeksDelta',
      'priceGreeksGamma',
      'priceGreeksOmega',
      'priceGreeksRho',
      'priceGreeksTheta',
      'priceGreeksVega',
      'priceSensitivity',
    ]) {
      expect(source).toContain(`${field}?: number`);
    }
  });
});
