// Gofile – wymiana plików w rozmowie przez gofile.io (wtyczka Hejka IM, API 3, program 0.9.10+).
//
// Użytkownik wysyła plik jak zwykle z okna rozmowy (przycisk, schowek, przeciągnięcie) i w oknie
// „Forma doręczenia” wybiera „Gofile” (`plugin.upload` w addon.json). Program wysyła wtyczce zdarzenie
// „file-upload”; wtyczka podaje adres i pola formularza (`hejka.upload.send`), a plik wysyła sam program –
// skrypt nie widzi jego treści. Z odpowiedzi Gofile wtyczka bierze stronę pobierania i oddaje ją
// programowi (`hejka.upload.done`), który wysyła rozmówcy wiadomość z odnośnikiem.
//
// API Gofile: POST https://upload.gofile.io/uploadfile, plik w polu „file”, opcjonalnie „folderId”
// i nagłówek „Authorization: Bearer <token>”; odpowiedź { status: "ok", data: { downloadPage, … } }.
"use strict";

const DOMAIN = ".gofile.io";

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
  } catch (e) {
    const why = String((e && e.message) || e).slice(0, 250);
    // Wysyłka mogła już zostać zakończona przez program (przerwanie, błąd połączenia) – wtedy tylko dziennik.
    await hejka.upload.error(f.upload, why).catch(() => {});
    hejka.log(`nie wysłano ${f.name}: ${why}`);
  }
});

hejka.on("file-upload-cancel", (f) => hejka.log(`wysyłka ${f.upload} przerwana`));

hejka.on("start", () => {
  if (hejka.settings.folder && !hejka.settings.token) {
    hejka.notify("Identyfikator folderu działa tylko razem z tokenem konta – pliki trafią do folderu gościa.");
  }
});
