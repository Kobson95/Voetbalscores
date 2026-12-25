// src/scripts/rbfa-kaarten-dry-run.mjs
// 100% ALLEEN-LEZEN testscript (0 writes in Supabase!) om de structuur van
// Voetbal Vlaanderen 'getClubCards' én de koppeling met public.spelers te inspecteren.

const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
const API_KEY = (
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  ""
).trim();

const CLUB_IDS = (process.env.CLUB_ID || "1126")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const CARDS_HASH =
  "8733d3bc1e232a89ada909bc9883987e07e7144c640227c59370380e6e7837eb";

const GRAPHQL_ENDPOINTS = [
  "https://www.voetbalvlaanderen.be/graphql",
  "https://datalake-prod2018.rbfa.be/graphql",
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
        laatsteFout = `${endpoint} HTTP ${res.status}: ${text.slice(0, 200)}`;
        continue;
      }

      const json = JSON.parse(text);
      if (Array.isArray(json.errors) && json.errors.length > 0) {
        laatsteFout = `${endpoint} GraphQL fout: ${JSON.stringify(json.errors).slice(0, 250)}`;
        continue;
      }

      return { rawData: json.data ?? null, endpoint, error: null };
    } catch (err) {
      laatsteFout = `${endpoint} netwerkfout: ${err.message}`;
    }
  }

  return { rawData: null, endpoint: null, error: laatsteFout };
}

function vindArrays(node, pad = "data", resultaat = [], seen = new WeakSet()) {
  if (!node || typeof node !== "object" || seen.has(node)) return resultaat;
  seen.add(node);

  if (Array.isArray(node)) {
    const eersteObj = node.find((x) => x && typeof x === "object") ?? null;
    resultaat.push({
      pad,
      lengte: node.length,
      items: node,
      velden: eersteObj ? Object.keys(eersteObj) : [],
    });
    if (eersteObj) {
      for (const [k, v] of Object.entries(eersteObj)) {
        if (v && typeof v === "object") {
          vindArrays(v, `${pad}[0].${k}`, resultaat, seen);
        }
      }
    }
    return resultaat;
  }

  for (const [key, val] of Object.entries(node)) {
    vindArrays(val, `${pad}.${key}`, resultaat, seen);
  }
  return resultaat;
}

function maakPloegLabel(item) {
  if (!item || typeof item !== "object") return "onbekend";
  const delen = [];
  for (const [k, v] of Object.entries(item)) {
    if (
      /team|ploeg|category|suffix|letter|series|age|group|division/i.test(k) &&
      v !== null &&
      v !== undefined &&
      v !== ""
    ) {
      if (typeof v === "object") {
        delen.push(`${k}=${JSON.stringify(v)}`);
      } else {
        delen.push(`${k}=${String(v).trim()}`);
      }
    }
  }
  return delen.length > 0 ? delen.join(" | ") : "(geen teamveld op dit niveau)";
}

function maakKaartTypeLabel(item) {
  if (!item || typeof item !== "object") return "onbekend";
  const delen = [];
  for (const [k, v] of Object.entries(item)) {
    if (
      /card|kaart|type|reason|color|colour|sanction|description/i.test(k) &&
      v !== null &&
      v !== undefined &&
      v !== ""
    ) {
      delen.push(
        typeof v === "object" ? `${k}=${JSON.stringify(v)}` : `${k}=${String(v).trim()}`
      );
    }
  }
  return delen.length > 0 ? delen.join(" | ") : "(geen kaarttypeveld op dit niveau)";
}

