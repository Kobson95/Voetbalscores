// src/scripts/rbfa-dry-run.mjs
// Complete RBFA-koppeling voor alle 13 Antwerpse provinciale reeksen (seizoen 2026-2027).
// - Zonder SUPABASE_SECRET_KEY (of bij SYNC_MODE=dry-run): 100% alleen lezen (0 writes).
// - Met SUPABASE_SECRET_KEY en SYNC_MODE=write:
//   * vult lege rbfa_series_id, rbfa_club_id, rbfa_team_id en rbfa_match_id in;
//   * vult enkel ontbrekende uitslagen in (overschrijft NOOIT met leeg/null);
//   * overschrijft bestaande afwijkende scores enkel als OVERWRITE_EXISTING=true.

const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
const READ_KEY = (
  process.env.SUPABASE_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  ""
).trim();
const WRITE_KEY = (process.env.SUPABASE_SECRET_KEY || "").trim();

const REQUESTED_MODE = (process.env.SYNC_MODE || "dry-run").trim().toLowerCase();
const OVERWRITE_EXISTING =
  (process.env.OVERWRITE_EXISTING || "false").trim().toLowerCase() === "true";

const DO_WRITE = REQUESTED_MODE === "write" && Boolean(WRITE_KEY);
const API_KEY_FOR_READ = WRITE_KEY || READ_KEY;

const PERSISTED_HASH =
  "bf4ec6f8c53154da0406f98cd9d3562bfb856eee3db4345b589bf2c2a8ca9da9";

const GRAPHQL_ENDPOINTS = [
  "https://www.voetbalvlaanderen.be/graphql",
  "https://datalake-prod2018.rbfa.be/graphql",
];

// Alle 13 Antwerpse provinciale reeksen (2026-2027) — 13/13 geverifieerd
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
  { naam: "4e Provinciale G Antwerpen", seriesId: "CHP_130513" },
];

