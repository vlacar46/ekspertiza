/* =====================================================================
   DOKUMENT_TEKSTOVI - SVI tekstovi, nazivi i granične vrednosti koje
   generator Word dokumenta koristi. Menja se samo OVAJ fajl.

   - Tekst u {viticastim} zagradama se zamenjuje vrednošću iz forme
     (spisak oznaka je na dnu fajla).
   - Redosled sekcija u dokumentu je u "redosled" (obrišite red da
     sekcija nestane, ili ga premestite).
   - Tekstovi mišljenja/zaključaka su u baza_tekstova.js (editor šablona).
   ===================================================================== */
const DOKUMENT_TEKSTOVI = {

    /* ---- Granične vrednosti i proračuni ---- */
    parametri: {
        peukertK: 1.18,              // Peukert-ov koeficijent za preračun u C20
        minNaponTesta: 9.5,          // V - granica testa opterećenja (samo za prikaz teksta)
        prikaziEksploatacijuOdMeseci: 25, // kvačica "prikaži eksploataciju" se sama uključi od ovoliko meseci
        gubitakMaseUpozorenjePct: 5, // % - iznad ovoga je gubitak mase crven
        zdravljeUpozorenjePct: 80,   // % - ispod ovoga je kapacitet crven u formi
        losaBojaElektrolita: ["BRAON", "SIVA", "CRNA", "ZAMU"] // podebljano/podvučeno u tabeli
    },

    /* ---- Izgled ---- (veličine su u polovinama tačke: 20 = 10pt) */
    izgled: {
        font: "DejaVu Sans, Segoe UI, Arial",
        fontWord: "Segoe UI",          // font u Word dokumentu (mora biti jedan naziv fonta)
        fontTabeleElektrolita: "Calibri",
        velicine: { osnovna: 18, srednja: 22, oznaka: 20, naslov: 40, serviserNaziv: 36, korisnik: 30, napomena: 16 },
        marginaStrane: 800,
        razmakRedova: 264
    },

    /* ---- Redosled sekcija u dokumentu ---- */
    redosled: ["naslov", "korisnik", "akumulator", "prijem", "opterecenje", "kapacitet",
               "elektrolit", "misljenje", "zakljucak", "odluka", "pravnoObavestenje"],

    /* ---- Naslov i ime fajla ---- */
    naslov: "{tipDokumenta} : {brojEkspertize}",
    imeFajla: "{brojEkspertize}_{tipDokumenta}",   // "/" se menja sa "-", dodaje se .docx

    /* ---- Zaglavlje (naziv servisa je prva, velika linija) ---- */
    zaglavlje: ["{adresa}, {mesto}", "Tel: {tel} | Email: {email}"],

    /* ---- Podnožje ---- */
    podnozje: {
        mesto: "{datum}\n{mesto}",
        potpis: "Serviser: {serviser}",
        linijaPotpisa: "__________________________",
        stranica: "Ekspertiza {brojEkspertize} | Strana "
    },

    /* ---- Oznake u dokumentu ---- */
    oznake: {
        korisnik: "KORISNIK:",
        model: "MODEL AKUMULATORA:",
        specifikacija: "SPECIFIKACIJA:",
        serijski: "SERIJSKI BROJ:",
        proizvodnja: "DATUM PROIZVODNJE:",
        prodaja: "DATUM PRODAJE:",
        prijem: "DATUM PRIJEMA:",
        garancija: "GARANTNI ROK:",
        eksploatacija: "VREME EKSPLOATACIJE (PERIOD):",
        masa: "MASA (KATALOŠKA / IZMERENA):",
        gubitakMase: "GUBITAK MASE (%):",
        prazno: "/"                       // prikazuje se kad polje nije popunjeno
    },

    /* ---- Nazivi grupa podataka ---- */
    grupe: { korisnik: "Korisnik", akumulator: "Akumulator", identifikacija: "Identifikacija", reklamacija: "Podaci o reklamaciji" },

    /* ---- Sekcije ---- */
    stanjePriPrijemu: {
        naslov: "STANJE PRI PRIJEMU I PRIPREMA",
        naponPrijem: "Napon pri prijemu: U = {uPrijem} V",
        dopunaObavestenje: "Izvršena je električna dopuna akumulatora. ",
        naponDopuna: "Napon nakon dopune: U = {uDopuna} V"
    },

    testOpterecenja: {
        naslov: "ISPITIVANJE STARTNE SPOSOBNOSTI - TEST OPTEREĆENJA",
        uredjaj: "GAUS HIGH RATE DISCHARGE TESTER PR800A12V - (50% EN, 15 sekundi). Limit: U > {minNaponTesta} V",
        stavke: [
            "• Početni napon: {uPocetni} V",
            "• Struja opterećenja: {tStruja} A",
            "• Napon nakon 15 s: **{tUOpt} V**"   // **tekst** = podebljano
        ]
    },

    testKapaciteta: {
        naslov: "ISPITIVANJE KAPACITETA",
        uredjaj: "FOREX CAPACITY TESTER",
        nominalni: "• Nominalni kapacitet: {ah} Ah (C20)",
        izmereno: "• Izmereno na uređaju: {tAh} Ah (I = {tStrujaPraznjenja} A)",
        rezultat: "• Kapacitet (C20): **{tC20} Ah ({tPct}%)**",
        samoProcenat: "• Kapacitet: {tPct}%",
        samoProcenatC20: "• Kapacitet (C20): **{tC20} Ah**",
        napomenaPeukert: "Test je izvršen strujom I = {tStrujaPraznjenja} A, koja je veća od standardne struje pražnjenja u C20 režimu za ovaj model (I = {strujaC20} A). Realni kapacitet je dobijen metodom konverzije (Peukert-ov zakon, faktor k={peukertK}) kako bi se utvrdio stvarni kapacitet akumulatora."
    },

    elektrolit: {
        naslov: "TEHNIČKA PROVERA ELEKTROLITA",
        prijem: "Analiza elektrolita na prijemu",
        dopuna: "Analiza elektrolita nakon dopune",
        redCelija: "Ćelija",
        redGustina: "g/cm³",
        redBoja: "Boja"
    },

    misljenje: { naslov: "MIŠLJENJE I ZAKLJUČAK" },
    zakljucak: { oznaka: "ZAKLJUČAK: " },

    /* ---- Odluka (po tipu dokumenta). Stavite  odluka: null  da se ne štampa ---- */
    odluka: {
        "EKSPERTIZA": {
            naslov: "Odluka o reklamaciji:",
            linije: [
                { tekst: "REKLAMACIJA SE NE UVAŽAVA", velicina: 40 },
                { tekst: "NEOSNOVANA REKLAMACIJA", velicina: 36 }
            ]
        },
        "SERVISNI IZVEŠTAJ": {
            naslov: "Odluka o reklamaciji:",
            linije: [
                { tekst: "REKLAMACIJA SE NE UVAŽAVA", velicina: 40 },
                { tekst: "NEOSNOVANA REKLAMACIJA", velicina: 36 }
            ]
        }
    },

    pravnoObavestenje: {
        naslov: "Obaveštenje o pravu na rešavanje potrošačkog spora vansudskim putem: ",
        tekst: "Obaveštavaju se potrošači da imaju pravo na rešavanje potrošačkog spora vansudskim putem. Postupak može da pokrene potrošač samo ukoliko je prethodno izjavio reklamaciju trgovcu, a predlog može da se podnese tek nakon prijema odgovora na izjavljenu reklamaciju. Na osnovu čl. 151 st. 2 Zakona o zaštiti potrošača, trgovac je obavezan da učestvuje u postupku vansudskog rešavanja potrošačkih sporova. Postupak može da traje najduže 90 dana (izuzetno se može produžiti za još 90 dana kod složenih predmeta), a potrošač može odustati od učešća do okončanja postupka. Ukoliko reklamacija bude odbijena, potrošač ima mogućnost da u roku od godinu dana pokrene postupak pred nadležnim telom imenovanim od strane Ministarstva unutrašnje i spoljne trgovine. Potrošač se obraća na adresu Informatičke platforme: https://vansudsko.mtt.gov.rs/, nakon čega trgovac ima 15 dana da se izjasni o predlogu."
    }
};
/* Dostupne oznake: {tipDokumenta} {brojEkspertize} {naziv} {adresa} {mesto} {tel} {email}
   {datum} {serviser} {korisnik} {model} {ah} {uPrijem} {uDopuna} {uPocetni} {tStruja}
   {tUOpt} {tAh} {tPct} {tC20} {tStrujaPraznjenja} {strujaC20} {peukertK} {minNaponTesta} */

