// src/scripts/rbfa-dry-run.mjs
// 100% ALLEEN-LEZEN TESTSCRIPT VOOR ALLE 13 REEKSEN (AUG–DEC 2026):
// gebruikt enkel GET op Supabase. Er worden 0 rijen gewijzigd.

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

// Alle 13 Antwerpse provinciale reeksen (2026-2027)
const REEKSEN_CONFIG = [
  { naam: "1e Provinciale Antwerpen", seriesId: "CHP_130005" },
  { naam: "2e Provinciale A Antwerpen", seriesId: "CHP_136335" },
  { naam: "2e Provinciale B Antwerpen", seriesId: "CHP_136336" },
  { naam: "3e Provinciale A Antwerpen", seriesId: "CHP_134280" },
  { naam: "3e Provinciale B Antwerpen", seriesId: "CHP_136223" },
  { naam: "3e Provinciale C Antwerpen", seriesId: "CHP_136224" },
  { naam: "4e Provinciale A Antwerpen", seriesId: "CHP_134504" },
  { naam: "4e Provinciale B Antwerpen", seriesId: "CHP_134505" },
  { naam: "4e Provinciale C Antwerpen", seriesId: "CHP_134506" },
  { naam: "4e Provinciale D Antwerpen", seriesId: "CHP_134507" },
  { naam: "4e Provinciale E Antwerpen", seriesId: "CHP_134508" },
  { naam: "4e Provinciale F Antwerpen", seriesId: "CHP_134509" },
  { naam: "4e Provinciale G Antwerpen", seriesId: "CHP_129553" },
];

