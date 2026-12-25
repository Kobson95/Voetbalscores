// src/scripts/rbfa-kaarten-sync.mjs
// Automatische RBFA-synchronisatie van gele, tweede gele en rode kaarten (+ laatste_gele_kaart)
// voor alle 165 clubs / 201 ploegen in de 13 Antwerpse provinciale reeksen.
//
// Regels:
// - Filtert strikt op category === 'Eerste Elftal' en organization === 'KBVB'.
// - Groepeert op unieke rbfa_club_id (161 verzoeken i.p.v. 165).
// - Voegt dubbele RBFA-spellingen met kapotte tekens ('¿' / '\ufffd') binnen dezelfde club samen
//   (bv. "Durakovi¿ Meris" 4G + "Durakovic Meris" 1G → 5G).
// - Strikt gescheiden per ploeg: kaarten worden ENKEL gezet op doelploeg(en) (A en/of B)
//   waar de speler op RBFA effectief een kaart pakte (ook als hij met goals al bij de andere ploeg staat).
// - Telt A- en B-kaarten van dezelfde speler binnen een club bij elkaar op en
//   toont dat gecombineerde totaal enkel bij de doelploeg(en) in de 13 reeksen waar hij een kaart pakte.
// - Telt yellowred als rood + 1 (geel = yellow, rood = red + yellowred).
// - Koppelt veilige naamvariaties (tweede voornaam / 1 typfout in familienaam / '¿'-tekens)
//   aan bestaande rijen i.p.v. dubbele spelers aan te maken.
// - Raakt 'goals', namen en slugs van bestaande spelers NOOIT aan.
// - Dubbele DB-rijen binnen dezelfde ploeg worden veilig overgeslagen.

const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
const READ_KEY = (
  process.env.SUPABASE_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  ""
).trim();
const WRITE_KEY = (process.env.SUPABASE_SECRET_KEY || "").trim();

const REQUESTED_MODE = (process.env.SYNC_MODE || "dry-run").trim().toLowerCase();
const ALLOW_DECREASE =
  (process.env.ALLOW_DECREASE || "true").trim().toLowerCase() === "true";
const INSERT_NEW_PLAYERS =
  (process.env.INSERT_NEW_PLAYERS || "true").trim().toLowerCase() === "true";
const RESET_MISSING_IN_RBFA =
  (process.env.RESET_MISSING_IN_RBFA || "false").trim().toLowerCase() === "true";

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

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let curr = new Array(n + 1);
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function normaliseerMaskWoorden(tekst) {
  return String(tekst || "")
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u00bf\ufffd]/g, "_")
    .replace(/[^a-z0-9_]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function isWildcardWoordMatch(a, b) {
  if (!a.includes("_") && !b.includes("_")) return false;
  if (a.length < 4 || b.length < 4) return false;
  const zonderA = a.replace(/_/g, "");
  const zonderB = b.replace(/_/g, "");
  if (zonderA.length < 3 || zonderB.length < 3) return false;

  // Zelfde lengte, elk niet-'_' teken komt overeen (bv. deved_i_ ↔ devedzic, durakovi_ ↔ durakovic)
  if (a.length === b.length) {
    let gelijk = true;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== "_" && b[i] !== "_" && a[i] !== b[i]) {
        gelijk = false;
        break;
      }
    }
    if (gelijk) return true;
  }

  // '_' als overtollig teken tussen letters (bv. octa_vio ↔ octavio, ma_rio ↔ mario)
  if (zonderA === zonderB) return true;

  return false;
}

function isMaskNaamMatch(naamA, naamB) {
  const mA = normaliseerMaskWoorden(naamA);
  const mB = normaliseerMaskWoorden(naamB);
  if (mA.length < 2 || mB.length < 2) return false;

  const usedB = new Set();
  const restA = [];
  for (const w of mA) {
    const idx = mB.findIndex((rw, i) => !usedB.has(i) && rw === w);
    if (idx !== -1) usedB.add(idx);
    else restA.push(w);
  }
  const restB = mB.filter((_, i) => !usedB.has(i));
  return (
    usedB.size >= 1 &&
    restA.length === 1 &&
    restB.length === 1 &&
    isWildcardWoordMatch(restA[0], restB[0])
  );
}

