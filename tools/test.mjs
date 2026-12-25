#!/usr/bin/env node
// Testy wtyczki bez sieci: udawany `hejka` i udawane API Gofile. Widoki sprawdza `hejka-view-check` programu
// (z PATH albo HEJKA_VIEW_CHECK=…; bez niego ten krok jest pominięty z komunikatem).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

const root = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const sdk = process.env.HEJKA_SDK || path.join(root, "../Hejka-IM-SDK");
const code = `${fs.readFileSync(path.join(sdk, "js/hejka-ui.js"), "utf8")}\n${fs.readFileSync(path.join(root, "gofile/plugin.js"), "utf8")}`;
const manifest = JSON.parse(fs.readFileSync(path.join(root, "gofile/addon.json"), "utf8"));
const allViews = [];
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const parse = (x) => JSON.parse(JSON.stringify(x));

function start({ settings = {}, store = {}, http, reply, modern } = {}) {
  const t = { store, sent: [], done: [], errors: [], logs: [], posts: [], gets: [], requests: [], views: [], inserted: [], notes: [], urls: [], asks: [] };
  const handlers = {};
  let n = 10;
  const server = http || ((url, body) => {
    if (body !== undefined) n += 1;
    if (url.endsWith("/accounts")) return { id: id(n), token: `gosc-token-${n}`, rootFolder: id(1), tier: "guest" };
    if (url.endsWith("/contents/createFolder")) return { id: id(n), code: `kod${n}` };
    if (url.includes("/accounts/getid")) return { id: id(5) };
    return { id: id(5), rootFolder: id(1), tier: "guest", statsCurrent: { storage: 2048, fileCount: 3, folderCount: 2 } };
  });
  const answer = async (url, body) => {
    const d = await server(url, body);
    if (d instanceof Error) throw d;
    return { url, type: "application/json", body: JSON.stringify(typeof d.status === "string" ? d : { status: "ok", data: d }) };
  };
  const hejka = {
    on: (e, fn) => { (handlers[e] ||= []).push(fn); },
    settings: { ...Object.fromEntries(manifest.plugin.settings.map((s) => [s.id, s.default])), ...settings },
    log: (x) => t.logs.push(x),
    notify: async (x) => { t.notes.push(x); },
    open: async () => {},
    openUrl: async (u) => { t.urls.push(u); },
    insertText: async (...a) => { t.inserted.push(a); },
    dialog: async (request, d) => { t.asks.push({ request, ...parse(d) }); },
    storage: { get: async (k) => store[k] ?? null, set: async (k, v) => { if (v === null) delete store[k]; else store[k] = v; } },
    http: { get: async (u) => { t.gets.push(u); return answer(u); }, post: async (u, b, type) => { t.posts.push([u, JSON.parse(b), type]); return answer(u, b); } },
    views: { open: async (view, c) => { const v = { ...parse(c), view }; t.views.push(v); allViews.push(v); } },
    upload: {
      send: async (u, url, o) => { t.sent.push(parse({ u, url, ...o })); return reply ? reply(u) : { status: 200, body: JSON.stringify({ status: "ok", data: { id: id(900 + u), parentFolder: id(800 + u), downloadPage: `https://gofile.io/d/plik${u}` } }) }; },
      done: async (...a) => { t.done.push(a); },
      error: async (...a) => { t.errors.push(a); },
    },
  };
  // Program od 0.9.28: `hejka.http.request`.
  if (modern) hejka.http.request = async (u, o) => { const q = { path: new URL(u).pathname, ...parse(o) }; t.requests.push(q);
    const r = await modern(q, () => server(u, o.body)); return { status: 200, headers: {}, body: JSON.stringify(r && typeof r.status === "string" ? r : { status: "ok", data: r }) }; };
  vm.runInNewContext(code, { hejka, console, setTimeout, clearTimeout, crypto: globalThis.crypto, TextEncoder });
  t.hejka = hejka;
  t.emit = async (e, d) => { for (const fn of handlers[e] || []) await fn(d); };
  t.file = (upload, more) => t.emit("file-upload", { upload, account: 1, jid: "ola@example.org", room: false, name: `plik${upload}.pdf`, size: 2048, type: "application/pdf", ...more });
  t.click = (view, ev) => t.emit("view-event", { view, values: {}, ...ev });
  return t;
}

