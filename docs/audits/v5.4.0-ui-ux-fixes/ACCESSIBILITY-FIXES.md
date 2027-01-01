# Pristupačnost (M-04, L-01, L-02, L-03)

Status: **Resolved** u kodu i automatizovanim DOM/kontrast proverama. Fizički čitač ekrana, Windows High Contrast i touch/pen: **NIJE TESTIRANO**.
Dokazi: `EVIDENCE/verify-ui-probe.json`, `EVIDENCE/test-core-after.txt`, `EVIDENCE/test-rerun-after.txt`, `tests/v541/ui-a11y-ux.test.mjs`.

## M-04 - Programske labele

Dodato:
- `index.html`:
  - `#t_h`, `#t_m`, `#t_s` imaju `aria-label` („Sati”, „Minuti”, „Sekunde”); grupa `.f.wt` ima `role="group"` i `aria-label="Vreme trajanja (sati, minuti, sekunde)"`.
  - `#pv_new`, `#pv_q`, `#dq` imaju `aria-label` (novi/prodavci pretraga/pretraga radnih naloga).
  - Radio grupa odluke u `#sec-nalaz` ima `role="radiogroup"` i `aria-labelledby="odlukaLabel"`; labela „Odluka” ima id `odlukaLabel`.
- `ui/settings.js`: dinamički input za ime servisera (`data-sname`) dobija `aria-label="Ime i prezime servisera"` pri svakom renderu (uključujući add/edit).
- `ui/ux.js`: radio grupe u formi dobijaju `role="radiogroup"` i `aria-labelledby` kroz isti helper.

Rezultat probe (`verify-ui-probe.json`):
```
pvNew: Novi prodavci (jedan po liniji)
pvQ: Pretraži listu prodavaca
dq: Pretraga radnih naloga
tH/tM/tS: Sati / Minuti / Sekunde
timeGroup: group / Vreme trajanja (sati, minuti, sekunde)
radioRole: radiogroup; radioLabelledby: odlukaLabel; radioLabelText: Odluka
sname: Ime i prezime servisera
```

## L-01 - Kontrast primarnog hover stanja

Problem: `.pri:hover` beli tekst na `#3b74f0` = 4.25:1 (ispod WCAG AA 4.5), dark `--m2` na `--c` granično 4.50:1.

Popravka:
- `style.css` i `look-linear.css`: light `--ah: #2f5fd0`; hover filter `brightness(1.04)` (umesto ranijeg posvetljivanja koje je rušilo kontrast).
- `settings/theme-model.js`: `accentSet` u light/dark režimu pomera hover osvetljenje dok kontrast `oa` na `ah` ne bude >= 4.5 (računa se relativna luminancija; podržava `#rgb` i `#rrggbb`); dodata odbrana za kratke hex zapise.

Rezultat (`verify-ui-probe.json`): svi akcenti u light i dark imaju hover kontrast >= 4.5:
- light: plava 7.49, indigo 10.83, ljubičasta 8.22, roze 5.83, crvena 6.07, narandžasta 7.40, zelena 8.25, tirkizna 5.61.
- dark: plava 4.51, indigo 5.09, ljubičasta 4.85, roze 4.59, crvena 5.59, narandžasta 7.40, zelena 11.77, tirkizna 10.53.
- live CSS: `--ah #124ac4` na `--oa #fff` = 7.49.
Test `UI L-01` proverava sve akcente u oba režima i statički CSS fallback.

## L-02 - Camera status pill target

Problem: dugme je bilo visine 22 px (< 24 px preporuka).

Popravka (`style.css`): `.cam-pill { height: 32px; min-height: 32px; padding: 10px; border-radius: 16px }`; ikonica/cam-dot ostaju 7x7 px.

Rezultat: `camPill.h = 32` px na svim viewportima; `UI L-02` test proverava visinu >= 32 i da dot ostaje 7x7.

## L-03 - Konzistentne potvrde

Detaljno u `UI-UX-FIXES.md`. Za pristupačnost je bitno da custom `dConfirm`/`dLeave` imaju fokus, `aria-labelledby`, Escape i vraćanje fokusa na otvarača; svi destruktivni tokovi sada idu kroz njih (native fallback samo za test override).

## Testovi

`tests/v541/ui-a11y-ux.test.mjs`:
- `UI M-04`: sve programske labele (uključujući dinamički `data-sname` i radio grupu).
- `UI L-01`: hover kontrast svih 8 akcenata x 2 teme + statički CSS.
- `UI L-02`: target visina 32 px.
- `UI L-03`: custom potvrde i cancel bez promene podataka.

## Ograničenja (`NIJE TESTIRANO`)

- NVDA / Narrator / JAWS stvarno čitanje ekrana.
- Windows High Contrast / forced-colors režim i fokus prsten u njemu.
- Touch/pen i fizičke minimalne target dimenzije van Chrome DevTools emulacije.
- Kompletna axe-core/WCAG mašinska revizija (nije dodavana nova zavisnost; proveravani su konkretni nalazi audita).
