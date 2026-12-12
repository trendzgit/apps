// Run: node --test tests/
// Verifies functions/_lib/b2.js signs exactly like botocore / the AWS documentation.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { signRequest, awsEncode, b2Config } from "../functions/_lib/b2.js";

const fixtures = JSON.parse(readFileSync(new URL("./sigv4_vectors.json", import.meta.url), "utf8"));

test("matches the example in the AWS S3 documentation (GET with Range header)", async () => {
  const out = await signRequest({
    host: "examplebucket.s3.amazonaws.com", path: "/test.txt", region: "us-east-1",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    now: new Date("2013-05-24T00:00:00Z"), headers: { Range: "bytes=0-9" },
  });
  assert.match(out.authorization, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
});

for (const v of fixtures.vectors) {
  test(`identical to botocore: ${v.path} @ ${v.host}`, async () => {
    const out = await signRequest({
      host: v.host, path: v.path, region: v.region,
      accessKeyId: fixtures.key_id, secretAccessKey: fixtures.secret, now: new Date(fixtures.now),
    });
    // botocore joins with ", " exactly like the AWS docs; compare the whole header.
    assert.equal(out.authorization, v.authorization);
    assert.equal(out["x-amz-date"], v["x-amz-date"]);
    assert.equal(out["x-amz-content-sha256"], v["x-amz-content-sha256"]);
  });
}

test("awsEncode escapes & and the characters encodeURIComponent forgets", () => {
  assert.equal(awsEncode("M&M.json"), "M%26M.json");
  assert.equal(awsEncode("a(b)c*d'e!f"), "a%28b%29c%2Ad%27e%21f");
  assert.equal(awsEncode("BAJAJ-AUTO_1.2~x"), "BAJAJ-AUTO_1.2~x");
});

test("b2Config: null when unset, region derived from endpoint, prefix normalised", () => {
  assert.equal(b2Config({}), null);
  const cfg = b2Config({
    B2_ENDPOINT: "https://s3.us-west-004.backblazeb2.com/", B2_BUCKET: "bkt",
    B2_KEY_ID: "id", B2_APP_KEY: "key", B2_PREFIX: "/serve/v2/",
  });
  assert.equal(cfg.region, "us-west-004");
  assert.equal(cfg.host, "s3.us-west-004.backblazeb2.com");
  assert.equal(cfg.prefix, "serve/v2");
  assert.throws(() => b2Config({ B2_ENDPOINT: "https://example.com", B2_BUCKET: "b", B2_KEY_ID: "i", B2_APP_KEY: "k" }), /B2_REGION/);
});
