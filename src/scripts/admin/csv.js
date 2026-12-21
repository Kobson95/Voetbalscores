import { supabase } from "../../lib/supabase";
import {
  state,
  schoonTekst,
  escapeHtml,
  normNaam,
  maakSlug,
  stripTeamLetter,
  toonToast,
  zetMelding,
  parseSpeeldagNummer,
  parseDatumNaarIso,
} from "./state.js";

let reloadData = async () => {};

export function setCsvReloadHandler(fn) {
  reloadData = fn;
}

// =====================================================================
      // CSV PARSER & BACKUP EXPORTS
      // =====================================================================
      function parseCsv(tekst) {
        const cleanRaw = String(tekst ?? "").replace(/^\uFEFF/, "");
        const eersteRegel = cleanRaw.split(/\r?\n/).find((l) => l.trim().length > 0) || "";
        const semiCount = (eersteRegel.match(/;/g) || []).length;
        const commaCount = (eersteRegel.match(/,/g) || []).length;
        const delim = semiCount >= commaCount ? ";" : ",";

        const rows = [];
        let row = [];
        let cell = "";
        let inQuotes = false;

        for (let i = 0; i < cleanRaw.length; i++) {
          const ch = cleanRaw[i];
          const next = cleanRaw[i + 1];
          if (inQuotes) {
            if (ch === '"' && next === '"') {
              cell += '"';
              i++;
            } else if (ch === '"') {
              inQuotes = false;
            } else {
              cell += ch;
            }
          } else if (ch === '"') {
            inQuotes = true;
          } else if (ch === delim) {
            row.push(cell.trim());
            cell = "";
          } else if (ch === "\n" || (ch === "\r" && next === "\n")) {
            row.push(cell.trim());
            if (row.some((c) => c !== "")) rows.push(row);
            row = [];
            cell = "";
            if (ch === "\r") i++;
          } else if (ch !== "\r") {
            cell += ch;
          }
        }
        if (cell.length > 0 || row.length > 0) {
          row.push(cell.trim());
          if (row.some((c) => c !== "")) rows.push(row);
        }
        return rows;
      }

      function koppelBestandAanTextarea(fileInputId, textareaId) {
        const fileEl = document.getElementById(fileInputId);
        const textEl = document.getElementById(textareaId);
        if (!fileEl || !textEl) return;
        fileEl.addEventListener("change", () => {
          const file = fileEl.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = () => {
            textEl.value = String(reader.result || "");
            toonToast(`Bestand "${file.name}" ingeladen ✓`, "info");
          };
          reader.readAsText(file, "utf-8");
        });
      }

      function downloadCsvBackup(type) {
        let lines = [];
        const filename = `voetbalscores_${type}_${new Date().toISOString().slice(0, 10)}.csv`;

        if (type === "wedstrijden") {
          lines.push("Speeldag;Reeks;Datum;Uur;Thuis;Uit;Goals Thuis;Goals Uit;Status");
          for (const w of state.wedstrijden) {
            const rks = state.maps.reeksenById.get(w.reeks_id)?.naam || "";
            const th = state.maps.ploegenById.get(w.thuis_ploeg_id)?.naam || "";
            const ui = state.maps.ploegenById.get(w.uit_ploeg_id)?.naam || "";
            lines.push(
              [
                parseSpeeldagNummer(w.speeldag),
                rks,
                w.datum || "",
                w.aftrap_uur || "",
                th,
                ui,
                w.thuis_score ?? "",
                w.uit_score ?? "",
                w.status || "gepland",
              ].join(";")
            );
          }
        } else if (type === "topschutters") {
          lines.push("Reeks;Ploeg;Speler;Doelpunten");
          const perReeksPloegSpeler = new Map();
          for (const d of state.doelpunten) {
            if (d.is_owngoal || !d.speler_id || !d.ploeg_id) continue;
            const match = state.maps.wedstrijdenById.get(d.wedstrijd_id);
            const rks = match ? state.maps.reeksenById.get(match.reeks_id)?.naam || "" : "";
            const pl = state.maps.ploegenById.get(d.ploeg_id)?.naam || "";
            const sp = state.maps.spelersById.get(d.speler_id);
            if (!sp) continue;
            const key = `${rks}|${d.ploeg_id}|${d.speler_id}`;
            const cur = perReeksPloegSpeler.get(key) || {
              reeks: rks,
              ploeg: pl,
              speler: `${sp.voornaam} ${sp.achternaam}`.trim(),
              goals: 0,
            };
            cur.goals += 1;
            perReeksPloegSpeler.set(key, cur);
          }
          for (const row of perReeksPloegSpeler.values()) {
            lines.push([row.reeks, row.ploeg, row.speler, row.goals].join(";"));
          }
        } else if (type === "kaarten") {
          lines.push("Reeks;Speler;Ploeg;Geel;Rood;Laatste Gele Kaart");
          for (const s of state.spelers.filter(
            (x) => Number(x.geel || 0) > 0 || Number(x.rood || 0) > 0
          )) {
            const ploeg = s.ploeg_id ? state.maps.ploegenById.get(s.ploeg_id)?.naam || "" : "";
            const club = state.maps.clubsById.get(s.club_id)?.naam || "";
            lines.push(
              [
                s.reeks_naam || "",
                `${s.voornaam} ${s.achternaam}`.trim(),
                ploeg || club,
                s.geel || 0,
                s.rood || 0,
                s.laatste_gele_kaart || "",
              ].join(";")
            );
          }
        } else if (type === "clubs") {
          lines.push("Club;Stamnummer;Adres;Lat;Lng;Ploegen");
          for (const c of state.clubs) {
            const pls = (state.maps.ploegenByClub.get(c.id) || []).map((p) => p.naam).join(" | ");
            lines.push(
              [c.naam, c.stamnummer || "", `"${(c.adres || "").replace(/"/g, '""')}"`, c.lat ?? "", c.lng ?? "", pls].join(";")
            );
          }
        }

        const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
          type: "text/csv;charset=utf-8;",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        toonToast(`${filename} gedownload ✓`, "ok");
      }

      // =====================================================================
      // MATCHING HELPERS VOOR CSV-IMPORTS
      // =====================================================================
      function zoekReeksOpNaam(naam) {
        const n = normNaam(naam);
        if (!n) return null;
        return (
          state.reeksen.find((r) => normNaam(r.naam) === n) ||
          state.reeksen.find((r) => normNaam(r.naam).startsWith(n)) ||
          null
        );
      }

      function zoekPloegInReeks(reeksId, ploegNaam) {
        const n = normNaam(ploegNaam);
        if (!n) return null;
        const lijst = reeksId ? state.maps.ploegenByReeks.get(reeksId) || [] : state.ploegen;
        return (
          lijst.find((p) => normNaam(p.naam) === n) ||
          lijst.find((p) => normNaam(stripTeamLetter(p.naam)) === normNaam(stripTeamLetter(ploegNaam))) ||
          null
        );
      }

      function zoekClubOpNaam(naam) {
        const n = normNaam(naam);
        const basis = normNaam(stripTeamLetter(naam));
        if (!n) return null;
        return (
          state.clubs.find((c) => normNaam(c.naam) === n) ||
          state.clubs.find((c) => normNaam(c.naam) === basis) ||
          state.clubs.find((c) => normNaam(stripTeamLetter(c.naam)) === basis) ||
          null
        );
      }

      function splitsSpelerNaam(volledigeNaam) {
        const schoon = schoonTekst(volledigeNaam);
        const delen = schoon.split(" ");
        if (delen.length <= 1) return { voornaam: schoon, achternaam: "" };
        return {
          voornaam: delen[0],
          achternaam: delen.slice(1).join(" "),
        };
      }

      function zoekBestaandeSpeler(ploegId, clubId, volledigeNaam) {
        const doel = normNaam(volledigeNaam);
        if (ploegId) {
          const ploegSpelers = state.maps.spelersByPloeg.get(ploegId) || [];
          const hit =
            ploegSpelers.find((s) => normNaam(`${s.voornaam} ${s.achternaam}`) === doel) ||
            ploegSpelers.find((s) => normNaam(`${s.achternaam} ${s.voornaam}`) === doel);
          if (hit) return hit;
        }
        const kandidaten = clubId ? state.maps.spelersByClub.get(clubId) || [] : state.spelers;
        return (
          kandidaten.find((s) => normNaam(`${s.voornaam} ${s.achternaam}`) === doel) ||
          kandidaten.find((s) => normNaam(`${s.achternaam} ${s.voornaam}`) === doel) ||
          null
        );
      }

      // =====================================================================
      // BLOK 1: WEDSTRIJDEN CSV CONTROLE & BATCH IMPORT
      // =====================================================================
      function controleerWedstrijdenCsv() {
        const raw = document.getElementById("wedstrijd-csv-text")?.value || "";
        const rows = parseCsv(raw);
        const body = document.getElementById("wedstrijd-csv-preview-body");
        const wrap = document.getElementById("wedstrijd-csv-preview-wrap");
        const btn = document.getElementById("wedstrijd-csv-import-btn");
        if (!body || !wrap || !btn) return;

        if (rows.length < 2) {
          zetMelding("wedstrijd-csv-msg", "Plak eerst CSV-rijen inclusief kopregel.", "error");
          return;
        }

        const header = rows[0].map((h) => normNaam(h));
        const idxSd = header.findIndex((h) => h.includes("speeldag"));
        const idxRks = header.findIndex((h) => h.includes("reeks"));
        const idxDat = header.findIndex((h) => h.includes("datum"));
        const idxTh = header.findIndex((h) => h === "thuis" || h.includes("thuisploeg"));
        const idxUi = header.findIndex((h) => h === "uit" || h.includes("uitploeg"));
        const idxGt = header.findIndex((h) => h.includes("goals thuis") || h === "thuis_score");
        const idxGu = header.findIndex((h) => h.includes("goals uit") || h === "uit_score");

        if (idxRks === -1 || idxTh === -1 || idxUi === -1) {
          zetMelding("wedstrijd-csv-msg", "Vereiste kolommen ontbreken: Reeks, Thuis, Uit.", "error");
          return;
        }

        const geldig = [];
        let fouten = 0;

        for (let i = 1; i < rows.length; i++) {
          const r = rows[i];
          const reeks = zoekReeksOpNaam(r[idxRks]);
          const thuis = reeks ? zoekPloegInReeks(reeks.id, r[idxTh]) : null;
          const uit = reeks ? zoekPloegInReeks(reeks.id, r[idxUi]) : null;
          const sd = idxSd !== -1 ? parseSpeeldagNummer(r[idxSd]) : 1;
          const datum = idxDat !== -1 ? parseDatumNaarIso(r[idxDat]) : "";
          const gtRaw = idxGt !== -1 ? schoonTekst(r[idxGt]) : "";
          const guRaw = idxGu !== -1 ? schoonTekst(r[idxGu]) : "";
          const gt = gtRaw !== "" && !Number.isNaN(Number(gtRaw)) ? Math.trunc(Number(gtRaw)) : null;
          const gu = guRaw !== "" && !Number.isNaN(Number(guRaw)) ? Math.trunc(Number(guRaw)) : null;

          if (!reeks || !thuis || !uit || !datum) {
            fouten++;
            continue;
          }

          geldig.push({
            reeks_id: reeks.id,
            reeksNaam: reeks.naam,
            speeldag: sd || 1,
            datum,
            thuis_ploeg_id: thuis.id,
            thuisNaam: thuis.naam,
            uit_ploeg_id: uit.id,
            uitNaam: uit.naam,
            thuis_score: gt,
            uit_score: gu,
            status: gt !== null && gu !== null ? "afgelopen" : "gepland",
          });
        }

        state.csvReady.wedstrijden = geldig;
        btn.disabled = geldig.length === 0;
        wrap.hidden = geldig.length === 0;

        body.innerHTML = geldig
          .slice(0, 40)
          .map(
            (g) => `
            <tr>
              <td>${g.speeldag}</td>
              <td>${escapeHtml(g.reeksNaam)}</td>
              <td>${escapeHtml(g.datum)}</td>
              <td>${escapeHtml(g.thuisNaam)}</td>
              <td>${escapeHtml(g.uitNaam)}</td>
              <td>${g.thuis_score !== null ? `${g.thuis_score} - ${g.uit_score}` : "-"}</td>
              <td>${g.status}</td>
            </tr>`
          )
          .join("");

        zetMelding(
          "wedstrijd-csv-msg",
          `${geldig.length} geldige wedstrijden klaar voor import${fouten ? ` (${fouten} rijen overgeslagen)` : ""}.`,
          geldig.length > 0 ? "ok" : "error"
        );
      }

      async function importeerWedstrijdenCsv() {
        const items = state.csvReady.wedstrijden;
        if (!supabase || !items.length) return;

        const btn = document.getElementById("wedstrijd-csv-import-btn");
        if (btn) btn.disabled = true;

        const bestaandMap = new Map();
        for (const w of state.wedstrijden) {
          const key = `${w.reeks_id}|${parseSpeeldagNummer(w.speeldag)}|${w.thuis_ploeg_id}|${w.uit_ploeg_id}`;
          bestaandMap.set(key, w.id);
        }

        const teInserten = [];
        const teUpdaten = [];

        for (const it of items) {
          const key = `${it.reeks_id}|${it.speeldag}|${it.thuis_ploeg_id}|${it.uit_ploeg_id}`;
          const dbRow = {
            reeks_id: it.reeks_id,
            speeldag: it.speeldag,
            datum: it.datum,
            thuis_ploeg_id: it.thuis_ploeg_id,
            uit_ploeg_id: it.uit_ploeg_id,
            thuis_score: it.thuis_score,
            uit_score: it.uit_score,
            status: it.status,
          };
          const bestaandId = bestaandMap.get(key);
          if (bestaandId) {
            teUpdaten.push({ id: bestaandId, ...dbRow });
          } else {
            teInserten.push(dbRow);
          }
        }

        try {
          const batchSize = 250;
          for (let i = 0; i < teInserten.length; i += batchSize) {
            const chunk = teInserten.slice(i, i + batchSize);
            zetMelding(
              "wedstrijd-csv-msg",
              `Nieuwe matchen importeren (${Math.min(i + batchSize, teInserten.length)}/${teInserten.length})...`,
              "info"
            );
            const { error } = await supabase.from("wedstrijden").insert(chunk);
            if (error) throw error;
          }

          for (let i = 0; i < teUpdaten.length; i += batchSize) {
            const chunk = teUpdaten.slice(i, i + batchSize);
            zetMelding(
              "wedstrijd-csv-msg",
              `Bestaande matchen bijwerken (${Math.min(i + batchSize, teUpdaten.length)}/${teUpdaten.length})...`,
              "info"
            );
            const { error } = await supabase.from("wedstrijden").upsert(chunk, { onConflict: "id" });
            if (error) throw error;
          }

          await reloadData();
          zetMelding(
            "wedstrijd-csv-msg",
            `Klaar! ${teInserten.length} toegevoegd, ${teUpdaten.length} bijgewerkt ✓`,
            "ok"
          );
          toonToast("Wedstrijden succesvol geïmporteerd ✓", "ok");
        } catch (err) {
          console.error(err);
          zetMelding("wedstrijd-csv-msg", `Importfout: ${err?.message || err}`, "error");
        } finally {
          if (btn) btn.disabled = false;
        }
      }

      // =====================================================================
      // BLOK 2: TOPSCHUTTERS & KAARTEN CSV CONTROLE & IMPORT
      // =====================================================================
      function controleerTopschuttersCsv() {
        const raw = document.getElementById("top-csv-text")?.value || "";
        const rows = parseCsv(raw);
        const body = document.getElementById("top-csv-preview-body");
        const wrap = document.getElementById("top-csv-preview-wrap");
        const btn = document.getElementById("top-csv-import-btn");
        if (!body || !wrap || !btn) return;

        if (rows.length < 2) {
          zetMelding("top-csv-msg", "Plak eerst topschutters-CSV inclusief kopregel.", "error");
          return;
        }

        const header = rows[0].map((h) => normNaam(h));
        const idxRks = header.findIndex((h) => h.includes("reeks"));
        const idxPlg = header.findIndex((h) => h.includes("ploeg") || h.includes("club"));
        const idxSpl = header.findIndex((h) => h.includes("speler"));
        const idxGls = header.findIndex((h) => h.includes("doelpunten") || h.includes("goal"));

        if (idxPlg === -1 || idxSpl === -1 || idxGls === -1) {
          zetMelding("top-csv-msg", "Vereiste kolommen: Ploeg, Speler, Doelpunten.", "error");
          return;
        }

        const geldig = [];
        let overgeslagen = 0;

        for (let i = 1; i < rows.length; i++) {
          const r = rows[i];
          const reeksNaam = idxRks !== -1 ? schoonTekst(r[idxRks]) : "";
          const ploegNaam = schoonTekst(r[idxPlg]);
          const spelerNaam = schoonTekst(r[idxSpl]);
          const goals = Math.max(0, parseInt(r[idxGls], 10) || 0);

          const reeks = zoekReeksOpNaam(reeksNaam);
          const ploeg = reeks ? zoekPloegInReeks(reeks.id, ploegNaam) : null;
          const club = ploeg ? state.maps.clubsById.get(ploeg.club_id) : zoekClubOpNaam(ploegNaam);

          if (!club || !spelerNaam) {
            overgeslagen++;
            continue;
          }

          const bestaand = zoekBestaandeSpeler(ploeg?.id || null, club.id, spelerNaam);
          geldig.push({
            reeksNaam: reeks?.naam || reeksNaam,
            ploegId: ploeg?.id || bestaand?.ploeg_id || null,
            ploegNaam: ploeg?.naam || club.naam,
            clubId: club.id,
            clubNaam: club.naam,
            spelerNaam,
            goals,
            bestaandId: bestaand?.id || null,
          });
        }

        state.csvReady.topschutters = geldig;
        btn.disabled = geldig.length === 0;
        wrap.hidden = geldig.length === 0;

        body.innerHTML = geldig
          .slice(0, 40)
          .map(
            (g) => `
            <tr>
              <td>${escapeHtml(g.reeksNaam)}</td>
              <td>${escapeHtml(g.ploegNaam)}</td>
              <td>${escapeHtml(g.spelerNaam)}</td>
              <td><strong>${g.goals}</strong></td>
              <td>${g.bestaandId ? "Bijwerken" : "Nieuw"}</td>
            </tr>`
          )
          .join("");

        zetMelding(
          "top-csv-msg",
          `${geldig.length} spelers klaar voor import${overgeslagen ? ` (${overgeslagen} niet herkend)` : ""}.`,
          geldig.length > 0 ? "ok" : "error"
        );
      }

      async function importeerTopschuttersCsv() {
        const items = state.csvReady.topschutters;
        if (!supabase || !items.length) return;
        const btn = document.getElementById("top-csv-import-btn");
        if (btn) btn.disabled = true;

        try {
          const teInserten = [];
          const teUpdaten = [];

          for (const it of items) {
            const { voornaam, achternaam } = splitsSpelerNaam(it.spelerNaam);
            if (it.bestaandId) {
              teUpdaten.push({
                id: it.bestaandId,
                goals: it.goals,
                ploeg_id: it.ploegId || undefined,
                reeks_naam: it.reeksNaam || undefined,
              });
            } else {
              teInserten.push({
                club_id: it.clubId,
                ploeg_id: it.ploegId,
                reeks_naam: it.reeksNaam || null,
                voornaam,
                achternaam,
                slug: maakSlug(`${voornaam}-${achternaam}-${(it.ploegId || it.clubId).slice(0, 4)}`),
                actief: true,
                goals: it.goals,
                geel: 0,
                rood: 0,
              });
            }
          }

          const batchSize = 250;
          for (let i = 0; i < teInserten.length; i += batchSize) {
            const { error } = await supabase
              .from("spelers")
              .insert(teInserten.slice(i, i + batchSize));
            if (error) throw error;
          }

          for (let i = 0; i < teUpdaten.length; i += 50) {
            await Promise.all(
              teUpdaten.slice(i, i + 50).map((u) => {
                const payload = { goals: u.goals };
                if (u.ploeg_id) payload.ploeg_id = u.ploeg_id;
                if (u.reeks_naam) payload.reeks_naam = u.reeks_naam;
                return supabase.from("spelers").update(payload).eq("id", u.id);
              })
            );
          }

          await reloadData();
          zetMelding(
            "top-csv-msg",
            `Topschutters geïmporteerd (${teInserten.length} nieuw, ${teUpdaten.length} bijgewerkt) ✓`,
            "ok"
          );
          toonToast("Topschutters geïmporteerd ✓", "ok");
        } catch (err) {
          console.error(err);
          zetMelding("top-csv-msg", `Importfout: ${err?.message || err}`, "error");
        } finally {
          if (btn) btn.disabled = false;
        }
      }

      function controleerKaartenCsv() {
        const raw = document.getElementById("kaart-csv-text")?.value || "";
        const rows = parseCsv(raw);
        const body = document.getElementById("kaart-csv-preview-body");
        const wrap = document.getElementById("kaart-csv-preview-wrap");
        const btn = document.getElementById("kaart-csv-import-btn");
        if (!body || !wrap || !btn) return;

        if (rows.length < 2) {
          zetMelding("kaart-csv-msg", "Plak eerst kaarten-CSV inclusief kopregel.", "error");
          return;
        }

        const header = rows[0].map((h) => normNaam(h));
        const idxRks = header.findIndex((h) => h.includes("reeks"));
        const idxSpl = header.findIndex((h) => h.includes("speler"));
        const idxPlg = header.findIndex((h) => h.includes("ploeg") || h.includes("club"));
        const idxGeel = header.findIndex((h) => h.includes("geel") && !h.includes("laatste"));
        const idxRood = header.findIndex((h) => h.includes("rood"));
        const idxLaatste = header.findIndex((h) => h.includes("laatste"));

        if (idxSpl === -1 || idxPlg === -1) {
          zetMelding("kaart-csv-msg", "Vereiste kolommen: Speler, Ploeg, Geel, Rood.", "error");
          return;
        }

        const geldig = [];
        let overgeslagen = 0;

        for (let i = 1; i < rows.length; i++) {
          const r = rows[i];
          const reeksNaam = idxRks !== -1 ? schoonTekst(r[idxRks]) : "";
          const spelerNaam = schoonTekst(r[idxSpl]);
          const ploegNaam = schoonTekst(r[idxPlg]);
          const geel = idxGeel !== -1 ? Math.max(0, parseInt(r[idxGeel], 10) || 0) : 0;
          const rood = idxRood !== -1 ? Math.max(0, parseInt(r[idxRood], 10) || 0) : 0;
          const laatsteGeel = idxLaatste !== -1 ? schoonTekst(r[idxLaatste]) : "";

          const reeks = zoekReeksOpNaam(reeksNaam);
          const ploeg = reeks ? zoekPloegInReeks(reeks.id, ploegNaam) : null;
          const club = ploeg ? state.maps.clubsById.get(ploeg.club_id) : zoekClubOpNaam(ploegNaam);

          if (!club || !spelerNaam) {
            overgeslagen++;
            continue;
          }

          const bestaand = zoekBestaandeSpeler(ploeg?.id || null, club.id, spelerNaam);
          geldig.push({
            reeksNaam: reeks?.naam || reeksNaam,
            ploegId: ploeg?.id || bestaand?.ploeg_id || null,
            ploegNaam: ploeg?.naam || club.naam,
            clubId: club.id,
            clubNaam: club.naam,
            spelerNaam,
            geel,
            rood,
            laatsteGeel,
            bestaandId: bestaand?.id || null,
          });
        }

        state.csvReady.kaarten = geldig;
        btn.disabled = geldig.length === 0;
        wrap.hidden = geldig.length === 0;

        body.innerHTML = geldig
          .slice(0, 40)
          .map(
            (g) => `
            <tr>
              <td>${escapeHtml(g.reeksNaam)}</td>
              <td>${escapeHtml(g.spelerNaam)}</td>
              <td>${escapeHtml(g.ploegNaam)}</td>
              <td>${g.geel}</td>
              <td>${g.rood}</td>
              <td>${escapeHtml(g.laatsteGeel || "-")}</td>
              <td>${g.bestaandId ? "Bijwerken" : "Nieuw"}</td>
            </tr>`
          )
          .join("");

        zetMelding(
          "kaart-csv-msg",
          `${geldig.length} spelers klaar voor import${overgeslagen ? ` (${overgeslagen} niet herkend)` : ""}.`,
          geldig.length > 0 ? "ok" : "error"
        );
      }

      async function importeerKaartenCsv() {
        const items = state.csvReady.kaarten;
        if (!supabase || !items.length) return;
        const btn = document.getElementById("kaart-csv-import-btn");
        if (btn) btn.disabled = true;

        try {
          const teInserten = [];
          const teUpdaten = [];

          for (const it of items) {
            const { voornaam, achternaam } = splitsSpelerNaam(it.spelerNaam);
            if (it.bestaandId) {
              teUpdaten.push({
                id: it.bestaandId,
                geel: it.geel,
                rood: it.rood,
                laatste_gele_kaart: it.laatsteGeel || null,
                ploeg_id: it.ploegId || undefined,
                reeks_naam: it.reeksNaam || undefined,
              });
            } else {
              teInserten.push({
                club_id: it.clubId,
                ploeg_id: it.ploegId,
                reeks_naam: it.reeksNaam || null,
                voornaam,
                achternaam,
                slug: maakSlug(`${voornaam}-${achternaam}-${(it.ploegId || it.clubId).slice(0, 4)}`),
                actief: true,
                goals: 0,
                geel: it.geel,
                rood: it.rood,
                laatste_gele_kaart: it.laatsteGeel || null,
              });
            }
          }

          const batchSize = 250;
          for (let i = 0; i < teInserten.length; i += batchSize) {
            const { error } = await supabase
              .from("spelers")
              .insert(teInserten.slice(i, i + batchSize));
            if (error) throw error;
          }

          for (let i = 0; i < teUpdaten.length; i += 50) {
            await Promise.all(
              teUpdaten.slice(i, i + 50).map((u) => {
                const payload = {
                  geel: u.geel,
                  rood: u.rood,
                  laatste_gele_kaart: u.laatste_gele_kaart,
                };
                if (u.ploeg_id) payload.ploeg_id = u.ploeg_id;
                if (u.reeks_naam) payload.reeks_naam = u.reeks_naam;
                return supabase.from("spelers").update(payload).eq("id", u.id);
              })
            );
          }

          await reloadData();
          zetMelding(
            "kaart-csv-msg",
            `Kaarten geïmporteerd (${teInserten.length} nieuw, ${teUpdaten.length} bijgewerkt) ✓`,
            "ok"
          );
          toonToast("Kaarten geïmporteerd ✓", "ok");
        } catch (err) {
          console.error(err);
          zetMelding("kaart-csv-msg", `Importfout: ${err?.message || err}`, "error");
        } finally {
          if (btn) btn.disabled = false;
        }
      }

      // =====================================================================
      // BLOK 3: CLUBS & PLOEGEN CSV CONTROLE & IMPORT
      // =====================================================================
      function controleerClubsCsv() {
        const raw = document.getElementById("club-info-csv-text")?.value || "";
        const rows = parseCsv(raw);
        const body = document.getElementById("club-info-csv-preview-body");
        const wrap = document.getElementById("club-info-csv-preview-wrap");
        const btn = document.getElementById("club-info-csv-import-btn");
        if (!body || !wrap || !btn) return;

        if (rows.length < 2) {
          zetMelding("club-info-csv-msg", "Plak eerst clubs-CSV inclusief kopregel.", "error");
          return;
        }

        const header = rows[0].map((h) => normNaam(h));
        const idxNaam = header.findIndex((h) => h.includes("ploeg") || h.includes("club") || h === "naam");
        const idxStam = header.findIndex((h) => h.includes("stam"));
        const idxAdres = header.findIndex((h) => h.includes("adres"));
        const idxLat = header.findIndex((h) => h === "lat" || h.includes("latitude"));
        const idxLng = header.findIndex((h) => h === "lng" || h.includes("longitude"));

        if (idxNaam === -1) {
          zetMelding("club-info-csv-msg", "Kolom Ploeg of Club ontbreekt.", "error");
          return;
        }

        const geldig = [];
        for (let i = 1; i < rows.length; i++) {
          const r = rows[i];
          const rawNaam = schoonTekst(r[idxNaam]);
          if (!rawNaam) continue;
          const clubNaam = stripTeamLetter(rawNaam);
          const bestaand = zoekClubOpNaam(clubNaam);
          const stam = idxStam !== -1 ? schoonTekst(r[idxStam]) : "";
          const adres = idxAdres !== -1 ? schoonTekst(r[idxAdres]) : "";
          const latRaw = idxLat !== -1 ? schoonTekst(r[idxLat]).replace(",", ".") : "";
          const lngRaw = idxLng !== -1 ? schoonTekst(r[idxLng]).replace(",", ".") : "";
          const lat = latRaw && !Number.isNaN(Number(latRaw)) ? Number(latRaw) : null;
          const lng = lngRaw && !Number.isNaN(Number(lngRaw)) ? Number(lngRaw) : null;

          geldig.push({
            bestaandId: bestaand?.id || null,
            naam: bestaand?.naam || clubNaam,
            stamnummer: stam || null,
            adres: adres || null,
            lat,
            lng,
          });
        }

        state.csvReady.clubs = geldig;
        btn.disabled = geldig.length === 0;
        wrap.hidden = geldig.length === 0;

        body.innerHTML = geldig
          .slice(0, 40)
          .map(
            (g) => `
            <tr>
              <td>${escapeHtml(g.naam)}</td>
              <td>${escapeHtml(g.stamnummer || "-")}</td>
              <td>${escapeHtml(g.adres || "-")}</td>
              <td>${g.lat ?? "-"}</td>
              <td>${g.lng ?? "-"}</td>
              <td>${g.bestaandId ? "Bijwerken" : "Nieuw"}</td>
            </tr>`
          )
          .join("");

        zetMelding("club-info-csv-msg", `${geldig.length} clubs klaar om op te slaan.`, "ok");
      }

      async function importeerClubsCsv() {
        const items = state.csvReady.clubs;
        if (!supabase || !items.length) return;
        const btn = document.getElementById("club-info-csv-import-btn");
        if (btn) btn.disabled = true;

        try {
          for (const it of items) {
            const payload = {
              stamnummer: it.stamnummer,
              adres: it.adres,
              lat: it.lat,
              lng: it.lng,
            };
            if (it.bestaandId) {
              const { error } = await supabase.from("clubs").update(payload).eq("id", it.bestaandId);
              if (error) throw error;
            } else {
              const { error } = await supabase.from("clubs").insert({
                naam: it.naam,
                slug: maakSlug(it.naam),
                ...payload,
              });
              if (error) throw error;
            }
          }
          await reloadData();
          zetMelding("club-info-csv-msg", `${items.length} clubs opgeslagen in Supabase ✓`, "ok");
          toonToast("Clubs bijgewerkt ✓", "ok");
        } catch (err) {
          console.error(err);
          zetMelding("club-info-csv-msg", `Fout: ${err?.message || err}`, "error");
        } finally {
          if (btn) btn.disabled = false;
        }
      }

      function controleerPloegenCsv() {
        const raw = document.getElementById("ploeg-csv-text")?.value || "";
        const rows = parseCsv(raw);
        const body = document.getElementById("ploeg-csv-preview-body");
        const wrap = document.getElementById("ploeg-csv-preview-wrap");
        const btn = document.getElementById("ploeg-csv-import-btn");
        if (!body || !wrap || !btn) return;

        if (rows.length < 2) {
          zetMelding("ploeg-csv-msg", "Plak eerst ploegen-CSV inclusief kopregel.", "error");
          return;
        }

        const header = rows[0].map((h) => normNaam(h));
        const idxRks = header.findIndex((h) => h.includes("reeks"));
        const idxPlg = header.findIndex((h) => h.includes("ploeg"));
        const idxClb = header.findIndex((h) => h.includes("club"));

        if (idxRks === -1 || idxPlg === -1) {
          zetMelding("ploeg-csv-msg", "Vereiste kolommen: Reeks, Ploeg.", "error");
          return;
        }

        const geldig = [];
        let overgeslagen = 0;

        for (let i = 1; i < rows.length; i++) {
          const r = rows[i];
          const reeks = zoekReeksOpNaam(r[idxRks]);
          const ploegNaam = schoonTekst(r[idxPlg]);
          const clubHint = idxClb !== -1 ? schoonTekst(r[idxClb]) : ploegNaam;
          const club = zoekClubOpNaam(clubHint);

          if (!reeks || !ploegNaam || !club) {
            overgeslagen++;
            continue;
          }

          const bestaatAl = (state.maps.ploegenByReeks.get(reeks.id) || []).some(
            (p) => normNaam(p.naam) === normNaam(ploegNaam)
          );

          geldig.push({
            reeks_id: reeks.id,
            reeksNaam: reeks.naam,
            club_id: club.id,
            clubNaam: club.naam,
            naam: ploegNaam,
            bestaatAl,
          });
        }

        state.csvReady.ploegen = geldig;
        btn.disabled = geldig.length === 0;
        wrap.hidden = geldig.length === 0;

        body.innerHTML = geldig
          .slice(0, 40)
          .map(
            (g) => `
            <tr>
              <td>${escapeHtml(g.reeksNaam)}</td>
              <td>${escapeHtml(g.naam)}</td>
              <td>${escapeHtml(g.clubNaam)}</td>
              <td>${g.bestaatAl ? "Bestaat al" : "Nieuw"}</td>
            </tr>`
          )
          .join("");

        zetMelding(
          "ploeg-csv-msg",
          `${geldig.length} ploegen herkend${overgeslagen ? ` (${overgeslagen} overgeslagen)` : ""}.`,
          geldig.length > 0 ? "ok" : "error"
        );
      }

      async function importeerPloegenCsv() {
        const nieuwe = state.csvReady.ploegen.filter((p) => !p.bestaatAl);
        if (!supabase) return;
        if (!nieuwe.length) {
          zetMelding("ploeg-csv-msg", "Alle ploegen uit deze CSV staan al in Supabase.", "info");
          return;
        }

        const btn = document.getElementById("ploeg-csv-import-btn");
        if (btn) btn.disabled = true;

        try {
          const rows = nieuwe.map((p) => ({
            reeks_id: p.reeks_id,
            club_id: p.club_id,
            naam: p.naam,
          }));
          const { error } = await supabase.from("ploegen").insert(rows);
          if (error) throw error;

          await reloadData();
          zetMelding("ploeg-csv-msg", `${rows.length} nieuwe ploegen geïmporteerd ✓`, "ok");
          toonToast("Ploegen geïmporteerd ✓", "ok");
        } catch (err) {
          console.error(err);
          zetMelding("ploeg-csv-msg", `Fout: ${err?.message || err}`, "error");
        } finally {
          if (btn) btn.disabled = false;
        }
      }

      export {
  parseCsv,
  koppelBestandAanTextarea,
  downloadCsvBackup,
  zoekReeksOpNaam,
  zoekPloegInReeks,
  zoekClubOpNaam,
  splitsSpelerNaam,
  zoekBestaandeSpeler,
  controleerWedstrijdenCsv,
  importeerWedstrijdenCsv,
  controleerTopschuttersCsv,
  importeerTopschuttersCsv,
  controleerKaartenCsv,
  importeerKaartenCsv,
  controleerClubsCsv,
  importeerClubsCsv,
  controleerPloegenCsv,
  importeerPloegenCsv,
};