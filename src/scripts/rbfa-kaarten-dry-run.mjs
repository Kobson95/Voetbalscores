// src/scripts/rbfa-kaarten-dry-run.mjs
// 100% ALLEEN-LEZEN dry-run over ALLE 165 clubs (0 writes in Supabase!)
// Controleert A/B-ploegkoppeling, naam-matching, yellowred-telling en laatste_gele_kaart.

const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
const API_KEY = (
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  ""
).trim();

const FILTER_CLUB_ID = (process.env.CLUB_ID || "").trim();
// Als workflow handmatig op default '1126' draait, wil je bij push toch alle 165 clubs testen.
// Zet alleen een filter als expliciet iets anders dan '' of 'ALL' wordt meegegeven:
const TEST_ALLEEN_IDS =
  FILTER_CLUB_ID && FILTER_CLUB_ID.toUpperCase() !== "ALL"
    ? FILTER_CLUB_ID.split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

const CARDS_HASH =
  "8733d3bc1e232a89ada909bc9883987e07e7144c640227c59370380e6e7837eb";

const GRAPHQL_ENDPOINTS = [
  "https://www.voetbalvlaanderen.be/graphql",
  "https://datalake-prod2018.rbfa.be/graphql",
];

const MAANDEN_NL = [
  "jan", "feb", "mrt", "apr", "mei", "jun",
  "jul", "aug", "sep", "okt", "nov", "dec",
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normaliseerWoorden(tekst) {
  return String(tekst || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function maakNaamSleutel(tekst) {
  return normaliseerWoorden(tekst).sort().join(" ");
}

function formatteerKaartDatum(dateCardMs) {
  const ms = Number(dateCardMs);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const d = new Date(ms);
  return `${d.getUTCDate()}-${MAANDEN_NL[d.getUTCMonth()]}`;
}

function haalPloegLetter(ploegNaam) {
  const m = String(ploegNaam || "").trim().match(/\s+([A-D])$/i);
  return m ? m[1].toUpperCase() : null;
}

function isEersteElftal(category) {
  return String(category || "").trim().toLowerCase() === "eerste elftal";
}

function vindDoelPloeg(clubPloegen, rawComplement) {
  const comp = String(rawComplement ?? "").trim().toUpperCase() || null;

  if (comp) {
    // 1. Exacte match op ploegletter (A -> A, B -> B, C -> C)
    const exact = clubPloegen.find((p) => haalPloegLetter(p.naam) === comp);
    if (exact) return { ploeg: exact, reden: `exact-${comp}` };

    // 2. Als club een andere ploeg met expliciete letter heeft (bv. alleen B in DB, RBFA stuurt A):
    //    NOOIT verkeerd koppelen!
    const metLetter = clubPloegen.filter((p) => haalPloegLetter(p.naam) !== null);
    if (metLetter.length > 0) {
      return { ploeg: null, reden: `skip-letter-${comp}-heeft-ander-team` };
    }

    // 3. Club heeft 1 ploeg zonder letter (bv. 'K. Bevel FC') en RBFA stuurt 'A'
    if (clubPloegen.length === 1 && comp === "A") {
      return {
        ploeg: clubPloegen[0],
        reden: "fallback-enige-ploeg-zonder-letter-voor-A",
      };
    }

    return { ploeg: null, reden: `skip-letter-${comp}-onzeker` };
  }

  // teamComplement is null / leeg:
  const zonderLetter = clubPloegen.filter((p) => haalPloegLetter(p.naam) === null);
  if (zonderLetter.length === 1) {
    return { ploeg: zonderLetter[0], reden: "exact-enige-ploeg-zonder-letter" };
  }

  if (clubPloegen.length === 1) {
    const letter = haalPloegLetter(clubPloegen[0].naam);
    if (letter === "A") {
      return { ploeg: clubPloegen[0], reden: "fallback-enige-A-ploeg-voor-null" };
    }
    return { ploeg: null, reden: `skip-null-maar-enige-ploeg-is-${letter}` };
  }

  return { ploeg: null, reden: "skip-null-bij-meerdere-ploegen" };
}

async function haalSupabaseTabelOp(tabel, selectCols = "*") {
  const pageSize = 1000;
  let offset = 0;
  const rijen = [];

  while (true) {
    const url = `${SUPABASE_URL}/rest/v1/${tabel}?select=${encodeURIComponent(selectCols)}&order=id.asc&limit=${pageSize}&offset=${offset}`;
    const res = await fetch(url, {
      method: "GET", // STRIKT ALLEEN LEZEN
      headers: {
        apikey: API_KEY,
        Authorization: `Bearer ${API_KEY}`,
        accept: "application/json",
      },
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(
        `Supabase GET ${tabel} mislukt (HTTP ${res.status}): ${errText.slice(0, 250)}`
      );
    }

    const batch = await res.json();
    if (!Array.isArray(batch)) break;
    rijen.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }

  return rijen;
}

async function haalRbfaKaartenOp(clubId) {
  const body = JSON.stringify({
    operationName: "getClubCards",
    variables: {
      clubId: String(clubId),
      language: "nl",
      matchType: "championship",
      finalRound: "false",
    },
    extensions: {
      persistedQuery: {
        version: 1,
        sha256Hash: CARDS_HASH,
      },
    },
  });

  let laatsteFout = "";
  for (const endpoint of GRAPHQL_ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          accept: "*/*",
          "accept-language": "nl-NL,nl;q=0.9,en-US;q=0.8,en;q=0.7",
          "content-type": "application/json",
          origin: "https://www.voetbalvlaanderen.be",
          referer: `https://www.voetbalvlaanderen.be/club/${clubId}/kaarten`,
          "user-agent":
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        },
        body,
      });

      const text = await res.text();
      if (!res.ok) {
        laatsteFout = `${endpoint} HTTP ${res.status}: ${text.slice(0, 180)}`;
        continue;
      }

      const json = JSON.parse(text);
      if (Array.isArray(json.errors) && json.errors.length > 0) {
        laatsteFout = `${endpoint} GraphQL: ${JSON.stringify(json.errors).slice(0, 200)}`;
        continue;
      }

      return { cards: json.data?.clubCards ?? [], error: null };
    } catch (err) {
      laatsteFout = `${endpoint} netwerkfout: ${err.message}`;
    }
  }

  return { cards: [], error: laatsteFout };
}

