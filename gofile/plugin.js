// Gofile – wymiana plików w rozmowie przez gofile.io (wtyczka Hejka IM, API 3, program 0.9.20+).
//
// Użytkownik wysyła plik jak zwykle z okna rozmowy (przycisk, schowek, przeciągnięcie) i w oknie
// „Forma doręczenia” wybiera „Gofile” (`plugin.upload` w addon.json). Program wysyła wtyczce zdarzenie
// „file-upload”; wtyczka podaje adres i pola formularza (`hejka.upload.send`), a plik wysyła sam program –
// skrypt nie widzi jego treści. Z odpowiedzi Gofile wtyczka bierze stronę pobierania i oddaje ją
// programowi (`hejka.upload.done`), który wysyła rozmówcy wiadomość z odnośnikiem.
//
// Okno „Pliki na Gofile” (widok „pliki”, szkielet `master-detail`) pokazuje wysłane pliki z danych wtyczki;
// widok składa `ui` z js/hejka-ui.js SDK (plik `.prepend`).
//
// API Gofile (https://gofile.io/api):
// - POST https://upload.gofile.io/uploadfile, plik w polu „file”, opcjonalnie „folderId” i nagłówek
//   „Authorization: Bearer <token>”; odpowiedź { status: "ok", data: { id, downloadPage, … } };
// - https://api.gofile.io: POST /accounts (nowe konto gościa), GET /accounts/getid, GET /accounts/{id},
//   POST /contents/createFolder, a od programu 0.9.28 także DELETE /contents (usunięcie pliku)
//   i PUT /contents/{id}/update (hasło i data wygaśnięcia folderu).
// Program od 0.9.28 ma `hejka.http.request` (metody, nagłówki). Starszy – tylko GET i POST bez nagłówków: token idzie
// w adresie GET albo w treści POST (oba sposoby opisuje API), a usuwania i zabezpieczania folderu nie ma w oknie.
"use strict";

const DOMAIN = ".gofile.io";
const API = "https://api.gofile.io";
const WINDOW = { mode: "own", width: 760, height: 480 };
const ACCOUNT_WINDOW = { mode: "own", width: 520, height: 460 };
const FOLDER_WINDOW = { mode: "own", width: 520, height: 460 };
const ASK_CLEAR = 1; // numery okien `dialog`
const ASK_GUEST = 2;
const ASK_DELETE = 3;
const ASK_EXPIRY = 4;
const MAX_FILES = 50;
const MAX_FOLDERS = 60; // zapamiętane foldery rozmów
const MAX_STORE = 15000; // bajty; program przyjmuje do 16 KiB w jednej wartości
const PREPARE_MS = 25000; // konto i folder przed wysyłką; na `upload.send` program czeka 60 s

let files = []; // od najnowszego: { id, name, size, to, time, url, account?, room?, cid?, dir?, pw?, exp? }; `cid`, `dir` –
                // plik i folder na Gofile, tylko gdy poszedł na znane konto (token);
                // `pw`, `exp` – hasło i data wygaśnięcia folderu ustawione w tym oknie (stanu z Gofile API nie podaje)
let guest = null; // zapamiętane konto gościa: { id, token, root }
let folders = []; // foldery rozmów, od najnowszego: { chat, owner, id }
let selected = null;
let only = null; // lista tylko jednej rozmowy: { account, jid }
let shown = false; // okno „Pliki na Gofile” jest otwarte
let accountShown = false; // okno „Konto Gofile” jest otwarte
let tokenShown = false;
let folderOf = null; // identyfikator wpisu, którego folder jest w oknie „Folder na Gofile”
let asked = null; // czego dotyczy otwarte pytanie (`dialog`)

const canRequest = typeof hejka.http.request === "function"; // program od 0.9.28

const load = (key, take) => hejka.storage.get(key).then((t) => { if (t) take(JSON.parse(t)); })
  .catch((e) => hejka.log(`dane „${key}”: ${e.message || e}`));
