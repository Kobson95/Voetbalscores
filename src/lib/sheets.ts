export interface SheetUrls {
  ploegen: string;
  wedstrijden: string;
  kaarten: string;
  topschutters: string;
  homepage: string;
  historiek?: string;
}

export interface PloegCoords {
  naam: string;
  reeks: string;
  adres: string;
  lat: number | null;
  lng: number | null;
}

export interface VerrijkteWedstrijd {
  reeks: string;
  datum: string;
  speeldag: number;
  thuis: string;
  uit: string;
  goalsThuis: number | null;
  goalsUit: number | null;
  gespeeld: boolean;
}

export const REEKSEN = [
  "1e Provinciale Antwerpen",
  "2e Provinciale A Antwerpen",
  "2e Provinciale B Antwerpen",
  "3e Provinciale A Antwerpen",
  "3e Provinciale B Antwerpen",
  "3e Provinciale C Antwerpen",
  "4e Provinciale A Antwerpen",
  "4e Provinciale B Antwerpen",
  "4e Provinciale C Antwerpen",
  "4e Provinciale D Antwerpen",
  "4e Provinciale E Antwerpen",
  "4e Provinciale F Antwerpen",
  "4e Provinciale G Antwerpen",
] as const;

export type ReeksNaam = (typeof REEKSEN)[number];

export const STANDAARD_REEKS: ReeksNaam = "1e Provinciale Antwerpen";

