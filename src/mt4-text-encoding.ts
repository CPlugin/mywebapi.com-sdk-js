// Text encoding of the 8-bit strings an MT4 v2 call reads and writes (X-MT4-Text-Encoding).
//
// The MT4 trade server stores text as 8-bit strings in a code page. Without the header the
// server uses the codec configured on the trade platform connection. The choice is
// request-scoped and applies to both directions. Which names are accepted is the server's
// decision, so the SDK passes the value through without checking it.

export const MT4_TEXT_ENCODING_HEADER = 'X-MT4-Text-Encoding';

/** Only the MT4 v2 routes understand the header: v1 and MT5 ignore it, so it is not sent there. */
const MT4_V2_PATH = /^\/api\/v2\/mt4\//i;

export function isMt4V2Path(pathname: string): boolean {
  return MT4_V2_PATH.test(pathname);
}

/** Header name present in `headers` in any letter case, or undefined. */
function findHeader(headers: Record<string, string>): string | undefined {
  return Object.keys(headers).find((k) => k.toLowerCase() === MT4_TEXT_ENCODING_HEADER.toLowerCase());
}

/**
 * Applies the encoding to the headers of an MT4 v2 call.
 *
 * Precedence: per-call `mt4TextEncoding` → an `X-MT4-Text-Encoding` header the caller set by
 * hand → the client-wide default. Nothing is sent when none is set or the call is not MT4 v2.
 * The value is not validated here: the server rejects an empty or unsupported name with
 * `Validation`.
 */
export function applyMt4TextEncoding(args: {
  pathname: string;
  headers: Record<string, string>;
  perCall: string | undefined;
  clientDefault: string | undefined;
}): void {
  const { pathname, headers, perCall, clientDefault } = args;
  if (!isMt4V2Path(pathname)) return;
  const existing = findHeader(headers);
  const value = perCall ?? (existing === undefined ? clientDefault : undefined);
  if (value === undefined) return;
  if (existing !== undefined) delete headers[existing];
  headers[MT4_TEXT_ENCODING_HEADER] = value;
}
