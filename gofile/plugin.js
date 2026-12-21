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
// API Gofile: POST https://upload.gofile.io/uploadfile, plik w polu „file”, opcjonalnie „folderId”
// i nagłówek „Authorization: Bearer <token>”; odpowiedź { status: "ok", data: { downloadPage, … } }.
"use strict";

const DOMAIN = ".gofile.io";
const WINDOW = { mode: "own", width: 760, height: 480 };
const ASK_CLEAR = 1; // numer okna `dialog`
const MAX_FILES = 50;
const MAX_STORE = 15000; // bajty; program przyjmuje do 16 KiB w jednej wartości

let files = []; // od najnowszego: { id, name, size, to, time, url }
let selected = null;
let shown = false; // okno „Pliki na Gofile” jest otwarte

const ready = hejka.storage.get("pliki").then((t) => { files = t ? JSON.parse(t) : []; });
ready.catch((e) => hejka.log(`lista plików: ${e.message || e}`));

const bytes = (text) => encodeURIComponent(text).replace(/%../g, "x").length;

async function saveFiles() {
  files = files.slice(0, MAX_FILES);
  while (bytes(JSON.stringify(files)) > MAX_STORE) files.pop();
  await hejka.storage.set("pliki", JSON.stringify(files));
}

/** Wysłany plik na początek listy (gdy użytkownik chce ją prowadzić). */
async function remember(f, url) {
  if (hejka.settings.historia === false) return;
  await ready;
  const id = `f${Date.now().toString(36)}-${f.upload}`;
  files.unshift({ id, name: String(f.name).slice(0, 120), size: f.size, to: String(f.jid || "").slice(0, 120), time: Date.now(), url });
  await saveFiles();
  if (shown) await draw();
}

const when = (time) => new Date(time).toLocaleString("pl-PL", { dateStyle: "medium", timeStyle: "short" });

function draw() {
  const f = files.find((x) => x.id === selected);
  const view = { layout: "master-detail", window: WINDOW };
  if (f) {
    view.detail = { title: f.name.slice(0, 80), blocks: [
      ui.table("dane", ["", ""], [["Rozmiar", size(f.size)], ["Wysłano", when(f.time)], ["Do", f.to]]),
      ui.fields([ui.text(`url-${f.id}`.slice(0, 32), "Odnośnik do pobrania", f.url, { max: 500 })]),
      ui.buttons([ui.button("open", "Otwórz stronę", { primary: true }), ui.button("forget", "Usuń z listy")]),
      ui.dim("Usunięcie z listy nie usuwa pliku z Gofile. Gofile sam kasuje nieużywane pliki gości."),
    ] };
  }
  return hejka.views.open("pliki", ui.view("Pliki na Gofile", [
    ui.list("files", files.map((x) => ui.item(x.id, x.name, {
      description: `${size(x.size)}, ${when(x.time)}`, open: true, selected: x.id === selected,
    })), { filter: "Szukaj plików", empty: hejka.settings.historia === false ? "Zapamiętywanie plików jest wyłączone w ustawieniach wtyczki."
      : "Tu pojawią się pliki wysłane formą doręczenia „Gofile”." }),
    ui.buttons([ui.button("settings", "Ustawienia…"),
      ...(files.length ? [ui.button("clear", "Wyczyść listę…", { danger: true })] : [])]),
  ], view));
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

/** Strona pobierania z odpowiedzi Gofile albo wyjątek z powodem dla użytkownika. */
function downloadPage(r) {
  let j = null;
  try {
    j = JSON.parse(r.body);
  } catch (_) {
    throw new Error(`nieczytelna odpowiedź serwera (HTTP ${r.status})`);
  }
  if (r.status < 200 || r.status >= 300 || !j || j.status !== "ok" || !j.data) {
    const why = j && typeof j.status === "string" ? j.status.replace(/^error-/, "") : `HTTP ${r.status}`;
    throw new Error(`Gofile odmówił przyjęcia pliku (${why})`);
  }
  const d = j.data;
  if (typeof d.downloadPage === "string" && d.downloadPage.startsWith("https://")) return d.downloadPage;
  if (typeof d.code === "string" && /^[A-Za-z0-9]+$/.test(d.code)) return `https://gofile.io/d/${d.code}`;
  throw new Error("Gofile nie podał odnośnika do pobrania");
}

hejka.on("file-upload", async (f) => {
  const token = String(hejka.settings.token || "").trim();
  const folder = String(hejka.settings.folder || "").trim();
  const opts = { field: "file", max: 16384 };
  if (token) opts.headers = { Authorization: `Bearer ${token}` };
  if (token && folder) opts.form = { folderId: folder };
  try {
    const r = await hejka.upload.send(f.upload, `https://${server()}/uploadfile`, opts);
    const url = downloadPage(r);
    await hejka.upload.done(f.upload, url, lead(f));
    hejka.log(`wysłano ${f.name} (${size(f.size)})`);
    // Plik już doręczony – kłopot z listą to tylko wpis w dzienniku.
    await remember(f, url).catch((e) => hejka.log(`lista plików: ${e.message || e}`));
  } catch (e) {
    const why = String((e && e.message) || e).slice(0, 250);
    // Wysyłka mogła już zostać zakończona przez program (przerwanie, błąd połączenia) – wtedy tylko dziennik.
    await hejka.upload.error(f.upload, why).catch(() => {});
    hejka.log(`nie wysłano ${f.name}: ${why}`);
  }
});

hejka.on("file-upload-cancel", (f) => hejka.log(`wysyłka ${f.upload} przerwana`));

hejka.on("command", async (c) => {
  if (c.command !== "pliki") return;
  await ready.catch(() => {});
  shown = true;
  await draw();
});

hejka.on("view-event", ui.on("pliki", {
  "item:files": (ev) => { selected = ev.item; return draw(); },
  "button:open": () => {
    const f = files.find((x) => x.id === selected);
    return f && hejka.openUrl(f.url);
  },
  "button:forget": async () => {
    files = files.filter((x) => x.id !== selected);
    selected = null;
    await saveFiles();
    return draw();
  },
  "button:settings": () => hejka.open("settings"),
  "button:clear": () => hejka.dialog(ASK_CLEAR, { title: "Wyczyścić listę?", buttons: ["yes", "no"],
    text: "Odnośniki znikną z tej listy. Pliki na Gofile i wiadomości w rozmowach zostaną." }),
}));

hejka.on("dialog-reply", async (r) => {
  if (r.request !== ASK_CLEAR || r.button !== "yes") return;
  files = [];
  selected = null;
  await saveFiles();
  if (shown) await draw();
});

hejka.on("view-closed", () => { shown = false; selected = null; });

hejka.on("start", () => {
  if (hejka.settings.folder && !hejka.settings.token) {
    hejka.notify("Identyfikator folderu działa tylko razem z tokenem konta – pliki trafią do folderu gościa.");
  }
});
