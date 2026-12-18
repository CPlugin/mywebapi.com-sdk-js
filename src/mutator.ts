// Shared authenticated transport used by generated endpoints and handwritten discovery.
//
// Every request carries its RequestContext explicitly. There is no process-global
// mutable fallback, so browser calls from multiple client instances remain isolated.

import type { JsonNodeApiResponse } from './generated/model/jsonNodeApiResponse';
import { ApiError, codeForHttpStatus, parseRequestOutcome, type ApiEnvelope, type ApiErrorDetails, type ApiMeta } from './errors';
import { contextFromOptions, requestContext, responseMeta, type RequestContext } from './mutator.context';
import { applyMt4TextEncoding } from './mt4-text-encoding';
import { withRetry } from './retry';
import { withDeadline } from './deadline';
import {
  planRequestTimeout,
  REQUEST_OUTCOME_HEADER,
  REQUEST_TIMEOUT_APPLIED_HEADER,
  setTimeoutHeader,
  type RequestOptions,
} from './request-timeout';

// * Exact type identity — a structural match would let other envelope types through,
//   because every `*ApiResponse` shares the same optional fields.
type IsExactly<X, Y> = (<T>() => T extends X ? 1 : 2) extends (<T>() => T extends Y ? 1 : 2) ? true : false;

// * Drops the `undefined` that the optional `data?` adds, and otherwise promises a
//   payload. The document marks `data` nullable on every `*ApiResponse`, but the
//   server answers `data: null` on success only where the action's payload type is
//   itself nullable — currently the single `ExternalCommandJSON` operation, whose
//   plugin may answer nothing or JSON `null`. Keeping `null` in every method's type
//   would make callers check a condition the other operations never produce, so it
//   is limited to that envelope.
export type UnwrapEnvelope<T> = T extends { data?: infer D }
  ? IsExactly<T, JsonNodeApiResponse> extends true
    ? Exclude<D, undefined>
    : NonNullable<D>
  : T;

type ResponseConsumer<T> = (response: Response, signal: AbortSignal) => Promise<T>;

export async function authenticatedFetch<T>(
  ctx: RequestContext,
  url: string,
  options: RequestOptions,
  consume: ResponseConsumer<T>,
): Promise<T> {
  const fullUrl = new URL(url, ctx.apiBaseUrl);
  const { requestTimeout, mt4TextEncoding, ...fetchOptions } = options;
  const requestOptions = fetchOptions as RequestInit & { [requestContext]?: RequestContext };
  delete requestOptions[requestContext];

  const headerObj: Record<string, string> = {};
  if (options.headers) {
    if (options.headers instanceof Headers) {
      options.headers.forEach((value, key) => { headerObj[key] = value; });
    } else if (Array.isArray(options.headers)) {
      for (const [key, value] of options.headers) headerObj[key] = value;
    } else {
      Object.assign(headerObj, options.headers);
    }
  }

  const method = (options.method ?? 'GET').toUpperCase();
  // * Validated before anything is sent: an invalid per-call value rejects without a request.
  const plan = planRequestTimeout({
    method,
    url: fullUrl,
    headers: headerObj,
    perCall: requestTimeout,
    clientDefault: ctx.requestTimeout,
    timeoutMs: ctx.timeoutMs,
  });
  if (plan.send !== undefined) setTimeoutHeader(headerObj, plan.send);
  applyMt4TextEncoding({
    pathname: fullUrl.pathname,
    headers: headerObj,
    perCall: mt4TextEncoding,
    clientDefault: ctx.mt4TextEncoding,
  });

  return withDeadline(plan.deadlineMs, options.signal, async (signal) => {
    const isIdempotent = method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'PUT' || method === 'DELETE';

    const doFetch = async (forceRefresh: boolean): Promise<Response> => {
      const token = await ctx.tokenProvider.getToken({
        ...(forceRefresh ? { forceRefresh: true } : {}),
        signal,
      });
      return ctx.fetchImpl(fullUrl.toString(), {
        ...requestOptions,
        method,
        headers: {
          ...headerObj,
          Authorization: 'Bearer ' + token,
          Accept: 'application/json',
        },
        signal,
        redirect: 'error',
      });
    };

    const outcome = await withRetry(
      async () => {
        let response = await doFetch(false);
        if (response.status === 401 && isIdempotent) response = await doFetch(true);
        return { response, result: response };
      },
      { policy: ctx.retryPolicy, isIdempotent, signal },
    );
    return consume(outcome.response, signal);
  });
}

