import { supabase } from "./supabase";

export interface SupabaseSeizoen {
  id: string;
  naam: string;
  is_actief: boolean;
}

export interface SupabaseReeks {
  id: string;
  naam: string;
  slug: string | null;
  seizoen_id: string;
}

export interface SupabaseClub {
  id: string;
  naam: string;
  slug: string | null;
}

export interface SupabasePloeg {
  id: string;
  naam: string;
  reeks_id: string;
  club_id: string;
}

export interface SupabaseWedstrijdRij {
  id: string;
  reeks_id: string;
  speeldag?: string | number | null;
  datum?: string | null;
  thuis_ploeg_id?: string | null;
  thuisploeg_id?: string | null;
  uit_ploeg_id?: string | null;
  uitploeg_id?: string | null;
  thuis_score?: number | null;
  uit_score?: number | null;
  goals_thuis?: number | null;
  goals_uit?: number | null;
  status?: string | null;
  created_at?: string | null;
}

export interface BerekendeStandRij {
  rang: number;
  ploeg_id: string;
  ploeg: string;
  gespeeld: number;
  g: number;
  w: number;
  gl: number;
  v: number;
  dv: number;
  dt: number;
  ds: number;
  punten: number;
}

export interface VormMatchItem {
  resultaat: "W" | "G" | "V";
  thuis: string;
  uit: string;
  uitslag: string;
}

export interface VerrijkteSupabaseWedstrijd {
  id: string;
  reeks_id: string;
  speeldagNummer: number;
  speeldagLabel: string;
  datum: string | null;
  thuis_ploeg_id: string;
  uit_ploeg_id: string;
  thuisNaam: string;
  uitNaam: string;
  thuis_score: number | null;
  uit_score: number | null;
  isGespeeld: boolean;
  status: string;
}

async function fetchAlleRijen<T>(
  table: string,
  orderColumn: string,
  ascending: boolean
): Promise<T[]> {
  if (!supabase) return [];

  const pageSize = 1000;
  let from = 0;
  const resultaat: T[] = [];

  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select("*")
      .order(orderColumn, { ascending })
      .range(from, from + pageSize - 1);

    if (error) {
      throw new Error(`Fout bij laden van ${table}: ${error.message}`);
    }

    const batch = (data ?? []) as T[];
    resultaat.push(...batch);

    if (batch.length < pageSize) {
      break;
    }

    from += pageSize;
  }

  return resultaat;
}

export async function laadSupabaseCompetitieData() {
  const [seizoenen, reeksen, clubs, ploegen, wedstrijden] = await Promise.all([
    fetchAlleRijen<SupabaseSeizoen>("seizoenen", "created_at", false),
    fetchAlleRijen<SupabaseReeks>("reeksen", "naam", true),
    fetchAlleRijen<SupabaseClub>("clubs", "naam", true),
    fetchAlleRijen<SupabasePloeg>("ploegen", "naam", true),
    fetchAlleRijen<SupabaseWedstrijdRij>("wedstrijden", "created_at", false),
  ]);

  return { seizoenen, reeksen, clubs, ploegen, wedstrijden };
}

function parseSpeeldagNummer(speeldag: string | number | null | undefined): {
  nummer: number;
  label: string;
} {
  if (typeof speeldag === "number" && Number.isFinite(speeldag)) {
    return { nummer: speeldag, label: `Speeldag ${speeldag}` };
  }
  const tekst = String(speeldag ?? "").trim();
  if (!tekst) {
    return { nummer: 0, label: "Overige" };
  }
  const match = tekst.match(/(\d+)/);
  return {
    nummer: match ? Number(match[1]) : 0,
    label: tekst,
  };
}