function tel(lijst, fn) {
  const map = new Map();
  for (const item of lijst) {
    const key = fn(item);
    map.set(key, (map.get(key) || 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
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

async function main() {
  console.log("=== RBFA KAARTEN DRY-RUN (100% ALLEEN LEZEN, 0 WRITES) ===");
  console.log("Te testen clubId(s):", CLUB_IDS);

  let clubs = [];
  let ploegen = [];
  let reeksen = [];
  let spelers = [];

  if (SUPABASE_URL && API_KEY) {
    [clubs, ploegen, reeksen, spelers] = await Promise.all([
      haalSupabaseTabelOp("clubs", "id,naam,stamnummer,rbfa_club_id"),
      haalSupabaseTabelOp("ploegen", "id,club_id,reeks_id,naam,rbfa_team_id"),
      haalSupabaseTabelOp("reeksen", "id,naam,rbfa_series_id"),
      haalSupabaseTabelOp("spelers", "*"),
    ]);

    console.log("\n=== SUPABASE OVERZICHT (ALLEEN GET) ===");
    console.log({
      clubs: clubs.length,
      ploegen: ploegen.length,
      reeksen: reeksen.length,
      spelers: spelers.length,
    });
    console.log(
      "Kolommen public.spelers:",
      spelers[0] ? Object.keys(spelers[0]) : "(leeg)"
    );
  } else {
    console.log(
      "⚠️ Geen SUPABASE_URL/sleutel gevonden — alleen RBFA-structuur wordt gecheckt."
    );
  }

  const reeksById = new Map(reeksen.map((r) => [r.id, r]));

  for (const clubId of CLUB_IDS) {
    console.log(`\n==================================================`);
    console.log(`RBFA getClubCards ophalen voor clubId: ${clubId}`);
    const res = await haalRbfaKaartenOp(clubId);

    if (res.error) {
      console.error(`❌ Fout voor clubId ${clubId}: ${res.error}`);
      continue;
    }

    console.log(`✅ Verbonden met: ${res.endpoint}`);
    console.log(
      "Top-level keys in data:",
      res.rawData ? Object.keys(res.rawData) : null
    );

    const arrays = vindArrays(res.rawData);
    console.log(
      "Gevonden arrays:",
      arrays.map((a) => ({
        pad: a.pad,
        lengte: a.lengte,
        velden: a.velden,
      }))
    );

    const beginPreview = JSON.stringify(res.rawData, null, 2).slice(0, 1800);
    console.log("\n--- Begin ruwe JSON (max 1800 tekens) ---");
    console.log(beginPreview);

    const hoofdArray = [...arrays]
      .filter((a) => a.lengte > 0 && a.velden.length > 0)
      .sort((a, b) => b.lengte - a.lengte)[0];

    if (hoofdArray) {
      console.log(
        `\n--- Analyse hoofdarray: ${hoofdArray.pad} (${hoofdArray.lengte} items) ---`
      );
      console.log("Voorbeeld items (eerste 3):");
      console.log(JSON.stringify(hoofdArray.items.slice(0, 3), null, 2));

      const boenItems = hoofdArray.items.filter((x) =>
        JSON.stringify(x).toLowerCase().includes("boen")
      );
      if (boenItems.length > 0) {
        console.log(`\nMatches op "Boen" (${boenItems.length}):`);
        console.log(JSON.stringify(boenItems, null, 2));
      }

      const bItems = hoofdArray.items.filter((x) =>
        JSON.stringify(x).match(/"b"|eerste elftal.{0,20}b/i)
      );
      if (bItems.length > 0) {
        console.log(
          `\nVoorbeelden met mogelijke B-ploeg (eerste 3 van ${bItems.length}):`
        );
        console.log(JSON.stringify(bItems.slice(0, 3), null, 2));
      }

      console.log("\n--- Verdeling per ploeg/categorie ---");
      for (const [label, aantal] of tel(hoofdArray.items, maakPloegLabel)) {
        console.log(`  ${aantal}×  ${label}`);
      }

      console.log("\n--- Verdeling per kaarttype ---");
      for (const [label, aantal] of tel(hoofdArray.items, maakKaartTypeLabel)) {
        console.log(`  ${aantal}×  ${label}`);
      }
    } else {
      console.log("Geen gevulde kaarten-array gevonden voor deze clubId.");
    }

    if (clubs.length > 0) {
      const dbClub = clubs.find(
        (c) => String(c.rbfa_club_id ?? "") === String(clubId)
      );
      console.log("\n--- Koppeling in Supabase voor deze club ---");
      if (!dbClub) {
        console.log(`⚠️ Geen club gevonden in Supabase met rbfa_club_id=${clubId}`);
      } else {
        console.log("Club in Supabase:", dbClub);
        const clubPloegen = ploegen
          .filter((p) => p.club_id === dbClub.id)
          .map((p) => ({
            naam: p.naam,
            reeks: reeksById.get(p.reeks_id)?.naam ?? "?",
            rbfa_team_id: p.rbfa_team_id,
          }));
        console.log("Ploegen van deze club in Supabase:", clubPloegen);

        const clubSpelers = spelers.filter((s) => s.club_id === dbClub.id);
        console.log(`Spelers in Supabase voor deze club: ${clubSpelers.length}`);
        console.log(
          "Eerste 15 spelers in Supabase (inclusief evt. 'boen'):",
          [
            ...clubSpelers.filter((s) =>
              JSON.stringify(s).toLowerCase().includes("boen")
            ),
            ...clubSpelers.filter(
              (s) => !JSON.stringify(s).toLowerCase().includes("boen")
            ),
          ].slice(0, 15)
        );
      }
    }

    await sleep(300);
  }

  console.log("\n✅ DRY-RUN KLAAR: 0 rijen gewijzigd in Supabase.");
}

main().catch((err) => {
  console.error("\n❌ FOUT IN KAARTEN DRY-RUN:", err.message);
  process.exit(1);
});