      import { supabase } from "../../lib/supabase";
      // =====================================================================
      // CENTRALE STATE & SNELLE O(1) LOOKUP INDEXEN
      // =====================================================================
      const state = {
        user: null,
        seizoenen: [],
        reeksen: [],
        clubs: [],
        ploegen: [],
        spelers: [],
        wedstrijden: [],
        doelpunten: [],
        kaarten: [],

        // O(1) Maps voor instant renders op mobiel & desktop
        maps: {
          reeksenById: new Map(),
          clubsById: new Map(),
          ploegenById: new Map(),
          ploegenByReeks: new Map(),
          ploegenByClub: new Map(),
          spelersById: new Map(),
          spelersByPloeg: new Map(),
          spelersByClub: new Map(),
          wedstrijdenById: new Map(),
          wedstrijdenByReeks: new Map(),
          doelpuntenByMatch: new Map(),
          kaartenByMatch: new Map(),
        },

        // UI & filter state (blijft behouden bij opslaan!)
        selectedSpeeldag: null, // null = auto-detect bij eerste load, daarna vastgezet
        selectedReeks: "alle",
        selectedDay: "alle",
        searchQuery: "",
        onlyOpen: false,
        compactMode: false,

        // Open drawers per matchId -> "thuis" | "uit"
        openDrawers: new Map(),
        // Per matchId + side ("matchId:thuis") of ook andere clubspelers getoond worden
        expandedClubPlayers: new Set(),
        // Open datum-editors per matchId
        openDateEditors: new Set(),

        // Dubbelklik-bescherming & undo
        busyKeys: new Set(),
        pendingSaves: 0,
        lastUndo: null,

        // Gecontroleerde CSV-batches klaar voor import
        csvReady: {
          wedstrijden: [],
          topschutters: [],
          kaarten: [],
          clubs: [],
          ploegen: [],
        },
      };

      const HOOK_STORAGE_KEY = "voetbalscores_vercel_deploy_hook";

      // =====================================================================
      // ALGEMENE HELPERS
      // =====================================================================
      function schoonTekst(val) {
        return String(val ?? "")
          .replace(/\u00A0/g, " ")
          .replace(/\s+/g, " ")
          .trim();
      }

      function escapeHtml(val) {
        return String(val ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");
      }

      function normNaam(val) {
        return schoonTekst(val)
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/\./g, "")
          .replace(/\s+/g, " ")
          .trim();
      }

      function maakSlug(val) {
        return schoonTekst(val)
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "");
      }

      function stripTeamLetter(ploegNaam) {
        const schoon = schoonTekst(ploegNaam).replace(/\s+[A-D]$/i, "").trim();
        return schoon || schoonTekst(ploegNaam);
      }

      function setSyncStatus(mode, label) {
        const badge = document.getElementById("sync-status-badge");
        if (!badge) return;
        badge.className = `sync-badge sync-${mode}`;
        badge.textContent = label;
      }

      function beginSave() {
        state.pendingSaves += 1;
        setSyncStatus("busy", "⏳ Opslaan...");
      }

      function endSave(ok = true) {
        state.pendingSaves = Math.max(0, state.pendingSaves - 1);
        if (!ok) {
          setSyncStatus("err", "⚠️ Fout bij opslaan");
          return;
        }
        if (state.pendingSaves === 0) {
          setSyncStatus("ok", "🟢 Gesynchroniseerd");
        }
      }

      function toonToast(tekst, type = "ok", undoFn = null) {
        const el = document.getElementById("global-toast");
        const txt = document.getElementById("global-toast-text");
        const undoBtn = document.getElementById("global-toast-undo");
        if (!el || !txt || !undoBtn) return;

        txt.textContent = tekst;
        el.className = `toast toast-${type}`;
        state.lastUndo = typeof undoFn === "function" ? undoFn : null;
        undoBtn.hidden = !state.lastUndo;
        el.hidden = false;

        clearTimeout(el._timer);
        el._timer = setTimeout(() => {
          el.hidden = true;
          state.lastUndo = null;
        }, undoFn ? 5200 : 3000);
      }

      function zetMelding(id, tekst, type = "info") {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = tekst;
        el.className = `msg msg-${type}`;
      }

      function parseSpeeldagNummer(val) {
        if (typeof val === "number" && Number.isFinite(val)) return Math.trunc(val);
        const m = String(val ?? "").match(/(\d+)/);
        return m ? parseInt(m[1], 10) : 0;
      }

      function parseDatumNaarIso(raw) {
        const s = schoonTekst(raw);
        if (!s) return "";
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
        const m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
        if (m) {
          const dag = m[1].padStart(2, "0");
          const maand = m[2].padStart(2, "0");
          let jaar = m[3];
          if (jaar.length === 2) jaar = `20${jaar}`;
          return `${jaar}-${maand}-${dag}`;
        }
        return "";
      }

      function formatDatumKortNl(isoDatum) {
        if (!isoDatum || !/^\d{4}-\d{2}-\d{2}$/.test(isoDatum)) return "";
        const [y, m, d] = isoDatum.split("-").map(Number);
        const dt = new Date(y, m - 1, d);
        const dagen = ["zo", "ma", "di", "wo", "do", "vr", "za"];
        const maanden = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
        return `${dagen[dt.getDay()]} ${d} ${maanden[m - 1]}`;
      }

      function formatDatumKaartBadge(isoDatum) {
        const maanden = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
        if (!isoDatum || !/^\d{4}-\d{2}-\d{2}$/.test(isoDatum)) {
          const nu = new Date();
          return `${nu.getDate()}-${maanden[nu.getMonth()]}`;
        }
        const [, m, d] = isoDatum.split("-").map(Number);
        return `${d}-${maanden[m - 1]}`;
      }

      function getDagCodeVanIso(isoDatum) {
        if (!isoDatum || !/^\d{4}-\d{2}-\d{2}$/.test(isoDatum)) return "overig";
        const [y, m, d] = isoDatum.split("-").map(Number);
        const dt = new Date(y, m - 1, d);
        const day = dt.getDay();
        if (day === 5) return "vr";
        if (day === 6) return "za";
        if (day === 0) return "zo";
        return "overig";
      }

      function reeksVolgordeIndex(naam) {
        const n = normNaam(naam);
        const orde = [
          "1e provinciale",
          "2e provinciale a",
          "2e provinciale b",
          "3e provinciale a",
          "3e provinciale b",
          "3e provinciale c",
          "4e provinciale a",
          "4e provinciale b",
          "4e provinciale c",
          "4e provinciale d",
          "4e provinciale e",
          "4e provinciale f",
          "4e provinciale g",
        ];
        const idx = orde.findIndex((prefix) => n.startsWith(prefix));
        return idx === -1 ? 99 : idx;
      }

      // =====================================================================
      // PLOEG-SPELERS HELPER (A/B SCHEIDING MET FALLBACK)
      // =====================================================================
      function getSpelersVoorPloeg(ploeg, includeClubFallback = false) {
        if (!ploeg) return [];
        const ploegSpelers = ploeg.id ? state.maps.spelersByPloeg.get(ploeg.id) || [] : [];
        const clubSpelers = ploeg.club_id ? state.maps.spelersByClub.get(ploeg.club_id) || [] : [];

        if (ploegSpelers.length === 0) {
          // Geen expliciete ploeg_id koppeling aanwezig -> fallback op club
          return {
            spelers: clubSpelers,
            isFallback: clubSpelers.length > 0,
            extraClubSpelers: [],
          };
        }

        if (!includeClubFallback) {
          return {
            spelers: ploegSpelers,
            isFallback: false,
            extraClubSpelers: clubSpelers.filter((s) => s.ploeg_id && s.ploeg_id !== ploeg.id),
          };
        }

        const ploegIds = new Set(ploegSpelers.map((s) => s.id));
        const extra = clubSpelers.filter((s) => !ploegIds.has(s.id));
        return {
          spelers: [...ploegSpelers, ...extra],
          isFallback: false,
          extraClubSpelers: [],
        };
      }

      function getDoelpuntenVoorSpelerInPloeg(spelerId, ploegId) {
        if (!spelerId || !ploegId) return null;
        let count = 0;
        let seenAny = false;
        for (const d of state.doelpunten) {
          if (d.ploeg_id === ploegId) seenAny = true;
          if (d.speler_id === spelerId && d.ploeg_id === ploegId && !d.is_owngoal) {
            count += 1;
          }
        }
        return seenAny ? count : null;
      }

      // =====================================================================
      // WINTERSTOP-PROOF SCHORSING & OP SCHERP LOGICA
      // =====================================================================
      function parseKaartDatumNaarDate(rawDatum) {
        const s = schoonTekst(rawDatum || "");
        if (!s) return null;

        const iso = parseDatumNaarIso(s);
        if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) {
          const [y, m, d] = iso.split("-").map(Number);
          return new Date(y, m - 1, d);
        }

        const maanden = {
          jan: 0, januari: 0,
          feb: 1, februari: 1,
          mrt: 2, maart: 2, mar: 2,
          apr: 3, april: 3,
          mei: 4, may: 4,
          jun: 5, juni: 5,
          jul: 6, juli: 6,
          aug: 7, augustus: 7,
          sep: 8, sept: 8, september: 8,
          okt: 9, oktober: 9, oct: 9,
          nov: 10, november: 10,
          dec: 11, december: 11,
        };

        const m = s.toLowerCase().match(/^(\d{1,2})[\s\-/.]+([a-z]+)(?:[\s\-/.]+(\d{2,4}))?$/);
        if (!m) return null;

        const dag = parseInt(m[1], 10);
        const maandIdx = maanden[m[2]];
        if (maandIdx === undefined || dag < 1 || dag > 31) return null;

        const nu = new Date();
        let jaar = m[3] ? parseInt(m[3], 10) : nu.getFullYear();
        if (jaar < 100) jaar += 2000;

        if (!m[3] && nu.getMonth() <= 5 && maandIdx >= 7) {
          jaar -= 1;
        }
        return new Date(jaar, maandIdx, dag);
      }

      function isWedstrijdEffectiefGespeeld(w) {
        if (!w) return false;
        const st = String(w.status || "").toLowerCase();
        if (st === "uitgesteld" || st === "gepland") return false;
        if (st === "forfait_thuis" || st === "forfait_uit") return true;
        return (
          w.thuis_score !== null &&
          w.thuis_score !== undefined &&
          w.uit_score !== null &&
          w.uit_score !== undefined
        );
      }

      function getSpelerKaartStatus(speler, voorkeursPloegId = null) {
        const geel = Number(speler?.geel || 0);
        if (geel <= 0) return { code: "ok", html: "" };

        if (geel % 3 === 2) {
          return {
            code: "op_scherp",
            html: `<span class="status-tag tag-warn">⚠️ Op scherp</span>`,
          };
        }

        if (geel % 3 === 0 && speler?.laatste_gele_kaart) {
          const kaartDt = parseKaartDatumNaarDate(speler.laatste_gele_kaart);
          if (kaartDt) {
            const ingangMs = kaartDt.getTime() + 5 * 24 * 60 * 60 * 1000;
            const relevantePloegen = voorkeursPloegId
              ? [state.maps.ploegenById.get(voorkeursPloegId)].filter(Boolean)
              : state.maps.ploegenByClub.get(speler.club_id) || [];

            const ploegIds = new Set(relevantePloegen.map((p) => p.id));
            const gespeeldNaKaart = state.wedstrijden.some((w) => {
              if (!isWedstrijdEffectiefGespeeld(w)) return false;
              if (!ploegIds.has(w.thuis_ploeg_id) && !ploegIds.has(w.uit_ploeg_id)) return false;
              const iso = parseDatumNaarIso(w.datum || "");
              if (!iso) return false;
              const [y, m, d] = iso.split("-").map(Number);
              return new Date(y, m - 1, d).getTime() >= ingangMs;
            });

            if (!gespeeldNaKaart) {
              return {
                code: "geschorst",
                html: `<span class="status-tag tag-err">⛔ Geschorst</span>`,
              };
            }
          }
        }

        return { code: "ok", html: "" };
      }

      // =====================================================================
      // INDEXEN BOUWEN & DATA OPHALEN MET PAGINERING (>1000 RIJEN SAFE)
      // =====================================================================
      function rebuildIndexen() {
        const m = state.maps;
        m.reeksenById.clear();
        m.clubsById.clear();
        m.ploegenById.clear();
        m.ploegenByReeks.clear();
        m.ploegenByClub.clear();
        m.spelersById.clear();
        m.spelersByPloeg.clear();
        m.spelersByClub.clear();
        m.wedstrijdenById.clear();
        m.wedstrijdenByReeks.clear();
        m.doelpuntenByMatch.clear();
        m.kaartenByMatch.clear();

        state.reeksen.sort((a, b) => reeksVolgordeIndex(a.naam) - reeksVolgordeIndex(b.naam));
        for (const r of state.reeksen) m.reeksenById.set(r.id, r);

        state.clubs.sort((a, b) => String(a.naam || "").localeCompare(String(b.naam || ""), "nl"));
        for (const c of state.clubs) m.clubsById.set(c.id, c);

        state.ploegen.sort((a, b) => String(a.naam || "").localeCompare(String(b.naam || ""), "nl"));
        for (const p of state.ploegen) {
          m.ploegenById.set(p.id, p);
          if (!m.ploegenByReeks.has(p.reeks_id)) m.ploegenByReeks.set(p.reeks_id, []);
          m.ploegenByReeks.get(p.reeks_id).push(p);

          if (!m.ploegenByClub.has(p.club_id)) m.ploegenByClub.set(p.club_id, []);
          m.ploegenByClub.get(p.club_id).push(p);
        }

        state.spelers.sort((a, b) => {
          const na = `${a.voornaam || ""} ${a.achternaam || ""}`.trim();
          const nb = `${b.voornaam || ""} ${b.achternaam || ""}`.trim();
          return na.localeCompare(nb, "nl");
        });
        for (const s of state.spelers) {
          m.spelersById.set(s.id, s);
          if (s.ploeg_id) {
            if (!m.spelersByPloeg.has(s.ploeg_id)) m.spelersByPloeg.set(s.ploeg_id, []);
            m.spelersByPloeg.get(s.ploeg_id).push(s);
          }
          if (s.club_id) {
            if (!m.spelersByClub.has(s.club_id)) m.spelersByClub.set(s.club_id, []);
            m.spelersByClub.get(s.club_id).push(s);
          }
        }

        for (const w of state.wedstrijden) {
          m.wedstrijdenById.set(w.id, w);
          if (!m.wedstrijdenByReeks.has(w.reeks_id)) m.wedstrijdenByReeks.set(w.reeks_id, []);
          m.wedstrijdenByReeks.get(w.reeks_id).push(w);
        }

        for (const d of state.doelpunten) {
          if (!m.doelpuntenByMatch.has(d.wedstrijd_id)) m.doelpuntenByMatch.set(d.wedstrijd_id, []);
          m.doelpuntenByMatch.get(d.wedstrijd_id).push(d);
        }

        for (const k of state.kaarten) {
          if (!m.kaartenByMatch.has(k.wedstrijd_id)) m.kaartenByMatch.set(k.wedstrijd_id, []);
          m.kaartenByMatch.get(k.wedstrijd_id).push(k);
        }
      }

      async function fetchAlleRijen(table, orderCol = "id", ascending = true) {
        if (!supabase) return [];
        const pageSize = 1000;
        let from = 0;
        const resultaat = [];
        const gezieneIds = new Set();

        while (true) {
          let query = supabase
            .from(table)
            .select("*")
            .order(orderCol, { ascending })
            .range(from, from + pageSize - 1);

          if (orderCol !== "id") {
            query = query.order("id", { ascending: true });
          }

          const { data, error } = await query;
          if (error) {
            throw new Error(`Fout bij laden van ${table}: ${error.message}`);
          }

          const batch = Array.isArray(data) ? data : [];
          for (const rij of batch) {
            const rid = rij?.id !== undefined && rij?.id !== null ? String(rij.id) : "";
            if (rid) {
              if (gezieneIds.has(rid)) continue;
              gezieneIds.add(rid);
            }
            resultaat.push(rij);
          }

          if (batch.length < pageSize) break;
          from += pageSize;
        }
        return resultaat;
      }

      function bepaalActueleSpeeldag() {
        const perSpeeldag = new Map();
        for (const w of state.wedstrijden) {
          const sd = parseSpeeldagNummer(w.speeldag);
          if (!sd) continue;
          if (!perSpeeldag.has(sd)) perSpeeldag.set(sd, { totaal: 0, open: 0 });
          const info = perSpeeldag.get(sd);
          info.totaal += 1;
          if (!isWedstrijdEffectiefGespeeld(w) && w.status !== "uitgesteld") {
            info.open += 1;
          }
        }
        const gesorteerd = [...perSpeeldag.keys()].sort((a, b) => a - b);
        if (gesorteerd.length === 0) return "alle";
        const eersteMetOpen = gesorteerd.find((sd) => perSpeeldag.get(sd).open > 0);
        return String(eersteMetOpen ?? gesorteerd[gesorteerd.length - 1]);
      }

      export {
  state,
  HOOK_STORAGE_KEY,
  schoonTekst,
  escapeHtml,
  normNaam,
  maakSlug,
  stripTeamLetter,
  setSyncStatus,
  beginSave,
  endSave,
  toonToast,
  zetMelding,
  parseSpeeldagNummer,
  parseDatumNaarIso,
  formatDatumKortNl,
  formatDatumKaartBadge,
  getDagCodeVanIso,
  reeksVolgordeIndex,
  getSpelersVoorPloeg,
  getDoelpuntenVoorSpelerInPloeg,
  parseKaartDatumNaarDate,
  isWedstrijdEffectiefGespeeld,
  getSpelerKaartStatus,
  rebuildIndexen,
  fetchAlleRijen,
  bepaalActueleSpeeldag,
};