const ready = Promise.all([
  load("pliki", (v) => { files = v; }),
  load("gosc", (v) => { guest = v; }),
  load("foldery", (v) => { folders = v; }),
]);

const reason = (e) => String((e && e.message) || e).slice(0, 250);
const bytes = (text) => encodeURIComponent(text).replace(/%../g, "x").length;

async function saveFiles() {
  files = files.slice(0, MAX_FILES);
  while (bytes(JSON.stringify(files)) > MAX_STORE) files.pop();
  await hejka.storage.set("pliki", JSON.stringify(files));
}

/** Wysłany plik na początek listy (gdy użytkownik chce ją prowadzić). */
async function remember(f, url, cid, dir) {
  if (hejka.settings.historia === false) return;
  await ready;
  const id = `f${Date.now().toString(36)}-${f.upload}`;
  files.unshift({ id, name: String(f.name).slice(0, 120), size: f.size, to: String(f.jid || "").slice(0, 120), time: Date.now(), url,
    account: f.account, ...(f.room ? { room: true } : {}), ...(cid ? { cid } : {}), ...(cid && dir ? { dir } : {}) });
  await saveFiles();
  if (shown) await draw();
}

const when = (time) => new Date(time).toLocaleString("pl-PL", { dateStyle: "medium", timeStyle: "short" });
const clock = (time) => new Date(time).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });

/** Nagłówek dnia na liście: „Dzisiaj”, „Wczoraj” albo data. */
function day(time) {
  const d = new Date(time);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return "Dzisiaj";
  now.setDate(now.getDate() - 1);
  return d.toDateString() === now.toDateString() ? "Wczoraj" : d.toLocaleDateString("pl-PL", { dateStyle: "long" });
}

/** Plik z tej rozmowy? Wpisy sprzed 1.2.0 nie mają numeru konta – wystarcza adres. */
const inChat = (f, c) => f.to === c.jid.slice(0, 120) && (f.account === undefined || f.account === c.account);

/** Wstawić odnośnik można tylko do rozmowy z kontaktem: dla pokoju `insert-text` otworzyłby rozmowę z jego adresem,
 *  a wpisy sprzed 1.2.0 nie mają numeru konta. */
const canInsert = (f) => f.account !== undefined && !f.room;
/** Plikiem na Gofile zarządza tylko konto, na które poszedł. */
const canManage = (f) => canRequest && Boolean(f.cid && (ownToken() || guest));
const menu = (f) => [["open", "Otwórz stronę"], ...(canInsert(f) ? [["insert", "Wstaw odnośnik do rozmowy"]] : []),
  ...(canManage(f) && f.dir ? [["folder", "Hasło i wygaśnięcie…"]] : []),
  ...(canManage(f) ? [["remove", "Usuń z Gofile…"]] : []),
  ["forget", "Usuń z listy"]];