const SHEET_ID = "1eUZ9JYIZjl5_e0GUaN44ADchjd_WrSdUbZvkjKFysjk";
const GVIZ_CSV_BASE_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&headers=1`;
const PUB_CSV_BASE_URL =
  "https://docs.google.com/spreadsheets/d/e/2PACX-1vRQOLP-AwfMgOE5RF0zNsBJiMveYqEi1iMjK1ZNn_Gz68WNJVF-DlTDTOVAJN15gxElMoFtrDXRVFDm/pub?single=true&output=csv";

export const SHEET_URLS: SheetUrls = {
  ploegen: `${GVIZ_CSV_BASE_URL}&gid=0`,
  wedstrijden: `${GVIZ_CSV_BASE_URL}&gid=498472764`,
  kaarten: `${GVIZ_CSV_BASE_URL}&gid=1352217337`,
  topschutters: `${GVIZ_CSV_BASE_URL}&gid=1403965200`,
  homepage: `${GVIZ_CSV_BASE_URL}&gid=1211506140`,
};

const PUB_FALLBACK_URLS: Record<string, string> = {
  [SHEET_URLS.ploegen]: `${PUB_CSV_BASE_URL}&gid=0`,
  [SHEET_URLS.wedstrijden]: `${PUB_CSV_BASE_URL}&gid=498472764`,
  [SHEET_URLS.kaarten]: `${PUB_CSV_BASE_URL}&gid=1352217337`,
  [SHEET_URLS.topschutters]: `${PUB_CSV_BASE_URL}&gid=1403965200`,
  [SHEET_URLS.homepage]: `${PUB_CSV_BASE_URL}&gid=1211506140`,
};

function slugifyReeksVergelijk(naam: string): string {
  return String(naam || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(\d+)(?:de|ste|e)(?=\b|-|_|\s|$)/g, "$1e")
    .replace(/\bantwerpen\b/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parseSpeeldagKolom(raw: string): number {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (!digits) return 0;
  const num = parseInt(digits, 10);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

const NL_MAANDEN_SHEET: Record<string, number> = {
  januari: 0,
  jan: 0,
  februari: 1,
  feb: 1,
  maart: 2,
  mrt: 2,
  april: 3,
  apr: 3,
  mei: 4,
  juni: 5,
  jun: 5,
  juli: 6,
  jul: 6,
  augustus: 7,
  aug: 7,
  september: 8,
  sep: 8,
  sept: 8,
  oktober: 9,
  okt: 9,
  november: 10,
  nov: 10,
  december: 11,
  dec: 11,
};

function inferSeizoenJaarSheet(maandIdx: number, nu = new Date()): number {
  const huidigJaar = nu.getUTCFullYear();
  const startJaar = nu.getUTCMonth() >= 6 ? huidigJaar : huidigJaar - 1;
  return maandIdx >= 6 ? startJaar : startJaar + 1;
}

export function parseWedstrijdDatum(raw: string): Date | null {
  const cleaned = String(raw ?? "")
    .toLowerCase()
    .replace(
      /\b(ma|di|wo|do|vr|za|zo|maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)\b/g,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return null;

  const isoMatch = cleaned.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    const d = new Date(
      Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]))
    );
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const slashOrDashMatch = cleaned.match(/^(\d{1,2})[-/](\d{1,2})(?:[-/](\d{2,4}))?$/);
  if (slashOrDashMatch) {
    const dag = Number(slashOrDashMatch[1]);
    const maandIdx = Number(slashOrDashMatch[2]) - 1;
    const jaar = slashOrDashMatch[3]
      ? Number(slashOrDashMatch[3]) < 100
        ? 2000 + Number(slashOrDashMatch[3])
        : Number(slashOrDashMatch[3])
      : inferSeizoenJaarSheet(maandIdx);
    const d = new Date(Date.UTC(jaar, maandIdx, dag));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const tekstMatch = cleaned.match(/^(\d{1,2})\s+([a-zà-ÿ]+)(?:\s+(\d{2,4}))?$/);
  if (tekstMatch) {
    const dag = Number(tekstMatch[1]);
    const maandIdx = NL_MAANDEN_SHEET[tekstMatch[2]];
    if (typeof maandIdx === "number") {
      const jaar = tekstMatch[3]
        ? Number(tekstMatch[3]) < 100
          ? 2000 + Number(tekstMatch[3])
          : Number(tekstMatch[3])
        : inferSeizoenJaarSheet(maandIdx);
      const d = new Date(Date.UTC(jaar, maandIdx, dag));
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }

  return null;
}

export function bepaalActueleSpeeldag(
  wedstrijden: VerrijkteWedstrijd[],
  referentieDatum: Date = new Date()
): number {
  if (!wedstrijden.length) return 1;

  const perSpeeldag = new Map<number, Date[]>();
  for (const w of wedstrijden) {
    if (!w.speeldag || w.speeldag <= 0) continue;
    const parsed = parseWedstrijdDatum(w.datum);
    if (!parsed) continue;
    if (!perSpeeldag.has(w.speeldag)) {
      perSpeeldag.set(w.speeldag, []);
    }
    perSpeeldag.get(w.speeldag)!.push(parsed);
  }

  const gesorteerdeDagen = [...perSpeeldag.entries()].sort((a, b) => a[0] - b[0]);
  if (!gesorteerdeDagen.length) {
    const gespeeldeDagen = wedstrijden
      .filter((w) => w.gespeeld && w.speeldag > 0)
      .map((w) => w.speeldag);
    if (gespeeldeDagen.length) return Math.max(...gespeeldeDagen);
    const nummers = wedstrijden
      .map((w) => w.speeldag)
      .filter((n) => Number.isFinite(n) && n > 0);
    return nummers.length ? Math.min(...nummers) : 1;
  }

  const vandaagStart = Date.UTC(
    referentieDatum.getFullYear(),
    referentieDatum.getMonth(),
    referentieDatum.getDate()
  );
  const dagMs = 24 * 60 * 60 * 1000;

  for (const [speeldagNr, datums] of gesorteerdeDagen) {
    const hoogsteTimestamp = Math.max(...datums.map((d) => d.getTime()));
    const schakelDatum = hoogsteTimestamp + dagMs;

    if (vandaagStart <= schakelDatum) {
      return speeldagNr;
    }
  }

  return gesorteerdeDagen[gesorteerdeDagen.length - 1][0];
}

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const char = csvText[i];
    const nextChar = csvText[i + 1];

    if (inQuotes) {
      if (char === '"' && nextChar === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === "," && !inQuotes) {
      row.push(cell.trim());
      cell = "";
    } else if (char === "\n" || (char === "\r" && nextChar === "\n")) {
      row.push(cell.trim());
      if (row.some((c) => c !== "")) {
        rows.push(row);
      }
      row = [];
      cell = "";
      if (char === "\r") i++;
    } else if (char !== "\r") {
      cell += char;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== "")) {
      rows.push(row);
    }
  }

  return rows;
}

async function fetchCsvText(url: string): Promise<string> {
  const separator = url.includes("?") ? "&" : "?";
  const freshUrl = `${url}${separator}_t=${Date.now()}`;

  const response = await fetch(freshUrl, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Fout bij ophalen CSV (${response.status}): ${url}`);
  }
  return response.text();
}

export async function fetchSheetTable(
  url: string
): Promise<{ headers: string[]; records: Record<string, string>[] }> {
  let text: string;
  try {
    text = await fetchCsvText(url);
  } catch (err) {
    const fallbackUrl = PUB_FALLBACK_URLS[url];
    if (!fallbackUrl) {
      throw err;
    }
    text = await fetchCsvText(fallbackUrl);
  }

  const rows = parseCsvRows(text);
  if (rows.length === 0) {
    return { headers: [], records: [] };
  }

  const headers = rows[0].map((h) => h.replace(/^\uFEFF/, "").trim());
  const records = rows.slice(1).map((r) => {
    const item: Record<string, string> = {};
    headers.forEach((header, idx) => {
      item[header] = r[idx] ?? "";
    });
    return item;
  });

  return { headers, records };
}

