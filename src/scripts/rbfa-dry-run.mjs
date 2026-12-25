// scripts/rbfa-dry-run.mjs
// 100% ALLEEN-LEZEN TESTSCRIPT: gebruikt enkel GET op Supabase.
// Geen enkele rij in Supabase wordt gewijzigd.

const SERIES_ID = (process.env.SERIES_ID || "CHP_130005").trim();
const REEKS_NAAM = (process.env.REEKS_NAAM || "1e Provinciale Antwerpen").trim();
const START_DATE = (process.env.START_DATE || "2026/12/04").trim();
const END_DATE = (process.env.END_DATE || "2026/12/10").trim();
const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
const SUPABASE_KEY = (
  process.env.SUPABASE_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  ""
).trim();

const PERSISTED_HASH =
  "bf4ec6f8c53154da0406f98cd9d3562bfb856eee3db4345b589bf2c2a8ca9da9";

const GRAPHQL_ENDPOINTS = [
  "https://www.voetbalvlaanderen.be/graphql",
  "https://datalake-prod2018.rbfa.be/graphql",
];

function normaliseerNaam(naam) {
  return String(naam ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\./g, "")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getTeamName(team) {
  if (!team) return "";
  if (typeof team === "string") return team.trim();
  return String(team.name ?? team.officialName ?? team.shortName ?? "").trim();
}

function parseGoal(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function formatDatum(val) {
  const s = String(val ?? "").trim();
  if (!s) return "";
  const iso = s.match(/(\d{4})[-/](\d{2})[-/](\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : s;
}

function zoekWedstrijdenInJson(root) {
  const gevonden = [];
  const gezien = new WeakSet();
  const uniekeSleutels = new Set();

  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (gezien.has(node)) return;
    gezien.add(node);

    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    const home = node.homeTeam ?? node.home;
    const away = node.awayTeam ?? node.away;
    const homeName = getTeamName(home);
    const awayName = getTeamName(away);

    if (homeName && awayName) {
      const id = String(node.id ?? node.matchId ?? "").trim() || null;
      const startDate = formatDatum(
        node.startDate ?? node.startTime ?? node.date ?? node.matchDate ?? ""
      );
      const outcome = node.outcome ?? node.result ?? node.score ?? {};
      const homeGoals = parseGoal(
        outcome.homeTeamGoals ??
          outcome.homeGoals ??
          outcome.homeScore ??
          outcome.home ??
          node.homeGoals ??
          node.homeScore ??
          home?.goals ??
          home?.score
      );
      const awayGoals = parseGoal(
        outcome.awayTeamGoals ??
          outcome.awayGoals ??
          outcome.awayScore ??
          outcome.away ??
          node.awayGoals ??
          node.awayScore ??
          away?.goals ??
          away?.score
      );
      const status = String(
        outcome.status ?? node.status ?? node.state ?? ""
      ).trim();

      const key = id || `${homeName}|${awayName}|${startDate}`;
      if (!uniekeSleutels.has(key)) {
        uniekeSleutels.add(key);
        gevonden.push({
          id,
          datum: startDate,
          homeName,
          awayName,
          homeGoals,
          awayGoals,
          status,
          raw: node,
        });
      }
      return;
    }

    for (const val of Object.values(node)) {
      walk(val);
    }
  }

  walk(root);
  return gevonden;
}

async function haalRbfaKalenderOp() {
  const body = JSON.stringify({
    operationName: "GetSeriesCalendar",
    variables: {
      seriesId: SERIES_ID,
      startDate: START_DATE,
      endDate: END_DATE,
      language: "nl",
    },
    extensions: {
      persistedQuery: {
        version: 1,
        sha256Hash: PERSISTED_HASH,
      },
    },
  });

  const fouten = [];

  for (const endpoint of GRAPHQL_ENDPOINTS) {
    console.log(`\n→ Probeer RBFA-endpoint: ${endpoint}`);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          accept: "*/*",
          "accept-language": "nl-NL,nl;q=0.9,en-US;q=0.8,en;q=0.7",
          "content-type": "application/json",
          origin: "https://www.voetbalvlaanderen.be",
          referer: `https://www.voetbalvlaanderen.be/competitie/${SERIES_ID}/kalender`,
          "user-agent":
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        },
        body,
      });

      const text = await res.text();
      if (!res.ok) {
        fouten.push(`${endpoint}: HTTP ${res.status} — ${text.slice(0, 250)}`);
        continue;
      }

      let json;
      try {
        json = JSON.parse(text);
      } catch {
        fouten.push(`${endpoint}: geen geldige JSON — ${text.slice(0, 250)}`);
        continue;
      }

      if (Array.isArray(json.errors) && json.errors.length > 0) {
        fouten.push(
          `${endpoint}: GraphQL-fout — ${JSON.stringify(json.errors).slice(0, 400)}`
        );
        continue;
      }

      return { endpoint, json };
    } catch (err) {
      fouten.push(`${endpoint}: netwerkfout — ${err.message}`);
    }
  }

  throw new Error(
    `Geen enkel RBFA-endpoint gaf bruikbare data:\n${fouten.join("\n")}`
  );
}

