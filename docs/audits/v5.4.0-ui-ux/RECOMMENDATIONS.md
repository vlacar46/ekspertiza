# Preporuke i prioriteti — Ekspertiza v5.4.0

Ovaj dokument objedinjuje sve nalaze iz audita u izvršni plan. Ništa od navedenog nije implementirano u ovoj fazi (audit je bio read-only po produkcijskom kodu). Redosled je određen rizikom po podatke, korisničko iskustvo i naporom.

## P0 — Odmah (pre sledećeg izdanja)

### P0-1. Ispraviti H-01: neusklađeni upisi i lažni uspeh

**Problem:** `LS.set`/`PREZ.set`/`setServiser`/setup/`dSetSave`/`ordClose`/brisanje u istoriji ne čekaju IndexedDB upis i prikazuju uspeh i kada upis padne; `exportDoc` i `#bSnap` ne čekaju `Hist.lastSavePromise`.

**Minimalni plan:**
1. U `js/storage.js`/`storage/local-store.js`:
   - vratiti Promise iz `setLocal`/`setLocals`/`setLocalOwned` i proslediti ga kroz `LS.set`/`PREZ.set` (ili dodati `LS.setAsync`/`PREZ.setAsync` i migrirati samo kritične pozivaoce — bez rizika za sync testove).
   - U `PREZ.set` `return` Promise; `LS.set` nek vraća Promise (postojeći pozivaoci koji ignorišu rezultat neće pucati, ali neće dobiti lažni `true`; proveriti sve `if (LS.set(...))` grane — trenutno ih nema u kritičnim tokovima).
2. U pozivajućim handler-ima (`ui/settings.js`, `js/app.js:44`, `ui/dashboard.js:277-295`, `ui/history.js:28-35`, `storage/signatures.js`):
   - `await LS.set(...)` + `await EkspertizaDB.flush()`;
   - na `catch`: rollback UI-ja (već postoji rollback keša; zatražiti re-render `renderDash()`/`loadSettings()`/`histRender()`), prikazati toast „… nije sačuvano: …“, ne zatvarati dijalog dok upis nije potvrđen.
   - `prezSave`/`op_ok`: na grešci vratiti checkbox i `#ordS` na prethodno stanje.
   - `ordClose`: dodati `try/catch` + toast greške (i potvrdu/undo, vidi P1-5).
3. `documents/exporter.js`: nakon `Hist.save(true)` sačekati `Hist.lastSavePromise`; ako padne, prikazati grešku i ne tvrditi „sačuvano u istoriji“ (izvoz fajla može ostati uspešan, ali poruka mora biti precizna). Isto u `js/app.js:40` (`#bSnap`).
4. Centralno pratiti `EkspertizaDB.lastWriteFailure()` i prikazati diskretno upozorenje u statusnoj traci („Poslednji upis nije uspeo…“) dok se ne obavi sledeći uspešan upis.
5. Testovi: dodati `tests/phase2/storage-write-failure.test.mjs` (G-01) za svaki tok.

**Prihvatanje:** Sa simuliranim `QuotaExceededError` u svakom od tokova: nema toast-a o uspehu, UI prikazuje grešku, keš i baza ostaju na starom stanju odmah i posle reload-a; bez kvote sve radi isto kao ranije (60 testova + novi testovi zeleni).

**Rizik:** Srednji — dodiruje `LS.set` API i više UI handlera; raditi postepeno i uz testove. Ne menjati šemu baze ni formate backup-a.

---

## P1 — Sledeći patch (kvalitet i pristupačnost)

### P1-1. H-02 — `BackupSettingsDialog` DPI/responsive
- Preračunati kroz `UiDpi` ili dodati `AutoScroll`/`FitToWorkingArea` + `DpiChanged`; po potrebi dozvoliti `Sizable` ili smanjiti `ClientSize`.
- Testirati na 100/125/150/200% i 1366×768 / 1920×1080; dodati unit test dimenzija (G-02).
- Rizik: nizak/srednji (WinForms layout).

### P1-2. M-01 — Dashboard truncation na 1280×720 / 1366×768
- Na `max-width:1440px` i slično prilagoditi grid (suziti `prodaja`/`završetak` ili omogućiti 2 reda za korisnika/mesto/telefon); dodati `title` na `.o-n` i `.o-m` sa punim imenom/mestom/telefonom/modelom.
- Proveriti screenshot-om na 1280×720, 1366×768, 1600×900.

### P1-3. M-02 — Rok-badge u kartičnom layoutu
- U `@media(max-width:1100px)` (oba bloka u `ux.css`) povećati prvu kolonu `st` na `minmax(44px, auto)` (dovoljno za `-773d` ~42 px) ili smanjiti padding/format; proveriti da `.o-b` i dalje staje.
- Dodati assertion u responsive testu (G-02): nijedan `.bdg.b-act` nema `scrollWidth > clientWidth`.

### P1-4. M-03 — Statusna traka „Arhiva: N naloga“
- Računati broj jedinstvenih naloga (npr. `new Set(Hist.peek().map(x => x.broj).filter(Boolean)).size` ili iz `Nal`/`DASH`), ili promeniti tekst u „dokumenata“; najbolje `Arhiva: 12 naloga · 16 dokumenata`.
- Dodati test (G-03).