// * Keys that make a JSON object a v2 envelope. A body without any of them is not
//   an envelope: HTTP 400 ValidationProblemDetails and proxy error pages are
//   rejected instead of being read as a successful `data: null` answer.
const ENVELOPE_KEYS = ['data', 'error', 'meta'] as const;

function isEnvelope(value: unknown): value is ApiEnvelope<unknown> {
  return typeof value === 'object' && value !== null
    && ENVELOPE_KEYS.some((key) => key in value);
}

// * Mirrors the Python SDK's `_problem_message`: prefer the ProblemDetails fields, then a
//   short quoted preview of the body. The status itself is never lost.
function problemMessage(status: number, payload: unknown, text: string): string {
  if (payload !== null && typeof payload === 'object') {
    const body = payload as { title?: unknown; detail?: unknown; errors?: unknown };
    const title = typeof body.title === 'string' && body.title.length > 0
      ? body.title
      : typeof body.detail === 'string' && body.detail.length > 0
        ? body.detail
        : undefined;
    const errors = body.errors;
    if (errors !== null && typeof errors === 'object' && Object.keys(errors).length > 0) {
      const details = Object.entries(errors as Record<string, unknown>)
        .map(([field, value]) => `${field}: ${Array.isArray(value) ? value.map(String).join(', ') : String(value)}`)
        .join('; ');
      return `HTTP ${status}: ${title ?? 'validation failed'} — ${details}`;
    }
    if (title !== undefined) return `HTTP ${status}: ${title}`;
  }
  const preview = text.slice(0, 200).replace(/[\r\n]+/g, ' ').trim();
  return preview.length > 0 ? `HTTP ${status}: '${preview}'` : `HTTP ${status}: empty response body`;
}

export async function customFetch<T>(url: string, options: RequestOptions): Promise<T> {
  const ctx = contextFromOptions(options);
  return authenticatedFetch(ctx, url, options, async (response) => {
    const details = errorDetails(response);
    const text = await response.text();
    let payload: unknown;
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = undefined;
    }
    const envelope = isEnvelope(payload) ? payload : undefined;

    if (!response.ok) {
      // * The server's own code wins over a status-derived one: it is more specific, and its
      //   meta carries the activity id even when a gateway changed the status.
      if (envelope?.error != null) throw new ApiError(envelope.error, envelope.meta, response.status, details);
      throw new ApiError(
        { code: codeForHttpStatus(response.status), message: problemMessage(response.status, payload, text) },
        envelope?.meta ?? null,
        response.status,
        details,
      );
    }

    if (envelope === undefined) {
      const preview = text.slice(0, 200).replace(/[\r\n]+/g, ' ');
      throw new ApiError(
        { code: 'InvalidResponse', message: `HTTP ${response.status}: unparseable response body — '${preview}'` },
        null,
        response.status,
        details,
      );
    }

    if (envelope.error != null) throw new ApiError(envelope.error, envelope.meta, response.status, details);
    return attachResponseMeta(envelope.data as T, envelope.meta);
  });
}

function errorDetails(response: Response): ApiErrorDetails {
  const applied = Number(response.headers.get(REQUEST_TIMEOUT_APPLIED_HEADER) ?? Number.NaN);
  return {
    outcome: parseRequestOutcome(response.headers.get(REQUEST_OUTCOME_HEADER)),
    appliedTimeout: Number.isFinite(applied) ? applied : undefined,
  };
}

function attachResponseMeta<T>(data: T, meta: ApiMeta | null | undefined): T {
  if (data !== null && (typeof data === 'object' || typeof data === 'function')) {
    Object.defineProperty(data, responseMeta, { value: meta ?? null, enumerable: false, configurable: true });
  }
  return data;
}

export function pagingFromResult<T>(items: T): ApiMeta | null {
  if (items !== null && (typeof items === 'object' || typeof items === 'function')) {
    return (items as { [responseMeta]?: ApiMeta | null })[responseMeta] ?? null;
  }
  return null;
}