// Volledig seizoen 2026-2027 in aaneengesloten blokjes
const SEASON_WINDOWS = [
  { start: "2026/08/15", end: "2026/09/14" },
  { start: "2026/09/15", end: "2026/10/14" },
  { start: "2026/10/15", end: "2026/11/14" },
  { start: "2026/11/15", end: "2026/12/20" },
  { start: "2026/12/21", end: "2027/01/31" },
  { start: "2027/02/01", end: "2027/02/28" },
  { start: "2027/03/01", end: "2027/03/31" },
  { start: "2027/04/01", end: "2027/05/15" },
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

// Leest enkel het 5-cijferige stamnummer uit de string in het geheugen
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

function vindPloegInReeks(rbfaTeam, reeksPloegen, clubById) {
  const teamId = String(rbfaTeam?.id ?? "").trim();
  const naam = String(rbfaTeam?.name ?? "").trim();
  const stam = haalStamnummerUitTeam(rbfaTeam);

  if (teamId) {
    const viaId = reeksPloegen.find(
      (p) => String(p.rbfa_team_id ?? "") === teamId
    );
    if (viaId) return { ploeg: viaId, methode: "rbfa_team_id", stam };
  }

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
  console.log("=== RBFA VOLLEDIGE SYNC (13 REEKSEN, SEIZOEN 2026-2027) ===");
  console.log(`Gevraagde modus: ${REQUESTED_MODE} | Bestaande scores overschrijven: ${OVERWRITE_EXISTING}`);

  if (REQUESTED_MODE === "write" && !WRITE_KEY) {
    console.log(
      "⚠️ SUPABASE_SECRET_KEY ontbreekt in GitHub Secrets → valt automatisch terug op DRY-RUN (0 writes)."
    );
  }
  console.log(
    DO_WRITE
      ? "🟢 ACTIEVE MODUS: SCHRIJVEN (alleen lege ID's + nieuwe uitslagen)"
      : "🔵 ACTIEVE MODUS: DRY-RUN (100% alleen lezen, 0 writes)"
  );

  if (!SUPABASE_URL || !API_KEY_FOR_READ) {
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

  const reeksUpdates = new Map(); // id -> { rbfa_series_id }
  const clubUpdates = new Map(); // id -> { rbfa_club_id }
  const clubConflicts = [];
  const ploegUpdates = new Map(); // id -> { rbfa_team_id }
  const matchUpdates = new Map(); // id -> payload
  const nieuweScoresLijst = [];
  const verschillenLijst = [];
  const ontbrekendePloegen = [];
  const probleemDetails = [];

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

  for (const cfg of REEKSEN_CONFIG) {
    const dbReeks = reeksen.find(
      (r) => normaliseerNaam(r.naam) === normaliseerNaam(cfg.naam)
    );
    if (!dbReeks) {
      totaal.reeksenProbleem += 1;
      probleemDetails.push(`${cfg.naam}: niet gevonden in Supabase reeksen`);
      continue;
    }

    if (!dbReeks.rbfa_series_id) {
      reeksUpdates.set(dbReeks.id, { rbfa_series_id: cfg.seriesId });
    }

    const reeksMatches = [];
    const gezieneMatchIds = new Set();
    let foutVenster = null;

    for (const w of SEASON_WINDOWS) {
      const rbfaRes = await haalRbfaKalenderOp(cfg.seriesId, w.start, w.end);
      if (rbfaRes.error) {
        foutVenster = `${w.start}–${w.end}: ${rbfaRes.error}`;
      } else {
        for (const m of rbfaRes.matches) {
          const mid = m.id
            ? String(m.id)
            : `${m.homeTeam?.name}|${m.awayTeam?.name}|${m.startTime}`;
          if (!gezieneMatchIds.has(mid)) {
            gezieneMatchIds.add(mid);
            reeksMatches.push(m);
          }
        }
      }
      await sleep(200);
    }

    if (reeksMatches.length === 0) {
      totaal.reeksenProbleem += 1;
      console.log(
        `❌ ${cfg.naam} (${cfg.seriesId}): 0 matchen (${foutVenster || "lege lijst"})`
      );
      probleemDetails.push(`${cfg.naam} (${cfg.seriesId}): geen matchen`);
      continue;
    }

    const reeksPloegen = ploegen.filter((p) => p.reeks_id === dbReeks.id);
    const reeksWedstrijden = wedstrijden.filter((w) => w.reeks_id === dbReeks.id);
    const reeksGematchtePloegIds = new Set();
    let reeksMissers = 0;

    function registreerTeamEnClub(rbfaTeam, dbPloeg) {
      const teamId = String(rbfaTeam?.id ?? "").trim();
      const clubId = String(rbfaTeam?.clubId ?? "").trim();
      if (teamId && !dbPloeg.rbfa_team_id && !ploegUpdates.has(dbPloeg.id)) {
        ploegUpdates.set(dbPloeg.id, { rbfa_team_id: teamId });
      }
      if (clubId && dbPloeg.club_id) {
        const dbClub = clubById.get(dbPloeg.club_id);
        if (dbClub && !dbClub.rbfa_club_id) {
          const bestaand = clubUpdates.get(dbClub.id);
          if (!bestaand) {
            clubUpdates.set(dbClub.id, { rbfa_club_id: clubId });
          } else if (bestaand.rbfa_club_id !== clubId) {
            clubConflicts.push(
              `${dbClub.naam}: ${bestaand.rbfa_club_id} vs ${clubId}`
            );
          }
        }
      }
    }

    for (const m of reeksMatches) {
      totaal.matchesGezien += 1;
      const h = vindPloegInReeks(m.homeTeam, reeksPloegen, clubById);
      const a = vindPloegInReeks(m.awayTeam, reeksPloegen, clubById);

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
      registreerTeamEnClub(m.homeTeam, h.ploeg);
      registreerTeamEnClub(m.awayTeam, a.ploeg);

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

      const payload = {};
      if (m.id && !dbMatch.rbfa_match_id) {
        payload.rbfa_match_id = String(m.id);
      }

      const rGt = parseGoal(m.outcome?.homeTeamGoals);
      const rGu = parseGoal(m.outcome?.awayTeamGoals);
      const dGt = parseGoal(dbMatch.thuis_score);
      const dGu = parseGoal(dbMatch.uit_score);

      const heeftRbfaScore = rGt !== null && rGu !== null;
      const heeftDbScore = dGt !== null && dGu !== null;
      const rScore = heeftRbfaScore ? `${rGt}-${rGu}` : "leeg";
      const dScore = heeftDbScore ? `${dGt}-${dGu}` : "leeg";

      if (!heeftRbfaScore && !heeftDbScore) {
        totaal.nogTeSpelen += 1;
      } else if (rScore === dScore) {
        totaal.gelijk += 1;
      } else if (!heeftDbScore && heeftRbfaScore) {
        totaal.nieuwScore += 1;
        payload.thuis_score = rGt;
        payload.uit_score = rGu;
        if (
          m.outcome?.status === "finished" &&
          dbMatch.status !== "forfait_thuis" &&
          dbMatch.status !== "forfait_uit"
        ) {
          payload.status = "afgelopen";
        }
        nieuweScoresLijst.push(
          `${cfg.naam} [${formatDatum(m.startTime)}]: ${h.ploeg.naam} - ${a.ploeg.naam} → ${rScore}`
        );
      } else {
        // Bestaande score in Supabase verschilt van RBFA
        totaal.verschil += 1;
        if (!heeftRbfaScore) {
          // HARDE VEILIGHEIDSREGEL: nooit een bestaande score wissen met leeg
          verschillenLijst.push(
            `[BESCHERMD] ${cfg.naam} [${formatDatum(m.startTime)}]: ${h.ploeg.naam} - ${a.ploeg.naam} | Supabase: ${dScore} behouden (RBFA: leeg)`
          );
        } else if (OVERWRITE_EXISTING) {
          payload.thuis_score = rGt;
          payload.uit_score = rGu;
          verschillenLijst.push(
            `[UPDATE] ${cfg.naam} [${formatDatum(m.startTime)}]: ${h.ploeg.naam} - ${a.ploeg.naam} | ${dScore} → ${rScore}`
          );
        } else {
          verschillenLijst.push(
            `[OVERGESLAGEN] ${cfg.naam} [${formatDatum(m.startTime)}]: ${h.ploeg.naam} - ${a.ploeg.naam} | Supabase: ${dScore} vs RBFA: ${rScore}`
          );
        }
      }

      if (Object.keys(payload).length > 0) {
        matchUpdates.set(dbMatch.id, payload);
      }
    }

    const ok =
      reeksMissers === 0 && reeksGematchtePloegIds.size === reeksPloegen.length;
    if (ok) totaal.reeksenOk += 1;
    else totaal.reeksenProbleem += 1;

    console.log(
      `${ok ? "✅" : "⚠️"} ${cfg.naam} (${cfg.seriesId}): ${reeksMatches.length} matchen | ploegen: ${reeksGematchtePloegIds.size}/${reeksPloegen.length} | missers: ${reeksMissers}`
    );
  }

  console.log("\n=== EINDTOTAAL HELE SEIZOEN (2026-2027) ===");
  console.log({
    ...totaal,
    teKoppelenReeksen: reeksUpdates.size,
    teKoppelenClubs: clubUpdates.size,
    teKoppelenPloegen: ploegUpdates.size,
    teUpdatenWedstrijden: matchUpdates.size,
  });

  if (ontbrekendePloegen.length > 0) {
    console.log("\n--- Niet-gematchte RBFA-ploegen ---");
    for (const r of [...new Set(ontbrekendePloegen)]) console.log(`⚠️ ${r}`);
  }
  if (clubConflicts.length > 0) {
    console.log("\n--- Club-ID conflicten ---");
    for (const r of [...new Set(clubConflicts)]) console.log(`⚠️ ${r}`);
  }
  if (nieuweScoresLijst.length > 0) {
    console.log(`\n--- Nieuwe uitslagen (${nieuweScoresLijst.length}) ---`);
    for (const r of nieuweScoresLijst.slice(0, 40)) console.log(`🆕 ${r}`);
  }
  if (verschillenLijst.length > 0) {
    console.log(`\n--- Verschillen Supabase vs RBFA (${verschillenLijst.length}) ---`);
    for (const r of verschillenLijst.slice(0, 40)) console.log(`🔄 ${r}`);
  }
  if (probleemDetails.length > 0) {
    console.log("\n--- Overige aandachtspunten ---");
    for (const r of [...new Set(probleemDetails)].slice(0, 25)) console.log(`❓ ${r}`);
  }

  if (!DO_WRITE) {
    console.log("\n✅ DRY-RUN KLAAR: er zijn 0 rijen gewijzigd in Supabase.");
    return;
  }

  console.log("\n=== SCHRIJVEN NAAR SUPABASE ===");
  let written = { reeksen: 0, clubs: 0, ploegen: 0, wedstrijden: 0, fouten: 0 };

  for (const [id, payload] of reeksUpdates.entries()) {
    try {
      await patchSupabaseRij("reeksen", id, payload);
      written.reeksen += 1;
    } catch (err) {
      written.fouten += 1;
      console.error(`❌ reeks ${id}:`, err.message);
    }
  }

  for (const [id, payload] of clubUpdates.entries()) {
    try {
      await patchSupabaseRij("clubs", id, payload);
      written.clubs += 1;
    } catch (err) {
      written.fouten += 1;
      console.error(`❌ club ${id}:`, err.message);
    }
  }

  for (const [id, payload] of ploegUpdates.entries()) {
    try {
      await patchSupabaseRij("ploegen", id, payload);
      written.ploegen += 1;
    } catch (err) {
      written.fouten += 1;
      console.error(`❌ ploeg ${id}:`, err.message);
    }
  }

  const matchEntries = [...matchUpdates.entries()];
  const BATCH = 15;
  for (let i = 0; i < matchEntries.length; i += BATCH) {
    const chunk = matchEntries.slice(i, i + BATCH);
    await Promise.all(
      chunk.map(async ([id, payload]) => {
        try {
          await patchSupabaseRij("wedstrijden", id, payload);
          written.wedstrijden += 1;
        } catch (err) {
          written.fouten += 1;
          console.error(`❌ wedstrijd ${id}:`, err.message);
        }
      })
    );
  }

  console.log("\n✅ SYNC AFGEROND! Resultaat:", written);
  if (written.fouten > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("\n❌ FOUT IN SYNC:", err.message);
  process.exit(1);
});