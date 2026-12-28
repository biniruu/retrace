import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { root } from "../../scripts/local.ts";

// SPEC.md section 4, "Size budget". Bytes after gzip.
const CORE_LIMIT = 10 * 1024;
/** Measured on 2026-12-28, with rrweb 2.4.2. Raise it only on purpose: it may grow by 10% without asking. */
const RECORDER_SIZE = 23_900;

const dist = `${root}packages/tracker/dist`;
const gzipped = (file: string) => gzipSync(readFileSync(`${dist}/${file}`)).byteLength;

test("the tracker stays small", (t) => {
  const recorder = readdirSync(dist).filter((name) => name.startsWith("recorder-"));
  assert.equal(recorder.length, 1);
  const sizes = { core: gzipped("r.js"), recorder: gzipped(recorder[0]) };
  t.diagnostic(`gzipped: core ${sizes.core} bytes, recorder ${sizes.recorder} bytes`);
  assert.ok(sizes.core <= CORE_LIMIT, `The core is ${sizes.core} bytes, over ${CORE_LIMIT}`);
  assert.ok(sizes.recorder <= RECORDER_SIZE * 1.1, `The recorder is ${sizes.recorder} bytes, more than 10% over ${RECORDER_SIZE}`);
});
