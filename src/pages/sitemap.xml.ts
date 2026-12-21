import type { APIRoute } from "astro";
import {
  ALLE_13_REEKSEN,
  maakClubUrl,
  maakReeksUrl,
  reeksenKomenOvereen,
} from "../lib/reeks-routing";
import {
  laadSpelersStatistieken,
  laadSupabaseBasisData,
  type PloegItem,
} from "../lib/supabase-data";

const SITE_ORIGIN = "https://voetbalscores.be";

interface SitemapEntry {
  loc: string;
  changefreq: "daily" | "weekly";
  priority: string;
}

function escapeXml(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function naarVolledigeUrl(pad: string): string {
  const schoonPad = pad.startsWith("/") ? pad : `/${pad}`;
  return new URL(schoonPad, `${SITE_ORIGIN}/`).toString();
}

function normaliseerSlug(tekst: string): string {
  return String(tekst ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(\d+)(?:de|ste|e)(?=\b|-|_|\s|$)/g, "$1e")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function maakSpelerSlug(naam: string, ploegOfClub: string): string {
  const naamSlug = normaliseerSlug(naam);
  const ploegSlug = normaliseerSlug(ploegOfClub);
  if (!naamSlug) return "";
  return ploegSlug ? `${naamSlug}-${ploegSlug}` : naamSlug;
}

function bepaalPloegNaamVoorSpeler(
  speler: { clubId: string | null; clubNaam: string; reeksNaam: string },
  ploegenPerClubId: Map<string, PloegItem[]>,
  reeksNaamPerId: Map<string, string>
): string {
  const clubId = speler.clubId ?? "";
  const clubPloegen = clubId ? ploegenPerClubId.get(clubId) ?? [] : [];

  if (clubPloegen.length === 1) {
    return String(clubPloegen[0].naam ?? "").trim() || speler.clubNaam;
  }

  if (clubPloegen.length > 1 && speler.reeksNaam) {
    const match = clubPloegen.find((p) => {
      const reeksNaam = reeksNaamPerId.get(p.reeks_id) ?? "";
      return reeksNaam && reeksenKomenOvereen(reeksNaam, speler.reeksNaam);
    });
    if (match?.naam) {
      return String(match.naam).trim();
    }
  }

  return String(speler.clubNaam ?? "").trim();
}

export const GET: APIRoute = async () => {
  const entriesMap = new Map<string, SitemapEntry>();

  const voegToe = (
    pad: string,
    changefreq: "daily" | "weekly",
    priority: string
  ) => {
    const schoon = String(pad || "").trim();
    if (!schoon || schoon.startsWith("/admin")) return;
    const loc = naarVolledigeUrl(schoon);
    if (!entriesMap.has(loc)) {
      entriesMap.set(loc, { loc, changefreq, priority });
    }
  };

  // 1. Hoofdpagina's & alle 13 reeksen
  voegToe("/", "daily", "1.0");
  voegToe("/alle-reeksen", "daily", "0.9");

  for (const reeksNaam of ALLE_13_REEKSEN) {
    voegToe(maakReeksUrl(reeksNaam), "daily", "0.9");
  }

  // 2. Reeksen, ploegen & spelers uit Supabase (actief seizoen)
  try {
    const basis = await laadSupabaseBasisData();

    const actiefSeizoen =
      basis.seizoenen.find((s) => s.is_actief) ?? basis.seizoenen[0] ?? null;
    const gefilterdeReeksen = actiefSeizoen
      ? basis.reeksen.filter((r) => r.seizoen_id === actiefSeizoen.id)
      : basis.reeksen;
    const relevanteReeksen =
      gefilterdeReeksen.length > 0 ? gefilterdeReeksen : basis.reeksen;

    const reeksNaamPerId = new Map<string, string>();
    for (const reeks of relevanteReeksen) {
      const reeksNaam = String(reeks?.naam ?? "").trim();
      if (reeksNaam) {
        reeksNaamPerId.set(reeks.id, reeksNaam);
        voegToe(maakReeksUrl(reeksNaam), "daily", "0.9");
      }
    }

    const relevanteReeksIds = new Set(relevanteReeksen.map((r) => r.id));
    const relevantePloegen =
      relevanteReeksIds.size > 0
        ? basis.ploegen.filter((p) => relevanteReeksIds.has(p.reeks_id))
        : basis.ploegen;

    const ploegenPerClubId = new Map<string, PloegItem[]>();
    for (const ploeg of relevantePloegen) {
      const ploegNaam = String(ploeg?.naam ?? "").trim();
      if (ploegNaam) {
        voegToe(maakClubUrl(ploegNaam), "weekly", "0.8");
      }
      if (ploeg.club_id) {
        const lijst = ploegenPerClubId.get(ploeg.club_id) ?? [];
        lijst.push(ploeg);
        ploegenPerClubId.set(ploeg.club_id, lijst);
      }
    }

    const spelers = await laadSpelersStatistieken(basis.clubs);
    for (const speler of spelers) {
      const naam = String(speler?.naam ?? "").trim();
      if (!naam || naam === "Onbekende speler") continue;

      const ploegOfClub = bepaalPloegNaamVoorSpeler(
        speler,
        ploegenPerClubId,
        reeksNaamPerId
      );
      const slug = maakSpelerSlug(naam, ploegOfClub);
      if (slug) {
        voegToe(`/spelers/${slug}`, "weekly", "0.6");
      }
    }
  } catch (err) {
    console.error("Fout bij bouwen van sitemap vanuit Supabase:", err);
    // Fallback: basispagina's en 13 reeksen blijven altijd in de sitemap staan
  }

  const lastmod = new Date().toISOString().split("T")[0];

  const xmlBody = Array.from(entriesMap.values())
    .map(
      (item) => `  <url>
    <loc>${escapeXml(item.loc)}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>${item.changefreq}</changefreq>
    <priority>${item.priority}</priority>
  </url>`
    )
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${xmlBody}
</urlset>`;

  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
};