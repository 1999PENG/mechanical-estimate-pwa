// 只快取程式本身，不快取 Supabase 資料（單價/設備/草稿一律即時讀取）
const CACHE = "mechanical-estimate-v1";
const ASSETS = ["./", "index.html", "styles.css", "app.js", "manifest.webmanifest",
  "logo.js", "icons/icon.svg",
  "vendor/supabase.js", "vendor/html2canvas.min.js",
  "vendor/jspdf.umd.min.js", "vendor/exceljs.min.js"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // Supabase 等外部請求不快取
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
});
