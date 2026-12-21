# Gofile – wymiana plików w Hejka IM

Wtyczka do komunikatora [Hejka IM](https://github.com/sdorpl/hejka-im): plik wysłany z okna rozmowy trafia na
[gofile.io](https://gofile.io), a rozmówca dostaje odnośnik do pobrania. Działa w każdej rozmowie i pokoju (Jabber
i sieci dodatków), także gdy serwer konta nie ma wysyłania plików (HTTP File Upload).

Napisana wyłącznie na API z [Hejka IM SDK](https://github.com/sdorpl/hejka-im-sdk) – forma doręczenia plików
(`plugin.upload`, uprawnienie `files.upload`), opis w `docs/WTYCZKI.md` SDK, „Forma doręczenia plików”.

**Od wersji 1.1.0 wymaga programu Hejka IM 0.9.20 lub nowszego** (własne okna wtyczek, uprawnienie `ui.windows`) –
starszy odrzuci paczkę przy instalacji. Dla programu 0.9.10–0.9.19 zostaje wtyczka 1.0.1.

## Jak działa

1. Wysyłasz plik jak zwykle: przycisk wysyłania pliku w oknie rozmowy, wklejenie albo przeciągnięcie.
2. W oknie „Forma doręczenia” wybierasz **Gofile** (na telefonie – wiersz „Gofile” na liście form).
3. Program wysyła plik na Gofile (postęp w oknie „Transfery plików”, można przerwać). Wtyczka nie widzi treści
   pliku – dostaje tylko odpowiedź serwera z odnośnikiem.
4. Rozmówca dostaje wiadomość, np.:

   ```
   Plik raport.pdf, 1,2 MB, do pobrania z Gofile:
   https://gofile.io/d/AbC123
   ```

Błąd (np. limit usługi) – komunikat i przycisk „Ponów” w oknie rozmowy.

## Pliki na Gofile

Program → „Pliki na Gofile…” pokazuje wysłane pliki (do 50 ostatnich; przy długich nazwach mniej – limit danych
wtyczki): rozmiar, datę, odbiorcę i odnośnik do skopiowania albo otwarcia w przeglądarce. Lista jest tylko na tym
urządzeniu; usunięcie z niej nie usuwa pliku z Gofile. Zapisywanie wyłącza ustawienie „Pamiętaj wysłane pliki”.

## Ustawienia

Program → „Dodatki…” → Wtyczki → Gofile:

| Pole | Znaczenie |
|---|---|
| Tekst przed odnośnikiem | `{nazwa}` i `{rozmiar}` zamieniane na nazwę i rozmiar pliku; pusty – „nazwa, rozmiar: odnośnik” |
| Pamiętaj wysłane pliki | lista w oknie „Pliki na Gofile” (domyślnie włączone) |
| Serwer wysyłania | domyślnie `upload.gofile.io`; można wpisać serwer regionu w domenie gofile.io |
| Token konta Gofile | nieobowiązkowy (profil na gofile.io); bez niego każdy plik trafia do nowego folderu gościa |
| Identyfikator folderu | nieobowiązkowy, tylko z tokenem – folder na koncie |

## Uprawnienia

- `files.upload` – forma doręczenia w oknie „Forma doręczenia”;
- `http` – tylko serwery `*.gofile.io` (tam program wysyła pliki);
- `notify` – podpowiedź o złych ustawieniach;
- `storage` – lista wysłanych plików;
- `ui.windows` – okno „Pliki na Gofile”.

Token trafia tylko w nagłówku `Authorization` żądania do gofile.io.

## Paczka

```bash
./build.sh            # gofile.hjk (wymaga Hejka-IM-SDK obok albo HEJKA_SDK)
```

Instalacja: Program → „Zainstaluj dodatek z pliku…” albo przeciągnięcie `gofile.hjk` na okno programu.

## Licencja

GPL-3.0-or-later (`LICENSE`).