/* ===== Dokument "Opravdana reklamacija" (peti tab) - svi tekstovi menjaju se ovde ===== */
DOKUMENT_TEKSTOVI.opravdana = {
    tab: "5. OPRAVDANA REKLAMACIJA",
    naslov: "OPRAVDANA REKLAMACIJA",
    granicaNapona: 9.5,                                   // V - ispod ovoga test nije prošao
    imeFajla: "OPRAVDANA-REKLAMACIJA_{korisnik}_{serijski}",
    stranica: "Opravdana reklamacija | Strana ",
    oznake: { telefon: "TELEFON:", specifikacija: "SPECIFIKACIJA:", eksploatacija: "VREME EKSPLOATACIJE (PERIOD):", garancija: "GARANTNI ROK:", korisnik: "Korisnik", brend: "Brend akumulatora", model: "Model akumulatora", napon: "Nominalni napon (V)",
              kapacitet: "Nominalni kapacitet (Ah)", serijski: "Serijski broj", prodaja: "Datum prodaje", prijem: "Datum prijema reklamacije" },
    elektrolit: { naslov: "ELEKTROLIT", celija: "Ćelija", gustina: "g/cm³", boja: "Boja", stanje: "Stanje", ok: "ISPRAVNA", losa: "KRATAK SPOJ" },
    test: { naslov: "ISPITIVANJE STARTNE SPOSOBNOSTI", uredjaj: "Opterećenje 50% EN struje, 15 sekundi. Limit: U > {granica} V",
            uPrijem: "Napon akumulatora pri prijemu", uPre: "Napon pre opterećenja", struja: "Snaga opterećenja (50% EN)",
            u15: "Napon nakon 15 s opterećenja", ispod: "Napon niži od {granica} V", da: "DA", ne: "NE" },
    granicaKapaciteta: 80,                                // % nominalnog kapaciteta - ispod ovoga test nije prošao
    kapacitet: { naslov: "ISPITIVANJE KAPACITETA (C20)", uredjaj: "Ispitivanje kapaciteta pražnjenjem. Limit: kapacitet ≥ {granica} % nominalnog",
                 struja: "Struja pražnjenja", vreme: "Vreme pražnjenja", izmereno: "Izmereni kapacitet", c20: "Preračunato na C20",
                 procenat: "Kapacitet (% nominalnog)", ispod: "Kapacitet niži od {granica} %" },
    odlukaNaslov: "Odluka o reklamaciji:",
    odlukaGlavna: "REKLAMACIJA SE UVAŽAVA",
    odluke: { kratak: "KRATAK SPOJ ĆELIJE {celija}", prekid: "PREKID", kapacitet: "NEDOVOLJAN KAPACITET" },
    komentar: "Komentar:",
    mestoDatum: "{mesto}, {datum}",
    potpisi: { korisnik: "Potpis korisnika", servis: "Potpis servisa" }
};

