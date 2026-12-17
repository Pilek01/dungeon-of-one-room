const {test} = require("node:test");
const assert = require("node:assert/strict");
const {plan, digest, download} = require("../pwa/offline.js");
const {localPath, part} = require("../pwa/door-sw.js");

const origin = "https://game.example";
const pack = "/offline/" + "a".repeat(64) + ".bin";
const files = [
  {url:"/a.png",size:5,hash:"a"},
  {url:"/b.png",size:3,hash:"b"},
  {url:"/copy.png",size:5,hash:"a"}
];
const data = {files,packs:[{src:pack,files:["/a.png","/b.png"]}]};

test("first download uses packs, deduplicates content and resumes only missing files", () => {
  const first = plan(data,new Set());
  assert.equal(first.bytes,8);
  assert.deepEqual(first.jobs.map(job=>job.url),[pack]);
  const resumed = plan(data,new Set(["a"]));
  assert.equal(resumed.bytes,3);
  assert.deepEqual(resumed.jobs.map(job=>job.url),["/b.png"]);
  assert.deepEqual(plan(data,new Set(["a","b"])),{bytes:0,jobs:[]});
});

test("Ranked, updates, authenticated requests and other origins bypass offline storage", () => {
  for (const [url,options] of [
    ["/api/v3/runs/event"],["/api/v3/leaderboard?season=1"],["/release.json"],
    ["/offline/manifest.json"],["/door-sw.js"],["https://outside.example/game.js"],
    ["/game.js",{headers:{"X-Door-Download":"1"}}],["/game.js",{headers:{Authorization:"test"}}],
    ["/",{method:"POST"}]
  ]) assert.equal(localPath(new Request(new URL(url,origin),options),origin),null);
  assert.equal(localPath(new Request(origin+"/game.js?v=abc"),origin),"/game.js");
  assert.equal(localPath(new Request(origin+"/assets/a%20b,.mp3"),origin),"/assets/a%20b%2C.mp3");
});

test("cached audio supports start, suffix and invalid byte ranges", async () => {
  for (const [range,status,text] of [["0-1",206,"ab"],["2-",206,"cdef"],["-2",206,"ef"],["3-10",206,"def"],["10-",416,""]]) {
    const response=await part(new Response("abcdef",{headers:{"Content-Type":"audio/mpeg"}}),"bytes="+range);
    assert.equal(response.status,status);
    assert.equal(await response.text(),text);
    if(status===206)assert.equal(response.headers.get("content-type"),"audio/mpeg");
  }
});

test("a corrupt file, changed release or quota error never replaces the playable edition", async t => {
  const bytes = new TextEncoder().encode("v2");
  const file = {url:"/game.js",hash:await digest(bytes),size:2};
  const edition={files:[file],packs:[],commit:"ba12345"};
  const release={commit:edition.commit,offline:{hash:"123"}};
  let active={commit:"old",files:[]};
  const entries = new Map();
  let mode="corrupt";
  const cache={
    keys:async()=>Array.from(entries.keys(),key=>new Request(origin+key)),
    match:async key=>key==="/__door/active"?Response.json(active):entries.get(key),
    put:async (key,r)=>{
      if(key!=="/__door/active")return entries.set(key,r);
      if(mode==="quota")throw new DOMException("full","QuotaExceededError");
      active=await r.json();
    }
  };
  t.mock.method(globalThis,"fetch",async url=>url==="/release.json"
    ? Response.json(mode==="drift"?{...release,commit:"other"}:release)
    : new Response(mode==="corrupt"?"zz":bytes));
  const run=()=>download(cache,release,edition,new AbortController(),()=>{});
  for(mode of ["corrupt","drift","quota"]){
    await assert.rejects(run);
    assert.equal(active.commit,"old");
  }
  mode="success";
  await run();
  assert.equal(active.commit,edition.commit);
});
