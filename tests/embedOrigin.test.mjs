import assert from "node:assert/strict";
import test from "node:test";
import { embedOriginMismatch, trustedCommandCenterOrigins } from "../src/embedOrigin.ts";

const site = "https://mainsequence-development.web.app";
const local = "http://192.168.1.10:5173";

test("a build embedded by another Command Center names the origins", () => {
  const message = embedOriginMismatch(["http://localhost:5173"], [site]);
  assert.match(message, /trusts Command Center at http:\/\/localhost:5173, but https:\/\/mainsequence-development\.web\.app opened it/);
  assert.match(message, /redeploy the site/);
  assert.match(embedOriginMismatch([site, local], ["https://elsewhere.example"]), /at https:\/\/mainsequence-development\.web\.app and http:\/\/192\.168\.1\.10:5173, but/);
});

test("a trusted parent, an opaque parent or an unknown parent is no mismatch", () => {
  assert.equal(embedOriginMismatch([site], [site]), null);
  assert.equal(embedOriginMismatch([site, local], [local]), null);
  assert.equal(embedOriginMismatch(["http://localhost:5173"], ["null"]), null);
  assert.equal(embedOriginMismatch(["http://localhost:5173"], []), null);
  assert.equal(embedOriginMismatch(["http://localhost:5173"], undefined), null);
});

test("the build's origins are the platform's list, or its single origin on an earlier platform", () => {
  assert.deepEqual(trustedCommandCenterOrigins(`${site}, ${local},${site}`, site), [site, local]);
  assert.deepEqual(trustedCommandCenterOrigins(undefined, site), [site]);
  assert.deepEqual(trustedCommandCenterOrigins("", ` ${site} `), [site]);
});

test("a build without a valid origin has none", () => {
  assert.deepEqual(trustedCommandCenterOrigins(undefined, undefined), []);
  assert.deepEqual(trustedCommandCenterOrigins(undefined, `${site}/app`), []);
  assert.deepEqual(trustedCommandCenterOrigins(`${site},ftp://files.example`, site), []);
});
