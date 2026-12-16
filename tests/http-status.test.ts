// Non-2xx answers that are not a v2 envelope.
//
// A 400 model-binding problem, a gateway 401/403/502 and a proxy HTML page must
// become an ApiError with the closest stable code — never a successful null
// payload — and the server's own envelope code/activity id must win whenever the
// body carries one. Mirrors the Python SDK's transport mapping.
//
// No live server: every fetch call is intercepted by a scripted mock.

import { describe, expect, test } from 'bun:test';
import { CPluginWebApiClient } from '../src/client';
import { ApiError } from '../src/errors';

const reply = (body: string, status: number, contentType = 'application/json'): Response =>
  new Response(body, { status, headers: { 'Content-Type': contentType } });

const json = (value: unknown, status = 200): Response => reply(JSON.stringify(value), status);

function clientWith(apiResponse: () => Response, maxAttempts = 1): CPluginWebApiClient {
  const fetchMock = (async (input: RequestInfo | URL) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : (input as Request).url;

    if (url.includes('/.well-known/openid-configuration')) {
      return json({ token_endpoint: 'https://pre.auth.cplugin.net/connect/token', issuer: 'https://pre.auth.cplugin.net' });
    }
    if (url.endsWith('/connect/token')) return json({ access_token: 'tok', expires_in: 3600 });
    return apiResponse();
  }) as unknown as typeof fetch;

  return new CPluginWebApiClient({
    env: 'staging',
    clientId: 'cid',
    clientSecret: 'csec',
    fetch: fetchMock,
    // * One attempt keeps status tests deterministic and fast; the retry suite and the
    // * 422 test below opt into more.
    retry: { maxAttempts },
  });
}

async function failure(response: () => Response): Promise<ApiError> {
  try {
    await clientWith(response).mt4.getServerTime('tp-1');
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }
  throw new Error('the call resolved but the response was an error');
}

describe('non-2xx answers that carry no v2 envelope', () => {
  test('HTTP 400 ValidationProblemDetails becomes Validation with its field errors', async () => {
    const error = await failure(() =>
      json({
        type: 'https://tools.ietf.org/html/rfc9110#section-15.5.1',
        title: 'One or more validation errors occurred.',
        status: 400,
        errors: { account: ['The account field is required.'] },
        traceId: '00-abc',
      }, 400));

    expect(error.code).toBe('Validation');
    expect(error.status).toBe(400);
    expect(error.description).toContain('One or more validation errors occurred.');
    expect(error.description).toContain('account: The account field is required.');
  });

  test('HTTP 422 plain text becomes Validation', async () => {
    const error = await failure(() => reply('unprocessable entity', 422, 'text/plain'));

    expect(error.code).toBe('Validation');
    expect(error.status).toBe(422);
    expect(error.description).toBe("HTTP 422: 'unprocessable entity'");
  });

  test('HTTP 422 for a reused Idempotency-Key keeps the Validation envelope', async () => {
    const error = await failure(() =>
      json({
        data: null,
        error: { code: 'Validation', managerCode: null, message: 'Idempotency-Key was already used for a different request' },
        meta: { activityId: 'trace-422' },
      }, 422));

    expect(error.code).toBe('Validation');
    expect(error.status).toBe(422);
    expect(error.description).toBe('Idempotency-Key was already used for a different request');
    expect(error.activityId).toBe('trace-422');
  });

  test('a 422 Validation is never retried, even on a POST that carries an Idempotency-Key', async () => {
    let calls = 0;
    const client = clientWith(() => {
      calls += 1;
      return json({
        data: null,
        error: { code: 'Validation', managerCode: null, message: 'Idempotency-Key was already used for a different request' },
        meta: { activityId: 'trace-422' },
      }, 422);
    }, 3);

    await expect(client.mt4.postSrvRestart('tp-1', undefined, { headers: { 'Idempotency-Key': 'reused-key' } }))
      .rejects.toMatchObject({ code: 'Validation', status: 422, activityId: 'trace-422' });
    // * A 422 does not prove the original operation did not run, so the transport must not repeat it.
    expect(calls).toBe(1);
  });

  test('HTTP 401 and 403 become Forbidden', async () => {
    const unauthorized = await failure(() => json({ title: 'Unauthorized', status: 401 }, 401));
    const forbidden = await failure(() => json({ title: 'Forbidden', status: 403 }, 403));

    expect(unauthorized.code).toBe('Forbidden');
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.description).toBe('HTTP 401: Unauthorized');
    expect(forbidden.code).toBe('Forbidden');
  });

  test('HTTP 404 with an empty body becomes NotFound, not an empty success', async () => {
    const error = await failure(() => reply('', 404));

    expect(error.code).toBe('NotFound');
    expect(error.description).toBe('HTTP 404: empty response body');
  });

  test('HTTP 500 plain text becomes Internal and keeps the body preview', async () => {
    const error = await failure(() => reply('Internal Server Error', 500, 'text/plain'));

    expect(error.code).toBe('Internal');
    expect(error.status).toBe(500);
    expect(error.description).toBe("HTTP 500: 'Internal Server Error'");
  });

  test('a v2-shaped body without an error on a non-2xx status keeps its activity id', async () => {
    const error = await failure(() =>
      json({ data: null, error: null, meta: { activityId: 'trace-9' } }, 502));

    expect(error.code).toBe('Internal');
    expect(error.status).toBe(502);
    expect(error.activityId).toBe('trace-9');
  });

  test('the server envelope code wins over the HTTP status', async () => {
    const error = await failure(() =>
      json({ data: null, error: { code: 'Busy', managerCode: null, message: 'busy' }, meta: { activityId: 'trace-1' } }, 429));

    expect(error.code).toBe('Busy');
    expect(error.status).toBe(429);
    expect(error.activityId).toBe('trace-1');
    expect(error.description).toBe('busy');
  });
});

describe('2xx answers', () => {
  test('a 201 with an envelope resolves to its data', async () => {
    const client = clientWith(() => json({ data: '2026-06-26T00:00:00Z', error: null, meta: null }, 201));

    await expect(client.mt4.getServerTime('tp-1')).resolves.toBe('2026-06-26T00:00:00Z');
  });

  test('an HTML body is InvalidResponse, not a successful null', async () => {
    const error = await failure(() => reply('<html>proxy</html>', 200, 'text/html'));

    expect(error.code).toBe('InvalidResponse');
    expect(error.status).toBe(200);
    expect(error.description).toBe("HTTP 200: unparseable response body — '<html>proxy</html>'");
  });

  test('an envelope error on a 2xx status still throws the server code', async () => {
    const error = await failure(() =>
      json({ data: null, error: { code: 'Conflict', managerCode: null, message: 'conflict' }, meta: { activityId: 'a2' } }, 200));

    expect(error.code).toBe('Conflict');
    expect(error.activityId).toBe('a2');
  });
});