function draw() {
  const list = only ? files.filter((f) => inChat(f, only)) : files;
  const f = list.find((x) => x.id === selected);
  const view = { layout: "master-detail", window: WINDOW };
  if (f) {
    view.detail = { title: f.name.slice(0, 80), blocks: [
      ui.table("dane", ["", ""], [["Rozmiar", size(f.size)], ["Wysłano", when(f.time)], [f.room ? "Pokój" : "Do", f.to],
        ...(f.pw ? [["Hasło", "ustawione"]] : []), ...(f.exp ? [["Folder wygasa", when(f.exp)]] : [])]),
      ui.fields([ui.text(`url-${f.id}`.slice(0, 32), "Odnośnik do pobrania", f.url, { max: 500 })]),
      ui.buttons([ui.button("open", "Otwórz stronę", { primary: true }),
        ...(canInsert(f) ? [ui.button("insert", "Wstaw do rozmowy")] : []),
        ...(canManage(f) ? [...(f.dir ? [ui.button("folder", "Hasło i wygaśnięcie…")] : []),
          ui.button("remove", "Usuń z Gofile…", { danger: true })] : []),
        ui.button("forget", "Usuń z listy")]),
      ui.dim("„Usuń z listy” nie usuwa pliku z Gofile. Gofile sam kasuje nieużywane pliki gości."),
    ] };
  }
  const items = [];
  let last = "";
  for (const x of list) {
    const d = day(x.time);
    if (d !== last) items.push(ui.item(`d${items.length}`, d, { header: true }));
    last = d;
    items.push(ui.item(x.id, x.name, { description: `${size(x.size)}, ${clock(x.time)}${only ? "" : `, ${x.to}`}`.slice(0, 200),
      open: true, selected: x.id === selected, menu: menu(x).map((m) => m[1]) }));
  }
  const empty = hejka.settings.historia === false ? "Zapamiętywanie plików jest wyłączone w ustawieniach wtyczki."
    : only ? "W tej rozmowie nie ma jeszcze plików wysłanych formą doręczenia „Gofile”."
      : "Tu pojawią się pliki wysłane formą doręczenia „Gofile”.";
  return hejka.views.open("pliki", ui.view("Pliki na Gofile", [
    ...(only ? [ui.notice("info", `Tylko pliki z rozmowy: ${only.jid.slice(0, 120)}`, [ui.button("all", "Pokaż wszystkie")])] : []),
    ui.list("files", items, { filter: "Szukaj plików", empty }),
    ui.buttons([ui.button("account", "Konto Gofile…"), ui.button("settings", "Ustawienia…"),
      ...(files.length && !only ? [ui.button("clear", "Wyczyść listę…", { danger: true })] : [])]),
  ], view));
}

/** Zapytanie do API Gofile: bez `body` – GET, z `body` – POST albo `method`. Wynik to pole „data”; odmowa ma `status`. */
async function api(path, token, body, method = body ? "POST" : "GET") {
  const r = canRequest ? await hejka.http.request(API + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }) : body
    ? await hejka.http.post(API + path, JSON.stringify(token ? { ...body, token } : body), "application/json")
    : await hejka.http.get(`${API}${path}?token=${encodeURIComponent(token)}`);
  let j = null;
  try { j = JSON.parse(r.body); } catch (_) { /* niżej */ }
  if (!j || j.status !== "ok" || !j.data) {
    const status = j && typeof j.status === "string" ? j.status : "";
    throw Object.assign(new Error(refusal(status)), { status });
  }
  return j.data;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const uuid = (v) => { if (!UUID.test(v)) throw new Error("Gofile podał zły identyfikator"); return v; };
const goodToken = (t) => typeof t === "string" && /^[\x21-\x7e]{8,2000}$/.test(t);
const ownToken = () => String(hejka.settings.token || "").trim();

let creating = null; // trwające zakładanie konta gościa – kilka plików naraz ma dostać to samo konto

/** Zapamiętane konto gościa; przy pierwszym pliku zakłada nowe. */
async function guestAccount() {
  await ready;
  if (guest) return guest;
  creating ||= (async () => {
    const d = await api("/accounts", null, {});
    if (!goodToken(d.token)) throw new Error("Gofile nie podał tokenu konta gościa");
    const g = { id: uuid(d.id), token: d.token, root: uuid(d.rootFolder) };
    await hejka.storage.set("gosc", JSON.stringify(g));
    guest = g;
    return g;
  })().finally(() => { creating = null; });
  return creating;
}

async function forgetGuest() {
  guest = null;
  await hejka.storage.set("gosc", null);
}

async function details(token) {
  const { id } = await api("/accounts/getid", token);
  return api(`/accounts/${uuid(id)}`, token);
}

let own = null; // konto z tokenu w ustawieniach: { id, token, root }

/** Konto, na które idą pliki: z tokenu w ustawieniach, zapamiętane konto gościa albo `null` (nowy gość na plik). */
async function account() {
  const token = ownToken();
  if (token) {
    if (!own || own.token !== token) {
      const d = await details(token);
      own = { id: uuid(d.id), token, root: uuid(d.rootFolder) };
    }
    return own;
  }
  return hejka.settings.gosc === false ? null : guestAccount();
}

