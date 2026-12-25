import { supabase, hasSupabaseConfig } from "./supabase";

export interface SeizoenItem {
  id: string;
  naam: string;
  is_actief: boolean;
}

export interface ReeksItem {
  id: string;
  naam: string;
  slug: string | null;
  seizoen_id: string;
}

export interface ClubItem {
  id: string;
  naam: string;
  slug: string | null;
}

export interface PloegItem {
  id: string;
  naam: string;
  reeks_id: string;
  club_id: string;
}

export interface WedstrijdRauw {
  id: string;
  reeks_id: string;
  speeldag?: string | number | null;
  datum?: string | null;
  aftrap_uur?: string | null;
  thuis_ploeg_id?: string | null;
  thuisploeg_id?: string | null;
  uit_ploeg_id?: string | null;
  uitploeg_id?: string | null;
  thuis_score?: number | null;
  uit_score?: number | null;
  goals_thuis?: number | null;
  goals_uit?: number | null;
  status?: string | null;
}

export interface VerrijkteWedstrijd {
  id: string;
  reeks_id: string;
  speeldagNummer: number | null;
  speeldagLabel: string;
  datum: string | null;
  aftrap_uur: string | null;
  thuisPloegId: string;
  uitPloegId: string;
  thuisNaam: string;
  uitNaam: string;
  thuis_score: number | null;
  uit_score: number | null;
  isGespeeld: boolean;
  status: string;
}

export interface StandenVormItem {
  uitslag: string;
  resultaat: "W" | "G" | "V";
  datum?: string | null;
}

export interface StandRij {
  positie: number;
  ploegId: string;
  ploegNaam: string;
  gespeeld: number;
  winst: number;
  gelijk: number;
  verlies: number;
  doelpuntenVoor: number;
  doelpuntenTegen: number;
  doelsaldo: number;
  punten: number;
  vorm: StandenVormItem[];
}

export interface SpelerStatistiekRij {
  id: string;
  voornaam: string;
  achternaam: string;
  naam: string;
  slug?: string;
  clubId: string | null;
  clubNaam: string;
  ploegId: string | null;
  reeksNaam: string;
  goals: number;
  geel: number;
  rood: number;
  laatsteGeleKaart: string;
}

export function maakSlug(waarde: string): string {
  return String(waarde || "")
    .toLowerCase()
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parseSpeeldagInfo(raw: string | number | null | undefined): {
  nummer: number | null;
  label: string;
} {
  if (raw === null || raw === undefined) {
    return { nummer: null, label: "" };
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const n = Math.trunc(raw);
    return { nummer: n, label: `Speeldag ${n}` };
  }
  const s = String(raw).trim();
  if (!s) return { nummer: null, label: "" };
  const match = s.match(/(\d+)/);
  const nummer = match ? Number(match[1]) : null;
  const label = /^\d+$/.test(s) ? `Speeldag ${s}` : s;
  return { nummer, label };
}

function parseAftrapUur(raw: string | null | undefined): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const match = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  const hh = match[1].padStart(2, "0");
  const mm = match[2];
  const ss = (match[3] || "00").padStart(2, "0");
  if (Number(hh) > 23 || Number(mm) > 59) return null;
  if (hh === "00" && mm === "00" && ss === "00") return null;
  return `${hh}:${mm}`;
}

function leesScores(w: WedstrijdRauw): {
  thuis: number | null;
  uit: number | null;
} {
  const tRaw =
    w.thuis_score !== undefined && w.thuis_score !== null
      ? w.thuis_score
      : w.goals_thuis;
  const uRaw =
    w.uit_score !== undefined && w.uit_score !== null ? w.uit_score : w.goals_uit;

  const thuis =
    tRaw === null || tRaw === undefined || String(tRaw).trim() === ""
      ? null
      : Number(tRaw);
  const uit =
    uRaw === null || uRaw === undefined || String(uRaw).trim() === ""
      ? null
      : Number(uRaw);

  return {
    thuis: thuis !== null && Number.isFinite(thuis) ? Math.trunc(thuis) : null,
    uit: uit !== null && Number.isFinite(uit) ? Math.trunc(uit) : null,
  };
}

