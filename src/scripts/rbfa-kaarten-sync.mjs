// src/scripts/rbfa-kaarten-sync.mjs
// Automatische RBFA-synchronisatie van gele, tweede gele en rode kaarten (+ laatste_gele_kaart)
// voor alle 165 clubs / 201 ploegen in de 13 Antwerpse provinciale reeksen.
//
// Veiligheidsregels:
// - Filtert strikt op category === 'Eerste Elftal' en organization === 'KBVB'.
// - Koppelt altijd op exact ploeg_id (A/B/C nooit weggestript!).
// - Groepeert op unieke rbfa_club_id (161 verzoeken i.p.v. 165).
// - Telt yellowred als rood + 1 (geel = yellow, rood = red + yellowred).
// - Raakt 'goals', namen, slugs en ontbrekende spelers (0-reset) NOOIT aan.
// - Dubbele DB-rijen binnen dezelfde ploeg worden overgeslagen i.p.v. overschreven.

const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
const READ_KEY = (
  process.env.SUPABASE_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  ""
).trim();
const WRITE_KEY = (process.env.SUPABASE_SECRET_KEY || "").trim();

const REQUESTED_MODE = (process.env.SYNC_MODE || "dry-run").trim().toLowerCase();
const ALLOW_DECREASE =
  (process.env.ALLOW_DECREASE || "false").trim().toLowerCase() === "true";
const INSERT_NEW_PLAYERS =
  (process.env.INSERT_NEW_PLAYERS || "false").trim().toLowerCase() === "true";

const DO_WRITE = REQUESTED_MODE === "write" && Boolean(WRITE_KEY);
const API_KEY_FOR_READ = WRITE_KEY || READ_KEY;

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