/* ===== Dokument "Prijem (revers)" - svi tekstovi menjaju se ovde ===== */
DOKUMENT_TEKSTOVI.revers = {
    naslov: "REVERS : {brojEkspertize}",
    podnaslov: "Potvrda o prijemu akumulatora",
    stranica: "Revers {brojEkspertize} | Strana ",
    rokDana: 8,                                   // rok za obaveštavanje o odluci (dana od prijema); koristi ga i početni ekran za upozorenja
    stanjeNaslov: "STANJE I TEST OPTEREĆENJA PRI PRIJEMU",
    komentarNaslov: "KOMENTAR",
    zamena: { naslov: "ZAMENSKI AKUMULATOR", izdat: "Izdat zamenski akumulator", vrednost: "Vrednost izdatog akumulatora na pozajmicu",
              kapacitet: "Kapacitet", vrsta: "Vrsta", napon: "Napon", valuta: "RSD" },
    auto: { naslov: "PROVERA AUTOMOBILA", provera: "Provera auta", anlaser: "Anlaser (A)", regler: "Regler (V)", praznjenje: "Pražnjenje (mA)" },
    da: "DA", ne: "NE",
    saglasnost: "Upoznat sam i saglasan da servis izvrši sve neophodne radnje, koje su potrebne (npr. otvaranje akumulatora radi kontrole elektrolita), da bi se utvrdio uzrok koji je prouzrokovao reklamaciju akumulatora. Takođe sam saglasan da ako se utvrdi da se ne radi o proizvođačkoj grešci, platim uslugu servisa po važećem cenovniku.",
    napomenaNaslov: "NAPOMENA:",
    napomena: "Donosioca - kupca akumulatora, obavestićemo o donetoj odluci po reklamaciji u roku od 8 dana od dana prijema akumulatora. Osnovane reklamacije rešićemo i zameniti u roku od 30 dana od datuma prijema akumulatora u ovlašćeni servis.",
    potpisi: { donosilac: "Predao (donosilac akumulatora)", servis: "Primio (serviser)" }
};
