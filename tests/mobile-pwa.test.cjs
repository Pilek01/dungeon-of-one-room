const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {validRelease, rankedIdle} = require("../pwa/launcher.js");
const {STATES} = require("../online-v3/ranked-v3-session.js");

test("the installed app keeps the same origin and supports either orientation", () => {
  const dir = path.join(__dirname, "../pwa");
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "door.webmanifest")));
  for (const key of ["start_url", "scope", "id"]) assert.equal(manifest[key], "/");
  assert.equal(manifest.display, "fullscreen");
  assert.equal(manifest.orientation, "any");
  assert.ok(manifest.icons.some(icon => icon.purpose === "maskable"));
  for (const size of [180, 192, 512]) {
    const name = "door-" + size + ".png";
    const image = fs.readFileSync(path.join(dir, name));
    assert.equal(image.toString("ascii", 1, 4), "PNG");
    assert.equal(image.readUInt32BE(16), size);
    assert.equal(image.readUInt32BE(20), size);
    if (size !== 180) assert.ok(manifest.icons.some(icon =>
      icon.src === name && icon.type === "image/png" && icon.sizes === size + "x" + size && !icon.purpose));
  }
});

test("only inactive Ranked sessions without pending work allow updates", () => {
  assert.equal(rankedIdle(null), false);
  for (const state of [...Object.values(STATES), "UNKNOWN"]) {
    const runtime = {getSessionState: () => state, getSnapshot: () => null};
    assert.equal(rankedIdle(runtime), ["IDLE", "FINALIZED", "ABANDONED_LOCAL_SESSION"].includes(state), state);
    runtime.getSnapshot = () => ({pendingOperation:{type:"event"}});
    assert.equal(rankedIdle(runtime), false);
  }
});

test("only valid Pages build metadata can prompt for a reload", () => {
  const release = {commit:"a1b2c3d",version:"v0.8.4"};
  assert.equal(validRelease(release),true);
  for (const invalid of [null, {}, "offline", {...release,commit:"../bad"}, {...release,version:"<script>"}, {...release,commit:1234567}]) {
    assert.equal(validRelease(invalid),false);
  }
});
