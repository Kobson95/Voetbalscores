// src/lib/stats.ts
import type { PloegCoords, VerrijkteWedstrijd } from "./voetbal-helpers";

export interface DerbyInfo {
  isDerby: boolean;
  km: number | null;
}

export interface VerplaatsingRit {
  tegenstander: string;
  datum: string;
  speeldag: number;
  kmEnkel: number;
  kmHeenEnTerug: number;
}

export interface KilometervreterStat {
  ploeg: string;
  aantalUitmatchen: number;
  totaalEnkelKm: number;
  totaalHeenEnTerugKm: number;
  gemiddeldPerUitmatchKm: number;
  kortste: VerplaatsingRit | null;
  langste: VerplaatsingRit | null;
  ritten: VerplaatsingRit[];
}

export interface KlassementRij {
  ploeg: string;
  gespeeld: number;
  winst: number;
  gelijk: number;
  verlies: number;
  dv: number;
  dt: number;
  ds: number;
  uitWinst: number;
  punten: number;
}

export interface PeriodeKlassement {
  periode: 1 | 2 | 3;
  titel: string;
  rangeLabel: string;
  minSpeeldag: number;
  maxSpeeldag: number;
  periodeAfgerond: boolean;
  klassement: KlassementRij[];
  winnaar: string | null;
  doorgeschovenTicketNaar: string | null;
}