// Volledige eerste seizoenshelft in maandblokjes
const MONTH_WINDOWS = [
  { start: "2026/08/20", end: "2026/09/19" },
  { start: "2026/09/20", end: "2026/10/19" },
  { start: "2026/10/20", end: "2026/11/19" },
  { start: "2026/11/20", end: "2026/12/20" },
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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

function normaliseerClubAlias(naam) {
  return normaliseerNaam(naam)
    .replace(/\bfootball club\b/g, "fc")
    .replace(/\s+/g, " ")
    .trim();
}

function normaliseerStamnummer(val) {
  const digits = String(val ?? "").replace(/\D/g, "");
  if (!digits) return "";
  return digits.replace(/^0+/, "") || "0";
}

// Leest enkel het 5-cijferige stamnummer uit een URL-string in het geheugen
// (er worden geen logo's gedownload, opgeslagen of gehotlinkt).
function haalStamnummerUitTeam(team) {
  const logoStr = String(team?.logo ?? "");
  const m = logoStr.match(/\/(\d{4,6})\.(?:jpg|jpeg|png|webp)/i);
  return m ? normaliseerStamnummer(m[1]) : "";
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

function formatTijd(val) {
  const s = String(val ?? "").trim();
  const t = s.match(/T(\d{2}:\d{2})/);
  return t ? t[1] : "";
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

function vindPloegInReeks(rbfaTeam, reeksPloegen, clubById) {
  const teamId = String(rbfaTeam?.id ?? "").trim();
  const naam = String(rbfaTeam?.name ?? "").trim();
  const stam = haalStamnummerUitTeam(rbfaTeam);

  // 1. Directe match op rbfa_team_id (zodra later gevuld)
  if (teamId) {
    const viaId = reeksPloegen.find(
      (p) => String(p.rbfa_team_id ?? "") === teamId
    );
    if (viaId) return { ploeg: viaId, methode: "rbfa_team_id", stam };
  }

  // 2. Match op KBVB-stamnummer binnen deze reeks
  if (stam) {
    const kandidaten = reeksPloegen.filter((p) => {
      const club = clubById.get(p.club_id);
      return normaliseerStamnummer(club?.stamnummer) === stam;
    });
    if (kandidaten.length === 1) {
      return { ploeg: kandidaten[0], methode: "stamnummer", stam };
    }
    if (kandidaten.length > 1) {
      const norm = normaliseerNaam(naam);
      const exact = kandidaten.find((p) => normaliseerNaam(p.naam) === norm);
      if (exact) return { ploeg: exact, methode: "stamnummer+naam", stam };
      if (norm.endsWith(" b")) {
        const b = kandidaten.find((p) => normaliseerNaam(p.naam).endsWith(" b"));
        if (b) return { ploeg: b, methode: "stamnummer+B", stam };
      } else {
        const a = kandidaten.find(
          (p) => !normaliseerNaam(p.naam).endsWith(" b")
        );
        if (a) return { ploeg: a, methode: "stamnummer+A", stam };
      }
    }
  }

  // 3. Fallback op genormaliseerde naam (inclusief 'football club' <-> 'fc', met strikt A/B-behoud)
  const varianten = [normaliseerNaam(naam), normaliseerClubAlias(naam)];
  for (const norm of varianten) {
    const exact = reeksPloegen.find(
      (p) =>
        normaliseerNaam(p.naam) === norm || normaliseerClubAlias(p.naam) === norm
    );
    if (exact) return { ploeg: exact, methode: "naam-exact", stam };

    if (!norm.endsWith(" b")) {
      const metA = reeksPloegen.find(
        (p) =>
          normaliseerNaam(p.naam) === `${norm} a` ||
          normaliseerClubAlias(p.naam) === `${norm} a`
      );
      if (metA) return { ploeg: metA, methode: "naam+A", stam };
    }

    if (norm.endsWith(" a")) {
      const zonderA = norm.slice(0, -2).trim();
      const match = reeksPloegen.find(
        (p) =>
          normaliseerNaam(p.naam) === zonderA ||
          normaliseerClubAlias(p.naam) === zonderA
      );
      if (match) return { ploeg: match, methode: "naam-A", stam };
    }
  }

  return { ploeg: null, methode: "geen", stam };
}

async function main() {
  console.log("=== RBFA DRY-RUN ALLE 13 REEKSEN — AUG T/M DEC 2026 (0 WRITES) ===");

  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error("SUPABASE_URL of SUPABASE_KEY ontbreekt in GitHub Secrets.");
  }

  const [reeksen, clubs, ploegen, wedstrijden] = await Promise.all([
    haalSupabaseTabelOp("reeksen"),
    haalSupabaseTabelOp("clubs"),
    haalSupabaseTabelOp("ploegen"),
    haalSupabaseTabelOp("wedstrijden"),
  ]);

  const clubById = new Map(clubs.map((c) => [c.id, c]));
  console.log("Supabase geladen →", {
    reeksen: reeksen.length,
    clubs: clubs.length,
    ploegen: ploegen.length,
    wedstrijden: wedstrijden.length,
  });

  const totaal = {
    reeksenOk: 0,
    reeksenProbleem: 0,
    matchesGezien: 0,
    gelijk: 0,
    nieuwScore: 0,
    verschil: 0,
    nogTeSpelen: 0,
    ploegNietGevonden: 0,
    matchNietGevonden: 0,
  };
  const uniekeGevondenTeamIds = new Set();
  const uniekeGevondenClubIds = new Set();
  const probleemDetails = [];
  const ontbrekendePloegen = [];
  const verschillenLijst = [];
  const nieuweScoresLijst = [];

  for (const cfg of REEKSEN_CONFIG) {
    const dbReeks = reeksen.find(
      (r) => normaliseerNaam(r.naam) === normaliseerNaam(cfg.naam)
    );
    if (!dbReeks) {
      totaal.reeksenProbleem += 1;
      probleemDetails.push(`${cfg.naam}: niet gevonden in Supabase reeksen`);
      continue;
    }

    // Haal alle 4 maandblokjes op en ontdubbel op match-ID
    const reeksMatches = [];
    const gezieneMatchIds = new Set();
    let foutVenster = null;

    for (const w of MONTH_WINDOWS) {
      const rbfaRes = await haalRbfaKalenderOp(cfg.seriesId, w.start, w.end);
      if (rbfaRes.error) {
        foutVenster = `${w.start}–${w.end}: ${rbfaRes.error}`;
      } else {
        for (const m of rbfaRes.matches) {
          const mid = m.id ? String(m.id) : `${m.homeTeam?.name}|${m.awayTeam?.name}|${m.startTime}`;
          if (!gezieneMatchIds.has(mid)) {
            gezieneMatchIds.add(mid);
            reeksMatches.push(m);
          }
        }
      }
      await sleep(250);
    }

    if (reeksMatches.length === 0) {
      totaal.reeksenProbleem += 1;
      console.log(`❌ ${cfg.naam} (${cfg.seriesId}): 0 matchen (${foutVenster || "lege lijst"})`);
      probleemDetails.push(`${cfg.naam} (${cfg.seriesId}): geen matchen`);
      continue;
    }

    const reeksPloegen = ploegen.filter((p) => p.reeks_id === dbReeks.id);
    const reeksWedstrijden = wedstrijden.filter((w) => w.reeks_id === dbReeks.id);
    const reeksGematchtePloegIds = new Set();
    let reeksMissers = 0;

    for (const m of reeksMatches) {
      totaal.matchesGezien += 1;
      const h = vindPloegInReeks(m.homeTeam, reeksPloegen, clubById);
      const a = vindPloegInReeks(m.awayTeam, reeksPloegen, clubById);

      if (m.homeTeam?.id) uniekeGevondenTeamIds.add(String(m.homeTeam.id));
      if (m.awayTeam?.id) uniekeGevondenTeamIds.add(String(m.awayTeam.id));
      if (m.homeTeam?.clubId) uniekeGevondenClubIds.add(String(m.homeTeam.clubId));
      if (m.awayTeam?.clubId) uniekeGevondenClubIds.add(String(m.awayTeam.clubId));

      if (!h.ploeg || !a.ploeg) {
        totaal.ploegNietGevonden += 1;
        reeksMissers += 1;
        if (!h.ploeg) {
          ontbrekendePloegen.push(
            `${cfg.naam}: "${m.homeTeam?.name}" (stam: ${h.stam || "?"}, teamId: ${m.homeTeam?.id}, clubId: ${m.homeTeam?.clubId})`
          );
        }
        if (!a.ploeg) {
          ontbrekendePloegen.push(
            `${cfg.naam}: "${m.awayTeam?.name}" (stam: ${a.stam || "?"}, teamId: ${m.awayTeam?.id}, clubId: ${m.awayTeam?.clubId})`
          );
        }
        continue;
      }

      reeksGematchtePloegIds.add(h.ploeg.id);
      reeksGematchtePloegIds.add(a.ploeg.id);

      const dbMatch = reeksWedstrijden.find(
        (w) => w.thuis_ploeg_id === h.ploeg.id && w.uit_ploeg_id === a.ploeg.id
      );

      if (!dbMatch) {
        totaal.matchNietGevonden += 1;
        reeksMissers += 1;
        probleemDetails.push(
          `${cfg.naam}: match niet in DB → ${h.ploeg.naam} vs ${a.ploeg.naam} (${formatDatum(m.startTime)})`
        );
        continue;
      }

      const rGt = parseGoal(m.outcome?.homeTeamGoals);
      const rGu = parseGoal(m.outcome?.awayTeamGoals);
      const dGt = parseGoal(dbMatch.thuis_score);
      const dGu = parseGoal(dbMatch.uit_score);

      const rScore = rGt !== null && rGu !== null ? `${rGt}-${rGu}` : "leeg";
      const dScore = dGt !== null && dGu !== null ? `${dGt}-${dGu}` : "leeg";

      if (rScore === "leeg" && dScore === "leeg") {
        totaal.nogTeSpelen += 1;
      } else if (rScore === dScore) {
        totaal.gelijk += 1;
      } else if (dScore === "leeg" && rScore !== "leeg") {
        totaal.nieuwScore += 1;
        nieuweScoresLijst.push(
          `${cfg.naam} [${formatDatum(m.startTime)} ${formatTijd(m.startTime)}]: ${h.ploeg.naam} - ${a.ploeg.naam} → ${rScore}`
        );
      } else {
        totaal.verschil += 1;
        verschillenLijst.push(
          `${cfg.naam} [${formatDatum(m.startTime)}]: ${h.ploeg.naam} - ${a.ploeg.naam} | Supabase: ${dScore} vs RBFA: ${rScore} (status: ${m.outcome?.status || "?"})`
        );
      }
    }

    const ok =
      reeksMissers === 0 && reeksGematchtePloegIds.size === reeksPloegen.length;
    if (ok) totaal.reeksenOk += 1;
    else totaal.reeksenProbleem += 1;

    const statusIcon = ok ? "✅" : "⚠️";
    console.log(
      `${statusIcon} ${cfg.naam} (${cfg.seriesId}): ${reeksMatches.length} matchen | ploegen: ${reeksGematchtePloegIds.size}/${reeksPloegen.length} | missers: ${reeksMissers}`
    );
  }

  console.log("\n=== EINDTOTAAL HELE EERSTE SEIZOENSHELFT (AUG–DEC 2026) ===");
  console.log({
    ...totaal,
    uniekeRbfaTeamIds: uniekeGevondenTeamIds.size,
    uniekeRbfaClubIds: uniekeGevondenClubIds.size,
  });

  if (ontbrekendePloegen.length > 0) {
    console.log("\n--- Unieke niet-gematchte RBFA-ploegen ---");
    for (const regel of [...new Set(ontbrekendePloegen)]) {
      console.log(`⚠️ ${regel}`);
    }
  }

  if (nieuweScoresLijst.length > 0) {
    console.log(
      `\n--- Nieuwe uitslagen die RBFA wél heeft (${nieuweScoresLijst.length}) ---`
    );
    for (const regel of nieuweScoresLijst.slice(0, 40)) {
      console.log(`🆕 ${regel}`);
    }
  }

  if (verschillenLijst.length > 0) {
    console.log(
      `\n--- Verschillen Supabase vs RBFA (${verschillenLijst.length}) ---`
    );
    for (const regel of verschillenLijst.slice(0, 40)) {
      console.log(`🔄 ${regel}`);
    }
  }

  if (probleemDetails.length > 0) {
    console.log("\n--- Overige aandachtspunten ---");
    for (const regel of [...new Set(probleemDetails)].slice(0, 25)) {
      console.log(`❓ ${regel}`);
    }
  }

  console.log("\n✅ DRY-RUN KLAAR: er zijn 0 rijen gewijzigd in Supabase.");
}

main().catch((err) => {
  console.error("\n❌ FOUT IN DRY-RUN:", err.message);
  process.exit(1);
});