const chatOf = (f) => `${f.account}|${f.jid}`.slice(0, 200);

async function saveFolders() {
  folders = folders.slice(0, MAX_FOLDERS);
  while (bytes(JSON.stringify(folders)) > MAX_STORE) folders.pop();
  await hejka.storage.set("foldery", JSON.stringify(folders));
}

const making = new Map(); // rozmowa i konto → trwające zakładanie folderu

/** Folder rozmowy na koncie `acc`. Nazwę losuje Gofile – widzi ją każdy, kto ma odnośnik. */
function chatFolder(f, acc) {
  const chat = chatOf(f);
  const known = folders.find((x) => x.chat === chat && x.owner === acc.id);
  if (known) return known.id;
  const key = `${acc.id}|${chat}`;
  if (!making.has(key)) {
    making.set(key, (async () => {
      const d = await api("/contents/createFolder", acc.token, { parentFolderId: acc.root, public: true });
      folders.unshift({ chat, owner: acc.id, id: uuid(d.id) });
      await saveFolders();
      return d.id;
    })().finally(() => making.delete(key)));
  }
  return making.get(key);
}

/** Token i folder wysyłki. Kłopot z kontem gościa albo folderem nie zatrzymuje pliku – idzie wtedy do nowego folderu. */
async function target(f) {
  const out = { token: ownToken(), folder: "" };
  if (out.token) out.folder = String(hejka.settings.folder || "").trim();
  const perChat = hejka.settings.folder_rozmowy === true && !out.folder;
  if (out.token && !perChat) return out;
  let late = false;
  const prepare = (async () => {
    const acc = await account();
    if (!acc || late) return;
    out.token = acc.token;
    if (perChat) {
      const id = await chatFolder(f, acc);
      if (!late) out.folder = id;
    }
  })();
  let timer;
  try {
    await Promise.race([prepare, new Promise((_, no) => {
      timer = setTimeout(() => no(new Error("Gofile nie odpowiedział na czas")), PREPARE_MS);
    })]);
  } catch (e) {
    prepare.catch(() => {});
    hejka.log(`przygotowanie wysyłki: ${reason(e)} – plik trafi do nowego folderu`);
  } finally {
    late = true;
    clearTimeout(timer);
  }
  return out;
}

/** Po odmowie: porzuca folder albo konto gościa, których Gofile już nie zna – „Ponów” zacznie od nowych. */
async function dropStale(status, used) {
  if (used.token && guest && used.token === guest.token && status === "error-token") await forgetGuest();
  else if (used.folder && /notFound|owner|parent|folder/i.test(status)) {
    folders = folders.filter((x) => x.id !== used.folder);
    await saveFolders();
  }
}

const TIERS = { guest: "gość", standard: "bezpłatne", premium: "Premium" };

