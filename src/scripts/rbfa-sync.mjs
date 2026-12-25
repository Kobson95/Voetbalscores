// src/scripts/rbfa-sync.mjs
// Snelle automatische RBFA-uitslagensync voor alle gekoppelde reeksen in Supabase.
// - Leest de 13 reeks-ID's rechtstreeks uit public.reeksen (rbfa_series_id).
// - Haalt standaard de periode [vandaag - 21 dagen, vandaag + 7 dagen] op (~10 seconden).
// - Vult enkel ontbrekende uitslagen en status 'afgelopen' in.
// - Wist NOOIT een bestaande score met leeg/null.
// - Overschrijft bestaande afwijkende scores enkel als OVERWRITE_EXISTING=true.

const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
const READ_KEY = (
  process.env.SUPABASE_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  ""
).trim();
const WRITE_KEY = (process.env.SUPABASE_SECRET_KEY || "").trim();

const REQUESTED_MODE = (process.env.SYNC_MODE || "write").trim().toLowerCase();
const OVERWRITE_EXISTING =
  (process.env.OVERWRITE_EXISTING || "false").trim().toLowerCase() === "true";

const parsedBack = Number.parseInt(process.env.DAYS_BACK || "21", 10);
const parsedAhead = Number.parseInt(process.env.DAYS_AHEAD || "7", 10);
const DAYS_BACK = Number.isFinite(parsedBack) && parsedBack >= 0 ? parsedBack : 21;
const DAYS_AHEAD =
  Number.isFinite(parsedAhead) && parsedAhead >= 0 ? parsedAhead : 7;

const DO_WRITE = REQUESTED_MODE === "write" && Boolean(WRITE_KEY);
const API_KEY_FOR_READ = WRITE_KEY || READ_KEY;

const PERSISTED_HASH =
  "bf4ec6f8c53154da0406f98cd9d3562bfb856eee3db4345b589bf2c2a8ca9da9";

const GRAPHQL_ENDPOINTS = [
  "https://www.voetbalvlaanderen.be/graphql",
  "https://datalake-prod2018.rbfa.be/graphql",
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseGoal(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function formatDatum(val) {
  const s = String(val ?? "").trim();
  const iso = s.match(/(\d{4})[-/](\d{2})[-/](\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : "";
}

function formatRbfaDatum(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}/${m}/${d}`;
}

function maakDatumBlokken(daysBack, daysAhead, maxDagen = 30) {
  const nu = new Date();
  const start = new Date(
    Date.UTC(nu.getUTCFullYear(), nu.getUTCMonth(), nu.getUTCDate())
  );
  start.setUTCDate(start.getUTCDate() - daysBack);

  const eind = new Date(
    Date.UTC(nu.getUTCFullYear(), nu.getUTCMonth(), nu.getUTCDate())
  );
  eind.setUTCDate(eind.getUTCDate() + daysAhead);

  const blokken = [];
  const cursor = new Date(start.getTime());
  while (cursor <= eind) {
    const blokEind = new Date(cursor.getTime());
    blokEind.setUTCDate(blokEind.getUTCDate() + maxDagen - 1);
    if (blokEind > eind) blokEind.setTime(eind.getTime());
    blokken.push({
      start: formatRbfaDatum(cursor),
      end: formatRbfaDatum(blokEind),
    });
    cursor.setTime(blokEind.getTime());
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return blokken;
}

async function haalRbfaKalenderOp(seriesId, startDate, endDate) {
  const body = JSON.stringify({
    operationName: "GetSeriesCalendar",
    variables: { seriesId, startDate, endDate, language: "nl" },
    extensions: { persistedQuery: { version: 1, sha256Hash: PERSISTED_HASH } },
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
          referer: `https://www.voetbalvlaanderen.be/competitie/${seriesId}/kalender`,
          "user-agent":
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        },
        body,
      });

      const text = await res.text();
      if (!res.ok) {
        laatsteFout = `${endpoint} HTTP ${res.status}: ${text.slice(0, 150)}`;
        continue;
      }

      const json = JSON.parse(text);
      if (Array.isArray(json.errors) && json.errors.length > 0) {
        laatsteFout = `${endpoint} GraphQL: ${JSON.stringify(json.errors).slice(0, 200)}`;
        continue;
      }

      const rawList = json?.data?.seriesCalendar;
      if (Array.isArray(rawList)) return { matches: rawList, error: null };
      if (rawList && Array.isArray(rawList.matches)) {
        return { matches: rawList.matches, error: null };
      }

      const gevonden = [];
      const seen = new WeakSet();
      function walk(node) {
        if (!node || typeof node !== "object" || seen.has(node)) return;
        seen.add(node);
        if (Array.isArray(node)) {
          node.forEach(walk);
          return;
        }
        if (node.homeTeam?.name && node.awayTeam?.name && node.id) {
          gevonden.push(node);
          return;
        }
        Object.values(node).forEach(walk);
      }
      walk(json?.data);
      return { matches: gevonden, error: null };
    } catch (err) {
      laatsteFout = `${endpoint} netwerkfout: ${err.message}`;
    }
  }

  return { matches: [], error: laatsteFout };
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