function parseScoreWaarde(waarde: unknown): number | null {
  if (waarde === null || waarde === undefined) return null;
  if (typeof waarde === "string" && waarde.trim() === "") return null;
  const n = Number(waarde);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

export function verrijkWedstrijdenVoorReeks(
  reeksId: string,
  ploegen: SupabasePloeg[],
  wedstrijden: SupabaseWedstrijdRij[]
): VerrijkteSupabaseWedstrijd[] {
  const ploegNaamMap = new Map(ploegen.map((p) => [p.id, p.naam]));

  return wedstrijden
    .filter((w) => w.reeks_id === reeksId)
    .map((w) => {
      const thuisId = w.thuis_ploeg_id ?? w.thuisploeg_id ?? "";
      const uitId = w.uit_ploeg_id ?? w.uitploeg_id ?? "";
      const thuisNaam = ploegNaamMap.get(thuisId) ?? "Onbekende thuisploeg";
      const uitNaam = ploegNaamMap.get(uitId) ?? "Onbekende uitploeg";

      const rawThuis =
        w.thuis_score !== undefined && w.thuis_score !== null ? w.thuis_score : w.goals_thuis;
      const rawUit =
        w.uit_score !== undefined && w.uit_score !== null ? w.uit_score : w.goals_uit;

      const ts = parseScoreWaarde(rawThuis);
      const us = parseScoreWaarde(rawUit);

      const isGespeeld = ts !== null && us !== null;
      const sd = parseSpeeldagNummer(w.speeldag);

      return {
        id: w.id,
        reeks_id: w.reeks_id,
        speeldagNummer: sd.nummer,
        speeldagLabel: sd.label,
        datum: w.datum ?? null,
        thuis_ploeg_id: thuisId,
        uit_ploeg_id: uitId,
        thuisNaam,
        uitNaam,
        thuis_score: isGespeeld ? ts : null,
        uit_score: isGespeeld ? us : null,
        isGespeeld,
        status: w.status || (isGespeeld ? "gespeeld" : "gepland"),
      };
    })
    .sort((a, b) => {
      if (a.speeldagNummer !== b.speeldagNummer) {
        return a.speeldagNummer - b.speeldagNummer;
      }
      const dA = a.datum ?? "9999-99-99";
      const dB = b.datum ?? "9999-99-99";
      if (dA !== dB) return dA.localeCompare(dB);
      return a.thuisNaam.localeCompare(b.thuisNaam, "nl");
    });
}

export function berekenStandEnVormVoorReeks(
  reeksId: string,
  ploegen: SupabasePloeg[],
  wedstrijden: SupabaseWedstrijdRij[],
  laatsteVormAantal = 5
): {
  standen: BerekendeStandRij[];
  vormPerPloeg: Record<string, VormMatchItem[]>;
} {
  const reeksPloegen = ploegen.filter((p) => p.reeks_id === reeksId);
  const reeksWedstrijden = verrijkWedstrijdenVoorReeks(reeksId, ploegen, wedstrijden);

  interface StatsAcc {
    ploeg_id: string;
    ploeg: string;
    gespeeld: number;
    w: number;
    gl: number;
    v: number;
    dv: number;
    dt: number;
    punten: number;
    vorm: VormMatchItem[];
  }

  const statsMap = new Map<string, StatsAcc>();

  for (const p of reeksPloegen) {
    statsMap.set(p.id, {
      ploeg_id: p.id,
      ploeg: p.naam,
      gespeeld: 0,
      w: 0,
      gl: 0,
      v: 0,
      dv: 0,
      dt: 0,
      punten: 0,
      vorm: [],
    });
  }

  for (const w of reeksWedstrijden) {
    if (!w.isGespeeld || w.thuis_score === null || w.uit_score === null) {
      continue;
    }

    const thuisStats = statsMap.get(w.thuis_ploeg_id);
    const uitStats = statsMap.get(w.uit_ploeg_id);
    if (!thuisStats || !uitStats) continue;

    const gt = w.thuis_score;
    const gu = w.uit_score;
    const uitslagTekst = `${gt}-${gu}`;

    thuisStats.gespeeld += 1;
    thuisStats.dv += gt;
    thuisStats.dt += gu;

    uitStats.gespeeld += 1;
    uitStats.dv += gu;
    uitStats.dt += gt;

    if (gt > gu) {
      thuisStats.w += 1;
      thuisStats.punten += 3;
      thuisStats.vorm.push({
        resultaat: "W",
        thuis: w.thuisNaam,
        uit: w.uitNaam,
        uitslag: uitslagTekst,
      });

      uitStats.v += 1;
      uitStats.vorm.push({
        resultaat: "V",
        thuis: w.thuisNaam,
        uit: w.uitNaam,
        uitslag: uitslagTekst,
      });
    } else if (gt < gu) {
      uitStats.w += 1;
      uitStats.punten += 3;
      uitStats.vorm.push({
        resultaat: "W",
        thuis: w.thuisNaam,
        uit: w.uitNaam,
        uitslag: uitslagTekst,
      });

      thuisStats.v += 1;
      thuisStats.vorm.push({
        resultaat: "V",
        thuis: w.thuisNaam,
        uit: w.uitNaam,
        uitslag: uitslagTekst,
      });
    } else {
      thuisStats.gl += 1;
      thuisStats.punten += 1;
      thuisStats.vorm.push({
        resultaat: "G",
        thuis: w.thuisNaam,
        uit: w.uitNaam,
        uitslag: uitslagTekst,
      });

      uitStats.gl += 1;
      uitStats.punten += 1;
      uitStats.vorm.push({
        resultaat: "G",
        thuis: w.thuisNaam,
        uit: w.uitNaam,
        uitslag: uitslagTekst,
      });
    }
  }

  const gesorteerd = Array.from(statsMap.values())
    .map((acc) => ({
      ...acc,
      g: acc.gespeeld,
      ds: acc.dv - acc.dt,
    }))
    .sort((a, b) => {
      if (b.punten !== a.punten) return b.punten - a.punten;
      if (b.ds !== a.ds) return b.ds - a.ds;
      if (b.dv !== a.dv) return b.dv - a.dv;
      return a.ploeg.localeCompare(b.ploeg, "nl");
    });

  const standen: BerekendeStandRij[] = gesorteerd.map((item, idx) => ({
    rang: idx + 1,
    ploeg_id: item.ploeg_id,
    ploeg: item.ploeg,
    gespeeld: item.gespeeld,
    g: item.g,
    w: item.w,
    gl: item.gl,
    v: item.v,
    dv: item.dv,
    dt: item.dt,
    ds: item.ds,
    punten: item.punten,
  }));

  const vormPerPloeg: Record<string, VormMatchItem[]> = {};
  for (const item of gesorteerd) {
    vormPerPloeg[item.ploeg] = item.vorm.slice(-laatsteVormAantal);
  }

  return { standen, vormPerPloeg };
}