const MAAND_INDEX_MAP = {
  jan: 0, januari: 0,
  feb: 1, februari: 1,
  mrt: 2, maart: 2, mar: 2,
  apr: 3, april: 3,
  mei: 4, may: 4,
  jun: 5, juni: 5,
  jul: 6, juli: 6,
  aug: 7, augustus: 7,
  sep: 8, sept: 8, september: 8,
  okt: 9, oktober: 9, oct: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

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

function normaliseerSlug(tekst) {
  return String(tekst || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(\d+)(?:de|ste|e)(?=\b|-|_|\s|$)/g, "$1e")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function formatteerKaartDatum(dateCardMs) {
  const ms = Number(dateCardMs);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const d = new Date(ms);
  return `${d.getUTCDate()}-${MAANDEN_NL[d.getUTCMonth()]}`;
}

function parseSeizoenDatumMs(tekst, nu = new Date()) {
  const s = String(tekst || "").trim().toLowerCase();
  if (!s) return 0;

  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  }

  const m = s.match(/^(\d{1,2})[\s\-/]+([a-z]+)(?:[\s\-/]+(\d{2,4}))?$/);
  if (!m) return 0;

  const dag = Number(m[1]);
  const maandIdx = MAAND_INDEX_MAP[m[2]];
  if (maandIdx === undefined || dag < 1 || dag > 31) return 0;

  let jaar;
  if (m[3]) {
    jaar = Number(m[3]);
    if (jaar < 100) jaar += 2000;
  } else {
    const startJaar = nu.getUTCMonth() >= 6 ? nu.getUTCFullYear() : nu.getUTCFullYear() - 1;
    jaar = maandIdx >= 6 ? startJaar : startJaar + 1;
  }
  return Date.UTC(jaar, maandIdx, dag);
}

function haalPloegLetter(ploegNaam) {
  const m = String(ploegNaam || "").trim().match(/\s+([A-D])$/i);
  return m ? m[1].toUpperCase() : null;
}

function isGeldigeCompetitieKaart(c) {
  const cat = String(c?.category || "").trim().toLowerCase();
  const org = String(c?.organization || "").trim().toLowerCase();
  return cat === "eerste elftal" && (org === "kbvb" || org === "");
}

function vindDoelPloeg(clubPloegen, rawComplement) {
  const comp = String(rawComplement ?? "").trim().toUpperCase() || null;

  if (comp) {
    const exact = clubPloegen.find((p) => haalPloegLetter(p.naam) === comp);
    if (exact) return { ploeg: exact, reden: `exact-${comp}` };

    const metLetter = clubPloegen.filter((p) => haalPloegLetter(p.naam) !== null);
    if (metLetter.length > 0) {
      return { ploeg: null, reden: `skip-letter-${comp}-heeft-ander-team` };
    }

    if (clubPloegen.length === 1 && comp === "A") {
      return { ploeg: clubPloegen[0], reden: "fallback-enige-ploeg-voor-A" };
    }

    return { ploeg: null, reden: `skip-letter-${comp}-onzeker` };
  }

  const zonderLetter = clubPloegen.filter((p) => haalPloegLetter(p.naam) === null);
  if (zonderLetter.length === 1) {
    return { ploeg: zonderLetter[0], reden: "exact-enige-ploeg-zonder-letter" };
  }

  if (clubPloegen.length === 1) {
    const letter = haalPloegLetter(clubPloegen[0].naam);
    if (letter === "A") {
      return { ploeg: clubPloegen[0], reden: "fallback-enige-A-voor-null" };
    }
    return { ploeg: null, reden: `skip-null-enige-ploeg-is-${letter}` };
  }

  return { ploeg: null, reden: "skip-null-meerdere-ploegen" };
}

async function haalSupabaseTabelOp(tabel, selectCols = "*") {
  const pageSize = 1000;
  let offset = 0;
  const rijen = [];

  while (true) {
    const url = `${SUPABASE_URL}/rest/v1/${tabel}?select=${encodeURIComponent(selectCols)}&order=id.asc&limit=${pageSize}&offset=${offset}`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        apikey: API_KEY_FOR_READ,
        Authorization: `Bearer ${API_KEY_FOR_READ}`,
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

async function patchSupabaseRij(tabel, id, payload) {
  const url = `${SUPABASE_URL}/rest/v1/${tabel}?id=eq.${encodeURIComponent(id)}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      apikey: WRITE_KEY,
      Authorization: `Bearer ${WRITE_KEY}`,
      "content-type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(
      `Supabase PATCH ${tabel} (${id}) mislukt (HTTP ${res.status}): ${errText.slice(0, 250)}`
    );
  }
}

async function postSupabaseRij(tabel, payload) {
  const url = `${SUPABASE_URL}/rest/v1/${tabel}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      apikey: WRITE_KEY,
      Authorization: `Bearer ${WRITE_KEY}`,
      "content-type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(
      `Supabase POST ${tabel} mislukt (HTTP ${res.status}): ${errText.slice(0, 250)}`
    );
  }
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

      if (!Array.isArray(json.data?.clubCards)) {
        laatsteFout = `${endpoint} onverwachte structuur (geen clubCards array)`;
        continue;
      }

      return { cards: json.data.clubCards, error: null };
    } catch (err) {
      laatsteFout = `${endpoint} netwerkfout: ${err.message}`;
    }
  }

  return { cards: [], error: laatsteFout };
}

