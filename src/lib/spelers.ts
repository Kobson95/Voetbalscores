import { pickField, toNumber } from "./sheets";

export interface SpelerSeizoenStat {
  seizoen: string;
  ploeg: string;
  reeks: string;
  goals: number;
  geel: number;
  rood: number;
}

export interface PloegmaatSamenvatting {
  slug: string;
  naam: string;
  goals: number;
  geel: number;
  rood: number;
}

export interface SpelerProfiel {
  slug: string;
  naam: string;
  initialen: string;
  ploeg: string;
  reeks: string;
  seizoen: string;
  goals: number;
  geel: number;
  rood: number;
  ploegGoalsVoor: number;
  aandeelPloegGoalsPct: number | null;
  topschuttersRangReeks: number | null;
  seizoenen: SpelerSeizoenStat[];
  ploegmaats: PloegmaatSamenvatting[];
}

export function bepaalHuidigSeizoen(nu = new Date()): string {
  const jaar = nu.getFullYear();
  const startJaar = nu.getMonth() >= 6 ? jaar : jaar - 1;
  return `${startJaar}-${startJaar + 1}`;
}

function normaliseerSleutel(tekst: string): string {
  return String(tekst || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function maakSpelerSlug(naam: string, ploeg: string): string {
  const naamSlug = normaliseerSleutel(naam);
  const ploegSlug = normaliseerSleutel(ploeg);
  return ploegSlug ? `${naamSlug}-${ploegSlug}` : naamSlug;
}

export function maakSpelerUrl(naam: string, ploeg: string): string {
  return `/spelers/${maakSpelerSlug(naam, ploeg)}`;
}

function maakInitialen(naam: string): string {
  const delen = String(naam || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (delen.length === 0) return "?";
  if (delen.length === 1) return delen[0].slice(0, 2).toUpperCase();
  return `${delen[0][0]}${delen[delen.length - 1][0]}`.toUpperCase();
}

function normaliseerReeksSleutel(reeks: string): string {
  return String(reeks || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(\d+)(de|ste|e)\b/g, "$1e")
    .replace(/\bantwerpen\b/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

interface BouwSpelersInput {
  ploegen: Record<string, string>[];
  topschutters: Record<string, string>[];
  kaarten: Record<string, string>[];
  historiek?: Record<string, string>[];
  huidigSeizoen?: string;
}

export function bouwAlleSpelersProfielen({
  ploegen,
  topschutters,
  kaarten,
  historiek = [],
  huidigSeizoen = bepaalHuidigSeizoen(),
}: BouwSpelersInput): SpelerProfiel[] {
  // 1. Doelpunten voor (DV) per ploeg verzamelen uit de ploegen-sheet
  const ploegDvMap = new Map<string, number>();
  const ploegReeksMap = new Map<string, string>();

  for (const row of ploegen) {
    const ploeg = pickField(row, ["ploeg", "team", "naam"], "").trim();
    const reeks = pickField(row, ["reeks", "divisie", "competitie"], "").trim();
    if (!ploeg) continue;

    const sleutel = normaliseerSleutel(ploeg);
    const dv = toNumber(
      pickField(row, ["dv", "goals voor", "doelpunten voor"], "0"),
      0
    );
    ploegDvMap.set(sleutel, dv);
    if (reeks) {
      ploegReeksMap.set(sleutel, reeks);
    }
  }

  // 2. Spelers samenvoegen uit topschutters + kaarten op basis van speler + ploeg
  const spelersMap = new Map<
    string,
    {
      slug: string;
      naam: string;
      ploeg: string;
      reeks: string;
      goals: number;
      geel: number;
      rood: number;
    }
  >();

  const upsertSpeler = (naam: string, ploeg: string, reeks: string) => {
    const slug = maakSpelerSlug(naam, ploeg);
    let bestaand = spelersMap.get(slug);
    if (!bestaand) {
      bestaand = {
        slug,
        naam,
        ploeg,
        reeks: reeks || ploegReeksMap.get(normaliseerSleutel(ploeg)) || "",
        goals: 0,
        geel: 0,
        rood: 0,
      };
      spelersMap.set(slug, bestaand);
    } else if (!bestaand.reeks && reeks) {
      bestaand.reeks = reeks;
    }
    return bestaand;
  };

  for (const row of topschutters) {
    const naam = pickField(row, ["speler", "naam", "player"], "").trim();
    const ploeg = pickField(row, ["ploeg", "team", "club"], "").trim();
    const reeks = pickField(row, ["reeks", "divisie", "competitie"], "").trim();
    if (!naam || !ploeg) continue;

    const speler = upsertSpeler(naam, ploeg, reeks);
    speler.goals += toNumber(pickField(row, ["goals", "doelpunten"], "0"), 0);
  }

  for (const row of kaarten) {
    const naam = pickField(row, ["speler", "naam", "player"], "").trim();
    const ploeg = pickField(row, ["ploeg", "team", "club"], "").trim();
    const reeks = pickField(row, ["reeks", "divisie", "competitie"], "").trim();
    if (!naam || !ploeg) continue;

    const speler = upsertSpeler(naam, ploeg, reeks);
    speler.geel += toNumber(pickField(row, ["geel", "gele kaarten"], "0"), 0);
    speler.rood += toNumber(pickField(row, ["rood", "rode kaarten"], "0"), 0);
  }

  const alleBasisSpelers = Array.from(spelersMap.values());

  // 3. Topschutters-rang per reeks berekenen (met gedeelde plaatsen bij gelijk aantal goals)
  const topschuttersPerReeks = new Map<string, typeof alleBasisSpelers>();
  for (const s of alleBasisSpelers) {
    if (s.goals <= 0 || !s.reeks) continue;
    const rKey = normaliseerReeksSleutel(s.reeks);
    if (!topschuttersPerReeks.has(rKey)) {
      topschuttersPerReeks.set(rKey, []);
    }
    topschuttersPerReeks.get(rKey)!.push(s);
  }

  const rangMap = new Map<string, number>();
  for (const lijst of topschuttersPerReeks.values()) {
    lijst.sort((a, b) => b.goals - a.goals || a.naam.localeCompare(b.naam, "nl"));
    let huidigeRang = 1;
    lijst.forEach((speler, idx) => {
      if (idx > 0 && speler.goals < lijst[idx - 1].goals) {
        huidigeRang = idx + 1;
      }
      rangMap.set(speler.slug, huidigeRang);
    });
  }

  // 4. Optionele historiek per speler (voor volgend seizoen en verder)
  const historiekPerNaam = new Map<string, SpelerSeizoenStat[]>();
  for (const row of historiek) {
    const naam = pickField(row, ["speler", "naam", "player"], "").trim();
    const seizoen = pickField(row, ["seizoen", "season", "jaar"], "").trim();
    if (!naam || !seizoen) continue;

    const naamSleutel = normaliseerSleutel(naam);
    if (!historiekPerNaam.has(naamSleutel)) {
      historiekPerNaam.set(naamSleutel, []);
    }
    historiekPerNaam.get(naamSleutel)!.push({
      seizoen,
      ploeg: pickField(row, ["ploeg", "team", "club"], "").trim(),
      reeks: pickField(row, ["reeks", "divisie", "competitie"], "").trim(),
      goals: toNumber(pickField(row, ["goals", "doelpunten"], "0"), 0),
      geel: toNumber(pickField(row, ["geel", "gele kaarten"], "0"), 0),
      rood: toNumber(pickField(row, ["rood", "rode kaarten"], "0"), 0),
    });
  }

  // 5. Spelers groeperen per ploeg voor "Ook bij [Ploeg]"
  const spelersPerPloeg = new Map<string, typeof alleBasisSpelers>();
  for (const s of alleBasisSpelers) {
    const pKey = normaliseerSleutel(s.ploeg);
    if (!spelersPerPloeg.has(pKey)) {
      spelersPerPloeg.set(pKey, []);
    }
    spelersPerPloeg.get(pKey)!.push(s);
  }

  // 6. Volledige profielen samenstellen
  return alleBasisSpelers.map((s) => {
    const ploegSleutel = normaliseerSleutel(s.ploeg);
    const ploegGoalsVoor = ploegDvMap.get(ploegSleutel) ?? 0;
    const aandeelPloegGoalsPct =
      s.goals > 0 && ploegGoalsVoor > 0
        ? Math.min(100, Math.round((s.goals / ploegGoalsVoor) * 100))
        : null;

    const oudereSeizoenen = (historiekPerNaam.get(normaliseerSleutel(s.naam)) ?? [])
      .filter((item) => item.seizoen !== huidigSeizoen)
      .sort((a, b) => b.seizoen.localeCompare(a.seizoen));

    const seizoenen: SpelerSeizoenStat[] = [
      {
        seizoen: huidigSeizoen,
        ploeg: s.ploeg,
        reeks: s.reeks,
        goals: s.goals,
        geel: s.geel,
        rood: s.rood,
      },
      ...oudereSeizoenen,
    ];

    const ploegmaats: PloegmaatSamenvatting[] = (spelersPerPloeg.get(ploegSleutel) ?? [])
      .filter((m) => m.slug !== s.slug)
      .sort(
        (a, b) =>
          b.goals - a.goals ||
          b.geel + b.rood * 2 - (a.geel + a.rood * 2) ||
          a.naam.localeCompare(b.naam, "nl")
      )
      .slice(0, 8)
      .map((m) => ({
        slug: m.slug,
        naam: m.naam,
        goals: m.goals,
        geel: m.geel,
        rood: m.rood,
      }));

    return {
      slug: s.slug,
      naam: s.naam,
      initialen: maakInitialen(s.naam),
      ploeg: s.ploeg,
      reeks: s.reeks,
      seizoen: huidigSeizoen,
      goals: s.goals,
      geel: s.geel,
      rood: s.rood,
      ploegGoalsVoor,
      aandeelPloegGoalsPct,
      topschuttersRangReeks: rangMap.get(s.slug) ?? null,
      seizoenen,
      ploegmaats,
    };
  });
}

export function vindSpelerOpSlug(
  profielen: SpelerProfiel[],
  slug: string
): SpelerProfiel | undefined {
  const doel = normaliseerSleutel(slug);
  return profielen.find((p) => p.slug === doel);
}