async function haalAlleRijenOp<T extends { id?: string }>(
  tabel: string,
  selectKolommen: string,
  orderKolom?: string,
  ascending = true
): Promise<T[]> {
  if (!supabase) return [];
  const pageSize = 1000;
  let from = 0;
  const resultaat: T[] = [];
  const gezieneIds = new Set<string>();

  while (true) {
    let query = supabase
      .from(tabel)
      .select(selectKolommen)
      .range(from, from + pageSize - 1);

    if (orderKolom) {
      query = query.order(orderKolom, { ascending });
      if (orderKolom !== "id") {
        query = query.order("id", { ascending: true });
      }
    } else {
      query = query.order("id", { ascending: true });
    }

    const { data, error } = await query;
    if (error) {
      throw new Error(`Fout bij laden van ${tabel}: ${error.message}`);
    }

    const batch = (data ?? []) as T[];
    for (const rij of batch) {
      const rijId = rij && typeof rij.id === "string" ? rij.id : "";
      if (rijId) {
        if (gezieneIds.has(rijId)) continue;
        gezieneIds.add(rijId);
      }
      resultaat.push(rij);
    }

    if (batch.length < pageSize) break;
    from += pageSize;
  }

  return resultaat;
}

export async function laadSupabaseBasisData() {
  if (!hasSupabaseConfig || !supabase) {
    throw new Error("Supabase is niet geconfigureerd.");
  }

  const [seizoenen, reeksen, clubs, ploegen, wedstrijden] = await Promise.all([
    haalAlleRijenOp<SeizoenItem>("seizoenen", "id, naam, is_actief", "created_at", false),
    haalAlleRijenOp<ReeksItem>("reeksen", "id, naam, slug, seizoen_id", "naam", true),
    haalAlleRijenOp<ClubItem>("clubs", "id, naam, slug", "naam", true),
    haalAlleRijenOp<PloegItem>("ploegen", "id, naam, reeks_id, club_id", "naam", true),
    haalAlleRijenOp<WedstrijdRauw>("wedstrijden", "*", "datum", true),
  ]);

  return {
    seizoenen,
    reeksen,
    clubs,
    ploegen,
    wedstrijden,
  };
}

export async function laadSpelersStatistieken(
  clubs: ClubItem[] = []
): Promise<SpelerStatistiekRij[]> {
  if (!hasSupabaseConfig || !supabase) {
    return [];
  }

  let clubNamen: Record<string, string> = {};
  if (clubs.length > 0) {
    for (const c of clubs) {
      clubNamen[c.id] = c.naam;
    }
  } else {
    const geladenClubs = await haalAlleRijenOp<ClubItem>("clubs", "id, naam, slug", "naam", true);
    for (const c of geladenClubs) {
      clubNamen[c.id] = c.naam;
    }
  }

  interface SpelerRauw {
    id: string;
    club_id?: string | null;
    ploeg_id?: string | null;
    voornaam?: string | null;
    achternaam?: string | null;
    slug?: string | null;
    reeks_naam?: string | null;
    goals?: number | null;
    geel?: number | null;
    rood?: number | null;
    laatste_gele_kaart?: string | null;
  }

  const rijen = await haalAlleRijenOp<SpelerRauw>("spelers", "*", "id", true);

  return rijen.map((s) => {
    const voornaam = String(s.voornaam ?? "").trim();
    const achternaam = String(s.achternaam ?? "").trim();
    const volledigeNaam = `${voornaam} ${achternaam}`.trim() || "Onbekende speler";
    const clubId = s.club_id ?? null;
    const ploegId =
      s.ploeg_id && String(s.ploeg_id).trim() !== ""
        ? String(s.ploeg_id).trim()
        : null;
    const clubNaam = clubId ? clubNamen[clubId] ?? "" : "";

    return {
      id: s.id,
      voornaam,
      achternaam,
      naam: volledigeNaam,
      slug: String(s.slug ?? "").trim(),
      clubId,
      clubNaam,
      ploegId,
      reeksNaam: String(s.reeks_naam ?? "").trim(),
      goals: Number.isFinite(Number(s.goals)) ? Math.trunc(Number(s.goals)) : 0,
      geel: Number.isFinite(Number(s.geel)) ? Math.trunc(Number(s.geel)) : 0,
      rood: Number.isFinite(Number(s.rood)) ? Math.trunc(Number(s.rood)) : 0,
      laatsteGeleKaart: String(s.laatste_gele_kaart ?? "").trim(),
    };
  });
}