async function main() {
  console.log("=== RBFA KAARTEN SYNC (ALLE 13 REEKSEN / 201 PLOEGEN) ===");
  console.log(
    `Gevraagde modus: ${REQUESTED_MODE} | ALLOW_DECREASE: ${ALLOW_DECREASE} | INSERT_NEW_PLAYERS: ${INSERT_NEW_PLAYERS}`
  );

  if (REQUESTED_MODE === "write" && !WRITE_KEY) {
    console.log(
      "⚠️ SUPABASE_SECRET_KEY ontbreekt → valt automatisch terug op DRY-RUN (0 writes)."
    );
  }
  console.log(
    DO_WRITE
      ? "🟢 ACTIEVE MODUS: SCHRIJVEN"
      : "🔵 ACTIEVE MODUS: DRY-RUN (100% alleen lezen, 0 writes)"
  );

  if (!SUPABASE_URL || !API_KEY_FOR_READ) {
    throw new Error("SUPABASE_URL of API-sleutel ontbreekt in GitHub Secrets.");
  }

  const [clubs, ploegen, reeksen, spelers] = await Promise.all([
    haalSupabaseTabelOp("clubs", "id,naam,rbfa_club_id"),
    haalSupabaseTabelOp("ploegen", "id,club_id,reeks_id,naam,rbfa_team_id"),
    haalSupabaseTabelOp("reeksen", "id,naam"),
    haalSupabaseTabelOp(
      "spelers",
      "id,club_id,ploeg_id,voornaam,achternaam,slug,goals,geel,rood,laatste_gele_kaart,reeks_naam"
    ),
  ]);

  const reeksById = new Map(reeksen.map((r) => [r.id, r]));
  const clubById = new Map(clubs.map((c) => [c.id, c]));

  // Groepeer ploegen op unieke rbfa_club_id (zodat gedeelde stamnummers zoals
  // Antonia 1215, Duffel 9108, Mariaburg 1919 en Aartselaar 2403 maar 1× opgehaald worden)
  const ploegenByRbfaClubId = new Map();
  for (const p of ploegen) {
    const club = clubById.get(p.club_id);
    const rbfaClubId = String(club?.rbfa_club_id || "").trim();
    if (!rbfaClubId) continue;
    if (!ploegenByRbfaClubId.has(rbfaClubId)) {
      ploegenByRbfaClubId.set(rbfaClubId, []);
    }
    ploegenByRbfaClubId.get(rbfaClubId).push(p);
  }

  const bestaandeSlugs = new Set(
    spelers.map((s) => String(s.slug || "").trim().toLowerCase()).filter(Boolean)
  );

  const dbSpelersByPloeg = new Map();
  for (const s of spelers) {
    if (!s.ploeg_id) continue;
    const sleutel = maakNaamSleutel(`${s.voornaam || ""} ${s.achternaam || ""}`);
    if (!dbSpelersByPloeg.has(s.ploeg_id)) {
      dbSpelersByPloeg.set(s.ploeg_id, new Map());
    }
    const map = dbSpelersByPloeg.get(s.ploeg_id);
    if (!map.has(sleutel)) map.set(sleutel, []);
    map.get(sleutel).push(s);
  }

  const rbfaClubIds = [...ploegenByRbfaClubId.keys()];
  console.log({
    uniekeRbfaClubIds: rbfaClubIds.length,
    ploegen: ploegen.length,
    spelersInDb: spelers.length,
  });

  const apiFouten = [];
  const rbfaAgg = new Map();

  for (let i = 0; i < rbfaClubIds.length; i++) {
    const rbfaClubId = rbfaClubIds[i];
    const clubPloegen = ploegenByRbfaClubId.get(rbfaClubId) || [];

    const { cards, error } = await haalRbfaKaartenOp(rbfaClubId);
    if (error) {
      apiFouten.push({ rbfaClubId, ploegen: clubPloegen.map((p) => p.naam), error });
      await sleep(300);
      continue;
    }

    for (const c of cards) {
      if (!isGeldigeCompetitieKaart(c)) continue;

      const { ploeg } = vindDoelPloeg(clubPloegen, c.teamComplement);
      if (!ploeg) continue;

      const fn = String(c.firstname || "").trim();
      const ln = String(c.lastname || "").trim();
      const naamSleutel = maakNaamSleutel(`${fn} ${ln}`);
      if (!naamSleutel) continue;

      const key = `${ploeg.id}||${naamSleutel}`;
      if (!rbfaAgg.has(key)) {
        rbfaAgg.set(key, {
          ploegId: ploeg.id,
          ploegNaam: ploeg.naam,
          clubId: ploeg.club_id,
          reeksNaam: reeksById.get(ploeg.reeks_id)?.naam || "",
          naamSleutel,
          firstname: fn,
          lastname: ln,
          yellow: 0,
          yellowred: 0,
          red: 0,
          laatsteGeleMs: 0,
          laatsteGeleTekst: "",
        });
      }

      const acc = rbfaAgg.get(key);
      const ct = String(c.cardType || "").trim().toLowerCase();
      const ms = Number(c.dateCard || 0);

      if (ct === "yellow") {
        acc.yellow++;
        if (ms > acc.laatsteGeleMs) {
          acc.laatsteGeleMs = ms;
          acc.laatsteGeleTekst = formatteerKaartDatum(ms) || "";
        }
      } else if (ct === "yellowred") {
        acc.yellowred++;
      } else if (ct === "red") {
        acc.red++;
      }
    }

    if ((i + 1) % 30 === 0 || i === rbfaClubIds.length - 1) {
      console.log(`Voortgang: ${i + 1}/${rbfaClubIds.length} clubs opgehaald...`);
    }

    if (i < rbfaClubIds.length - 1) {
      await sleep(220);
    }
  }

  // Vergelijk met public.spelers
  const updates = []; // { id, label, payload }
  const inserts = []; // { label, payload }
  const overgeslagenLager = [];
  const dubbeleDbRijen = [];
  const nietInDb = [];
  const gewijzigdeVoorbeelden = [];

  for (const acc of rbfaAgg.values()) {
    const rbfaGeel = acc.yellow;
    const rbfaRood = acc.red + acc.yellowred;
    const rbfaLaatste = acc.laatsteGeleTekst || null;
    const ploegMap = dbSpelersByPloeg.get(acc.ploegId) || new Map();
    const hits = ploegMap.get(acc.naamSleutel) || [];

    if (hits.length > 1) {
      dubbeleDbRijen.push(
        `[${acc.ploegNaam}] ${acc.lastname} ${acc.firstname} (${hits.length} rijen in DB, overgeslagen)`
      );
      continue;
    }

    if (hits.length === 0) {
      nietInDb.push(
        `[${acc.ploegNaam}] ${acc.lastname} ${acc.firstname} (geel=${rbfaGeel}, rood=${rbfaRood}, laatste=${rbfaLaatste || "-"})`
      );
      if (INSERT_NEW_PLAYERS) {
        const basisSlug = normaliseerSlug(
          `${acc.lastname} ${acc.firstname} ${acc.ploegNaam}`
        );
        let uniekeSlug = basisSlug;
        let teller = 2;
        while (bestaandeSlugs.has(uniekeSlug)) {
          uniekeSlug = `${basisSlug}-${teller}`;
          teller++;
        }
        bestaandeSlugs.add(uniekeSlug);

        inserts.push({
          label: `[${acc.ploegNaam}] ${acc.lastname} ${acc.firstname}`,
          payload: {
            club_id: acc.clubId,
            ploeg_id: acc.ploegId,
            reeks_naam: acc.reeksNaam,
            voornaam: acc.lastname, // Zelfde volgorde als bestaande rijen in public.spelers
            achternaam: acc.firstname,
            slug: uniekeSlug,
            actief: true,
            goals: 0,
            geel: rbfaGeel,
            rood: rbfaRood,
            laatste_gele_kaart: rbfaLaatste,
          },
        });
      }
      continue;
    }

    const db = hits[0];
    const dbGeel = Number(db.geel || 0);
    const dbRood = Number(db.rood || 0);
    const dbLaatste = String(db.laatste_gele_kaart || "").trim();

    const payload = {};
    const changes = [];

    if (rbfaGeel > dbGeel || (ALLOW_DECREASE && rbfaGeel < dbGeel)) {
      payload.geel = rbfaGeel;
      changes.push(`geel ${dbGeel}→${rbfaGeel}`);
    } else if (rbfaGeel < dbGeel && !ALLOW_DECREASE) {
      overgeslagenLager.push(
        `[${acc.ploegNaam}] ${db.voornaam} ${db.achternaam}: geel DB=${dbGeel} vs RBFA=${rbfaGeel}`
      );
    }

    if (rbfaRood > dbRood || (ALLOW_DECREASE && rbfaRood < dbRood)) {
      payload.rood = rbfaRood;
      changes.push(`rood ${dbRood}→${rbfaRood}`);
    } else if (rbfaRood < dbRood && !ALLOW_DECREASE) {
      overgeslagenLager.push(
        `[${acc.ploegNaam}] ${db.voornaam} ${db.achternaam}: rood DB=${dbRood} vs RBFA=${rbfaRood}`
      );
    }

    if (rbfaLaatste) {
      if (!dbLaatste) {
        payload.laatste_gele_kaart = rbfaLaatste;
        changes.push(`laatste ""→${rbfaLaatste}`);
      } else if (dbLaatste.toLowerCase() !== rbfaLaatste.toLowerCase()) {
        const dbMs = parseSeizoenDatumMs(dbLaatste);
        const rbfaMs = parseSeizoenDatumMs(rbfaLaatste);
        if (ALLOW_DECREASE || rbfaMs >= dbMs) {
          payload.laatste_gele_kaart = rbfaLaatste;
          changes.push(`laatste ${dbLaatste}→${rbfaLaatste}`);
        } else {
          overgeslagenLager.push(
            `[${acc.ploegNaam}] ${db.voornaam} ${db.achternaam}: laatste DB=${dbLaatste} vs RBFA=${rbfaLaatste}`
          );
        }
      }
    }

    if (Object.keys(payload).length > 0) {
      updates.push({
        id: db.id,
        label: `[${acc.ploegNaam}] ${db.voornaam} ${db.achternaam}`,
        payload,
      });
      if (gewijzigdeVoorbeelden.length < 30 && changes.some((c) => !c.startsWith('laatste ""→'))) {
        gewijzigdeVoorbeelden.push(
          `[${acc.ploegNaam}] ${db.voornaam} ${db.achternaam}: ${changes.join(", ")}`
        );
      }
    }
  }

  console.log("\n=== SAMENVATTING ===");
  console.log({
    clubsMetFout: apiFouten.length,
    uniekeRbfaSpelersMetKaart: rbfaAgg.size,
    teUpdatenSpelers: updates.length,
    teToeTeVoegenSpelers: inserts.length,
    overgeslagenLager: overgeslagenLager.length,
    dubbeleDbRijen: dubbeleDbRijen.length,
    nietInDb: nietInDb.length,
  });

  if (apiFouten.length > 0) {
    console.log("\n--- API-fouten (max 15) ---");
    for (const f of apiFouten.slice(0, 15)) console.log(`❌ ${f.rbfaClubId}:`, f.error);
  }
  if (gewijzigdeVoorbeelden.length > 0) {
    console.log("\n--- Voorbeelden wijzigingen (excl. puur lege datum-aanvulling, max 30) ---");
    for (const v of gewijzigdeVoorbeelden) console.log(`🔄 ${v}`);
  }
  if (overgeslagenLager.length > 0) {
    console.log(`\n--- [OVERGESLAGEN lager] (ALLOW_DECREASE=false, max 30 van ${overgeslagenLager.length}) ---`);
    for (const o of overgeslagenLager.slice(0, 30)) console.log(`⏭️ ${o}`);
  }
  if (dubbeleDbRijen.length > 0) {
    console.log("\n--- Dubbele DB-rijen (veilig overgeslagen) ---");
    for (const d of dubbeleDbRijen) console.log(`⚠️ ${d}`);
  }
  if (nietInDb.length > 0) {
    console.log(
      `\n--- Spelers in RBFA die nog niet in DB staan (${INSERT_NEW_PLAYERS ? "worden toegevoegd" : "overgeslagen"}, max 25 van ${nietInDb.length}) ---`
    );
    for (const n of nietInDb.slice(0, 25)) console.log(`🆕 ${n}`);
  }

  if (!DO_WRITE) {
    console.log("\n✅ DRY-RUN KLAAR: 0 rijen gewijzigd in Supabase.");
    return;
  }

  if (apiFouten.length > 25) {
    throw new Error(
      `Afgebroken uit veiligheid: te veel API-fouten (${apiFouten.length}/${rbfaClubIds.length}).`
    );
  }

  console.log("\n=== SCHRIJVEN NAAR SUPABASE ===");
  let written = { updated: 0, inserted: 0, fouten: 0 };

  const BATCH = 15;
  for (let i = 0; i < updates.length; i += BATCH) {
    const chunk = updates.slice(i, i + BATCH);
    await Promise.all(
      chunk.map(async (u) => {
        try {
          await patchSupabaseRij("spelers", u.id, u.payload);
          written.updated++;
        } catch (err) {
          written.fouten++;
          console.error(`❌ PATCH ${u.label}:`, err.message);
        }
      })
    );
  }

  for (let i = 0; i < inserts.length; i += BATCH) {
    const chunk = inserts.slice(i, i + BATCH);
    await Promise.all(
      chunk.map(async (ins) => {
        try {
          await postSupabaseRij("spelers", ins.payload);
          written.inserted++;
        } catch (err) {
          written.fouten++;
          console.error(`❌ POST ${ins.label}:`, err.message);
        }
      })
    );
  }

  console.log("\n✅ KAARTEN-SYNC AFGEROND!", written);
  if (written.fouten > 0) process.exit(1);
}

main().catch((err) => {
  console.error("\n❌ FOUT IN KAARTEN-SYNC:", err.message);
  process.exit(1);
});