const tests = {
  "jedno konto gościa, osobne foldery": async () => {
    const t = start();
    await Promise.all([t.file(1), t.file(2)]);
    await t.file(3);
    assert.equal(t.posts.length, 1);
    assert.deepEqual(t.posts[0], ["https://api.gofile.io/accounts", {}, "application/json"]);
    assert.equal(new Set(t.sent.map((s) => s.headers.Authorization)).size, 1);
    assert.ok(t.sent.every((s) => !s.form));
    assert.equal(t.done.length, 3);
    const saved = JSON.parse(t.store.pliki)[0];
    assert.deepEqual([saved.cid, saved.dir], [id(903), id(803)]);
    // Po ponownym uruchomieniu – to samo konto.
    const again = start({ store: t.store });
    await again.file(4);
    assert.equal(again.posts.length, 0);
    assert.equal(again.sent[0].headers.Authorization, t.sent[0].headers.Authorization);
  },
  "jeden folder na rozmowę": async () => {
    const t = start({ settings: { folder_rozmowy: true } });
    await Promise.all([t.file(1), t.file(2)]);
    await t.file(3, { jid: "jan@example.org" });
    const f = t.sent.map((s) => s.form.folderId);
    assert.equal(f[0], f[1]);
    assert.notEqual(f[0], f[2]);
    assert.equal(t.posts.filter((p) => p[0].endsWith("createFolder")).length, 2);
  },
  "wyłączone konto gościa – bez tokenu": async () => {
    const t = start({ settings: { gosc: false } });
    await t.file(1);
    assert.equal(t.posts.length, 0);
    assert.equal(t.sent[0].headers, undefined);
    assert.equal(JSON.parse(t.store.pliki)[0].cid, undefined);
  },
  "własny token i folder": async () => {
    const t = start({ settings: { token: "moj-token", folder: id(7), folder_rozmowy: true } });
    await t.file(1);
    assert.equal(t.sent[0].headers.Authorization, "Bearer moj-token");
    assert.equal(t.sent[0].form.folderId, id(7));
    assert.equal(t.posts.length + t.gets.length, 0);
  },
  "awaria API nie zatrzymuje pliku": async () => {
    const t = start({ settings: { folder_rozmowy: true }, http: () => new Error("HTTP 429") });
    await t.file(1);
    assert.equal(t.done.length, 1);
    assert.equal(t.sent[0].headers, undefined);
  },
  "odmowa: powód, nowe konto i folder przy ponowieniu": async () => {
    let status = "error-notFound";
    const t = start({ settings: { folder_rozmowy: true }, reply: () => ({ status: 400, body: JSON.stringify({ status }) }) });
    await t.file(1);
    assert.match(t.errors[0][1], /nie zna tego folderu/);
    assert.equal(JSON.parse(t.store.foldery).length, 0);
    assert.ok(t.store.gosc);
    status = "error-token";
    await t.file(2);
    assert.equal(t.store.gosc, undefined);
    status = "constructor";
    await t.file(3);
    assert.match(t.errors[2][1], /constructor/);
  },
  "lista plików: rozmowa, menu, stare wpisy": async () => {
    const old = [{ id: "stary", name: "stary.zip", size: 10, to: "ola@example.org", time: 1766000000000, url: "https://gofile.io/d/abc" }];
    const t = start({ store: { pliki: JSON.stringify(old) } });
    await t.file(1);
    await t.file(2, { jid: "pokoj@example.org", room: true });
    await t.emit("command", { command: "pliki", account: null, jid: null });
    const rows = () => t.views.at(-1).blocks.find((b) => b.id === "files").items.filter((x) => !x.header);
    assert.equal(rows().length, 3);
    for (const r of rows()) await t.click("pliki", { block: "files", item: r.id });
    // Pokój i stary wpis bez numeru konta – bez wstawiania.
    assert.deepEqual(rows().map((r) => r.menu.length), [2, 3, 2]);
    await t.click("pliki", { block: "files", item: rows()[1].id, action: 1 });
    assert.deepEqual(t.inserted, [[1, "ola@example.org", "https://gofile.io/d/plik1"]]);
    await t.click("pliki", { block: "files", item: "stary", action: 0 });
    assert.deepEqual(t.urls, ["https://gofile.io/d/abc"]);
    await t.emit("command", { command: "pliki-rozmowy", account: 1, jid: "ola@example.org" });
    assert.equal(rows().length, 2);
    await t.click("pliki", { block: "files", item: "stary", action: 1 });
    assert.equal(rows().length, 1);
    await t.click("pliki", { action: "all" });
    assert.equal(rows().length, 2);
  },
  "okno konta": async () => {
    const t = start();
    await t.emit("command", { command: "konto", account: null, jid: null });
    assert.match(JSON.stringify(t.views.at(-1)), /powstanie/);
    await t.file(1);
    await t.click("konto", { action: "refresh" });
    const token = JSON.parse(t.store.gosc).token;
    assert.ok(!JSON.stringify(t.views.at(-1)).includes(token));
    await t.click("konto", { action: "token" });
    assert.ok(JSON.stringify(t.views.at(-1)).includes(token));
    assert.ok(!t.logs.join().includes(token));
    await t.click("konto", { action: "reset" });
    await t.emit("dialog-reply", { request: 2, button: "yes" });
    assert.equal(t.store.gosc, undefined);
    const bad = start({ settings: { token: "moj-token" }, http: () => new Error("HTTP 401") });
    await bad.emit("command", { command: "konto", account: null, jid: null });
    assert.match(JSON.stringify(bad.views.at(-1)), /Nie udało się/);
  },
  "starszy program: bez usuwania i haseł": async () => {
    const t = start();
    await t.file(1);
    await t.emit("command", { command: "pliki", account: null, jid: null });
    assert.equal(t.views.at(-1).blocks.find((b) => b.id === "files").items[1].menu.length, 3);
  },
  "usuwanie z Gofile": async () => {
    let refuse = "";
    const t = start({ modern: (q, plain) => (q.method === "DELETE"
      ? { [id(901)]: { status: refuse || "ok", data: {} } } : plain()) });
    await t.file(1);
    const token = JSON.parse(t.store.gosc).token;
    await t.emit("command", { command: "pliki", account: null, jid: null });
    const item = JSON.parse(t.store.pliki)[0].id;
    await t.click("pliki", { block: "files", item });
    await t.click("pliki", { action: "remove" });
    assert.ok(!t.requests.some((q) => q.method === "DELETE"), "najpierw pytanie");
    await t.emit("dialog-reply", { request: 3, button: "no" });
    await t.emit("dialog-reply", { request: 3, button: "yes" });
    assert.ok(!t.requests.some((q) => q.method === "DELETE"), "odpowiedź bez pytania");
    refuse = "error-owner";
    await t.click("pliki", { block: "files", item, action: 3 });
    await t.emit("dialog-reply", { request: 3, button: "yes" });
    assert.match(t.notes[0], /innego konta/);
    assert.equal(JSON.parse(t.store.pliki).length, 1);
    refuse = "";
    await t.click("pliki", { block: "files", item, action: 3 });
    await t.emit("dialog-reply", { request: 3, button: "yes" });
    const q = t.requests.at(-1);
    assert.deepEqual([q.path, q.headers.Authorization, JSON.parse(q.body)], ["/contents", `Bearer ${token}`, { contentsId: id(901) }]);
    assert.equal(JSON.parse(t.store.pliki).length, 0);
    assert.equal(t.gets.length + t.posts.length, 0);
    assert.ok(!t.logs.join().includes(token));
  },
  "hasło i wygaśnięcie folderu": async () => {
    let refuse = false;
    const t = start({ modern: (q, plain) => (q.method === "PUT" ? (refuse ? { status: "error-notFound" } : {}) : plain()) });
    await t.file(1);
    await t.emit("command", { command: "pliki", account: null, jid: null });
    const item = JSON.parse(t.store.pliki)[0].id;
    await t.click("pliki", { block: "files", item });
    await t.click("pliki", { action: "folder" });
    const puts = () => t.requests.filter((q) => q.method === "PUT").map((q) => JSON.parse(q.body));
    const apply = (values) => t.click("folder", { action: "apply", values: { haslo: "", wygasa: "", ...values } });
    await apply({ haslo: "abc" });
    await apply({});
    assert.equal(puts().length, 0);
    await apply({ haslo: "test1234" });
    assert.deepEqual(puts()[0], { attribute: "password", attributeValue: "937e8d5fbb48bd4949536cd65b8d35c426b80d2f830c5c308e2cdec422ae2244" });
    assert.equal(t.requests.at(-1).path, `/contents/${id(801)}/update`);
    assert.ok(!JSON.stringify([t.store, t.logs]).includes("test1234"));
    await apply({ wygasa: "7" });
    assert.equal(puts().length, 1, "data dopiero po pytaniu");
    assert.match(t.asks.at(-1).text, /trwale usunie/);
    await t.emit("dialog-reply", { request: 4, button: "yes" });
    assert.ok(Math.abs(puts()[1].attributeValue - Date.now() / 1000 - 7 * 86400) < 5);
    assert.ok(JSON.parse(t.store.pliki)[0].exp > Date.now());
    await apply({ bez_hasla: "1", wygasa: "never" });
    assert.deepEqual(puts().slice(2), [{ attribute: "password", attributeValue: "" }, { attribute: "expiry", attributeValue: "" }]);
    assert.deepEqual([JSON.parse(t.store.pliki)[0].pw, JSON.parse(t.store.pliki)[0].exp], [undefined, undefined]);
    refuse = true;
    await apply({ haslo: "test1234" });
    assert.match(JSON.stringify(t.views.filter((v) => v.view === "folder").at(-1)), /Nie udało się/);
    assert.equal(JSON.parse(t.store.pliki)[0].pw, undefined);
  },
  "50 plików mieści się w danych wtyczki": async () => {
    const t = start();
    for (let i = 1; i <= 60; i += 1) await t.file(i, { name: "ą".repeat(150) });
    assert.ok(Buffer.byteLength(t.store.pliki) <= 15000);
    await t.emit("command", { command: "pliki", account: null, jid: null });
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { await fn(); console.log(`dobrze: ${name}`); } catch (e) { failed += 1; console.log(`BŁĄD: ${name}\n${e.stack}`); }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gofile-widoki-"));
const file = path.join(dir, "widoki.json");
fs.writeFileSync(file, JSON.stringify(allViews));
const r = spawnSync(process.env.HEJKA_VIEW_CHECK || "hejka-view-check", [file], { encoding: "utf8" });
if (r.error) console.log("POMINIĘTO widoki: brak hejka-view-check");
else {
  if (r.status) failed += 1;
  console.log(`widoki (${allViews.length}): ${r.status ? `BŁĄD\n${r.stdout}${r.stderr}` : "dobrze"}`);
}
fs.rmSync(dir, { recursive: true });
process.exit(failed ? 1 : 0);