/** Okno „Konto Gofile”: stan konta, na które idą pliki, i token konta gościa. */
async function drawAccount() {
  await ready;
  const token = ownToken();
  const show = (blocks) => (accountShown ? hejka.views.open("konto", ui.view("Konto Gofile", blocks,
    { layout: "form", refresh: true, window: ACCOUNT_WINDOW })) : undefined);
  const buttons = (more = []) => ui.buttons([...more, ui.button("refresh", "Odśwież"), ui.button("settings", "Ustawienia…")]);
  if (!token && hejka.settings.gosc === false) {
    return show([ui.notice("info", "Każdy plik trafia na nowe konto gościa. Wspólne konto włącza ustawienie „Jedno konto gościa”."), buttons()]);
  }
  if (!token && !guest) {
    return show([ui.notice("info", "Konto gościa powstanie przy wysłaniu pierwszego pliku."), buttons()]);
  }
  const blocks = [];
  try {
    const d = await details(token || guest.token);
    const st = d.statsCurrent || {};
    const n = (v) => (Number.isFinite(v) ? String(v) : "–");
    blocks.push(ui.table("dane", ["", ""], [
      ["Rodzaj konta", TIERS[d.tier] || String(d.tier || "–").slice(0, 40)],
      ...(token && d.email ? [["Adres e-mail", String(d.email).slice(0, 120)]] : []),
      ["Zajęte miejsce", Number.isFinite(st.storage) ? size(st.storage) : "–"],
      ["Pliki", n(st.fileCount)], ["Foldery", n(st.folderCount)],
    ]));
  } catch (e) {
    blocks.push(ui.notice("error", `Nie udało się pobrać stanu konta: ${reason(e)}`));
  }
  if (token) {
    blocks.push(ui.dim("Pliki idą na konto z tokenu w ustawieniach wtyczki."), buttons());
    return show(blocks);
  }
  // Konto mogło się zmienić w czasie zapytania.
  if (!guest) return drawAccount();
  if (tokenShown) {
    blocks.push(ui.fields([ui.text("token", "Token konta gościa", guest.token, { max: 2000,
      description: "Kto go zna, ma pełny dostęp do wysłanych plików. Po zalogowaniu nim na gofile.io usuniesz pliki albo ustawisz hasło." })]));
  }
  blocks.push(
    ui.dim("Konto gościa jest zapamiętane tylko na tym urządzeniu. Token to jedyny sposób, żeby do niego wrócić."),
    buttons([ui.button("token", tokenShown ? "Ukryj token" : "Pokaż token"),
      ui.button("reset", "Zapomnij konto…", { danger: true })]));
  return show(blocks);
}

/** Usuwa plik z Gofile, potem wpis z listy. Folder zostaje – mogą w nim być inne pliki. */
async function removeFile(id) {
  const f = files.find((x) => x.id === id);
  if (!f || !canManage(f)) return;
  try {
    const d = await api("/contents", ownToken() || guest.token, { contentsId: f.cid }, "DELETE");
    // Każdy identyfikator ma własny wynik; pliku, którego już nie ma, odpowiedź nie wymienia.
    const one = d[f.cid];
    if (one && one.status !== "ok") throw Object.assign(new Error(refusal(one.status)), { status: one.status });
  } catch (e) {
    if (e.status !== "error-notFound") {
      await hejka.notify(`Nie usunięto pliku „${f.name.slice(0, 80)}”: ${reason(e)}`);
      return;
    }
  }
  hejka.log(`usunięto z Gofile: ${f.name}`);
  await act.forget(f);
}

const EXPIRY = { "": "Bez zmian", 1: "Za 1 dzień", 7: "Za 7 dni", 30: "Za 30 dni", never: "Usuń datę wygaśnięcia" };

/** Okno „Folder na Gofile”: hasło i data wygaśnięcia folderu z plikiem `folderOf`. */
function drawFolder(notice) {
  const f = files.find((x) => x.id === folderOf);
  if (!f || !f.dir) return undefined;
  const count = files.filter((x) => x.dir === f.dir).length;
  return hejka.views.open("folder", ui.view("Folder na Gofile", [
    ...(notice ? [ui.notice(...notice)] : []),
    ui.table("dane", ["", ""], [["Plik", f.name], ["Pliki z listy w tym folderze", String(count)],
      ["Hasło", f.pw ? "ustawione" : "–"], ["Wygasa", f.exp ? when(f.exp) : "–"]]),
    ui.fields([
      ui.text("haslo", "Nowe hasło", "", { max: 100, placeholder: "bez zmian",
        description: "Od 4 do 100 znaków. Podaj je rozmówcy osobno – wtyczka go nie zapisuje." }),
      ...(f.pw ? [ui.check("bez_hasla", "Usuń hasło", false)] : []),
      ui.select("wygasa", "Data wygaśnięcia", "", Object.entries(EXPIRY).map(([value, label]) => ({ value, label }))),
    ]),
    ui.dim("Ustawienia dotyczą całego folderu, czyli wszystkich plików pod tym odnośnikiem."),
    ui.buttons([ui.button("apply", "Zastosuj", { primary: true, busy: "wait" })]),
  ], { layout: "form", window: FOLDER_WINDOW }));
}