function sleutelNaam(naam: string): string {
  return String(naam || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

// Bouwt een snelle opzoekkaart op naam (case-insensitive) naar clubcoördinaten
export function bouwPloegenMap(ploegen: PloegCoords[]): Map<string, PloegCoords> {
  const map = new Map<string, PloegCoords>();
  for (const p of ploegen) {
    const key = sleutelNaam(p.naam);
    if (key && !map.has(key)) {
      map.set(key, p);
    }
  }
  return map;
}

// 1. DERBY-RADAR (Haversine + wegfactor 1.22 voor Vlaanderen)
export function berekenAfstandKm(
  a?: PloegCoords | null,
  b?: PloegCoords | null
): number | null {
  if (
    !a ||
    !b ||
    a.lat === null ||
    a.lng === null ||
    b.lat === null ||
    b.lng === null ||
    !Number.isFinite(a.lat) ||
    !Number.isFinite(a.lng) ||
    !Number.isFinite(b.lat) ||
    !Number.isFinite(b.lng)
  ) {
    return null;
  }

  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;

  const vogelvlucht = R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  const geschatteWegKm = vogelvlucht * 1.22;

  return Math.round(geschatteWegKm * 10) / 10;
}

export function controleerDerby(
  thuisNaam: string,
  uitNaam: string,
  ploegenMap: Map<string, PloegCoords>,
  drempelKm = 8
): DerbyInfo {
  const thuis = ploegenMap.get(sleutelNaam(thuisNaam));
  const uit = ploegenMap.get(sleutelNaam(uitNaam));
  const km = berekenAfstandKm(thuis, uit);

  return {
    isDerby: km !== null && km <= drempelKm,
    km,
  };
}

export function vindWeekendDerbys(
  wedstrijden: VerrijkteWedstrijd[],
  ploegenMap: Map<string, PloegCoords>,
  drempelKm = 8,
  limiet = 6
) {
  return wedstrijden
    .map((w) => {
      const info = controleerDerby(w.thuis, w.uit, ploegenMap, drempelKm);
      return {
        wedstrijd: w,
        km: info.km,
        isDerby: info.isDerby,
      };
    })
    .filter(
      (item): item is { wedstrijd: VerrijkteWedstrijd; km: number; isDerby: true } =>
        item.isDerby && item.km !== null
    )
    .sort((a, b) => a.km - b.km)
    .slice(0, limiet);
}

// 2. KILOMETERVRETER-STATISTIEKEN
export function berekenKilometervreter(
  ploegNaam: string,
  ploegenMap: Map<string, PloegCoords>,
  wedstrijden: VerrijkteWedstrijd[]
): KilometervreterStat {
  const targetKey = sleutelNaam(ploegNaam);
  const eigenPloeg = ploegenMap.get(targetKey);

  const uitWedstrijden = wedstrijden.filter(
    (w) => sleutelNaam(w.uit) === targetKey
  );

  const ritten: VerplaatsingRit[] = [];
  let totaalEnkelKm = 0;

  for (const w of uitWedstrijden) {
    const tegenstanderPloeg = ploegenMap.get(sleutelNaam(w.thuis));
    const kmEnkel = berekenAfstandKm(eigenPloeg, tegenstanderPloeg);
    if (kmEnkel === null) continue;

    const kmHeenEnTerug = Math.round(kmEnkel * 2 * 10) / 10;
    totaalEnkelKm += kmEnkel;

    ritten.push({
      tegenstander: w.thuis,
      datum: w.datum,
      speeldag: w.speeldag,
      kmEnkel,
      kmHeenEnTerug,
    });
  }

  const gesorteerdOpAfstand = [...ritten].sort((a, b) => a.kmEnkel - b.kmEnkel);
  const kortste = gesorteerdOpAfstand[0] ?? null;
  const langste =
    gesorteerdOpAfstand.length > 0
      ? gesorteerdOpAfstand[gesorteerdOpAfstand.length - 1]
      : null;

  const afgerondEnkel = Math.round(totaalEnkelKm * 10) / 10;
  const afgerondHeenTerug = Math.round(totaalEnkelKm * 2 * 10) / 10;
  const gemiddeld =
    ritten.length > 0
      ? Math.round((totaalEnkelKm / ritten.length) * 10) / 10
      : 0;

  return {
    ploeg: ploegNaam,
    aantalUitmatchen: uitWedstrijden.length,
    totaalEnkelKm: afgerondEnkel,
    totaalHeenEnTerugKm: afgerondHeenTerug,
    gemiddeldPerUitmatchKm: gemiddeld,
    kortste,
    langste,
    ritten,
  };
}

export function berekenReeksKilometervreters(
  ploegNamen: string[],
  ploegenMap: Map<string, PloegCoords>,
  wedstrijden: VerrijkteWedstrijd[]
): KilometervreterStat[] {
  return ploegNamen
    .map((naam) => berekenKilometervreter(naam, ploegenMap, wedstrijden))
    .sort(
      (a, b) =>
        b.totaalHeenEnTerugKm - a.totaalHeenEnTerugKm ||
        b.aantalUitmatchen - a.aantalUitmatchen ||
        a.ploeg.localeCompare(b.ploeg, "nl")
    );
}

// 3. PERIODEKLASSEMENTEN & PERIODETITELS (VOLGENS RBFA-SORTERING)
export function berekenKlassementVoorPeriode(
  wedstrijden: VerrijkteWedstrijd[],
  minSpeeldag = 1,
  maxSpeeldag = 999
): KlassementRij[] {
  const tabel = new Map<string, KlassementRij>();
  const verwerkteWedstrijden = new Set<string>();

  const getOfMaak = (naam: string): KlassementRij => {
    const schoonNaam = String(naam || "").replace(/\s+/g, " ").trim();
    const key = sleutelNaam(schoonNaam);
    if (!tabel.has(key)) {
      tabel.set(key, {
        ploeg: schoonNaam,
        gespeeld: 0,
        winst: 0,
        gelijk: 0,
        verlies: 0,
        dv: 0,
        dt: 0,
        ds: 0,
        uitWinst: 0,
        punten: 0,
      });
    }
    return tabel.get(key)!;
  };

  for (const w of wedstrijden) {
    if (!w.gespeeld || w.goalsThuis === null || w.goalsUit === null) continue;
    if (w.speeldag < minSpeeldag || w.speeldag > maxSpeeldag) continue;

    const uniekKey = `${w.speeldag}|${sleutelNaam(w.thuis)}|${sleutelNaam(w.uit)}|${w.goalsThuis}-${w.goalsUit}`;
    if (verwerkteWedstrijden.has(uniekKey)) continue;
    verwerkteWedstrijden.add(uniekKey);

    const thuis = getOfMaak(w.thuis);
    const uit = getOfMaak(w.uit);

    thuis.gespeeld += 1;
    uit.gespeeld += 1;

    thuis.dv += w.goalsThuis;
    thuis.dt += w.goalsUit;
    uit.dv += w.goalsUit;
    uit.dt += w.goalsThuis;

    if (w.goalsThuis > w.goalsUit) {
      thuis.winst += 1;
      thuis.punten += 3;
      uit.verlies += 1;
    } else if (w.goalsThuis < w.goalsUit) {
      uit.winst += 1;
      uit.punten += 3;
      uit.uitWinst += 1;
      thuis.verlies += 1;
    } else {
      thuis.gelijk += 1;
      uit.gelijk += 1;
      thuis.punten += 1;
      uit.punten += 1;
    }
  }

  return Array.from(tabel.values())
    .map((rij) => ({
      ...rij,
      ds: rij.dv - rij.dt,
    }))
    .sort((a, b) => {
      if (b.punten !== a.punten) return b.punten - a.punten;
      if (b.winst !== a.winst) return b.winst - a.winst;
      if (b.ds !== a.ds) return b.ds - a.ds;
      if (b.dv !== a.dv) return b.dv - a.dv;
      if (b.uitWinst !== a.uitWinst) return b.uitWinst - a.uitWinst;
      return a.ploeg.localeCompare(b.ploeg, "nl");
    });
}

export function berekenPeriodetitels(
  reeksWedstrijden: VerrijkteWedstrijd[],
  aantalPloegen?: number
): PeriodeKlassement[] {
  const hoogsteSpeeldagInData = reeksWedstrijden.reduce(
    (max, w) => (w.speeldag > max ? w.speeldag : max),
    0
  );

  const standaardSpeeldagen =
    aantalPloegen && aantalPloegen > 1 ? (aantalPloegen - 1) * 2 : 30;

  const maxDag = Math.max(standaardSpeeldagen, hoogsteSpeeldagInData);

  const grens1 = maxDag === 30 ? 10 : Math.ceil(maxDag / 3);
  const grens2 = maxDag === 30 ? 20 : Math.ceil((maxDag * 2) / 3);

  const vensters: Array<{
    periode: 1 | 2 | 3;
    titel: string;
    min: number;
    max: number;
  }> = [
    { periode: 1, titel: "Periode 1", min: 1, max: grens1 },
    { periode: 2, titel: "Periode 2", min: grens1 + 1, max: grens2 },
    { periode: 3, titel: "Periode 3", min: grens2 + 1, max: maxDag },
  ];

  const verwachtePloegen =
    aantalPloegen && aantalPloegen > 0
      ? aantalPloegen
      : new Set(
          reeksWedstrijden.flatMap((w) => [w.thuis, w.uit]).filter(Boolean)
        ).size;

  const reedsToegekend = new Set<string>();

  return vensters.map((v) => {
    const klassement = berekenKlassementVoorPeriode(
      reeksWedstrijden,
      v.min,
      v.max
    );

    const matchenInVenster = reeksWedstrijden.filter(
      (w) => w.speeldag >= v.min && w.speeldag <= v.max
    );
    const gespeeldeInVenster = matchenInVenster.filter((w) => w.gespeeld);
    const speeldagenInVenster = v.max - v.min + 1;

    const alleGeplandeInVensterGespeeld =
      matchenInVenster.length > 0 &&
      gespeeldeInVenster.length === matchenInVenster.length;

    const elkePloegVolledigePeriode =
      verwachtePloegen > 0 &&
      klassement.length >= verwachtePloegen &&
      klassement.every((r) => r.gespeeld >= speeldagenInVenster);

    const periodeAfgerond =
      gespeeldeInVenster.length > 0 &&
      (elkePloegVolledigePeriode ||
        (alleGeplandeInVensterGespeeld &&
          v.max <= hoogsteSpeeldagInData &&
          gespeeldeInVenster.length >=
            speeldagenInVenster * Math.floor(verwachtePloegen / 2)));

    const winnaar =
      periodeAfgerond && klassement[0] ? klassement[0].ploeg : null;

    let doorgeschovenTicketNaar: string | null = null;
    if (winnaar) {
      const winnaarKey = sleutelNaam(winnaar);
      if (reedsToegekend.has(winnaarKey)) {
        const vervanger = klassement.find(
          (r) => !reedsToegekend.has(sleutelNaam(r.ploeg))
        );
        doorgeschovenTicketNaar = vervanger ? vervanger.ploeg : null;
      } else {
        reedsToegekend.add(winnaarKey);
      }
    }

    return {
      periode: v.periode,
      titel: v.titel,
      rangeLabel: `Speeldag ${v.min}–${v.max}`,
      minSpeeldag: v.min,
      maxSpeeldag: v.max,
      periodeAfgerond,
      klassement,
      winnaar,
      doorgeschovenTicketNaar,
    };
  });
}
