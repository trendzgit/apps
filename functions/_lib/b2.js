// Minimal read-only Backblaze B2 client for Cloudflare Pages Functions / Workers.
//
// B2 speaks the S3 API, which only accepts AWS Signature V4. This file signs GET
// requests with WebCrypto, so there is no npm dependency and it works with any
// deploy method (Git integration, `wrangler pages deploy`, ...).
//
// Required Pages variables (Settings > Variables and Secrets):
//   B2_ENDPOINT  https://s3.<region>.backblazeb2.com        (plain text)
//   B2_BUCKET    your bucket name                           (plain text)
//   B2_KEY_ID    application key ID of a READ-ONLY key      (secret)
//   B2_APP_KEY   application key                            (secret)
// Optional:
//   B2_PREFIX    where the serving layer lives, default "serve/v1"
//   B2_REGION    only if B2_ENDPOINT is not an s3.<region>.backblazeb2.com host

const encoder = new TextEncoder();
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export class B2ConfigError extends Error {}
export class B2HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const toHex = (buffer) =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");

async function sha256Hex(text) {
  return toHex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

async function hmac(keyBytes, text) {
  const key = await crypto.subtle.importKey(
    "raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
}

// RFC 3986 encoding as SigV4 wants it. encodeURIComponent leaves !'()* alone; AWS does not.
// NSE symbols such as "M&M" make this matter: "&" must travel as %26.
export const awsEncode = (segment) =>
  encodeURIComponent(segment).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

let signingKeyCache = { id: "", key: null };
async function getSigningKey(secret, dateStamp, region) {
  const id = `${dateStamp}|${region}|${secret}`;
  if (signingKeyCache.id === id) return signingKeyCache.key;
  let key = await hmac(encoder.encode("AWS4" + secret), dateStamp);
  key = await hmac(key, region);
  key = await hmac(key, "s3");
  key = await hmac(key, "aws4_request");
  signingKeyCache = { id, key };
  return key;
}

// Returns the headers to send (everything except Host, which fetch sets itself).
// `path` must already be URI-encoded exactly as it will appear on the wire.
export async function signRequest({
  method = "GET", host, path, query = "", region, accessKeyId, secretAccessKey,
  now = new Date(), headers = {},
}) {
  const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, ""); // 20130524T000000Z
  const dateStamp = amzDate.slice(0, 8);
  const toSign = { host, "x-amz-content-sha256": EMPTY_SHA256, "x-amz-date": amzDate };
  for (const [name, value] of Object.entries(headers)) {
    toSign[name.toLowerCase()] = String(value).trim().replace(/\s+/g, " ");
  }
  const names = Object.keys(toSign).sort();
  const canonicalHeaders = names.map((name) => `${name}:${toSign[name]}\n`).join("");
  const signedHeaders = names.join(";");
  const canonicalRequest = [method, path, query, canonicalHeaders, signedHeaders, EMPTY_SHA256].join("\n");
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256Hex(canonicalRequest)].join("\n");
  const signature = toHex(await hmac(await getSigningKey(secretAccessKey, dateStamp, region), stringToSign));

  const out = {};
  for (const name of names) if (name !== "host") out[name] = toSign[name];
  out.authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return out;
}

// Returns null when B2 is simply not configured (callers then skip B2 quietly).
export function b2Config(env) {
  const endpoint = String(env?.B2_ENDPOINT || "").trim().replace(/\/+$/, "");
  const bucket = String(env?.B2_BUCKET || "").trim();
  const keyId = String(env?.B2_KEY_ID || "").trim();
  const appKey = String(env?.B2_APP_KEY || "").trim();
  if (!endpoint || !bucket || !keyId || !appKey) return null;

  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new B2ConfigError(`B2_ENDPOINT is not a valid URL: ${endpoint}`);
  }
  const region =
    String(env.B2_REGION || "").trim() ||
    (url.hostname.match(/^s3\.([a-z0-9-]+)\.backblazeb2\.com$/) || [])[1];
  if (!region) {
    throw new B2ConfigError("Set B2_REGION (for example us-west-004) or use an s3.<region>.backblazeb2.com endpoint.");
  }
  const prefix = String(env.B2_PREFIX ?? "serve/v1").trim().replace(/^\/+|\/+$/g, "");
  return { origin: url.origin, host: url.host, bucket, keyId, appKey, region, prefix };
}

export async function b2Get(env, key, { headers = {}, method = "GET", timeoutMs = 8000, signal } = {}) {
  const cfg = b2Config(env);
  if (!cfg) throw new B2ConfigError("B2 is not configured (B2_ENDPOINT, B2_BUCKET, B2_KEY_ID, B2_APP_KEY).");
  // Path-style addressing: /<bucket>/<key>, each segment encoded separately.
  const path = "/" + [cfg.bucket, ...String(key).split("/")].map(awsEncode).join("/");
  const signed = await signRequest({
    method, host: cfg.host, path, region: cfg.region,
    accessKeyId: cfg.keyId, secretAccessKey: cfg.appKey, headers,
  });
  return fetch(cfg.origin + path, {
    method,
    headers: signed,
    signal: signal ?? AbortSignal.timeout(timeoutMs),
  });
}

// GET + parse JSON. Resolves null for a missing object, throws B2HttpError for anything else.
export async function b2GetJson(env, key, options) {
  const response = await b2Get(env, key, options);
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new B2HttpError(response.status, `B2 returned HTTP ${response.status} for ${key}`);
  }
  return response.json();
}
