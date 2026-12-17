import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  buildCanonicalData, readSources, rulesetEvidence
} from "../scripts/generate-online-v3-meta-rules.mjs";

const review = JSON.parse(await readFile(new URL("../scripts/online-v3-presentation-review.json", import.meta.url)));
const data = new URL("../cloudflare/leaderboard-v3/src/rulesets/v08-meta-1/data/", import.meta.url);
const { records, textByFile } = await readSources();
const game = records.find(record => record.file === "game.js");

test("live generator output differs from released data only in the reviewed game.js provenance", async () => {
  // Generate directly from actual bytes, without applying the presentation review.
  const generated = buildCanonicalData(records, textByFile);
  let references = 0;
  for (const [file, actual] of generated) {
    const expected = JSON.parse(await readFile(new URL(file, data)), (_, value) => {
      if (value?.file !== "game.js" || !value.sha256) return value;
      assert.equal(value.sha256, review.releasedEvidence.sha256);
      assert.equal(value.byteLength, review.releasedEvidence.byteLength);
      references++;
      return { ...value, ...review.reviewedInput };
    });
    assert.deepEqual(actual, expected, file);
  }
  assert.ok(references > 0);
});

test("presentation review cannot cover a same-length rule edit, appended bytes or a different file", () => {
  const source = textByFile.get("game.js");
  const changed = source.replace("const MAX_DEPTH = 100;", "const MAX_DEPTH = 101;");
  assert.notEqual(changed, source);
  assert.equal(Buffer.byteLength(changed), game.byteLength);
  for (const text of [changed, source + "\n"]) {
    const input = { ...game, byteLength: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex") };
    assert.deepEqual(rulesetEvidence(input, review), input);
    assert.notEqual(input.sha256, review.releasedEvidence.sha256);
  }
  const other = { ...game, file: "camp-runtime.js" };
  assert.deepEqual(rulesetEvidence(other, review), other);
});
