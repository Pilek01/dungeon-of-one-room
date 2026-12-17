"use strict";
// This worker has no runtime cache writes. Only a verified, complete release
// published by the download panel can satisfy same-origin static requests.
const store = "door-hd1-v1";
const active = "/__door/active";
let snapshot;

function localPath(request, origin) {
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== origin ||
      request.headers.has("x-door-download") || request.headers.has("authorization") ||
      url.pathname.startsWith("/api/") || url.pathname.startsWith("/offline/") ||
      ["/release.json","/door-sw.js"].includes(url.pathname)) return null;
  if (request.mode === "navigate" && url.searchParams.has("hd2")) return null;
  if (url.pathname === "/index.html") return "/";
  try { return url.pathname.split("/").map(part => encodeURIComponent(decodeURIComponent(part))).join("/"); }
  catch { return null; }
}

async function part(response, range) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
  if (!match || !(match[1] || match[2])) return response;
  const blob = await response.blob();
  const start = match[1] ? Number(match[1]) : Math.max(0, blob.size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(blob.size - 1, Number(match[2])) : blob.size - 1;
  if (start > end || start >= blob.size) {
    return new Response(null, {status:416,headers:{"Content-Range":"bytes */" + blob.size}});
  }
  return new Response(blob.slice(start,end+1), {status:206,headers:{
    "Accept-Ranges":"bytes", "Content-Type":blob.type,
    "Content-Length":String(end-start+1), "Content-Range":"bytes " + start + "-" + end + "/" + blob.size
  }});
}

async function readIndex(cache) {
  const record = await cache.match(active);
  if (!record) return null;
  const {files} = await record.json();
  return new Map(files.map(file => [file.url, file.hash]));
}

async function serve(request, path) {
  let response;
  try {
    const cache = await caches.open(store);
    if (!snapshot || path === "/") snapshot = readIndex(cache);
    const hash = (await snapshot)?.get(path);
    if (hash) response = await cache.match("/__door/" + hash);
  } catch { snapshot = null; }
  if (!response) return fetch(request);
  const range = request.headers.get("range");
  return range ? part(response,range) : response;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {part, localPath};
} else {
  self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
  self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
  self.addEventListener("message", event => {
    if (event.data === "DOOR_REFRESH") snapshot = null;
  });
  self.addEventListener("fetch", event => {
    const path = localPath(event.request, self.location.origin);
    if (path) event.respondWith(serve(event.request, path));
  });
}