/** Hasło tak, jak przechowuje je strona Gofile: SHA-256 szesnastkowo. */
async function hashed(password) {
  const c = globalThis.crypto;
  if (!c || !c.subtle) throw new Error("tu nie da się zaszyfrować hasła");
  const sum = await c.subtle.digest("SHA-256", new TextEncoder().encode(password));
  return Array.from(new Uint8Array(sum), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Zmiana folderu: { dir, id, password?, days? } (`password` "" usuwa hasło, `days` 0 – datę wygaśnięcia). */
async function applyFolder(c) {
  const token = ownToken() || (guest && guest.token);
  const set = (attribute, attributeValue) => api(`/contents/${uuid(c.dir)}/update`, token, { attribute, attributeValue }, "PUT");
  const mark = async (key, value) => {
    for (const f of files) if (f.dir === c.dir) { if (value) f[key] = value; else delete f[key]; }
    await saveFiles();
  };
  let notice = ["info", "Zapisano."];
  try {
    if (!token) throw new Error("brak tokenu konta");
    if (c.password !== undefined) {
      await set("password", c.password ? await hashed(c.password) : "");
      await mark("pw", Boolean(c.password));
    }
    if (c.days !== undefined) {
      const at = c.days ? Math.floor(Date.now() / 1000) + c.days * 86400 : 0;
      await set("expiry", at || "");
      await mark("exp", at * 1000);
    }
  } catch (e) {
    notice = ["error", `Nie udało się zapisać: ${reason(e)}`];
  }
  if (folderOf === c.id) await drawFolder(notice);
  if (shown) await draw();
}

function openAccount() {
  accountShown = true;
  tokenShown = false;
  return drawAccount();
}

/** Serwer wysyłania z ustawień – tylko nazwa w domenie gofile.io (lista „http” i tak tego pilnuje). */
function server() {
  const s = String(hejka.settings.serwer || "").trim().toLowerCase();
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(s) && s.endsWith(DOMAIN) ? s : "upload.gofile.io";
}

function size(n) {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u += 1; }
  return `${v.toFixed(1).replace(".", ",")} ${units[u]}`;
}

/** Tekst przed odnośnikiem z ustawień ({nazwa}, {rozmiar}); pusty – program sam poda nazwę i rozmiar. */
function lead(f) {
  const t = String(hejka.settings.tekst || "").trim();
  return t ? t.replaceAll("{nazwa}", f.name).replaceAll("{rozmiar}", size(f.size)) : undefined;
}

const REFUSALS = {
  "error-token": "Gofile odrzucił token konta",
  "error-limits": "konto Gofile jest pełne (limit miejsca albo liczby plików)",
  "error-rateLimit": "za dużo wysyłek naraz, Gofile prosi o przerwę",
  "error-notFound": "Gofile nie zna tego folderu albo pliku",
  "error-owner": "plik albo folder należy do innego konta Gofile",
  "error-notOwner": "plik albo folder należy do innego konta Gofile",
  "error-notPremium": "ta funkcja wymaga konta Gofile Premium",
};

/** Powód odmowy dla użytkownika ze stanu odpowiedzi Gofile. */
function refusal(status) {
  if (!status || typeof status !== "string") return "nieczytelna odpowiedź serwera Gofile";
  return Object.hasOwn(REFUSALS, status) ? REFUSALS[status]
    : `Gofile odmówił (${status.replace(/^error-/, "").slice(0, 60)})`;
}

/** Odpowiedź na wysłany plik: { url, id, dir } albo wyjątek z powodem (`status` – stan podany przez Gofile). */
function uploaded(r) {
  let j = null;
  try {
    j = JSON.parse(r.body);
  } catch (_) {
    throw new Error(`nieczytelna odpowiedź serwera (HTTP ${r.status})`);
  }
  if (r.status < 200 || r.status >= 300 || !j || j.status !== "ok" || !j.data) {
    const status = j && typeof j.status === "string" ? j.status : "";
    throw Object.assign(new Error(refusal(status || `HTTP ${r.status}`)), { status });
  }
  const d = j.data;
  const id = UUID.test(d.id) ? d.id : undefined;
  const dir = UUID.test(d.parentFolder) ? d.parentFolder : undefined;
  if (typeof d.downloadPage === "string" && d.downloadPage.startsWith("https://")) return { url: d.downloadPage, id, dir };
  const code = d.parentFolderCode || d.code;
  if (typeof code === "string" && /^[A-Za-z0-9]+$/.test(code)) return { url: `https://gofile.io/d/${code}`, id, dir };
  throw new Error("Gofile nie podał odnośnika do pobrania");
}

hejka.on("file-upload", async (f) => {
  let used = { token: "", folder: "" };
  try {
    used = await target(f);
    const opts = { field: "file", max: 16384 };
    if (used.token) opts.headers = { Authorization: `Bearer ${used.token}` };
    if (used.token && used.folder) opts.form = { folderId: used.folder };
    const { url, id, dir } = uploaded(await hejka.upload.send(f.upload, `https://${server()}/uploadfile`, opts));
    await hejka.upload.done(f.upload, url, lead(f));
    hejka.log(`wysłano ${f.name} (${size(f.size)})`);
    // Plik już doręczony – kłopot z listą to tylko wpis w dzienniku.
    await remember(f, url, ...(used.token ? [id, dir] : [])).catch((e) => hejka.log(`lista plików: ${reason(e)}`));
  } catch (e) {
    const why = reason(e);
    // Wysyłka mogła już zostać zakończona przez program (przerwanie, błąd połączenia) – wtedy tylko dziennik.
    await hejka.upload.error(f.upload, why).catch(() => {});
    hejka.log(`nie wysłano ${f.name}: ${why}`);
    if (e && e.status) await dropStale(e.status, used).catch((x) => hejka.log(`dane wtyczki: ${reason(x)}`));
  }
});

hejka.on("file-upload-cancel", (f) => hejka.log(`wysyłka ${f.upload} przerwana`));

hejka.on("command", async (c) => {
  await ready;
  if (c.command === "konto") return openAccount();
  if (c.command !== "pliki" && c.command !== "pliki-rozmowy") return undefined;
  only = c.command === "pliki-rozmowy" && c.jid ? { account: c.account, jid: c.jid } : null;
  selected = null;
  shown = true;
  return draw();
});

const act = {
  open: (f) => hejka.openUrl(f.url),
  insert: (f) => hejka.insertText(f.account, f.to, f.url)
    .catch((e) => hejka.notify(`Nie udało się wstawić odnośnika: ${reason(e)}`)),
  folder: (f) => { folderOf = f.id; return drawFolder(); },
  remove: (f) => {
    asked = f.id;
    return hejka.dialog(ASK_DELETE, { title: "Usunąć plik z Gofile?", buttons: ["yes", "no"],
      text: `Plik „${f.name.slice(0, 120)}” zniknie z Gofile i z tej listy. Rozmówca już go nie pobierze. Tego nie da się cofnąć.` });
  },
  forget: async (f) => {
    files = files.filter((x) => x.id !== f.id);
    if (selected === f.id) selected = null;
    await saveFiles();
    return draw();
  },
};
const onFile = (what, id) => {
  const f = files.find((x) => x.id === id);
  return f && act[what](f);
};

hejka.on("view-event", ui.on("pliki", {
  "item:files": (ev) => { selected = ev.item; return draw(); },
  "menu:files": (ev) => {
    const f = files.find((x) => x.id === ev.item);
    const pick = f && menu(f)[ev.action];
    return pick && act[pick[0]](f);
  },
  "button:open": () => onFile("open", selected),
  "button:insert": () => onFile("insert", selected),
  "button:forget": () => onFile("forget", selected),
  "button:folder": () => onFile("folder", selected),
  "button:remove": () => onFile("remove", selected),
  "button:all": () => { only = null; return draw(); },
  "button:account": openAccount,
  "button:settings": () => hejka.open("settings"),
  "button:clear": () => hejka.dialog(ASK_CLEAR, { title: "Wyczyścić listę?", buttons: ["yes", "no"],
    text: "Odnośniki znikną z tej listy. Pliki na Gofile i wiadomości w rozmowach zostaną." }),
}));

hejka.on("view-event", ui.on("folder", {
  "button:apply": (ev) => {
    const f = files.find((x) => x.id === folderOf);
    if (!f || !f.dir) return undefined;
    const v = ev.values || {};
    const password = String(v.haslo || "");
    const days = String(v.wygasa || "");
    const c = { dir: f.dir, id: f.id };
    if (password && (password.length < 4 || password.length > 100)) return drawFolder(["error", "Hasło musi mieć od 4 do 100 znaków."]);
    if (password && v.bez_hasla === "1") return drawFolder(["error", "Wpisz nowe hasło albo zaznacz „Usuń hasło”, nie oba naraz."]);
    if (password) c.password = password;
    else if (v.bez_hasla === "1") c.password = "";
    if (days === "never") c.days = 0;
    else if (["1", "7", "30"].includes(days)) c.days = Number(days);
    if (c.password === undefined && c.days === undefined) return drawFolder(["info", "Nic nie zmieniono."]);
    if (!c.days) return applyFolder(c);
    asked = c;
    return hejka.dialog(ASK_EXPIRY, { title: "Ustawić datę wygaśnięcia?", buttons: ["yes", "no"],
      text: `${EXPIRY[days]}, ${when(Date.now() + c.days * 86400000)}, folder wygaśnie. Przy koncie gościa i bezpłatnym Gofile `
        + "trwale usunie wtedy folder ze wszystkimi plikami. Przy koncie Premium pliki zostaną, ale odnośnik przestanie działać." });
  },
}));

hejka.on("view-event", ui.on("konto", {
  "button:refresh": drawAccount,
  "button:token": () => { tokenShown = !tokenShown; return drawAccount(); },
  "button:settings": () => hejka.open("settings"),
  "button:reset": () => hejka.dialog(ASK_GUEST, { title: "Zapomnieć konto gościa?", buttons: ["yes", "no"],
    text: "Wysłane pliki i odnośniki zostaną, ale bez tokenu nie da się już wrócić do tego konta. Następny plik założy nowe." }),
}));

hejka.on("dialog-reply", async (r) => {
  const about = asked;
  asked = null;
  if (r.button !== "yes") {
    if (r.request === ASK_EXPIRY && folderOf) await drawFolder(["info", "Nic nie zmieniono."]);
    return;
  }
  if (r.request === ASK_DELETE && typeof about === "string") return removeFile(about);
  if (r.request === ASK_EXPIRY && about && about.dir) return applyFolder(about);
  if (r.request === ASK_CLEAR) {
    files = [];
    selected = null;
    await saveFiles();
    if (shown) await draw();
  } else if (r.request === ASK_GUEST && guest) {
    folders = folders.filter((x) => x.owner !== guest.id);
    await saveFolders();
    await forgetGuest();
    tokenShown = false;
    await drawAccount();
  }
});

hejka.on("view-closed", (v) => {
  if (v.view === "folder") folderOf = null;
  else if (v.view === "konto") { accountShown = false; tokenShown = false; } else { shown = false; selected = null; only = null; }
});

hejka.on("settings", () => { if (accountShown) return drawAccount(); });

hejka.on("start", () => {
  if (hejka.settings.folder && !hejka.settings.token) {
    hejka.notify("Identyfikator folderu działa tylko razem z tokenem konta – pliki trafią na konto gościa.");
  }
});