export function pickField(
  record: Record<string, string>,
  candidates: string[],
  fallback = ""
): string {
  const lowerEntries = Object.entries(record).map(([k, v]) => [
    k.toLowerCase().trim(),
    v,
  ]);
  for (const candidate of candidates) {
    const match = lowerEntries.find(
      ([k]) => k === candidate.toLowerCase().trim()
    );
    if (match && match[1] !== "") {
      return match[1];
    }
  }
  return fallback;
}

export function parseKeyValueRows(
  records: Record<string, string>[]
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const record of records) {
    const sleutel = pickField(record, ["sleutel", "key", "naam", "veld"], "").trim();
    const waarde = pickField(record, ["waarde", "value", "tekst", "content"], "").trim();
    if (sleutel) {
      map[sleutel] = waarde;
    }
  }
  return map;
}

export function toNumber(val: unknown, fallback = 0): number {
  const cleaned = String(val ?? "").replace(",", ".").trim();
  if (!cleaned || cleaned.toUpperCase() === "NIET GEVONDEN") return fallback;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function parseCoord(val: unknown): number | null {
  const cleaned = String(val ?? "").replace(",", ".").trim();
  if (!cleaned || cleaned.toUpperCase() === "NIET GEVONDEN") return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseOptionalInt(waarde: string): number | null {
  const trimmed = String(waarde ?? "").trim();
  if (trimmed === "") return null;
  const num = Number(trimmed.replace(",", "."));
  return Number.isInteger(num) ? num : null;
}

export function toPloegCoords(record: Record<string, string>): PloegCoords {
  return {
    naam: pickField(record, ["ploeg", "team", "naam"], "").trim(),
    reeks: pickField(record, ["reeks", "divisie", "competitie"], "").trim(),
    adres: pickField(record, ["adres", "address"], "").trim(),
    lat: parseCoord(pickField(record, ["lat", "latitude", "breedtegraad"], "")),
    lng: parseCoord(pickField(record, ["lng", "lon", "longitude", "lengtegraad"], "")),
  };
}

export function verrijkWedstrijdenMetSpeeldag(
  records: Record<string, string>[]
): VerrijkteWedstrijd[] {
  const datumsPerReeks = new Map<string, string[]>();

  for (const r of records) {
    const reeks = pickField(r, ["reeks", "divisie", "competitie"], "").trim();
    const datum = pickField(r, ["datum", "date"], "").trim();
    if (!reeks || !datum) continue;

    if (!datumsPerReeks.has(reeks)) {
      datumsPerReeks.set(reeks, []);
    }
    const lijst = datumsPerReeks.get(reeks)!;
    if (!lijst.includes(datum)) {
      lijst.push(datum);
    }
  }

  return records
    .map((r) => {
      const reeks = pickField(r, ["reeks", "divisie", "competitie"], "").trim();
      const datum = pickField(r, ["datum", "date"], "").trim();
      const thuis = pickField(r, ["thuis", "thuisploeg", "home"], "").trim();
      const uit = pickField(r, ["uit", "uitploeg", "away"], "").trim();

      const goalsThuis = parseOptionalInt(
        pickField(r, ["goals thuis", "thuisscore", "goals_thuis"], "")
      );
      const goalsUit = parseOptionalInt(
        pickField(r, ["goals uit", "uitscore", "goals_uit"], "")
      );

      const explicieteSpeeldag = parseSpeeldagKolom(
        pickField(r, ["speeldag", "speeldag nr", "ronde", "matchday"], "")
      );
      const speeldagLijst = datumsPerReeks.get(reeks) ?? [];
      const speeldagIndex = speeldagLijst.indexOf(datum);
      const speeldag =
        explicieteSpeeldag > 0
          ? explicieteSpeeldag
          : speeldagIndex >= 0
            ? speeldagIndex + 1
            : 0;

      return {
        reeks,
        datum,
        speeldag,
        thuis,
        uit,
        goalsThuis,
        goalsUit,
        gespeeld: goalsThuis !== null && goalsUit !== null,
      };
    })
    .filter((w) => w.thuis !== "" && w.uit !== "");
}

export function filterByReeks(
  records: Record<string, string>[],
  selectedReeks: string,
  type: "ploegen" | "wedstrijden" | "kaarten" | "topschutters" = "ploegen"
): Record<string, string>[] {
  const targetSlug = slugifyReeksVergelijk(selectedReeks);
  const standaardSlug = slugifyReeksVergelijk(STANDAARD_REEKS);

  const filtered = records.filter((record) => {
    const rowReeks = pickField(record, ["reeks", "divisie", "competitie"], "").trim();
    const rowSlug = slugifyReeksVergelijk(rowReeks);

    const matchesReeks = rowSlug ? rowSlug === targetSlug : targetSlug === standaardSlug;
    if (!matchesReeks) return false;

    if (type === "ploegen") {
      return pickField(record, ["ploeg", "team", "naam"], "").trim() !== "";
    }
    if (type === "wedstrijden") {
      const thuis = pickField(record, ["thuis", "thuisploeg", "home"], "").trim();
      const uit = pickField(record, ["uit", "uitploeg", "away"], "").trim();
      return thuis !== "" || uit !== "";
    }
    if (type === "kaarten" || type === "topschutters") {
      return pickField(record, ["speler", "naam", "player"], "").trim() !== "";
    }
    return true;
  });

  if (type === "ploegen") {
    return [...filtered].sort((a, b) => {
      const ptnDiff =
        toNumber(pickField(b, ["punten", "ptn", "pts"], "0"), 0) -
        toNumber(pickField(a, ["punten", "ptn", "pts"], "0"), 0);
      if (ptnDiff !== 0) return ptnDiff;

      const wDiff =
        toNumber(pickField(b, ["w", "gewonnen"], "0"), 0) -
        toNumber(pickField(a, ["w", "gewonnen"], "0"), 0);
      if (wDiff !== 0) return wDiff;

      const dsDiff =
        toNumber(pickField(b, ["ds", "doelsaldo", "saldo"], "0"), 0) -
        toNumber(pickField(a, ["ds", "doelsaldo", "saldo"], "0"), 0);
      if (dsDiff !== 0) return dsDiff;

      const dvDiff =
        toNumber(pickField(b, ["dv", "goals voor", "doelpunten voor"], "0"), 0) -
        toNumber(pickField(a, ["dv", "goals voor", "doelpunten voor"], "0"), 0);
      if (dvDiff !== 0) return dvDiff;

      return pickField(a, ["ploeg", "team", "naam"], "").localeCompare(
        pickField(b, ["ploeg", "team", "naam"], ""),
        "nl"
      );
    });
  }

  if (type === "topschutters") {
    return [...filtered].sort(
      (a, b) =>
        toNumber(pickField(b, ["goals", "doelpunten", "treffers", "aantal"], "0"), 0) -
        toNumber(pickField(a, ["goals", "doelpunten", "treffers", "aantal"], "0"), 0)
    );
  }

  if (type === "kaarten") {
    return [...filtered].sort((a, b) => {
      const roodDiff =
        toNumber(pickField(b, ["rood", "rode kaarten", "red"], "0"), 0) -
        toNumber(pickField(a, ["rood", "rode kaarten", "red"], "0"), 0);
      if (roodDiff !== 0) return roodDiff;
      return (
        toNumber(pickField(b, ["geel", "gele kaarten", "yellow"], "0"), 0) -
        toNumber(pickField(a, ["geel", "gele kaarten", "yellow"], "0"), 0)
      );
    });
  }

  return filtered;
}

export async function loadVoetbalscoresData() {
  const [ploegen, wedstrijden, kaarten, topschutters, homepageResult, historiekResult] =
    await Promise.all([
      fetchSheetTable(SHEET_URLS.ploegen),
      fetchSheetTable(SHEET_URLS.wedstrijden),
      fetchSheetTable(SHEET_URLS.kaarten),
      fetchSheetTable(SHEET_URLS.topschutters),
      fetchSheetTable(SHEET_URLS.homepage).catch(() => ({
        headers: [] as string[],
        records: [] as Record<string, string>[],
      })),
      SHEET_URLS.historiek
        ? fetchSheetTable(SHEET_URLS.historiek).catch(() => ({
            headers: [] as string[],
            records: [] as Record<string, string>[],
          }))
        : Promise.resolve({
            headers: [] as string[],
            records: [] as Record<string, string>[],
          }),
    ]);

  return {
    reeksen: REEKSEN,
    standaardReeks: STANDAARD_REEKS,
    ploegen: ploegen.records,
    wedstrijden: wedstrijden.records,
    kaarten: kaarten.records,
    topschutters: topschutters.records,
    historiek: historiekResult.records,
    homepage: homepageResult.records,
    homepageTeksten: parseKeyValueRows(homepageResult.records),
  };
}