### P1-5. L-03/L-04/L-05 — Konzistentne potvrde i prečice
- Zameniti native `confirm()` u `storage/backups.js`, `ui/archives.js`, `ui/dashboard.js:170` sa `ux.confirmThen`/`confirmDialog`; zadržati jasne posledice i fokus na „Otkaži“.
- Ujednačiti `Alt+N` i `Ctrl+Alt+N` da oba idu kroz `ux.requestNewNalog()`/`leaveThen`; ažurirati test.
- Za `ordClose` dodati potvrdu ili `toastAction` sa Undo.
- Rizik: nizak/srednji (testovi koji override-uju `window.confirm`).

### P1-6. M-04/L-01/L-02 — Pristupačnost
- Labele: `data-sname` (`aria-label`), `#pv_new`/`#pv_q` (`aria-label`), `#dq` (`aria-label`), `#t_h/m/s` (`aria-label`/fieldset+legend), `role=radiogroup` za odluku povezan sa naslovom preko `aria-labelledby`.
- Kontrast: `.pri:hover` tamniji hover token; dark `--m2` malo posvetliti; proveriti sve parove u sve 3 teme skriptom.
- Targeti: camera pill `min-height:26–28px`; `.chk` label min 24 px klik zona; proveriti da statusbar ostaje u okviru.
- Dodati a11y test (G-04).

---

## P2 — Backlog / hardening

### P2-1. L-06 — Cap/virtualizacija istorije
- U `histRender` ograničiti broj dokumenata po grupi (npr. prvih 20 + „Prikaži još“) i/ili virtualizovati listu; test sa 50k dokumenata na 12 naloga (G-08) da otvaranje bude < ~2 s.
- Normalan rad (50k/12.5k) već radi 220 ms — ne menjati format podataka niti trim istoriju (45k/50k upozorenje ostaje).

### P2-2. L-07 — Migracija
- Dodati opciju u launcheru „Prenesi podatke iz starog pregledača“ koja radi i posle auto-skipa; ne upisivati trajno `completed.json` na prvi start bez detekcije (ili omogućiti ručni reset); proširiti detekciju na port iz `x.bat`/druge Chromium derivate; dokumentovati podržane browsere.
- Napisati E2E test na izolovanom profilu (G-06).

### P2-3. S-01 — Fotografije i kvota
- Pre upisa proveriti veličinu/ukupan broj slika; upozoriti ako prelazi politiku; razmotriti opciju kompresije za ručne slike (zadržati originale za kameru bez promene kamera toka); prikazati `navigator.storage.estimate()` u Podešavanjima → Podaci/backup statusu.
- Test sa velikim slikama i simuliranim kvotom.

### P2-4. Offline hardening
- Validirati `sw.js` `ASSETS` u build/test skripti (svaki fajl postoji; ne koristiti tiho `catch(()=>0)` u produkciji ili barem logovati neuspehe); dodati E2E offline reload test posle gašenja servera (G-07).
- Ažurirati `tests/docs/MANUAL-CHECKS.md` da referiše trenutni SW keš (`ekspertiza-v68-20270101-v5.4.0-dpi-offline`) i lokalne vendore umesto CDN-a.

### P2-5. Performance merenja
- Ponoviti benchmark sa `repeats>=5`, `warmups>=1`, i dodati hladan start launcher→WebView2 merenje; pratiti trend kroz release.
- Razmotriti optimizaciju `saveNalog`/istorije za >10k naloga (inkrementalni upis) i fazno renderovanje dashboarda za 10k+.

### P2-6. Kozmetika
- `<title>` „Ekspertiza“ (i manifest), dosledna srpska latinica sa dijakritikom; poruka „PDF je napravljen.“ za DOCX (`noSave`) uskladiti sa tipom izvoza.

### P2-7. Fizička verifikacija (obavezno pre sledećeg većeg izdanja)
- 125/150/200% scaling, multi-monitor/mixed-DPI, `BackupSettingsDialog`, glavni launcher skrol, WebView2 prozor, tray, desktop shortcut (OneDrive/AV), update/install/rollback na čistoj mašini, pravi print-to-PDF, clipboard/mail, NVDA/Narrator, High Contrast, pravi `.ekpz` backup/restore kroz launcher, migracija na kopiji starog profila. Sve označeno **NIJE TESTIRANO** u ovom auditu.

---

## 3. Šta NE raditi na osnovu ovog audita

- Ne menjati šemu baze, formate dokumenata/generatore, golden fajlove, backup format niti UI redizajn — nema dokaza da su problem; popravke su ciljane.
- Ne dirati Camera Bridge ni kamera tok bez posebne odluke (u ovom auditu nije diran; S-01 se odnosi na ručne slike).
- Ne uvoditi nove zavisnosti; sve predložene popravke su u postojećim fajlovima.
- Ne objavljivati release iz `-work`; po `AGENTS.md` release ide iz `-release` tek posle odobrenja i odvojenog release procesa.

## 4. Predloženi redosled izdanja

1. **Patch 1 (P0):** H-01 + testovi G-01. (Može ići kao hitan patch ako je kvota/upis rizik u produkciji.)
2. **Patch 2 (P1):** H-02, M-01, M-02, M-03, M-04, L-01, L-02, L-03, L-04, L-05 + pripadajući testovi (G-02..G-04).
3. **Minor/Backlog (P2):** L-06, L-07, S-01, offline hardening, benchmark/soak, kozmetika, fizička verifikacija.