function isZekerNaamVariatie(dbNaamTekst, rbfaNaamTekst) {
  const dbW = normaliseerWoorden(dbNaamTekst);
  const rbfaW = normaliseerWoorden(rbfaNaamTekst);
  if (dbW.length < 2 || rbfaW.length < 2) return false;

  // Regel 1: alle woorden van de kortste naam zitten in de langste naam
  // (bv. "Morel Lucas" ⊂ "Morel Altamiarano Lucas Adrian")
  const [kort, lang] = dbW.length <= rbfaW.length ? [dbW, rbfaW] : [rbfaW, dbW];
  const langSet = new Set(lang);
  if (kort.every((w) => langSet.has(w))) {
    return true;
  }

  // Regel 2: exact 1 typfoutje in een lang woord (≥6 tekens, zelfde beginletter)
  // terwijl minstens 1 ander woord exact overeenkomt (bv. "Hofman" ↔ "Hofmans")
  const rbfaSet = new Set(rbfaW);
  const dbSet = new Set(dbW);
  const exactOvereen = dbW.filter((w) => rbfaSet.has(w));
  if (exactOvereen.length >= 1) {
    const dbRest = dbW.filter((w) => !rbfaSet.has(w));
    const rbfaRest = rbfaW.filter((w) => !dbSet.has(w));
    if (dbRest.length === 1 && rbfaRest.length === 1) {
      const a = dbRest[0];
      const b = rbfaRest[0];
      if (
        a[0] === b[0] &&
        Math.min(a.length, b.length) >= 6 &&
        levenshtein(a, b) === 1
      ) {
        return true;
      }
    }
  }

  // Regel 3: kapotte tekenset in RBFA ('¿' / '\ufffd') zoals "Deved¿i¿" ↔ "Devedzic"
  if (isMaskNaamMatch(dbNaamTekst, rbfaNaamTekst)) {
    return true;
  }

  return false;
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

function formatteerPerCompSplit(perComp) {
  return [...perComp.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([comp, st]) => `${comp}: ${st.yellow}G/${st.red + st.yellowred}R`)
    .join(" + ");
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
  console.log("=== RBFA KAARTEN SYNC (STRIKT GESCHEIDEN PER PLOEG — 13 REEKSEN / 201 PLOEGEN) ===");
  console.log(
    `Gevraagde modus: ${REQUESTED_MODE} | ALLOW_DECREASE: ${ALLOW_DECREASE} | INSERT_NEW_PLAYERS: ${INSERT_NEW_PLAYERS} | RESET_MISSING_IN_RBFA: ${RESET_MISSING_IN_RBFA}`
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
  const ploegById = new Map(ploegen.map((p) => [p.id, p]));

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

  const dbSpelersByPloeg = new Map(); // ploegId -> Map<naamSleutel, speler[]>
  const dbLijstByPloeg = new Map(); // ploegId -> speler[]
  const dbMetKaartCountByRbfaClub = new Map(); // rbfaClubId -> number

  for (const s of spelers) {
    if (!s.ploeg_id) continue;
    const sleutel = maakNaamSleutel(`${s.voornaam || ""} ${s.achternaam || ""}`);

    if (!dbSpelersByPloeg.has(s.ploeg_id)) {
      dbSpelersByPloeg.set(s.ploeg_id, new Map());
    }
    const pMap = dbSpelersByPloeg.get(s.ploeg_id);
    if (!pMap.has(sleutel)) pMap.set(sleutel, []);
    pMap.get(sleutel).push(s);

    if (!dbLijstByPloeg.has(s.ploeg_id)) dbLijstByPloeg.set(s.ploeg_id, []);
    dbLijstByPloeg.get(s.ploeg_id).push(s);

    const p = ploegById.get(s.ploeg_id);
    const club = clubById.get(p?.club_id);
    const rbfaClubId = String(club?.rbfa_club_id || "").trim();
    if (rbfaClubId && (Number(s.geel || 0) > 0 || Number(s.rood || 0) > 0)) {
      dbMetKaartCountByRbfaClub.set(
        rbfaClubId,
        (dbMetKaartCountByRbfaClub.get(rbfaClubId) || 0) + 1
      );
    }
  }

  const rbfaClubIds = [...ploegenByRbfaClubId.keys()];
  console.log({
    uniekeRbfaClubIds: rbfaClubIds.length,
    ploegen: ploegen.length,
    spelersInDb: spelers.length,
  });

  const apiFouten = [];
  const clubErrorSet = new Set();
  const verdachtLegeClubs = [];
  const verdachtLeegSet = new Set();

  // Aggregeer per club + speler (A en B samen voor het totaal, maar doelPloegIds blijft strikt per ploeg!)
  // key: `${rbfaClubId}||${naamSleutel}`
  const clubAgg = new Map();

  for (let i = 0; i < rbfaClubIds.length; i++) {
    const rbfaClubId = rbfaClubIds[i];
    const clubPloegen = ploegenByRbfaClubId.get(rbfaClubId) || [];

    const { cards, error } = await haalRbfaKaartenOp(rbfaClubId);
    if (error) {
      apiFouten.push({ rbfaClubId, ploegen: clubPloegen.map((p) => p.naam), error });
      clubErrorSet.add(rbfaClubId);
      await sleep(300);
      continue;
    }

    const dbKaartAantal = dbMetKaartCountByRbfaClub.get(rbfaClubId) || 0;
    if (cards.length === 0 && dbKaartAantal >= 3) {
      verdachtLegeClubs.push(
        `${rbfaClubId} (${clubPloegen.map((p) => p.naam).join(", ")}) — 0 RBFA-kaarten vs ${dbKaartAantal} DB-spelers met kaart`
      );
      verdachtLeegSet.add(rbfaClubId);
      await sleep(220);
      continue;
    }

    for (const c of cards) {
      if (!isGeldigeCompetitieKaart(c)) continue;

      const ct = String(c.cardType || "").trim().toLowerCase();
      if (ct !== "yellow" && ct !== "yellowred" && ct !== "red") continue;

      const fn = String(c.firstname || "").trim();
      const ln = String(c.lastname || "").trim();
      const naamSleutel = maakNaamSleutel(`${fn} ${ln}`);
      if (!naamSleutel) continue;

      const key = `${rbfaClubId}||${naamSleutel}`;
      if (!clubAgg.has(key)) {
        clubAgg.set(key, {
          rbfaClubId,
          naamSleutel,
          firstname: fn,
          lastname: ln,
          yellow: 0,
          yellowred: 0,
          red: 0,
          laatsteGeleMs: 0,
          laatsteGeleTekst: "",
          doelPloegIds: new Set(),
          teamComplementen: new Set(),
          perComp: new Map(), // compLabel -> { yellow, yellowred, red }
        });
      }

      const acc = clubAgg.get(key);
      const compLabel = String(c.teamComplement ?? "").trim().toUpperCase() || "ENIG";
      acc.teamComplementen.add(compLabel);
      if (!acc.perComp.has(compLabel)) {
        acc.perComp.set(compLabel, { yellow: 0, yellowred: 0, red: 0 });
      }
      const compStats = acc.perComp.get(compLabel);

      const { ploeg } = vindDoelPloeg(clubPloegen, c.teamComplement);
      if (ploeg) {
        acc.doelPloegIds.add(ploeg.id);
      }

      const ms = Number(c.dateCard || 0);

      if (ct === "yellow") {
        acc.yellow++;
        compStats.yellow++;
        if (ms > acc.laatsteGeleMs) {
          acc.laatsteGeleMs = ms;
          acc.laatsteGeleTekst = formatteerKaartDatum(ms) || "";
        }
      } else if (ct === "yellowred") {
        acc.yellowred++;
        compStats.yellowred++;
      } else if (ct === "red") {
        acc.red++;
        compStats.red++;
      }
    }

    if ((i + 1) % 30 === 0 || i === rbfaClubIds.length - 1) {
      console.log(`Voortgang: ${i + 1}/${rbfaClubIds.length} clubs opgehaald...`);
    }

    if (i < rbfaClubIds.length - 1) {
      await sleep(220);
    }
  }

  // Voeg dubbele RBFA-entries binnen dezelfde club samen als één spelling '¿' / '\ufffd' bevat
  // (bv. "Durakovi¿ Meris" 4× geel + "Durakovic Meris" 1× geel → 5× geel)
  const entriesByClub = new Map();
  for (const [key, acc] of clubAgg.entries()) {
    if (!entriesByClub.has(acc.rbfaClubId)) entriesByClub.set(acc.rbfaClubId, []);
    entriesByClub.get(acc.rbfaClubId).push([key, acc]);
  }
  const heeftKapotTeken = (acc) =>
    /[\u00bf\ufffd]/.test(`${acc.lastname} ${acc.firstname}`);

  for (const lijst of entriesByClub.values()) {
    const kapot = lijst.filter(([, acc]) => heeftKapotTeken(acc));
    const schoon = lijst.filter(([, acc]) => !heeftKapotTeken(acc));
    for (const [badKey, badAcc] of kapot) {
      if (!clubAgg.has(badKey)) continue;
      const matches = schoon.filter(([cleanKey, cleanAcc]) => {
        if (!clubAgg.has(cleanKey)) return false;
        return isMaskNaamMatch(
          `${cleanAcc.lastname} ${cleanAcc.firstname}`,
          `${badAcc.lastname} ${badAcc.firstname}`
        );
      });
      if (matches.length === 1) {
        const [, cleanAcc] = matches[0];
        cleanAcc.yellow += badAcc.yellow;
        cleanAcc.yellowred += badAcc.yellowred;
        cleanAcc.red += badAcc.red;
        if (badAcc.laatsteGeleMs > cleanAcc.laatsteGeleMs) {
          cleanAcc.laatsteGeleMs = badAcc.laatsteGeleMs;
          cleanAcc.laatsteGeleTekst = badAcc.laatsteGeleTekst;
        }
        for (const pid of badAcc.doelPloegIds) cleanAcc.doelPloegIds.add(pid);
        for (const comp of badAcc.teamComplementen) cleanAcc.teamComplementen.add(comp);
        for (const [comp, st] of badAcc.perComp.entries()) {
          if (!cleanAcc.perComp.has(comp)) {
            cleanAcc.perComp.set(comp, { yellow: 0, yellowred: 0, red: 0 });
          }
          const target = cleanAcc.perComp.get(comp);
          target.yellow += st.yellow;
          target.yellowred += st.yellowred;
          target.red += st.red;
        }
        clubAgg.delete(badKey);
        console.log(
          `🔗 RBFA ¿-merge: "${badAcc.lastname} ${badAcc.firstname}" (${badAcc.yellow}G/${badAcc.red + badAcc.yellowred}R) → "${cleanAcc.lastname} ${cleanAcc.firstname}" (totaal ${cleanAcc.yellow}G/${cleanAcc.red + cleanAcc.yellowred}R)`
        );
      }
    }
  }

  // Registreer exacte DB-matches ENKEL binnen doelPloegIds (strikt gescheiden per ploeg!).
  // Een bestaande DB-rij bij de andere ploeg (bv. via goals) wordt hier dus bewust NIET meer toegevoegd.
  const exactMatchedDbIds = new Set();
  for (const acc of clubAgg.values()) {
    for (const ploegId of acc.doelPloegIds) {
      const exactInPloeg = dbSpelersByPloeg.get(ploegId)?.get(acc.naamSleutel) || [];
      for (const h of exactInPloeg) {
        exactMatchedDbIds.add(h.id);
      }
    }
  }

  const updates = [];
  const inserts = [];
  const overgeslagenLager = [];
  const dubbeleDbRijen = [];
  const nieuwToeTeVoegen = [];
  const naamVariaties = [];
  const abOpgeteld = [];
  let abOpgeteldBeideInReeksen = 0;
  let abOpgeteld1PloegInReeksen = 0;
  const gewijzigdeVoorbeelden = [];
  const gematchteDbIds = new Set();

  for (const acc of clubAgg.values()) {
    if (acc.doelPloegIds.size === 0) {
      // Speler pakte enkel kaarten bij een A-/ander elftal dat niet in onze 13 reeksen zit.
      continue;
    }

    const rbfaGeel = acc.yellow;
    const rbfaRood = acc.red + acc.yellowred;
    const rbfaLaatste = acc.laatsteGeleTekst || null;
    const doelPloegen = [...acc.doelPloegIds]
      .map((id) => ploegById.get(id))
      .filter(Boolean);

    if (acc.teamComplementen.size > 1) {
      const splitTekst = formatteerPerCompSplit(acc.perComp);
      if (doelPloegen.length > 1) abOpgeteldBeideInReeksen++;
      else abOpgeteld1PloegInReeksen++;

      abOpgeteld.push(
        `[${splitTekst}] ${acc.lastname} ${acc.firstname} (${doelPloegen.map((p) => p.naam).join(" & ")}) → totaal ${rbfaGeel}G/${rbfaRood}R, laatste=${rbfaLaatste || "-"}${doelPloegen.length === 1 ? " [1 doelploeg in 13 reeksen]" : ""}`
      );
    }

    for (const ploeg of doelPloegen) {
      const ploegMap = dbSpelersByPloeg.get(ploeg.id) || new Map();
      let hits = ploegMap.get(acc.naamSleutel) || [];

      // Veilige naamvariatie-check binnen dezelfde ploeg (bv. Morel / Hofman(s) / Deved¿i¿)
      if (hits.length === 0) {
        const kandidaten = (dbLijstByPloeg.get(ploeg.id) || []).filter(
          (s) =>
            !exactMatchedDbIds.has(s.id) &&
            !gematchteDbIds.has(s.id) &&
            isZekerNaamVariatie(
              `${s.voornaam || ""} ${s.achternaam || ""}`,
              `${acc.lastname} ${acc.firstname}`
            )
        );
        if (kandidaten.length === 1) {
          hits = [kandidaten[0]];
          naamVariaties.push(
            `[${ploeg.naam}] DB "${kandidaten[0].voornaam} ${kandidaten[0].achternaam}" ↔ RBFA "${acc.lastname} ${acc.firstname}"`
          );
        }
      }

      if (hits.length > 1) {
        for (const h of hits) gematchteDbIds.add(h.id);
        dubbeleDbRijen.push(
          `[${ploeg.naam}] ${acc.lastname} ${acc.firstname} (${hits.length} rijen in DB, overgeslagen)`
        );
        continue;
      }

      if (hits.length === 0) {
        nieuwToeTeVoegen.push(
          `[${ploeg.naam}] ${acc.lastname} ${acc.firstname} (geel=${rbfaGeel}, rood=${rbfaRood}, laatste=${rbfaLaatste || "-"})`
        );
        if (INSERT_NEW_PLAYERS) {
          const reeksNaam = reeksById.get(ploeg.reeks_id)?.naam || "";
          const basisSlug = normaliseerSlug(
            `${acc.lastname} ${acc.firstname} ${ploeg.naam}`
          );
          let uniekeSlug = basisSlug;
          let teller = 2;
          while (bestaandeSlugs.has(uniekeSlug)) {
            uniekeSlug = `${basisSlug}-${teller}`;
            teller++;
          }
          bestaandeSlugs.add(uniekeSlug);

          inserts.push({
            label: `[${ploeg.naam}] ${acc.lastname} ${acc.firstname}`,
            payload: {
              club_id: ploeg.club_id,
              ploeg_id: ploeg.id,
              reeks_naam: reeksNaam,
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
      gematchteDbIds.add(db.id);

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
          `[${ploeg.naam}] ${db.voornaam} ${db.achternaam}: geel DB=${dbGeel} vs RBFA=${rbfaGeel}`
        );
      }

      if (rbfaRood > dbRood || (ALLOW_DECREASE && rbfaRood < dbRood)) {
        payload.rood = rbfaRood;
        changes.push(`rood ${dbRood}→${rbfaRood}`);
      } else if (rbfaRood < dbRood && !ALLOW_DECREASE) {
        overgeslagenLager.push(
          `[${ploeg.naam}] ${db.voornaam} ${db.achternaam}: rood DB=${dbRood} vs RBFA=${rbfaRood}`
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
              `[${ploeg.naam}] ${db.voornaam} ${db.achternaam}: laatste DB=${dbLaatste} vs RBFA=${rbfaLaatste}`
            );
          }
        }
      } else if (dbLaatste && ALLOW_DECREASE && rbfaGeel === 0) {
        payload.laatste_gele_kaart = null;
        changes.push(`laatste ${dbLaatste}→leeg`);
      }

      if (Object.keys(payload).length > 0) {
        updates.push({
          id: db.id,
          label: `[${ploeg.naam}] ${db.voornaam} ${db.achternaam}`,
          payload,
        });
        if (
          gewijzigdeVoorbeelden.length < 35 &&
          changes.some((c) => !c.startsWith('laatste ""→'))
        ) {
          gewijzigdeVoorbeelden.push(
            `[${ploeg.naam}] ${db.voornaam} ${db.achternaam}: ${changes.join(", ")}`
          );
        }
      }
    }
  }

  // Check DB-spelers met kaarten in Supabase maar 0 kaarten in RBFA voor die specifieke ploeg
  const dbMetKaartZonderRbfa = [];
  for (const s of spelers) {
    const dbGeel = Number(s.geel || 0);
    const dbRood = Number(s.rood || 0);
    if (dbGeel === 0 && dbRood === 0) continue;
    if (gematchteDbIds.has(s.id) || exactMatchedDbIds.has(s.id)) continue;

    const p = ploegById.get(s.ploeg_id);
    const club = clubById.get(p?.club_id);
    const rbfaClubId = String(club?.rbfa_club_id || "").trim();
    if (!rbfaClubId || clubErrorSet.has(rbfaClubId) || verdachtLeegSet.has(rbfaClubId)) {
      continue;
    }

    const sleutel = maakNaamSleutel(`${s.voornaam || ""} ${s.achternaam || ""}`);
    let otherAcc = clubAgg.get(`${rbfaClubId}||${sleutel}`);
    if (!otherAcc) {
      const clubEntries = entriesByClub.get(rbfaClubId) || [];
      const varMatches = clubEntries.filter(
        ([k, a]) =>
          clubAgg.has(k) &&
          a.doelPloegIds.size > 0 &&
          !a.doelPloegIds.has(s.ploeg_id) &&
          isZekerNaamVariatie(
            `${s.voornaam || ""} ${s.achternaam || ""}`,
            `${a.lastname} ${a.firstname}`
          )
      );
      if (varMatches.length === 1) otherAcc = varMatches[0][1];
    }

    let lekInfo = "";
    if (otherAcc && otherAcc.doelPloegIds.size > 0 && !otherAcc.doelPloegIds.has(s.ploeg_id)) {
      const anderePloegen = [...otherAcc.doelPloegIds]
        .map((id) => ploegById.get(id)?.naam)
        .filter(Boolean)
        .join(" & ");
      lekInfo = `  ↳ [exactInClub-lek! RBFA-kaart enkel bij ${anderePloegen}: ${formatteerPerCompSplit(otherAcc.perComp)}]`;
    }

    const label = `[${p?.naam || "?"}] ${s.voornaam} ${s.achternaam}`;
    dbMetKaartZonderRbfa.push(
      `${label}: DB goals=${Number(s.goals || 0)}, geel=${dbGeel}, rood=${dbRood}, laatste=${s.laatste_gele_kaart || "-"}${lekInfo}`
    );

    if (RESET_MISSING_IN_RBFA) {
      updates.push({
        id: s.id,
        label,
        payload: { geel: 0, rood: 0, laatste_gele_kaart: null },
      });
    }
  }

  console.log("\n=== SAMENVATTING ===");
  console.log({
    clubsMetFout: apiFouten.length,
    verdachtLegeClubs: verdachtLegeClubs.length,
    abOpgeteldeSpelers: abOpgeteld.length,
    abOpgeteldBeideInReeksen,
    abOpgeteld1PloegInReeksen,
    naamVariatiesGekoppeld: naamVariaties.length,
    teUpdatenSpelers: updates.length,
    teToeTeVoegenSpelers: inserts.length,
    overgeslagenLager: overgeslagenLager.length,
    dubbeleDbRijen: dubbeleDbRijen.length,
    dbMetKaartZonderRbfa: dbMetKaartZonderRbfa.length,
  });

  if (apiFouten.length > 0) {
    console.log("\n--- API-fouten (max 15) ---");
    for (const f of apiFouten.slice(0, 15)) console.log(`❌ ${f.rbfaClubId}:`, f.error);
  }
  if (verdachtLegeClubs.length > 0) {
    console.log("\n--- Verdacht lege RBFA-responsen (overgeslagen) ---");
    for (const v of verdachtLegeClubs) console.log(`⚠️ ${v}`);
  }
  if (naamVariaties.length > 0) {
    console.log("\n--- Naamvariaties veilig gekoppeld aan bestaande DB-rij ---");
    for (const nv of naamVariaties) console.log(`🔀 ${nv}`);
  }
  if (abOpgeteld.length > 0) {
    console.log(`\n--- Alle A+B opgetelde spelers (${abOpgeteld.length}) ---`);
    for (const ab of abOpgeteld) console.log(`➕ ${ab}`);
  }
  if (gewijzigdeVoorbeelden.length > 0) {
    console.log("\n--- Voorbeelden wijzigingen (max 35) ---");
    for (const v of gewijzigdeVoorbeelden) console.log(`🔄 ${v}`);
  }
  if (nieuwToeTeVoegen.length > 0) {
    console.log(
      `\n--- Nieuwe spelers (${INSERT_NEW_PLAYERS ? "worden toegevoegd" : "overgeslagen"}, max 30 van ${nieuwToeTeVoegen.length}) ---`
    );
    for (const n of nieuwToeTeVoegen.slice(0, 30)) console.log(`🆕 ${n}`);
  }
  if (dubbeleDbRijen.length > 0) {
    console.log("\n--- Dubbele DB-rijen (veilig overgeslagen) ---");
    for (const d of dubbeleDbRijen) console.log(`⚠️ ${d}`);
  }
  if (dbMetKaartZonderRbfa.length > 0) {
    console.log(
      `\n--- DB-spelers met kaart maar 0 in RBFA voor die ploeg (${RESET_MISSING_IN_RBFA ? "op 0 gezet" : "nog ongemoeid"}, ${dbMetKaartZonderRbfa.length}) ---`
    );
    for (const d of dbMetKaartZonderRbfa) console.log(`❓ ${d}`);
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
  const written = { updated: 0, inserted: 0, fouten: 0 };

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