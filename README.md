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

Od 1.2.0 lista jest podzielona na dni, a menu „⋮” pliku otwiera stronę, wstawia odnośnik do pola pisania rozmowy
(tylko rozmowy z kontaktem, nie pokoje) albo usuwa wpis. Menu kontaktu → „Pliki wysłane przez Gofile…” pokazuje
tylko pliki z tej rozmowy.

## Usuwanie, hasło i data wygaśnięcia

Od 1.3.0, tylko w programie Hejka IM 0.9.28 lub nowszym (w starszym tych poleceń nie ma), dla plików wysłanych od wersji
1.2.0 na konto, którego wtyczka nadal używa:

- „Usuń z Gofile…” – trwale usuwa plik z Gofile (po pytaniu) i z listy; folder zostaje;
- „Hasło i wygaśnięcie…” – ustawia albo usuwa hasło i datę wygaśnięcia folderu, czyli wszystkich plików pod tym
  odnośnikiem. Przy koncie gościa i bezpłatnym Gofile po tej dacie **trwale usuwa** folder z plikami; okno o to pyta.

Hasła wtyczka nie zapisuje. Lista pamięta tylko to, co ustawiono w tym oknie – zmian zrobionych na gofile.io nie widzi.

## Konto Gofile

Bez własnego tokenu wtyczka zakłada przy pierwszym pliku jedno konto gościa i używa go dalej; każdy plik ma osobny
folder i odnośnik (do 1.1.0 każdy plik szedł na nowe konto). Okno „Konto Gofile…” (strona wtyczki albo przycisk
w oknie plików) pokazuje rodzaj konta, zajęte miejsce i liczbę plików, a na życzenie token konta gościa – to jedyny
sposób, żeby wrócić do tego konta, np. usunąć pliki na gofile.io. Gdy konta albo folderu nie da się przygotować, plik
i tak zostaje wysłany do nowego folderu.

## Ustawienia

Program → „Dodatki…” → Wtyczki → Gofile:

| Pole | Znaczenie |
|---|---|
| Tekst przed odnośnikiem | `{nazwa}` i `{rozmiar}` zamieniane na nazwę i rozmiar pliku; pusty – „nazwa, rozmiar: odnośnik” |
| Pamiętaj wysłane pliki | lista w oknie „Pliki na Gofile” (domyślnie włączone) |
| Jedno konto gościa | domyślnie włączone; wyłączone – nowe konto gościa dla każdego pliku |
| Jeden folder na rozmowę | domyślnie wyłączone; kolejne pliki w rozmowie mają wspólny odnośnik – kto go zna, widzi cały folder |
| Serwer wysyłania | domyślnie `upload.gofile.io`; można wpisać serwer regionu w domenie gofile.io |
| Token konta Gofile | nieobowiązkowy (profil na gofile.io); bez niego pliki idą na konto gościa |
| Identyfikator folderu | nieobowiązkowy, tylko z tokenem – folder na koncie; ważniejszy niż „Jeden folder na rozmowę” |

## Uprawnienia

- `files.upload` – forma doręczenia w oknie „Forma doręczenia”;
- `http` – tylko serwery `*.gofile.io` (wysyłanie plików, konto i foldery);
- `notify` – podpowiedź o złych ustawieniach;
- `chat.insert` – wstawianie odnośnika do pola pisania (nie wysyła);
- `storage` – lista wysłanych plików, konto gościa z tokenem i foldery rozmów;
- `ui.windows` – okna „Pliki na Gofile” i „Konto Gofile”.

Token trafia tylko do gofile.io, zawsze przez HTTPS: w nagłówku `Authorization`. Program starszy niż
0.9.28 nie pozwala na nagłówki w innych zapytaniach niż wysłanie pliku – wtedy token idzie w adresie zapytania o stan
konta i w treści prośby o nowy folder. Nie ma go w dzienniku wtyczki.

## Paczka

```bash
./build.sh            # gofile.hjk (wymaga Hejka-IM-SDK obok albo HEJKA_SDK)
node tools/test.mjs   # testy bez sieci; widoki sprawdza hejka-view-check (PATH albo HEJKA_VIEW_CHECK)
```

Instalacja: Program → „Zainstaluj dodatek z pliku…” albo przeciągnięcie `gofile.hjk` na okno programu.

## Licencja

GPL-3.0-or-later (`LICENSE`).