async function main() {
  const blokken = maakDatumBlokken(DAYS_BACK, DAYS_AHEAD, 30);
  console.log("=== AUTOMATISCHE RBFA UITSLAGENSYNC ===");
  console.log(
    `Periode: ${blokken[0].start} t/m ${blokken[blokken.length - 1].end} (${blokken.length} blok(ken))`
  );
  console.log(
    `Modus: ${DO_WRITE ? "SCHRIJVEN" : "DRY-RUN (0 writes)"} | Overschrijven: ${OVERWRITE_EXISTING}`
  );

  if (!SUPABASE_URL || !API_KEY_FOR_READ) {
    throw new Error("SUPABASE_URL of SUPABASE_KEY ontbreekt in GitHub Secrets.");
  }
  if (REQUESTED_MODE === "write" && !WRITE_KEY) {
    console.log(
      "⚠️ SUPABASE_SECRET_KEY ontbreekt → draait automatisch als DRY-RUN (0 writes)."
    );
  }

  const [reeksen, ploegen, wedstrijden] = await Promise.all([
    haalSupabaseTabelOp("reeksen", "id,naam,rbfa_series_id"),
    haalSupabaseTabelOp("ploegen", "id,reeks_id,naam,rbfa_team_id"),
    haalSupabaseTabelOp(
      "wedstrijden",
      "id,reeks_id,datum,thuis_ploeg_id,uit_ploeg_id,thuis_score,uit_score,status,rbfa_match_id"
    ),
  ]);

  const gekoppeldeReeksen = reeksen.filter((r) => Boolean(r.rbfa_series_id));
  if (gekoppeldeReeksen.length === 0) {
    throw new Error("Geen reeksen met rbfa_series_id gevonden in Supabase.");
  }

  const ploegById = new Map(ploegen.map((p) => [p.id, p]));
  const ploegByRbfaTeamId = new Map(
    ploegen
      .filter((p) => p.rbfa_team_id)
      .map((p) => [String(p.rbfa_team_id), p])
  );
  const matchByRbfaId = new Map(
    wedstrijden
      .filter((w) => w.rbfa_match_id)
      .map((w) => [String(w.rbfa_match_id), w])
  );

  const stats = {
    reeksenGezien: 0,
    matchesGezien: 0,
    gelijk: 0,
    nieuwScore: 0,
    geupdateScore: 0,
    statusUpdate: 0,
    beschermd: 0,
    overgeslagen: 0,
    nogTeSpelen: 0,
    nietGevonden: 0,
  };

  const matchUpdates = new Map();
  const logRegels = [];

  for (const reeks of gekoppeldeReeksen) {
    stats.reeksenGezien += 1;
    const gezieneMatchIds = new Set();
    const reeksMatches = [];

    for (const blok of blokken) {
      const res = await haalRbfaKalenderOp(
        reeks.rbfa_series_id,
        blok.start,
        blok.end
      );
      if (res.error) {
        console.warn(
          `⚠️ ${reeks.naam} (${blok.start}–${blok.end}): ${res.error}`
        );
      } else {
        for (const m of res.matches) {
          const mid = String(m.id ?? "").trim();
          if (!mid || gezieneMatchIds.has(mid)) continue;
          gezieneMatchIds.add(mid);
          reeksMatches.push(m);
        }
      }
      await sleep(200);
    }

    const reeksWedstrijden = wedstrijden.filter((w) => w.reeks_id === reeks.id);

    for (const m of reeksMatches) {
      stats.matchesGezien += 1;
      const rbfaMatchId = String(m.id).trim();
      let dbMatch = matchByRbfaId.get(rbfaMatchId) ?? null;

      if (!dbMatch) {
        const homePloeg = ploegByRbfaTeamId.get(String(m.homeTeam?.id ?? ""));
        const awayPloeg = ploegByRbfaTeamId.get(String(m.awayTeam?.id ?? ""));
        if (homePloeg && awayPloeg) {
          dbMatch =
            reeksWedstrijden.find(
              (w) =>
                w.thuis_ploeg_id === homePloeg.id &&
                w.uit_ploeg_id === awayPloeg.id
            ) ?? null;
        }
      }

      if (!dbMatch) {
        stats.nietGevonden += 1;
        logRegels.push(
          `❓ Niet in DB: ${reeks.naam} — ${m.homeTeam?.name} vs ${m.awayTeam?.name} (${formatDatum(m.startTime)}, id: ${rbfaMatchId})`
        );
        continue;
      }

      const thuisNaam =
        ploegById.get(dbMatch.thuis_ploeg_id)?.naam ?? m.homeTeam?.name ?? "?";
      const uitNaam =
        ploegById.get(dbMatch.uit_ploeg_id)?.naam ?? m.awayTeam?.name ?? "?";

      const payload = {};
      if (!dbMatch.rbfa_match_id) {
        payload.rbfa_match_id = rbfaMatchId;
      }

      const rGt = parseGoal(m.outcome?.homeTeamGoals);
      const rGu = parseGoal(m.outcome?.awayTeamGoals);
      const dGt = parseGoal(dbMatch.thuis_score);
      const dGu = parseGoal(dbMatch.uit_score);

      const heeftRbfaScore = rGt !== null && rGu !== null;
      const heeftDbScore = dGt !== null && dGu !== null;
      const isForfait =
        dbMatch.status === "forfait_thuis" || dbMatch.status === "forfait_uit";
      const rbfaIsAfgelopen = m.outcome?.status === "finished";

      if (!heeftRbfaScore && !heeftDbScore) {
        stats.nogTeSpelen += 1;
      } else if (heeftRbfaScore && heeftDbScore && rGt === dGt && rGu === dGu) {
        stats.gelijk += 1;
        if (rbfaIsAfgelopen && !isForfait && dbMatch.status !== "afgelopen") {
          payload.status = "afgelopen";
          stats.statusUpdate += 1;
        }
      } else if (!heeftDbScore && heeftRbfaScore) {
        stats.nieuwScore += 1;
        payload.thuis_score = rGt;
        payload.uit_score = rGu;
        if (rbfaIsAfgelopen && !isForfait) {
          payload.status = "afgelopen";
        }
        logRegels.push(
          `🆕 ${reeks.naam} [${formatDatum(m.startTime)}]: ${thuisNaam} - ${uitNaam} → ${rGt}-${rGu}`
        );
      } else if (heeftDbScore && !heeftRbfaScore) {
        stats.beschermd += 1;
      } else if (OVERWRITE_EXISTING) {
        stats.geupdateScore += 1;
        payload.thuis_score = rGt;
        payload.uit_score = rGu;
        if (rbfaIsAfgelopen && !isForfait) {
          payload.status = "afgelopen";
        }
        logRegels.push(
          `🔄 [UPDATE] ${reeks.naam} [${formatDatum(m.startTime)}]: ${thuisNaam} - ${uitNaam} | ${dGt}-${dGu} → ${rGt}-${rGu}`
        );
      } else {
        stats.overgeslagen += 1;
        logRegels.push(
          `⚠️ [OVERGESLAGEN] ${reeks.naam} [${formatDatum(m.startTime)}]: ${thuisNaam} - ${uitNaam} | Supabase: ${dGt}-${dGu} vs RBFA: ${rGt}-${rGu}`
        );
      }

      if (Object.keys(payload).length > 0) {
        payload.updated_at = new Date().toISOString();
        matchUpdates.set(dbMatch.id, payload);
      }
    }
  }

  console.log("\n=== SAMENVATTING ===");
  console.log({ ...stats, teUpdaten: matchUpdates.size });

  if (logRegels.length > 0) {
    console.log("\n--- Details ---");
    for (const regel of logRegels) console.log(regel);
  }

  if (!DO_WRITE) {
    console.log("\n✅ DRY-RUN KLAAR: 0 rijen gewijzigd.");
    return;
  }

  if (matchUpdates.size === 0) {
    console.log("\n✅ Alles was al up-to-date (0 wijzigingen nodig).");
    return;
  }

  let written = 0;
  let fouten = 0;
  const entries = [...matchUpdates.entries()];
  const BATCH = 10;

  for (let i = 0; i < entries.length; i += BATCH) {
    const chunk = entries.slice(i, i + BATCH);
    await Promise.all(
      chunk.map(async ([id, payload]) => {
        try {
          await patchSupabaseRij("wedstrijden", id, payload);
          written += 1;
        } catch (err) {
          fouten += 1;
          console.error(`❌ wedstrijd ${id}:`, err.message);
        }
      })
    );
  }

  console.log(`\n✅ SYNC KLAAR! Bijgewerkt: ${written} | Fouten: ${fouten}`);
  if (fouten > 0) process.exit(1);
}

main().catch((err) => {
  console.error("\n❌ FOUT IN AUTOMATISCHE SYNC:", err.message);
  process.exit(1);
});