export function verrijkWedstrijdenVoorReeks(
  reeksId: string,
  ploegen: PloegItem[],
  wedstrijden: WedstrijdRauw[]
): VerrijkteWedstrijd[] {
  const ploegNamen: Record<string, string> = {};
  for (const p of ploegen) {
    ploegNamen[p.id] = p.naam;
  }

  const gefilterd = wedstrijden
    .filter((w) => w.reeks_id === reeksId)
    .map((w) => {
      const thuisId = w.thuis_ploeg_id ?? w.thuisploeg_id ?? "";
      const uitId = w.uit_ploeg_id ?? w.uitploeg_id ?? "";
      const { thuis, uit } = leesScores(w);
      const statusLower = String(w.status ?? "").trim().toLowerCase();
      const isNietGespeeldStatus =
        statusLower === "uitgesteld" || statusLower === "afgelast";
      const isGespeeld = !isNietGespeeldStatus && thuis !== null && uit !== null;
      const sd = parseSpeeldagInfo(w.speeldag);
      const status =
        w.status && String(w.status).trim() !== ""
          ? String(w.status).trim()
          : isGespeeld
            ? "gespeeld"
            : "gepland";

      return {
        id: w.id,
        reeks_id: w.reeks_id,
        speeldagNummer: sd.nummer,
        speeldagLabel: sd.label,
        datum: w.datum ?? null,
        aftrap_uur: parseAftrapUur(w.aftrap_uur),
        thuisPloegId: thuisId,
        uitPloegId: uitId,
        thuisNaam: ploegNamen[thuisId] ?? "Onbekende ploeg",
        uitNaam: ploegNamen[uitId] ?? "Onbekende ploeg",
        thuis_score: isGespeeld ? thuis : null,
        uit_score: isGespeeld ? uit : null,
        isGespeeld,
        status,
      };
    });

  gefilterd.sort((a, b) => {
    const sdA = a.speeldagNummer ?? 9999;
    const sdB = b.speeldagNummer ?? 9999;
    if (sdA !== sdB) return sdA - sdB;
    const datA = a.datum ?? "";
    const datB = b.datum ?? "";
    if (datA !== datB) return datA.localeCompare(datB);
    const uurA = a.aftrap_uur ?? "99:99";
    const uurB = b.aftrap_uur ?? "99:99";
    if (uurA !== uurB) return uurA.localeCompare(uurB);
    return a.thuisNaam.localeCompare(b.thuisNaam, "nl");
  });

  return gefilterd;
}