function verhoogTeller(map, key, inc = 1) {
  map.set(key, (map.get(key) || 0) + inc);
}

function topEntries(map, max = 30) {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, max);
}

async function main() {
  if (!SUPABASE_URL || !API_KEY) {
    throw new Error("SUPABASE_URL of API-sleutel ontbreekt in secrets.");
  }

  console.log("=== RBFA KAARTEN DRY-RUN — VOLLEDIG (0 WRITES IN SUPABASE) ===");

  const [clubs, ploegen, reeksen, spelers] = await Promise.all([
    haalSupabaseTabelOp("clubs", "id,naam,stamnummer,rbfa_club_id"),
    haalSupabaseTabelOp("ploegen", "id,club_id,reeks_id,naam,rbfa_team_id"),
    haalSupabaseTabelOp("reeksen", "id,naam"),
    haalSupabaseTabelOp(
      "spelers",
      "id,club_id,ploeg_id,voornaam,achternaam,goals,geel,rood,laatste_gele_kaart,reeks_naam"
    ),
  ]);

  const reeksById = new Map(reeksen.map((r) => [r.id, r]));
  const ploegById = new Map(ploegen.map((p) => [p.id, p]));
  const ploegenByClubId = new Map();
  for (const p of ploegen) {
    if (!ploegenByClubId.has(p.club_id)) ploegenByClubId.set(p.club_id, []);
    ploegenByClubId.get(p.club_id).push(p);
  }

  // Indexeer bestaande spelers per ploeg_id + gesorteerde naamsleutel
  const dbSpelersByPloeg = new Map();
  const dbSpelersZonderPloegId = [];
  for (const s of spelers) {
    if (!s.ploeg_id) {
      dbSpelersZonderPloegId.push(s);
      continue;
    }
    const sleutel = maakNaamSleutel(`${s.voornaam || ""} ${s.achternaam || ""}`);
    if (!dbSpelersByPloeg.has(s.ploeg_id)) {
      dbSpelersByPloeg.set(s.ploeg_id, new Map());
    }
    const map = dbSpelersByPloeg.get(s.ploeg_id);
    if (!map.has(sleutel)) map.set(sleutel, []);
    map.get(sleutel).push(s);
  }

  const teScannenClubs = clubs.filter((c) => {
    const rid = String(c.rbfa_club_id || "").trim();
    if (!rid) return false;
    if (TEST_ALLEEN_IDS.length > 0) return TEST_ALLEEN_IDS.includes(rid);
    return true;
  });

  console.log({
    clubsTotaal: clubs.length,
    clubsZonderRbfaId: clubs.filter((c) => !String(c.rbfa_club_id || "").trim()).length,
    teScannenClubs: teScannenClubs.length,
    ploegen: ploegen.length,
    spelers: spelers.length,
    spelersZonderPloegId: dbSpelersZonderPloegId.length,
  });

  // Tellers
  const categoriesCount = new Map();
  const orgsCount = new Map();
  const cardTypesCount = new Map();
  const matchRedenenCount = new Map();
  const bijzondereKoppelingen = []; // fallback of skip van Eerste Elftal
  const fouten = [];

  // Geaggregeerde RBFA-kaarten per (ploeg_id, naamSleutel)
  const rbfaAgg = new Map();
  let totaalKaarten = 0;
  let totaalEersteElftal = 0;
  let totaalToegewezen = 0;

  for (let i = 0; i < teScannenClubs.length; i++) {
    const club = teScannenClubs[i];
    const rbfaClubId = String(club.rbfa_club_id).trim();
    const clubPloegen = ploegenByClubId.get(club.id) || [];

    const { cards, error } = await haalRbfaKaartenOp(rbfaClubId);
    if (error) {
      fouten.push({ club: club.naam, rbfaClubId, error });
      await sleep(250);
      continue;
    }

    totaalKaarten += cards.length;

    const gezienBijClub = new Set();
    for (const c of cards) {
      const cat = String(c.category || "(leeg)").trim();
      const org = String(c.organization || "(leeg)").trim();
      const ct = String(c.cardType || "(leeg)").trim().toLowerCase();
      verhoogTeller(categoriesCount, cat);
      verhoogTeller(orgsCount, org);

      if (!isEersteElftal(cat)) continue;
      totaalEersteElftal++;
      verhoogTeller(cardTypesCount, ct);

      const { ploeg, reden } = vindDoelPloeg(clubPloegen, c.teamComplement);
      verhoogTeller(matchRedenenCount, reden);

      const compLabel = String(c.teamComplement ?? "null").trim() || "null";
      if (!reden.startsWith("exact-")) {
        const logKey = `${club.naam}|${compLabel}|${reden}`;
        if (!gezienBijClub.has(logKey)) {
          gezienBijClub.add(logKey);
          bijzondereKoppelingen.push({
            club: club.naam,
            rbfaClubId,
            teamComplement: compLabel,
            dbPloegen: clubPloegen.map((p) => p.naam),
            reden,
          });
        }
      }

      if (!ploeg) continue;
      totaalToegewezen++;

      const fn = String(c.firstname || "").trim();
      const ln = String(c.lastname || "").trim();
      const naamSleutel = maakNaamSleutel(`${fn} ${ln}`);
      const key = `${ploeg.id}||${naamSleutel}`;

      if (!rbfaAgg.has(key)) {
        rbfaAgg.set(key, {
          ploegId: ploeg.id,
          ploegNaam: ploeg.naam,
          reeksNaam: reeksById.get(ploeg.reeks_id)?.naam || "?",
          clubId: club.id,
          rbfaClubId,
          naamSleutel,
          firstname: fn,
          lastname: ln,
          yellow: 0,
          yellowred: 0,
          red: 0,
          laatsteGeleMs: 0,
          laatsteGeleTekst: "",
          laatsteYellowRedMs: 0,
        });
      }

      const acc = rbfaAgg.get(key);
      const ms = Number(c.dateCard || 0);
      if (ct === "yellow") {
        acc.yellow++;
        if (ms > acc.laatsteGeleMs) {
          acc.laatsteGeleMs = ms;
          acc.laatsteGeleTekst = formatteerKaartDatum(ms) || "";
        }
      } else if (ct === "yellowred") {
        acc.yellowred++;
        if (ms > acc.laatsteYellowRedMs) acc.laatsteYellowRedMs = ms;
      } else if (ct === "red") {
        acc.red++;
      }
    }

    if ((i + 1) % 25 === 0 || i === teScannenClubs.length - 1) {
      console.log(`Voortgang: ${i + 1}/${teScannenClubs.length} clubs gescand...`);
    }

    if (i < teScannenClubs.length - 1) {
      await sleep(180);
    }
  }

  console.log("\n=== 1. RBFA STRUCTUUR OVER ALLE GESCANNEDE CLUBS ===");
  console.log({
    gescandeClubs: teScannenClubs.length,
    fouten: fouten.length,
    totaalKaarten,
    totaalEersteElftal,
    totaalToegewezenAanDbPloeg: totaalToegewezen,
    uniekeSpelersInRbfaMetKaart: rbfaAgg.size,
  });

  if (fouten.length > 0) {
    console.log("Fouten (eerste 10):", fouten.slice(0, 10));
  }

  console.log("\nAlle unieke 'category' waarden:");
  for (const [k, v] of topEntries(categoriesCount, 40)) {
    console.log(`  ${v}×  ${k}`);
  }

  console.log("\nAlle unieke 'organization' waarden:");
  for (const [k, v] of topEntries(orgsCount, 20)) {
    console.log(`  ${v}×  ${k}`);
  }

  console.log("\nAlle unieke 'cardType' waarden (binnen Eerste Elftal):");
  for (const [k, v] of topEntries(cardTypesCount, 20)) {
    console.log(`  ${v}×  ${k}`);
  }

  console.log("\n=== 2. A/B-PLOEGKOPPELING (teamComplement -> ploeg_id) ===");
  for (const [k, v] of topEntries(matchRedenenCount, 30)) {
    console.log(`  ${v}×  ${k}`);
  }
  console.log(
    `\nBijzondere / overgeslagen club-koppelingen (${bijzondereKoppelingen.length}, max 40 getoond):`
  );
  for (const b of bijzondereKoppelingen.slice(0, 40)) {
    console.log(
      `  [${b.reden}] ${b.club} (rbfa=${b.rbfaClubId}, complement=${b.teamComplement}) -> DB ploegen: ${JSON.stringify(b.dbPloegen)}`
    );
  }

  // === 3. VERGELIJKING MET public.spelers ===
  let matched = 0;
  let dubbeleMatchInDb = 0;
  let nieuwInRbfa = 0;
  let laatsteGeelNieuw = 0;
  let laatsteGeelAnder = 0;
  let laatsteGeelGelijk = 0;

  // Test yellowred-regels op spelers die >= 1 yellowred hebben:
  // H_A: geel = yellow,              rood = red + yellowred
  // H_B: geel = yellow + 2*yr,       rood = red + yellowred
  // H_C: geel = yellow,              rood = red
  const yrStats = {
    aantal: 0,
    HA_beideGelijk: 0,
    HB_beideGelijk: 0,
    HC_beideGelijk: 0,
    voorbeelden: [],
  };

  let HA_exactMatch = 0;
  let HA_verschil = 0;
  const verschillenHA = [];
  const mogelijkeNaamVariaties = [];
  const gematchteDbIds = new Set();

  for (const acc of rbfaAgg.values()) {
    const ploegMap = dbSpelersByPloeg.get(acc.ploegId) || new Map();
    const hits = ploegMap.get(acc.naamSleutel) || [];

    if (hits.length === 0) {
      nieuwInRbfa++;
      // Zoek eventuele bijna-match (dubbele voornaam / typfout) binnen ZELFDE ploeg_id
      const rbfaWoorden = new Set(normaliseerWoorden(`${acc.firstname} ${acc.lastname}`));
      const kandidaat = [];
      for (const arr of ploegMap.values()) {
        for (const s of arr) {
          const dbWoorden = normaliseerWoorden(`${s.voornaam || ""} ${s.achternaam || ""}`);
          const gedeeld = dbWoorden.filter((w) => w.length >= 2 && rbfaWoorden.has(w));
          if (gedeeld.length >= 2) {
            kandidaat.push(`${s.voornaam} ${s.achternaam} (g=${s.geel}/r=${s.rood})`);
          }
        }
      }
      if (kandidaat.length > 0 && mogelijkeNaamVariaties.length < 30) {
        mogelijkeNaamVariaties.push({
          ploeg: acc.ploegNaam,
          rbfa: `${acc.lastname} ${acc.firstname} (y=${acc.yellow}/yr=${acc.yellowred}/r=${acc.red})`,
          dbKandidaten: kandidaat,
        });
      }
      continue;
    }

    if (hits.length > 1) dubbeleMatchInDb++;
    matched++;
    const db = hits[0];
    gematchteDbIds.add(db.id);

    const dbGeel = Number(db.geel || 0);
    const dbRood = Number(db.rood || 0);
    const dbLaatste = String(db.laatste_gele_kaart || "").trim();

    if (acc.yellowred > 0) {
      yrStats.aantal++;
      if (dbGeel === acc.yellow && dbRood === acc.red + acc.yellowred) {
        yrStats.HA_beideGelijk++;
      }
      if (dbGeel === acc.yellow + 2 * acc.yellowred && dbRood === acc.red + acc.yellowred) {
        yrStats.HB_beideGelijk++;
      }
      if (dbGeel === acc.yellow && dbRood === acc.red) {
        yrStats.HC_beideGelijk++;
      }
      if (yrStats.voorbeelden.length < 15) {
        yrStats.voorbeelden.push({
          ploeg: acc.ploegNaam,
          speler: `${db.voornaam} ${db.achternaam}`,
          rbfa: { y: acc.yellow, yr: acc.yellowred, r: acc.red },
          db: { geel: dbGeel, rood: dbRood },
        });
      }
    }

    const rbfaGeelA = acc.yellow;
    const rbfaRoodA = acc.red + acc.yellowred;
    if (dbGeel === rbfaGeelA && dbRood === rbfaRoodA) {
      HA_exactMatch++;
    } else {
      HA_verschil++;
      if (verschillenHA.length < 25) {
        verschillenHA.push({
          ploeg: acc.ploegNaam,
          speler: `${db.voornaam} ${db.achternaam}`,
          rbfa: `geel=${rbfaGeelA} (y=${acc.yellow}, yr=${acc.yellowred}), rood=${rbfaRoodA}`,
          db: `geel=${dbGeel}, rood=${dbRood}`,
        });
      }
    }

    if (acc.laatsteGeleTekst) {
      if (!dbLaatste) laatsteGeelNieuw++;
      else if (dbLaatste.toLowerCase() === acc.laatsteGeleTekst.toLowerCase()) {
        laatsteGeelGelijk++;
      } else {
        laatsteGeelAnder++;
      }
    }
  }

  // Spelers in DB met kaarten maar geen match in RBFA (alleen voor gescande ploegen)
  const gescandePloegIds = new Set();
  for (const club of teScannenClubs) {
    for (const p of ploegenByClubId.get(club.id) || []) {
      gescandePloegIds.add(p.id);
    }
  }
  const dbKaartGeenRbfa = spelers.filter(
    (s) =>
      s.ploeg_id &&
      gescandePloegIds.has(s.ploeg_id) &&
      !gematchteDbIds.has(s.id) &&
      (Number(s.geel || 0) > 0 || Number(s.rood || 0) > 0)
  );

  console.log("\n=== 3. MATCHING MET public.spelers ===");
  console.log({
    exactGematcht: matched,
    dubbeleMatchInDb,
    nieuwInRbfaZonderMatch: nieuwInRbfa,
    dbMetKaartMaarNietInRbfa: dbKaartGeenRbfa.length,
    HA_exactGelijkGeelEnRood: HA_exactMatch,
    HA_verschil: HA_verschil,
    laatsteGeel_nieuwIngevuld: laatsteGeelNieuw,
    laatsteGeel_reedsGelijk: laatsteGeelGelijk,
    laatsteGeel_anders: laatsteGeelAnder,
  });

  console.log("\n=== 4. TEST YELLOWRED-REGEL (2× GEEL) ===");
  console.log({
    spelersMetYellowRed: yrStats.aantal,
    "H_A (geel=y, rood=r+yr)": yrStats.HA_beideGelijk,
    "H_B (geel=y+2*yr, rood=r+yr)": yrStats.HB_beideGelijk,
    "H_C (geel=y, rood=r)": yrStats.HC_beideGelijk,
  });
  console.log("Voorbeelden yellowred (max 15):", yrStats.voorbeelden);

  console.log("\n=== 5. MOGELIJKE NAAMVARIATIES (niet exact gematcht, max 30) ===");
  for (const m of mogelijkeNaamVariaties) {
    console.log(`  [${m.ploeg}] RBFA: ${m.rbfa} <-> DB: ${JSON.stringify(m.dbKandidaten)}`);
  }

  console.log("\n=== 6. VERSCHILLEN RBFA vs SUPABASE (hypothese A, max 25) ===");
  for (const v of verschillenHA) {
    console.log(`  [${v.ploeg}] ${v.speler} | RBFA: ${v.rbfa} | DB: ${v.db}`);
  }

  console.log("\n=== 7. DB-SPELERS MET KAART ZONDER RBFA-MATCH (max 20) ===");
  for (const s of dbKaartGeenRbfa.slice(0, 20)) {
    const pn = ploegById.get(s.ploeg_id)?.naam || "?";
    console.log(`  [${pn}] ${s.voornaam} ${s.achternaam} (geel=${s.geel}, rood=${s.rood}, laatste=${s.laatste_gele_kaart || "-"})`);
  }

  // Detailcheck OG Vorselaar A & B (1126)
  const vorselaar = [...rbfaAgg.values()].filter((a) => a.rbfaClubId === "1126");
  if (vorselaar.length > 0) {
    console.log("\n=== 8. DETAILCHECK OG VORSELAAR A vs B (1126) ===");
    const vorselaarA = vorselaar.filter((x) => x.ploegNaam.endsWith(" A"));
    const vorselaarB = vorselaar.filter((x) => x.ploegNaam.endsWith(" B"));
    console.log(`  OG Vorselaar A: ${vorselaarA.length} spelers met kaart`);
    console.log(`  OG Vorselaar B: ${vorselaarB.length} spelers met kaart`);
    for (const x of [...vorselaarA.slice(0, 5), ...vorselaarB.slice(0, 5)]) {
      console.log(
        `    [${x.ploegNaam}] ${x.lastname} ${x.firstname} -> y=${x.yellow}, yr=${x.yellowred}, r=${x.red}, laatste=${x.laatsteGeleTekst || "-"}`
      );
    }
  }

  console.log("\n✅ VOLLEDIGE DRY-RUN KLAAR: 0 rijen gewijzigd in Supabase.");
}

main().catch((err) => {
  console.error("\n❌ FOUT IN KAARTEN DRY-RUN:", err.message);
  process.exit(1);
});