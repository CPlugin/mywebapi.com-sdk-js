// An MT4 news topic publishes the body the record carried and what the trade server proved about it.
// `bodyState` tells a genuinely empty body (`Available`) from a record that attached nothing
// (`NotReported`) and from one whose body exists but was not part of the record (`NotIncluded`),
// in which case the text is fetched with `NewsBodyGet(key)`. v2 serialises the enum by name.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MT4NewsTopic } from '../src/generated/model/mT4NewsTopic';
import { Mt4BodyState } from '../src/generated/model/mt4BodyState';

describe('MT4 news topic body', () => {
  test('Mt4BodyState carries exactly the four wire names', () => {
    expect(Object.values(Mt4BodyState)).toEqual(['NotReported', 'NotIncluded', 'Available', 'Malformed']);
  });

  test('the vendored spec declares the same enum and the three fields', () => {
    const spec = JSON.parse(readFileSync(join(import.meta.dir, '..', 'spec', 'v2.json'), 'utf8')) as {
      components: {
        schemas: Record<string, { enum?: string[]; properties?: Record<string, unknown> }>;
      };
    };

    expect(spec.components.schemas['Mt4BodyState']!.enum).toEqual([...Object.values(Mt4BodyState)]);
    expect(Object.keys(spec.components.schemas['MT4NewsTopic']!.properties ?? {}))
      .toEqual(expect.arrayContaining(['body', 'bodyState', 'reportedBodyByteLength']));
  });

  test('Available with an empty body is a genuinely empty body and declares length 0', () => {
    const available: MT4NewsTopic = {
      body: '', bodyState: Mt4BodyState.Available, reportedBodyByteLength: 0,
    };

    expect(available.bodyState).toBe('Available');
    expect(available.body).toBe('');
    expect(available.reportedBodyByteLength).toBe(0);
  });

  test('NotIncluded means the body exists elsewhere: the declared length is kept, the text is not', () => {
    const notIncluded: MT4NewsTopic = {
      body: '', bodyState: Mt4BodyState.NotIncluded, reportedBodyByteLength: 4096,
    };

    expect(notIncluded.bodyState).toBe('NotIncluded');
    expect(notIncluded.body).toBe('');
    // * The declared length says a body exists; it is a diagnostic value, not the body.
    expect(notIncluded.reportedBodyByteLength).toBe(4096);
  });

  test('Malformed carries no text but keeps the declared length the server refused', () => {
    // * A successful answer never publishes this state — the news request refuses the whole answer —
    // * so a consumer must not rely on seeing it, but the payload type carries it and must not crash.
    const malformed: MT4NewsTopic = {
      body: '', bodyState: Mt4BodyState.Malformed, reportedBodyByteLength: 123,
    };

    expect(malformed.bodyState).toBe('Malformed');
    expect(malformed.body).toBe('');
    expect(malformed.reportedBodyByteLength).toBe(123);
  });

  test('NotReported attaches nothing; a null body and a zero length are allowed', () => {
    const notReported: MT4NewsTopic = {
      body: null, bodyState: Mt4BodyState.NotReported, reportedBodyByteLength: 0,
    };

    expect(notReported.body).toBeNull();
    expect(notReported.bodyState).toBe('NotReported');
  });
});

// * --- Type pins ------------------------------------------------------------------
// * `bun run typecheck` rejects the file if a wire shape regresses.

// @ts-expect-error the body is the text, not the declared length
const wrongBody: MT4NewsTopic['body'] = 42;
// @ts-expect-error bodyState is one of the four wire names
const wrongState: MT4NewsTopic['bodyState'] = 'Unknown';
// @ts-expect-error bodyState is not nullable: the server always states what it proved
const nullState: MT4NewsTopic['bodyState'] = null;
// @ts-expect-error the declared length is a number, not the text of the body
const wrongLength: MT4NewsTopic['reportedBodyByteLength'] = '4096';
// * Both fields are nullable and optional: a record from an older server may omit them.
const absent: MT4NewsTopic = {};

export const typePins = [wrongBody, wrongState, nullState, wrongLength, absent];
