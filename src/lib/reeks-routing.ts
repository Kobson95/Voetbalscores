export const ALLE_13_REEKSEN = [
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

export function slugifyReeks(naam: string): string {
  return String(naam || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(\d+)(?:de|ste|e)(?=\b|-|_|\s|$)/g, "$1e")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function slugifyClub(naam: string): string {
  return String(naam || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function maakReeksUrl(reeksNaam: string): string {
  const clean = String(reeksNaam || "").trim();
  if (!clean) return "/reeksen";
  return `/reeksen?reeks=${encodeURIComponent(slugifyReeks(clean))}`;
}

export function maakClubUrl(clubNaam: string): string {
  const slug = slugifyClub(clubNaam);
  return slug ? `/clubs/${encodeURIComponent(slug)}` : "/alle-reeksen";
}

export function reeksenKomenOvereen(a: string, b: string): boolean {
  const slugA = slugifyReeks(a);
  const slugB = slugifyReeks(b);
  if (!slugA || !slugB) return false;
  if (slugA === slugB) return true;

  const kortA = slugA
    .split("-")
    .filter((p) => p && p !== "antwerpen")
    .join("-");
  const kortB = slugB
    .split("-")
    .filter((p) => p && p !== "antwerpen")
    .join("-");

  return Boolean(kortA && kortB && kortA === kortB);
}

export function vindJuisteReeks(
  invoer: string,
  beschikbareReeksen: readonly string[] = ALLE_13_REEKSEN
): string {
  const lijst =
    Array.isArray(beschikbareReeksen) && beschikbareReeksen.length > 0
      ? [...beschikbareReeksen]
      : [...ALLE_13_REEKSEN];
  const standaardReeks = lijst[0] ?? ALLE_13_REEKSEN[0];

  const schoon = String(invoer || "").trim();
  if (!schoon) return standaardReeks;

  const exact = lijst.find(
    (r) => r.trim().toLowerCase() === schoon.toLowerCase()
  );
  if (exact) return exact;

  const doelSlug = slugifyReeks(schoon);
  const slugMatch = lijst.find((r) => slugifyReeks(r) === doelSlug);
  if (slugMatch) return slugMatch;

  const fuzzyMatch = lijst.find((r) => reeksenKomenOvereen(r, schoon));
  if (fuzzyMatch) return fuzzyMatch;

  return schoon;
}
