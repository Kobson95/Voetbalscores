import type { APIRoute } from "astro";
import { ALLE_13_REEKSEN, maakClubUrl, maakReeksUrl } from "../lib/reeks-routing";
import { loadVoetbalscoresData, pickField } from "../lib/sheets";
import { bouwAlleSpelersProfielen } from "../lib/spelers";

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

  // 2. Clubs & spelers uit live data
  try {
    const data = await loadVoetbalscoresData();

    if (Array.isArray(data.reeksen)) {
      for (const reeksNaam of data.reeksen) {
        if (reeksNaam) {
          voegToe(maakReeksUrl(reeksNaam), "daily", "0.9");
        }
      }
    }

    if (Array.isArray(data.ploegen)) {
      for (const rec of data.ploegen) {
        const ploegNaam = pickField(rec, ["ploeg", "team", "naam"], "").trim();
        if (ploegNaam) {
          voegToe(maakClubUrl(ploegNaam), "weekly", "0.8");
        }
      }
    }

    const profielen = bouwAlleSpelersProfielen(data);
    for (const speler of profielen) {
      if (speler?.slug) {
        voegToe(`/spelers/${speler.slug}`, "weekly", "0.6");
      }
    }
  } catch {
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