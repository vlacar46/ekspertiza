# Performanse (L-06 - istorija 50.000 dokumenata)

Status: **Resolved**.
Dokazi: `EVIDENCE/scale-probe.json` (posle), originalni audit `docs/audits/v5.4.0-ui-ux/EVIDENCE/scale-probe.json` (pre), `EVIDENCE/scale-realistic-probe.json`, `EVIDENCE/history-scale-probe.json`, `EVIDENCE/test-rerun-after.txt`.

## 1. Problem

`ui/history.js` je za prvih 60 grupa renderovao sve dokumente iz grupe bez limita. Patološki oblik (50.000 dokumenata svrstanih na 12 naloga) je prilikom otvaranja istorije kreirao desetine hiljada DOM čvorova i blokirao UI ~30 s; pretraga je trajala ~1.9 s. Realan oblik (12.500 naloga / 50.000 dokumenata, do 4 dokumenta po nalogu) je bio brz (~220 ms), ali nije bilo zaštite za grupisanje.

## 2. Popravka (`ui/history.js`)

- Paginacija po grupi: `HIST_PAGE = 20`, `HIST_MORE = 50`, `histLimits = new Map()`.
- `histRender()` za svaku grupu renderuje prvih `limit` dokumenata (podrazumevano 20) i dugme „Prikaži još N dokumenata (preostalo M)” sa `data-hmore`.
- Klik na „Prikaži još” povećava limit te grupe za 50 i ponovo renderuje; promena pretrage/tipa resetuje limite.
- Brojači (`hCount`) i dalje prikazuju ukupan broj dokumenata u arhivi; podaci se ne trimuju i ne brišu.
- Postojeća upozorenja na prag 45.000/50.000 u `ui/archives.js` ostaju (bez automatskog brisanja).

`ui/history.js` je očišćen i od mrtve grane `ux.focusFirstField` u `histPdf`.

## 3. Pre / posle (50.000 / 12 naloga, patološki)

| Metrika | Pre audita | Posle |
|---|---:|---:|
| Upis 50.000 zapisa | 224 ms | 269 ms |
| Startup (performance.now) | ~32.738 ms | ~1.274 ms |
| Otvaranje istorije | ~30.044 ms | ~278 ms |
| Pretraga (input) | ~1.856 ms | ~66 ms |
| DOM čvorovi posle otvaranja | 10.369 | 5.520 |
| JS heap | 25.7 MB | 26.0 MB |
| Drugi reload startup | 2.819 ms | 852 ms |

Dodatna provera (`history-scale-probe.json`): posle reload-a `historyCount = 50000`, `dashboardOrders = 12`, `historyOpenMs = 166`, inicijalno 240 redova (12 grupa x 20), 12 dugmadi „Prikaži još”, posle jednog klika 290 redova, heap 25.8 MB, 7.127 DOM čvorova.

## 4. Realan oblik (50.000 dokumenata / 12.500 naloga)

| Metrika | Pre audita | Posle |
|---|---:|---:|
| Navigacija | 802 ms | 1478 ms |
| Startup (performance.now) | 1.578 ms | 2.372 ms |
| Otvaranje istorije | 220 ms | 273 ms |
| Pretraga | 56 ms | 66 ms |
| DOM posle pretrage | 10.023 | 10.024 |
| JS heap | 51.5 MB | 57.8 MB |

Razlike su istog reda veličine (uključuju varijacije mašine/keša) i dalje daleko ispod granica primetnosti; nema gubitka podataka ni promene broja naloga/dokumenata.

## 5. Test

`tests/v541/history-scale-l06.test.mjs` (1/1 PASS, `test-rerun-after.txt`):
- seed 50.000 dokumenata preko `EkspertizaDB.setLocals` na 12 naloga;
- reload -> `Hist.peek().length === 50000`, status `Arhiva: 12 naloga`, startup < 20 s;
- otvaranje istorije < 10 s, 12 grupa, 240 redova, 12 „Prikaži još”, klik -> 290 redova, brojač pominje 50.000, prvi i poslednji ID prisutni;
- brisanje jednog dokumenta kroz realan dijalog -> 49.999 u kešu i sirovoj bazi;
- reload posle brisanja -> 49.999 (nema tihog trimovanja), 12 naloga, status `Arhiva: 12 naloga · 49.999 dok.`.

## 6. Ograničenja

- Test koristi sintetičke zapise; stvarni korisnički podaci i spor diskovi nisu testirani.
- Nije rađen soak test višesatnog rada niti test sa desetinama hiljada fotografija (van L-06).