async function haalSupabaseTabelOp(tabel) {
  const pageSize = 1000;
  let offset = 0;
  const rijen = [];

  while (true) {
    const url = `${SUPABASE_URL}/rest/v1/${tabel}?select=*&order=id.asc&limit=${pageSize}&offset=${offset}`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        accept: "application/json",
      },
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(
        `Supabase GET ${tabel} mislukt (HTTP ${res.status}): ${errText.slice(0, 300)}`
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

function vindPloegInReeks(rbfaNaam, reeksPloegen) {
  const norm = normaliseerNaam(rbfaNaam);
  const exact = reeksPloegen.find((p) => normaliseerNaam(p.naam) === norm);
  if (exact) return { ploeg: exact, methode: "exact" };

  const metA = reeksPloegen.find(
    (p) => normaliseerNaam(p.naam) === `${norm} a`
  );
  if (metA && !norm.endsWith(" b")) return { ploeg: metA, methode: "met-A" };

  if (norm.endsWith(" a")) {
    const zonderA = norm.slice(0, -2).trim();
    const match = reeksPloegen.find((p) => normaliseerNaam(p.naam) === zonderA);
    if (match) return { ploeg: match, methode: "zonder-A" };
  }

  return { ploeg: null, methode: "geen" };
}

async function main() {
  console.log("=== RBFA DRY-RUN TEST (100% ALLEEN LEZEN) ===");
  console.log(`Reeks: ${REEKS_NAAM} (${SERIES_ID})`);
  console.log(`Periode: ${START_DATE} t/m ${END_DATE}`);

  const { endpoint, json } = await haalRbfaKalenderOp();
  console.log(`✅ Verbonden met: ${endpoint}`);
  console.log("Top-level keys in data:", Object.keys(json.data ?? {}));

  const rbfaMatches = zoekWedstrijdenInJson(json.data);
  console.log(`\nGevonden wedstrijden bij RBFA: ${rbfaMatches.length}`);

  if (rbfaMatches.length === 0) {
    console.log(
      "Ruwe response (eerste 1500 tekens):",
      JSON.stringify(json, null, 2).slice(0, 1500)
    );
    return;
  }

  console.log("\n--- Voorbeeld van 1 ruwe RBFA-wedstrijd (veldnamen check) ---");
  console.log(JSON.stringify(rbfaMatches[0].raw, null, 2).slice(0, 1800));

  console.log("\n--- Overzicht RBFA-uitslagen ---");
  for (const m of rbfaMatches) {
    const score =
      m.homeGoals !== null && m.awayGoals !== null
        ? `${m.homeGoals}-${m.awayGoals}`
        : "geen score";
    console.log(
      `• [${m.datum || "?"}] ${m.homeName} vs ${m.awayName} → ${score} (status: ${m.status || "?"}, id: ${m.id || "?"})`
    );
  }

  if (!SUPABASE_URL || !SUPABASE_KEY) {
    console.log("\n⚠️ SUPABASE_URL of SUPABASE_KEY ontbreekt in GitHub Secrets.");
    return;
  }

  console.log("\n=== SUPABASE VERGELIJKING (ALLEEN GET) ===");
  const [reeksen, ploegen, wedstrijden] = await Promise.all([
    haalSupabaseTabelOp("reeksen"),
    haalSupabaseTabelOp("ploegen"),
    haalSupabaseTabelOp("wedstrijden"),
  ]);

  console.log("Aantal rijen →", {
    reeksen: reeksen.length,
    ploegen: ploegen.length,
    wedstrijden: wedstrijden.length,
  });

  if (reeksen[0]) console.log("Kolommen reeksen:", Object.keys(reeksen[0]));
  if (ploegen[0]) console.log("Kolommen ploegen:", Object.keys(ploegen[0]));
  if (wedstrijden[0])
    console.log("Kolommen wedstrijden:", Object.keys(wedstrijden[0]));

  const reeks =
    reeksen.find((r) => r.rbfa_series_id === SERIES_ID) ??
    reeksen.find((r) => normaliseerNaam(r.naam) === normaliseerNaam(REEKS_NAAM));

  if (!reeks) {
    console.log(
      `\n⚠️ Reeks '${REEKS_NAAM}' niet gevonden. Gevonden reeksen:`,
      reeksen.map((r) => r.naam)
    );
    return;
  }

  console.log(`\n✅ Gematchte reeks in Supabase: ${reeks.naam} (id: ${reeks.id})`);
  console.log(
    `   rbfa_series_id kolom aanwezig? ${"rbfa_series_id" in reeks ? `ja (waarde: ${reeks.rbfa_series_id})` : "NEE (Deel A SQL nog draaien)"}`
  );

  const reeksPloegen = ploegen.filter((p) => p.reeks_id === reeks.id);
  const reeksWedstrijden = wedstrijden.filter((w) => w.reeks_id === reeks.id);
  console.log(
    `   Ploegen in reeks: ${reeksPloegen.length} | Wedstrijden in reeks: ${reeksWedstrijden.length}`
  );

  const sampleW = reeksWedstrijden[0] ?? wedstrijden[0] ?? {};
  const thuisCol =
    "thuis_ploeg_id" in sampleW ? "thuis_ploeg_id" : "thuisploeg_id";
  const uitCol = "uit_ploeg_id" in sampleW ? "uit_ploeg_id" : "uitploeg_id";
  const gtCol = "goals_thuis" in sampleW ? "goals_thuis" : "thuis_score";
  const guCol = "goals_uit" in sampleW ? "goals_uit" : "uit_score";
  console.log("   Gedetecteerde wedstrijd-kolommen:", {
    thuisCol,
    uitCol,
    gtCol,
    guCol,
  });

  const stats = {
    gelijk: 0,
    update: 0,
    nieuwScore: 0,
    ploegNietGevonden: 0,
    matchNietGevonden: 0,
  };
  const nietGematchtePloegen = new Set();

  console.log("\n--- Vergelijking RBFA vs Supabase ---");
  for (const m of rbfaMatches) {
    const h = vindPloegInReeks(m.homeName, reeksPloegen);
    const a = vindPloegInReeks(m.awayName, reeksPloegen);

    if (!h.ploeg || !a.ploeg) {
      stats.ploegNietGevonden += 1;
      if (!h.ploeg) nietGematchtePloegen.add(m.homeName);
      if (!a.ploeg) nietGematchtePloegen.add(m.awayName);
      console.log(
        `⚠️ PLOEG NIET GEMATCHT: "${m.homeName}" (${h.ploeg ? "OK" : "MIS"}) vs "${m.awayName}" (${a.ploeg ? "OK" : "MIS"})`
      );
      continue;
    }

    const dbMatch = reeksWedstrijden.find(
      (w) => w[thuisCol] === h.ploeg.id && w[uitCol] === a.ploeg.id
    );

    if (!dbMatch) {
      stats.matchNietGevonden += 1;
      console.log(
        `❓ WEDSTRIJD NIET GEVONDEN IN SUPABASE: ${h.ploeg.naam} vs ${a.ploeg.naam} (RBFA: ${m.datum})`
      );
      continue;
    }

    const dbGt = parseGoal(dbMatch[gtCol]);
    const dbGu = parseGoal(dbMatch[guCol]);
    const dbScore = dbGt !== null && dbGu !== null ? `${dbGt}-${dbGu}` : "leeg";
    const rbfaScore =
      m.homeGoals !== null && m.awayGoals !== null
        ? `${m.homeGoals}-${m.awayGoals}`
        : "leeg";

    if (dbScore === rbfaScore) {
      stats.gelijk += 1;
      console.log(
        `✅ GELIJK: ${h.ploeg.naam} - ${a.ploeg.naam} (${dbScore})`
      );
    } else if (dbScore === "leeg" && rbfaScore !== "leeg") {
      stats.nieuwScore += 1;
      console.log(
        `🆕 ZOU INVULLEN: ${h.ploeg.naam} - ${a.ploeg.naam} (Supabase: leeg → RBFA: ${rbfaScore})`
      );
    } else {
      stats.update += 1;
      console.log(
        `🔄 VERSCHIL: ${h.ploeg.naam} - ${a.ploeg.naam} (Supabase: ${dbScore} → RBFA: ${rbfaScore})`
      );
    }
  }

  console.log("\n=== SAMENVATTING ===");
  console.log(stats);
  if (nietGematchtePloegen.size > 0) {
    console.log("Niet-gematchte RBFA-ploegnamen:", [...nietGematchtePloegen]);
    console.log(
      "Jouw ploegnamen in Supabase voor deze reeks:",
      reeksPloegen.map((p) => p.naam)
    );
  }
  console.log("\n✅ DRY-RUN KLAAR: er zijn 0 rijen gewijzigd in Supabase.");
}

main().catch((err) => {
  console.error("\n❌ FOUT IN DRY-RUN:", err.message);
  process.exit(1);
});