export function berekenStandVoorReeks(
  reeksId: string,
  ploegen: PloegItem[],
  wedstrijden: WedstrijdRauw[]
): StandRij[] {
  const reeksPloegen = ploegen.filter((p) => p.reeks_id === reeksId);
  const verrijkt = verrijkWedstrijdenVoorReeks(reeksId, ploegen, wedstrijden);

  interface WerkStand {
    ploegId: string;
    ploegNaam: string;
    gespeeld: number;
    winst: number;
    gelijk: number;
    verlies: number;
    doelpuntenVoor: number;
    doelpuntenTegen: number;
    doelsaldo: number;
    punten: number;
    vormHistorie: Array<{
      uitslag: string;
      resultaat: "W" | "G" | "V";
      datum: string | null;
      speeldagNummer: number | null;
    }>;
  }

  const kaart: Record<string, WerkStand> = {};
  for (const p of reeksPloegen) {
    kaart[p.id] = {
      ploegId: p.id,
      ploegNaam: p.naam,
      gespeeld: 0,
      winst: 0,
      gelijk: 0,
      verlies: 0,
      doelpuntenVoor: 0,
      doelpuntenTegen: 0,
      doelsaldo: 0,
      punten: 0,
      vormHistorie: [],
    };
  }

  for (const w of verrijkt) {
    if (!w.isGespeeld || w.thuis_score === null || w.uit_score === null) {
      continue;
    }

    if (!kaart[w.thuisPloegId]) {
      kaart[w.thuisPloegId] = {
        ploegId: w.thuisPloegId,
        ploegNaam: w.thuisNaam,
        gespeeld: 0,
        winst: 0,
        gelijk: 0,
        verlies: 0,
        doelpuntenVoor: 0,
        doelpuntenTegen: 0,
        doelsaldo: 0,
        punten: 0,
        vormHistorie: [],
      };
    }

    if (!kaart[w.uitPloegId]) {
      kaart[w.uitPloegId] = {
        ploegId: w.uitPloegId,
        ploegNaam: w.uitNaam,
        gespeeld: 0,
        winst: 0,
        gelijk: 0,
        verlies: 0,
        doelpuntenVoor: 0,
        doelpuntenTegen: 0,
        doelsaldo: 0,
        punten: 0,
        vormHistorie: [],
      };
    }

    const thuis = kaart[w.thuisPloegId];
    const uit = kaart[w.uitPloegId];
    const gt = w.thuis_score;
    const gu = w.uit_score;

    thuis.gespeeld += 1;
    uit.gespeeld += 1;
    thuis.doelpuntenVoor += gt;
    thuis.doelpuntenTegen += gu;
    uit.doelpuntenVoor += gu;
    uit.doelpuntenTegen += gt;

    let thuisRes: "W" | "G" | "V" = "G";
    let uitRes: "W" | "G" | "V" = "G";

    if (gt > gu) {
      thuis.winst += 1;
      thuis.punten += 3;
      uit.verlies += 1;
      thuisRes = "W";
      uitRes = "V";
    } else if (gt < gu) {
      uit.winst += 1;
      uit.punten += 3;
      thuis.verlies += 1;
      thuisRes = "V";
      uitRes = "W";
    } else {
      thuis.gelijk += 1;
      uit.gelijk += 1;
      thuis.punten += 1;
      uit.punten += 1;
      thuisRes = "G";
      uitRes = "G";
    }

    thuis.vormHistorie.push({
      uitslag: `${gt}-${gu}`,
      resultaat: thuisRes,
      datum: w.datum,
      speeldagNummer: w.speeldagNummer,
    });
    uit.vormHistorie.push({
      uitslag: `${gu}-${gt}`,
      resultaat: uitRes,
      datum: w.datum,
      speeldagNummer: w.speeldagNummer,
    });
  }

  const rijen: StandRij[] = Object.values(kaart).map((item) => {
    const vormGesorteerd = [...item.vormHistorie].sort((a, b) => {
      const sdA = a.speeldagNummer ?? 0;
      const sdB = b.speeldagNummer ?? 0;
      if (sdA !== sdB) return sdA - sdB;
      return (a.datum ?? "").localeCompare(b.datum ?? "");
    });

    return {
      positie: 0,
      ploegId: item.ploegId,
      ploegNaam: item.ploegNaam,
      gespeeld: item.gespeeld,
      winst: item.winst,
      gelijk: item.gelijk,
      verlies: item.verlies,
      doelpuntenVoor: item.doelpuntenVoor,
      doelpuntenTegen: item.doelpuntenTegen,
      doelsaldo: item.doelpuntenVoor - item.doelpuntenTegen,
      punten: item.punten,
      vorm: vormGesorteerd.slice(-5).map((v) => ({
        uitslag: v.uitslag,
        resultaat: v.resultaat,
        datum: v.datum,
      })),
    };
  });

  rijen.sort((a, b) => {
    if (b.punten !== a.punten) return b.punten - a.punten;
    if (b.winst !== a.winst) return b.winst - a.winst;
    if (b.doelsaldo !== a.doelsaldo) return b.doelsaldo - a.doelsaldo;
    if (b.doelpuntenVoor !== a.doelpuntenVoor) {
      return b.doelpuntenVoor - a.doelpuntenVoor;
    }
    return a.ploegNaam.localeCompare(b.ploegNaam, "nl");
  });

  rijen.forEach((rij, index) => {
    rij.positie = index + 1;
  });

  return rijen;
}