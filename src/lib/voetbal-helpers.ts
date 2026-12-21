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

export function pickField(
  record: Record<string, unknown> | null | undefined,
  candidates: string[],
  fallback = ""
): string {
  if (!record || typeof record !== "object") return fallback;

  const lowerMap = new Map<string, string>();
  const compactMap = new Map<string, string>();

  for (const [key, val] of Object.entries(record)) {
    const k = String(key || "").trim().toLowerCase();
    const v = val === null || val === undefined ? "" : String(val);
    if (k && !lowerMap.has(k)) lowerMap.set(k, v);
    const compact = k.replace(/[\s_-]+/g, "");
    if (compact && !compactMap.has(compact)) compactMap.set(compact, v);
  }

  for (const cand of candidates) {
    const k = String(cand || "").trim().toLowerCase();
    const direct = lowerMap.get(k);
    if (direct !== undefined && direct.trim() !== "") return direct;

    const compact = k.replace(/[\s_-]+/g, "");
    const compacted = compactMap.get(compact);
    if (compacted !== undefined && compacted.trim() !== "") return compacted;
  }

  return fallback;
}

export function toNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : fallback;
  }
  const cleaned = String(value ?? "")
    .replace(",", ".")
    .replace(/[^0-9.-]/g, "")
    .trim();
  if (!cleaned || cleaned === "-" || cleaned === "." || cleaned === "-.") {
    return fallback;
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : fallback;
}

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

const NL_MAANDEN: Record<string, number> = {
  januari: 0, jan: 0, februari: 1, feb: 1, maart: 2, mrt: 2, mar: 2,
  april: 3, apr: 3, mei: 4, may: 4, juni: 5, jun: 5, juli: 6, jul: 6,
  augustus: 7, aug: 7, september: 8, sep: 8, sept: 8, oktober: 9, okt: 9, oct: 9,
  november: 10, nov: 10, december: 11, dec: 11,
};

function inferSeizoenJaar(maandIdx: number, nu = new Date()): number {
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
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return null;

  const isoMatch = cleaned.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[t\s].*)?$/);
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
      : inferSeizoenJaar(maandIdx);
    const d = new Date(Date.UTC(jaar, maandIdx, dag));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const tekstMatch = cleaned.match(/^(\d{1,2})\s+([a-zà-ÿ]+)(?:\s+(\d{2,4}))?$/);
  if (tekstMatch) {
    const dag = Number(tekstMatch[1]);
    const maandIdx = NL_MAANDEN[tekstMatch[2]];
    if (typeof maandIdx === "number") {
      const jaar = tekstMatch[3]
        ? Number(tekstMatch[3]) < 100
          ? 2000 + Number(tekstMatch[3])
          : Number(tekstMatch[3])
        : inferSeizoenJaar(maandIdx);
      const d = new Date(Date.UTC(jaar, maandIdx, dag));
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }

  return null;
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