import { supabase, hasSupabaseConfig } from "../../lib/supabase";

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

      async function laadAlles() {
        if (!supabase) return;
        setSyncStatus("busy", "⏳ Laden...");
        try {
          const [seizoenen, reeksen, clubs, ploegen, spelers, wedstrijden, doelpunten, kaarten] =
            await Promise.all([
              fetchAlleRijen("seizoenen", "created_at", false),
              fetchAlleRijen("reeksen", "naam", true),
              fetchAlleRijen("clubs", "naam", true),
              fetchAlleRijen("ploegen", "naam", true),
              fetchAlleRijen("spelers", "achternaam", true),
              fetchAlleRijen("wedstrijden", "datum", true),
              fetchAlleRijen("doelpunten", "created_at", true),
              fetchAlleRijen("kaarten", "created_at", true),
            ]);

          state.seizoenen = seizoenen;
          state.reeksen = reeksen;
          state.clubs = clubs;
          state.ploegen = ploegen;
          state.spelers = spelers;
          state.wedstrijden = wedstrijden;
          state.doelpunten = doelpunten;
          state.kaarten = kaarten;

          rebuildIndexen();

          if (state.selectedSpeeldag === null) {
            state.selectedSpeeldag = bepaalActueleSpeeldag();
          }

          vulSelectsEnOverzichten();
          renderUitslagenTab();
          renderBeheerSpelers();
          setSyncStatus("ok", "🟢 Gesynchroniseerd");
        } catch (err) {
          console.error(err);
          setSyncStatus("err", "⚠️ Laadfout");
          toonToast(err?.message || "Fout bij laden uit Supabase.", "error");
        }
      }

      // =====================================================================
      // SELECTS, STATISTIEKEN & BEHEER-LIJSTEN VULLEN
      // =====================================================================
      function vulSelectsEnOverzichten() {
        const setTxt = (id, v) => {
          const el = document.getElementById(id);
          if (el) el.textContent = String(v);
        };
        setTxt("stat-seizoenen", state.seizoenen.length);
        setTxt("stat-reeksen", state.reeksen.length);
        setTxt("stat-clubs", state.clubs.length);
        setTxt("stat-ploegen", state.ploegen.length);
        setTxt("stat-spelers", state.spelers.length);
        setTxt("stat-wedstrijden", state.wedstrijden.length);
        setTxt("stat-doelpunten", state.doelpunten.length);
        setTxt("stat-kaarten", state.kaarten.length);

        const openTotaal = state.wedstrijden.filter(
          (w) => !isWedstrijdEffectiefGespeeld(w) && w.status !== "uitgesteld"
        ).length;
        setTxt("tab-uitslagen-badge", openTotaal);
        setTxt("tab-beheer-badge", state.spelers.length);

        const geschorstAantal = state.spelers.filter(
          (s) => getSpelerKaartStatus(s).code === "geschorst"
        ).length;
        setTxt("schorsing-count-badge", geschorstAantal);

        const sdSelect = document.getElementById("filter-speeldag");
        if (sdSelect) {
          const sdSet = new Set();
          for (const w of state.wedstrijden) {
            const n = parseSpeeldagNummer(w.speeldag);
            if (n > 0) sdSet.add(n);
          }
          const gesorteerd = [...sdSet].sort((a, b) => a - b);
          sdSelect.innerHTML =
            `<option value="alle">Alle speeldagen (${state.wedstrijden.length})</option>` +
            gesorteerd
              .map((sd) => `<option value="${sd}">Speeldag ${sd}</option>`)
              .join("");

          if (
            state.selectedSpeeldag &&
            (state.selectedSpeeldag === "alle" || sdSet.has(Number(state.selectedSpeeldag)))
          ) {
            sdSelect.value = String(state.selectedSpeeldag);
          } else {
            state.selectedSpeeldag = "alle";
            sdSelect.value = "alle";
          }
        }

        const reeksOpts = state.reeksen
          .map((r) => `<option value="${r.id}">${escapeHtml(r.naam)}</option>`)
          .join("");

        const filterReeks = document.getElementById("filter-reeks");
        if (filterReeks) {
          filterReeks.innerHTML = `<option value="alle">Alle reeksen (${state.reeksen.length})</option>${reeksOpts}`;
          filterReeks.value = state.selectedReeks;
        }

        const lwReeks = document.getElementById("lw-reeks");
        if (lwReeks) {
          const prev = lwReeks.value;
          lwReeks.innerHTML = reeksOpts;
          if (prev && state.maps.reeksenById.has(prev)) lwReeks.value = prev;
          vulLosseWedstrijdPloegen();
        }

        const lsReeks = document.getElementById("ls-reeks");
        if (lsReeks) {
          lsReeks.innerHTML = `<option value="">-- Kies reeks (optioneel) --</option>${reeksOpts}`;
        }

        const modalReeks = document.getElementById("modal-reeks-select");
        if (modalReeks) {
          const prev = modalReeks.value;
          modalReeks.innerHTML = reeksOpts;
          if (prev && state.maps.reeksenById.has(prev)) modalReeks.value = prev;
        }

        const lsClub = document.getElementById("ls-club");
        if (lsClub) {
          const prev = lsClub.value;
          lsClub.innerHTML = state.clubs
            .map((c) => `<option value="${c.id}">${escapeHtml(c.naam)}</option>`)
            .join("");
          if (prev && state.maps.clubsById.has(prev)) lsClub.value = prev;
          vulLosseSpelerPloegen();
        }

        const seizoenOpts = state.seizoenen
          .map((s) => `<option value="${s.id}">${escapeHtml(s.naam)}</option>`)
          .join("");
        const reeksSeizoenSel = document.getElementById("nieuwe-reeks-seizoen");
        if (reeksSeizoenSel) reeksSeizoenSel.innerHTML = seizoenOpts;

        const seizoenenLijst = document.getElementById("seizoenen-lijst");
        if (seizoenenLijst) {
          seizoenenLijst.innerHTML = state.seizoenen
            .map(
              (s) => `
              <div class="mini-row">
                <div>
                  <strong>${escapeHtml(s.naam)}</strong>
                  ${s.is_actief ? `<span class="status-tag tag-ok">Actief</span>` : ""}
                </div>
                ${
                  !s.is_actief
                    ? `<button type="button" class="btn btn-secondary btn-xs" data-activeer-seizoen="${s.id}">Zet actief</button>`
                    : ""
                }
              </div>`
            )
            .join("");
        }

        const reeksenLijst = document.getElementById("reeksen-lijst");
        if (reeksenLijst) {
          reeksenLijst.innerHTML = state.reeksen
            .map((r) => {
              const cnt = (state.maps.ploegenByReeks.get(r.id) || []).length;
              return `
                <div class="mini-row">
                  <span>${escapeHtml(r.naam)}</span>
                  <span class="muted">${cnt} ploegen</span>
                </div>`;
            })
            .join("");
        }
      }

      function vulLosseWedstrijdPloegen() {
        const reeksId = document.getElementById("lw-reeks")?.value;
        const thuisSel = document.getElementById("lw-thuis");
        const uitSel = document.getElementById("lw-uit");
        if (!thuisSel || !uitSel) return;

        const ploegen = state.maps.ploegenByReeks.get(reeksId) || [];
        const opts = ploegen
          .map((p) => `<option value="${p.id}">${escapeHtml(p.naam)}</option>`)
          .join("");
        thuisSel.innerHTML = opts;
        uitSel.innerHTML = opts;
        if (ploegen.length > 1) uitSel.selectedIndex = 1;
      }

      function vulLosseSpelerPloegen() {
        const clubId = document.getElementById("ls-club")?.value;
        const ploegSel = document.getElementById("ls-ploeg");
        if (!ploegSel) return;

        const ploegen = clubId ? state.maps.ploegenByClub.get(clubId) || [] : [];
        ploegSel.innerHTML =
          `<option value="">-- Kies ploeg (A / B) --</option>` +
          ploegen
            .map((p) => {
              const rks = state.maps.reeksenById.get(p.reeks_id)?.naam || "";
              return `<option value="${p.id}">${escapeHtml(p.naam)}${rks ? ` (${escapeHtml(rks)})` : ""}</option>`;
            })
            .join("");
      }

      // =====================================================================
      // TAB 1 RENDEREN: WEDSTRIJDEN PER REEKS + GOALS/KAARTEN
      // =====================================================================
      function getGefilterdeWedstrijdenZonderDag() {
        const sdFilter = state.selectedSpeeldag;
        const rksFilter = state.selectedReeks;
        const zoek = normNaam(state.searchQuery);

        return state.wedstrijden.filter((w) => {
          if (sdFilter && sdFilter !== "alle") {
            if (parseSpeeldagNummer(w.speeldag) !== Number(sdFilter)) return false;
          }
          if (rksFilter && rksFilter !== "alle") {
            if (w.reeks_id !== rksFilter) return false;
          }
          if (zoek) {
            const thuis = state.maps.ploegenById.get(w.thuis_ploeg_id);
            const uit = state.maps.ploegenById.get(w.uit_ploeg_id);
            const ploegMatch =
              normNaam(thuis?.naam).includes(zoek) || normNaam(uit?.naam).includes(zoek);

            if (!ploegMatch) {
              const thuisSpelers = getSpelersVoorPloeg(thuis, true).spelers || [];
              const uitSpelers = getSpelersVoorPloeg(uit, true).spelers || [];
              const spelerMatch = [...thuisSpelers, ...uitSpelers].some((s) =>
                normNaam(`${s.voornaam} ${s.achternaam}`).includes(zoek)
              );
              if (!spelerMatch) return false;
            }
          }
          return true;
        });
      }

      function renderUitslagenTab() {
        const container = document.getElementById("uitslagen-lijst");
        if (!container) return;

        const basisMatchen = getGefilterdeWedstrijdenZonderDag();

        const dagTellers = { alle: basisMatchen.length, vr: 0, za: 0, zo: 0, overig: 0 };
        for (const w of basisMatchen) {
          const code = getDagCodeVanIso(w.datum || "");
          dagTellers[code] = (dagTellers[code] || 0) + 1;
        }
        document.querySelectorAll("#day-pills .day-pill").forEach((pill) => {
          const d = pill.dataset.day;
          const labels = { alle: "Alle", vr: "Vr", za: "Za", zo: "Zo", overig: "Overig" };
          pill.textContent = `${labels[d]} (${dagTellers[d] ?? 0})`;
          pill.classList.toggle("active", d === state.selectedDay);
        });

        const gefilterd = basisMatchen.filter((w) => {
          if (state.selectedDay !== "alle") {
            if (getDagCodeVanIso(w.datum || "") !== state.selectedDay) return false;
          }
          if (state.onlyOpen) {
            if (isWedstrijdEffectiefGespeeld(w) || w.status === "uitgesteld") return false;
          }
          return true;
        });

        const afgewerkt = basisMatchen.filter(
          (w) => isWedstrijdEffectiefGespeeld(w) || w.status === "uitgesteld"
        ).length;
        const totaal = basisMatchen.length;
        const pct = totaal > 0 ? Math.round((afgewerkt / totaal) * 100) : 0;

        const progLbl = document.getElementById("progress-label");
        const progPct = document.getElementById("progress-pct");
        const progFill = document.getElementById("progress-fill");
        const sdTitel =
          state.selectedSpeeldag && state.selectedSpeeldag !== "alle"
            ? `Speeldag ${state.selectedSpeeldag}`
            : "Selectie";

        if (progLbl) progLbl.textContent = `${sdTitel} — ${afgewerkt} / ${totaal} afgewerkt`;
        if (progPct) progPct.textContent = `${pct}%`;
        if (progFill) progFill.style.width = `${pct}%`;

        container.classList.toggle("is-compact", state.compactMode);

        if (gefilterd.length === 0) {
          container.innerHTML = `
            <div class="card empty-state">
              <p>Geen wedstrijden gevonden voor deze filtercombinatie.</p>
              ${
                state.onlyOpen
                  ? `<button type="button" id="reset-open-filter-btn" class="btn btn-secondary btn-sm">Toon ook gespeelde matchen</button>`
                  : ""
              }
            </div>`;
          return;
        }

        const perReeks = new Map();
        for (const w of gefilterd) {
          if (!perReeks.has(w.reeks_id)) perReeks.set(w.reeks_id, []);
          perReeks.get(w.reeks_id).push(w);
        }

        const gesorteerdeReeksIds = [...perReeks.keys()].sort((a, b) => {
          const ra = state.maps.reeksenById.get(a);
          const rb = state.maps.reeksenById.get(b);
          return reeksVolgordeIndex(ra?.naam) - reeksVolgordeIndex(rb?.naam);
        });

        let html = "";
        for (const reeksId of gesorteerdeReeksIds) {
          const reeks = state.maps.reeksenById.get(reeksId);
          const matchen = perReeks.get(reeksId);
          matchen.sort((a, b) => {
            const da = a.datum || "9999-99-99";
            const db = b.datum || "9999-99-99";
            if (da !== db) return da.localeCompare(db);
            const ua = a.aftrap_uur || "99:99";
            const ub = b.aftrap_uur || "99:99";
            if (ua !== ub) return ua.localeCompare(ub);
            const ta = state.maps.ploegenById.get(a.thuis_ploeg_id)?.naam || "";
            const tb = state.maps.ploegenById.get(b.thuis_ploeg_id)?.naam || "";
            return ta.localeCompare(tb, "nl");
          });

          const reeksAfgewerkt = matchen.filter(
            (w) => isWedstrijdEffectiefGespeeld(w) || w.status === "uitgesteld"
          ).length;

          html += `
            <section class="reeks-group">
              <div class="reeks-group-head">
                <div class="reeks-title-wrap">
                  <h2>${escapeHtml(reeks?.naam || "Onbekende reeks")}</h2>
                  <span class="reeks-counter">${reeksAfgewerkt}/${matchen.length}</span>
                </div>
                <button
                  type="button"
                  class="btn btn-secondary btn-xs"
                  data-open-reeks-stand="${reeksId}"
                  title="Bekijk de live stand van deze reeks"
                >
                  📊 Stand
                </button>
              </div>
              <div class="match-list">
                ${matchen.map((w) => renderMatchCardHtml(w)).join("")}
              </div>
            </section>`;
        }

        container.innerHTML = html;
      }

      function renderMatchCardHtml(w) {
        const thuis = state.maps.ploegenById.get(w.thuis_ploeg_id);
        const uit = state.maps.ploegenById.get(w.uit_ploeg_id);
        const status = String(w.status || "gepland").toLowerCase();
        const gespeeld = isWedstrijdEffectiefGespeeld(w);

        const matchDoelpunten = state.maps.doelpuntenByMatch.get(w.id) || [];
        const matchKaarten = state.maps.kaartenByMatch.get(w.id) || [];
        const totaalEvents = matchDoelpunten.length + matchKaarten.length;

        let cardClass = "match-card";
        let statusBadge = "";
        if (status === "uitgesteld") {
          cardClass += " is-postponed";
          statusBadge = `<span class="match-badge badge-warn">⏸️ Uitgesteld</span>`;
        } else if (status === "forfait_thuis" || status === "forfait_uit") {
          cardClass += " is-forfeit";
          statusBadge = `<span class="match-badge badge-sky">🏆 Forfait</span>`;
        } else if (gespeeld) {
          cardClass += " is-played";
          statusBadge = `<span class="match-badge badge-ok">✓ Gespeeld</span>`;
        } else {
          statusBadge = `<span class="match-badge badge-muted">Gepland</span>`;
        }

        const datumStr = formatDatumKortNl(w.datum || "");
        const uurStr = w.aftrap_uur ? String(w.aftrap_uur).slice(0, 5) : "";
        const sdNum = parseSpeeldagNummer(w.speeldag);

        const thuisVal =
          w.thuis_score !== null && w.thuis_score !== undefined ? String(w.thuis_score) : "";
        const uitVal =
          w.uit_score !== null && w.uit_score !== undefined ? String(w.uit_score) : "";

        const drawerSide = state.openDrawers.get(w.id);
        const isDateEditorOpen = state.openDateEditors.has(w.id);

        return `
          <article class="${cardClass}" data-match-id="${w.id}">
            <div class="match-top-meta">
              <div class="match-meta-left">
                ${state.selectedSpeeldag === "alle" && sdNum ? `<span class="sd-chip">SD ${sdNum}</span>` : ""}
                <span>${escapeHtml(datumStr || "Datum onbekend")}${uurStr ? ` · ${escapeHtml(uurStr)}` : ""}</span>
              </div>
              <div class="match-meta-right">
                <span class="save-indicator" id="save-ind-${w.id}"></span>
                ${statusBadge}
              </div>
            </div>

            <div class="match-score-row">
              <div class="team-name team-home" title="${escapeHtml(thuis?.naam || "")}">
                ${escapeHtml(thuis?.naam || "Thuisploeg")}
              </div>

              <div class="score-inputs">
                <input
                  type="number"
                  inputmode="numeric"
                  min="0"
                  max="99"
                  class="score-box"
                  data-score-side="thuis"
                  data-match-id="${w.id}"
                  value="${escapeHtml(thuisVal)}"
                  placeholder="-"
                  aria-label="Goals ${escapeHtml(thuis?.naam || "Thuis")}"
                />
                <span class="score-sep">-</span>
                <input
                  type="number"
                  inputmode="numeric"
                  min="0"
                  max="99"
                  class="score-box"
                  data-score-side="uit"
                  data-match-id="${w.id}"
                  value="${escapeHtml(uitVal)}"
                  placeholder="-"
                  aria-label="Goals ${escapeHtml(uit?.naam || "Uit")}"
                />
              </div>

              <div class="team-name team-away" title="${escapeHtml(uit?.naam || "")}">
                ${escapeHtml(uit?.naam || "Uitploeg")}
              </div>
            </div>

            <div class="match-actions-row">
              <div class="match-actions-left">
                <button
                  type="button"
                  class="btn btn-secondary btn-xs"
                  data-save-match="${w.id}"
                  title="Sla score direct op"
                >
                  ✓ Opslaan
                </button>
                <button
                  type="button"
                  class="btn ${drawerSide ? "btn-sky" : "btn-secondary"} btn-xs"
                  data-toggle-drawer="${w.id}"
                >
                  ⚽ Goals / kaarten${totaalEvents > 0 ? ` (${totaalEvents})` : ""}
                </button>
              </div>

              <div class="overflow-wrap">
                <button
                  type="button"
                  class="btn btn-ghost btn-xs overflow-trigger"
                  data-toggle-menu="${w.id}"
                  aria-label="Meer wedstrijdopties"
                >
                  •••
                </button>
                <div class="overflow-menu" id="menu-${w.id}" hidden>
                  <button type="button" data-match-status="${w.id}" data-status="uitgesteld">
                    ⏸️ Uitgesteld
                  </button>
                  <button type="button" data-match-status="${w.id}" data-status="forfait_thuis">
                    🏆 Forfait 5 - 0 (Thuis)
                  </button>
                  <button type="button" data-match-status="${w.id}" data-status="forfait_uit">
                    🏆 Forfait 0 - 5 (Uit)
                  </button>
                  <button type="button" data-toggle-date-editor="${w.id}">
                    📅 Datum / uur aanpassen
                  </button>
                  <button type="button" data-match-status="${w.id}" data-status="gepland">
                    🔄 Zet terug op gepland
                  </button>
                </div>
              </div>
            </div>

            ${
              isDateEditorOpen
                ? `
                <div class="date-editor-bar">
                  <input type="date" id="edit-date-${w.id}" value="${escapeHtml(w.datum || "")}" />
                  <input type="time" id="edit-time-${w.id}" value="${escapeHtml(uurStr)}" />
                  <button type="button" class="btn btn-emerald btn-xs" data-save-date="${w.id}">
                    Bewaar datum
                  </button>
                  <button type="button" class="btn btn-ghost btn-xs" data-toggle-date-editor="${w.id}">
                    Annuleer
                  </button>
                </div>`
                : ""
            }

            ${drawerSide ? renderEventsDrawerHtml(w, drawerSide) : ""}
          </article>`;
      }

      // =====================================================================
      // GOALS & KAARTEN DRAWER PER WEDSTRIJD (A/B PLOEG-GESCHEIDEN)
      // =====================================================================
      function renderEventsDrawerHtml(w, side = "thuis") {
        const thuis = state.maps.ploegenById.get(w.thuis_ploeg_id);
        const uit = state.maps.ploegenById.get(w.uit_ploeg_id);
        const actievePloeg = side === "uit" ? uit : thuis;
        const clubId = actievePloeg?.club_id || "";
        const reeksNaam = state.maps.reeksenById.get(w.reeks_id)?.naam || "";

        const expandKey = `${w.id}:${side}`;
        const includeClubFallback = state.expandedClubPlayers.has(expandKey);
        const { spelers, isFallback, extraClubSpelers } = getSpelersVoorPloeg(
          actievePloeg,
          includeClubFallback
        );

        const matchGoals = state.maps.doelpuntenByMatch.get(w.id) || [];
        const thuisLogGoals = matchGoals.filter((g) => g.ploeg_id === w.thuis_ploeg_id).length;
        const uitLogGoals = matchGoals.filter((g) => g.ploeg_id === w.uit_ploeg_id).length;
        const heeftLogGoals = matchGoals.length > 0;
        const scoreWijktAf =
          heeftLogGoals &&
          (Number(w.thuis_score ?? -1) !== thuisLogGoals ||
            Number(w.uit_score ?? -1) !== uitLogGoals);

        const matchBadgeDatum = formatDatumKaartBadge(w.datum || "");

        const matchKaarten = state.maps.kaartenByMatch.get(w.id) || [];
        const eventsLijstHtml = [
          ...matchGoals.map((g) => {
            const sp = state.maps.spelersById.get(g.speler_id);
            const pl = state.maps.ploegenById.get(g.ploeg_id);
            return `
              <div class="event-log-item">
                <span>⚽ <strong>${escapeHtml(sp ? `${sp.voornaam} ${sp.achternaam}` : "Speler")}</strong> (${escapeHtml(pl?.naam || "")})</span>
                <button type="button" class="btn btn-ghost btn-xs" data-delete-event="doelpunten" data-event-id="${g.id}" data-match-id="${w.id}" title="Verwijder dit doelpunt">🗑️</button>
              </div>`;
          }),
          ...matchKaarten.map((k) => {
            const sp = state.maps.spelersById.get(k.speler_id);
            const pl = state.maps.ploegenById.get(k.ploeg_id);
            const icoon = k.type === "rood" ? "🟥" : "🟨";
            return `
              <div class="event-log-item">
                <span>${icoon} <strong>${escapeHtml(sp ? `${sp.voornaam} ${sp.achternaam}` : "Speler")}</strong> (${escapeHtml(pl?.naam || "")})</span>
                <button type="button" class="btn btn-ghost btn-xs" data-delete-event="kaarten" data-event-id="${k.id}" data-match-id="${w.id}" title="Verwijder deze kaart">🗑️</button>
              </div>`;
          }),
        ].join("");

        return `
          <div class="events-drawer" data-drawer-match="${w.id}">
            <div class="drawer-team-tabs">
              <button
                type="button"
                class="drawer-team-btn ${side === "thuis" ? "active" : ""}"
                data-drawer-side="thuis"
                data-match-id="${w.id}"
              >
                🏠 ${escapeHtml(thuis?.naam || "Thuis")} (${thuisLogGoals})
              </button>
              <button
                type="button"
                class="drawer-team-btn ${side === "uit" ? "active" : ""}"
                data-drawer-side="uit"
                data-match-id="${w.id}"
              >
                🚌 ${escapeHtml(uit?.naam || "Uit")} (${uitLogGoals})
              </button>
            </div>

            ${
              scoreWijktAf
                ? `
                <div class="sync-score-hint">
                  <span>Geregistreerde doelpunten in deze match: <strong>${thuisLogGoals} - ${uitLogGoals}</strong></span>
                  <button
                    type="button"
                    class="btn btn-emerald btn-xs"
                    data-apply-logged-score="${w.id}"
                    data-thuis-goals="${thuisLogGoals}"
                    data-uit-goals="${uitLogGoals}"
                  >
                    ⚡ Zet matchscore op ${thuisLogGoals} - ${uitLogGoals}
                  </button>
                </div>`
                : ""
            }

            <div class="drawer-search-row">
              <input
                type="search"
                class="drawer-player-filter"
                data-filter-drawer-players="${w.id}"
                placeholder="Filter spelers van ${escapeHtml(actievePloeg?.naam || "deze ploeg")}..."
              />
              ${
                isFallback
                  ? `<div class="tiny-lbl" style="margin-top:0.35rem;">ℹ️ Geen aparte ploegkoppeling gevonden; clubspelers worden getoond.</div>`
                  : extraClubSpelers.length > 0
                    ? `<button
                        type="button"
                        class="btn btn-ghost btn-xxs"
                        style="margin-top:0.35rem;"
                        data-toggle-club-players="${w.id}"
                        data-side="${side}"
                      >
                        ${
                          includeClubFallback
                            ? "Verberg andere clubploegen"
                            : `+ Toon ook ${extraClubSpelers.length} speler(s) van andere A/B-ploeg`
                        }
                      </button>`
                    : ""
              }
            </div>

            <div class="drawer-players-list" id="drawer-players-${w.id}">
              ${
                spelers.length === 0
                  ? `<p class="muted">Nog geen spelers gekoppeld aan deze ploeg. Voeg hieronder direct een speler toe.</p>`
                  : spelers
                      .map((sp) => {
                        const statusInfo = getSpelerKaartStatus(sp, actievePloeg?.id);
                        const fullName = `${sp.voornaam || ""} ${sp.achternaam || ""}`.trim();
                        const ploegGoals = getDoelpuntenVoorSpelerInPloeg(sp.id, actievePloeg?.id);
                        const goalsWeergave =
                          ploegGoals !== null ? ploegGoals : Number(sp.goals || 0);
                        const anderePloeg =
                          sp.ploeg_id && actievePloeg?.id && sp.ploeg_id !== actievePloeg.id
                            ? state.maps.ploegenById.get(sp.ploeg_id)?.naam
                            : "";

                        return `
                          <div class="player-stat-row" data-player-name="${escapeHtml(normNaam(fullName))}">
                            <div class="player-info">
                              <div class="player-name-line">
                                <strong>${escapeHtml(fullName)}</strong>
                                ${anderePloeg ? `<span class="status-tag tag-ok">${escapeHtml(anderePloeg)}</span>` : ""}
                                ${statusInfo.html}
                              </div>
                              <div class="player-date-line">
                                <label class="tiny-lbl" for="geel-dt-${w.id}-${sp.id}">Laatste geel:</label>
                                <input
                                  id="geel-dt-${w.id}-${sp.id}"
                                  type="text"
                                  class="mini-date-input"
                                  data-laatste-geel-input="${sp.id}"
                                  value="${escapeHtml(sp.laatste_gele_kaart || "")}"
                                  placeholder="bv. ${escapeHtml(matchBadgeDatum)}"
                                />
                                <button
                                  type="button"
                                  class="btn btn-secondary btn-xxs"
                                  data-save-laatste-geel="${sp.id}"
                                  data-match-id="${w.id}"
                                  title="Bewaar datum laatste gele kaart"
                                >
                                  ✓
                                </button>
                                <button
                                  type="button"
                                  class="btn btn-ghost btn-xxs"
                                  data-set-today-geel="${sp.id}"
                                  data-datum-waarde="${escapeHtml(matchBadgeDatum)}"
                                  data-match-id="${w.id}"
                                  title="Zet op matchdatum (${escapeHtml(matchBadgeDatum)})"
                                >
                                  ${escapeHtml(matchBadgeDatum)}
                                </button>
                                ${
                                  sp.laatste_gele_kaart
                                    ? `<button
                                        type="button"
                                        class="btn btn-ghost btn-xxs"
                                        data-clear-laatste-geel="${sp.id}"
                                        data-match-id="${w.id}"
                                        title="Wis laatste gele kaart datum"
                                      >×</button>`
                                    : ""
                                }
                              </div>
                            </div>

                            <div class="stat-steppers">
                              <div class="stepper-group">
                                <button type="button" class="step-btn step-minus" data-stat-delta="-1" data-stat-type="goals" data-speler-id="${sp.id}" data-ploeg-id="${actievePloeg?.id || ""}" data-match-id="${w.id}">-1</button>
                                <span class="step-val" title="Doelpunten voor deze ploeg (totaal speler: ${Number(sp.goals || 0)})">⚽ ${goalsWeergave}</span>
                                <button type="button" class="step-btn step-plus" data-stat-delta="1" data-stat-type="goals" data-speler-id="${sp.id}" data-ploeg-id="${actievePloeg?.id || ""}" data-match-id="${w.id}">+1</button>
                              </div>

                              <div class="stepper-group">
                                <button type="button" class="step-btn step-minus" data-stat-delta="-1" data-stat-type="geel" data-speler-id="${sp.id}" data-ploeg-id="${actievePloeg?.id || ""}" data-match-id="${w.id}">-1</button>
                                <span class="step-val">🟨 ${Number(sp.geel || 0)}</span>
                                <button type="button" class="step-btn step-plus" data-stat-delta="1" data-stat-type="geel" data-speler-id="${sp.id}" data-ploeg-id="${actievePloeg?.id || ""}" data-match-id="${w.id}">+1</button>
                              </div>

                              <div class="stepper-group">
                                <button type="button" class="step-btn step-minus" data-stat-delta="-1" data-stat-type="rood" data-speler-id="${sp.id}" data-ploeg-id="${actievePloeg?.id || ""}" data-match-id="${w.id}">-1</button>
                                <span class="step-val">🟥 ${Number(sp.rood || 0)}</span>
                                <button type="button" class="step-btn step-plus" data-stat-delta="1" data-stat-type="rood" data-speler-id="${sp.id}" data-ploeg-id="${actievePloeg?.id || ""}" data-match-id="${w.id}">+1</button>
                              </div>
                            </div>
                          </div>`;
                      })
                      .join("")
              }
            </div>

            <!-- SNEL NIEUWE SPELER TOEVOEGEN IN DEZE WEDSTRIJD -->
            <div class="quick-add-player-box">
              <span class="tiny-lbl">+ Nieuwe speler bij ${escapeHtml(actievePloeg?.naam || "ploeg")}:</span>
              <div class="quick-add-player-row">
                <input type="text" id="qa-achternaam-${w.id}" placeholder="Achternaam" />
                <input type="text" id="qa-voornaam-${w.id}" placeholder="Voornaam" />
                <button
                  type="button"
                  class="btn btn-emerald btn-xs"
                  data-quick-add-player="${w.id}"
                  data-club-id="${escapeHtml(clubId)}"
                  data-ploeg-id="${escapeHtml(actievePloeg?.id || "")}"
                  data-reeks-naam="${escapeHtml(reeksNaam)}"
                >
                  ➕ Toevoegen
                </button>
              </div>
            </div>

            ${
              eventsLijstHtml
                ? `
                <div class="match-event-log">
                  <div class="tiny-lbl">Geregistreerd in deze wedstrijd:</div>
                  ${eventsLijstHtml}
                </div>`
                : ""
            }
          </div>`;
      }

      // =====================================================================
      // OPSLAAN VAN WEDSTRIJD-UITSLAGEN, STATUS & DATUM
      // =====================================================================
      async function slaWedstrijdUpdateOp(matchId, velden, toonFeedback = true) {
        if (!supabase) return false;
        const w = state.maps.wedstrijdenById.get(matchId);
        if (!w) return false;

        const vorige = {
          thuis_score: w.thuis_score,
          uit_score: w.uit_score,
          status: w.status,
          datum: w.datum,
          aftrap_uur: w.aftrap_uur,
        };

        const payload = {
          ...velden,
          updated_at: new Date().toISOString(),
        };

        beginSave();
        const ind = document.getElementById(`save-ind-${matchId}`);
        if (ind) ind.textContent = "⏳";

        try {
          const { data, error } = await supabase
            .from("wedstrijden")
            .update(payload)
            .eq("id", matchId)
            .select();

          if (error) throw error;

          const bijgewerkt = Array.isArray(data) && data[0] ? data[0] : { ...w, ...payload };
          Object.assign(w, bijgewerkt);

          endSave(true);
          renderUitslagenTab();

          const nieuweInd = document.getElementById(`save-ind-${matchId}`);
          if (nieuweInd) {
            nieuweInd.textContent = "Opgeslagen ✓";
            setTimeout(() => {
              if (nieuweInd) nieuweInd.textContent = "";
            }, 2200);
          }

          if (toonFeedback) {
            toonToast("Wedstrijd opgeslagen ✓", "ok", async () => {
              await slaWedstrijdUpdateOp(matchId, vorige, false);
              toonToast("Wijziging ongedaan gemaakt ↩️", "info");
            });
          }
          return true;
        } catch (err) {
          console.error("Fout bij opslaan wedstrijd:", err);
          endSave(false);
          if (ind) ind.textContent = "⚠️ Fout";
          toonToast(`Opslaan mislukt: ${err?.message || err}`, "error");
          return false;
        }
      }

      async function verwerkScoreInputOpslaan(matchId) {
        const thuisInput = document.querySelector(
          `.score-box[data-match-id="${matchId}"][data-score-side="thuis"]`
        );
        const uitInput = document.querySelector(
          `.score-box[data-match-id="${matchId}"][data-score-side="uit"]`
        );
        if (!thuisInput || !uitInput) return;

        const tRaw = thuisInput.value.trim();
        const uRaw = uitInput.value.trim();

        if (tRaw === "" && uRaw === "") {
          await slaWedstrijdUpdateOp(matchId, {
            thuis_score: null,
            uit_score: null,
            status: "gepland",
          });
          return;
        }

        if (tRaw === "" || uRaw === "") {
          return;
        }

        const gt = Math.max(0, Math.min(99, parseInt(tRaw, 10) || 0));
        const gu = Math.max(0, Math.min(99, parseInt(uRaw, 10) || 0));

        await slaWedstrijdUpdateOp(matchId, {
          thuis_score: gt,
          uit_score: gu,
          status: "afgelopen",
        });
      }

      // =====================================================================
      // GOALS, KAARTEN & LAATSTE GELE KAART MUTATIES
      // =====================================================================
      async function pasSpelerStatistiekAan(spelerId, veld, delta, matchId, ploegId) {
        if (!supabase) return;
        const lockKey = `stat:${spelerId}:${veld}`;
        if (state.busyKeys.has(lockKey)) return;

        const sp = state.maps.spelersById.get(spelerId);
        const match = state.maps.wedstrijdenById.get(matchId);
        if (!sp) return;

        const oudWaarde = Number(sp[veld] || 0);
        const nieuwWaarde = Math.max(0, oudWaarde + delta);
        if (nieuwWaarde === oudWaarde && delta < 0) return;

        state.busyKeys.add(lockKey);
        beginSave();

        try {
          const updatePayload = { [veld]: nieuwWaarde };
          if (veld === "geel" && delta > 0) {
            updatePayload.laatste_gele_kaart = formatDatumKaartBadge(match?.datum || "");
          }

          const { error: upErr } = await supabase
            .from("spelers")
            .update(updatePayload)
            .eq("id", spelerId);
          if (upErr) throw upErr;

          Object.assign(sp, updatePayload);

          if (delta > 0 && matchId && ploegId) {
            if (veld === "goals") {
              const { data: insData, error: insErr } = await supabase
                .from("doelpunten")
                .insert({
                  wedstrijd_id: matchId,
                  ploeg_id: ploegId,
                  speler_id: spelerId,
                })
                .select();
              if (!insErr && insData?.[0]) {
                state.doelpunten.push(insData[0]);
              }
            } else if (veld === "geel" || veld === "rood") {
              const { data: insData, error: insErr } = await supabase
                .from("kaarten")
                .insert({
                  wedstrijd_id: matchId,
                  ploeg_id: ploegId,
                  speler_id: spelerId,
                  type: veld,
                })
                .select();
              if (!insErr && insData?.[0]) {
                state.kaarten.push(insData[0]);
              }
            }
          } else if (delta < 0 && matchId) {
            if (veld === "goals") {
              const lijst = state.maps.doelpuntenByMatch.get(matchId) || [];
              const laatste = [...lijst]
                .reverse()
                .find((x) => x.speler_id === spelerId && (!ploegId || x.ploeg_id === ploegId));
              if (laatste) {
                await supabase.from("doelpunten").delete().eq("id", laatste.id);
                state.doelpunten = state.doelpunten.filter((x) => x.id !== laatste.id);
              }
            } else if (veld === "geel" || veld === "rood") {
              const lijst = state.maps.kaartenByMatch.get(matchId) || [];
              const laatste = [...lijst]
                .reverse()
                .find((x) => x.speler_id === spelerId && x.type === veld);
              if (laatste) {
                await supabase.from("kaarten").delete().eq("id", laatste.id);
                state.kaarten = state.kaarten.filter((x) => x.id !== laatste.id);
              }
            }
          }

          rebuildIndexen();
          vulSelectsEnOverzichten();
          renderUitslagenTab();
          endSave(true);

          const labels = { goals: "Doelpunt", geel: "Gele kaart", rood: "Rode kaart" };
          toonToast(
            `${labels[veld]} ${delta > 0 ? "toegevoegd" : "verminderd"} (${sp.voornaam} ${sp.achternaam})`,
            "ok"
          );
        } catch (err) {
          console.error(err);
          endSave(false);
          toonToast(`Fout bij bijwerken: ${err?.message || err}`, "error");
        } finally {
          state.busyKeys.delete(lockKey);
        }
      }

      async function slaLaatsteGeleKaartOp(spelerId, nieuweDatumTekst) {
        if (!supabase) return;
        const sp = state.maps.spelersById.get(spelerId);
        if (!sp) return;

        const schoon = schoonTekst(nieuweDatumTekst) || null;
        beginSave();
        try {
          const { error } = await supabase
            .from("spelers")
            .update({ laatste_gele_kaart: schoon })
            .eq("id", spelerId);
          if (error) throw error;

          sp.laatste_gele_kaart = schoon;
          vulSelectsEnOverzichten();
          renderUitslagenTab();
          renderBeheerSpelers();
          endSave(true);
          toonToast(
            schoon
              ? `Laatste gele kaart op ${schoon} gezet ✓`
              : "Laatste gele kaart gewist ✓",
            "ok"
          );
        } catch (err) {
          console.error(err);
          endSave(false);
          toonToast(`Fout bij kaartdatum: ${err?.message || err}`, "error");
        }
      }

      // =====================================================================
      // LIVE STANDEN & SCHORSINGEN MODAL
      // =====================================================================
      function berekenStandVoorReeks(reeksId) {
        const ploegen = state.maps.ploegenByReeks.get(reeksId) || [];
        const matchen = state.maps.wedstrijdenByReeks.get(reeksId) || [];

        const tabel = new Map();
        for (const p of ploegen) {
          tabel.set(p.id, {
            ploegId: p.id,
            naam: p.naam,
            m: 0,
            w: 0,
            g: 0,
            v: 0,
            dv: 0,
            dt: 0,
            ptn: 0,
            vorm: [],
          });
        }

        const gesorteerd = [...matchen].sort((a, b) => {
          const sa = parseSpeeldagNummer(a.speeldag);
          const sb = parseSpeeldagNummer(b.speeldag);
          if (sa !== sb) return sa - sb;
          return (a.datum || "").localeCompare(b.datum || "");
        });

        for (const w of gesorteerd) {
          if (!isWedstrijdEffectiefGespeeld(w)) continue;
          const gt = Number(w.thuis_score ?? 0);
          const gu = Number(w.uit_score ?? 0);
          const thuis = tabel.get(w.thuis_ploeg_id);
          const uit = tabel.get(w.uit_ploeg_id);
          if (!thuis || !uit) continue;

          thuis.m += 1;
          uit.m += 1;
          thuis.dv += gt;
          thuis.dt += gu;
          uit.dv += gu;
          uit.dt += gt;

          if (gt > gu) {
            thuis.w += 1;
            thuis.ptn += 3;
            uit.v += 1;
            thuis.vorm.push("W");
            uit.vorm.push("V");
          } else if (gt < gu) {
            uit.w += 1;
            uit.ptn += 3;
            thuis.v += 1;
            thuis.vorm.push("V");
            uit.vorm.push("W");
          } else {
            thuis.g += 1;
            uit.g += 1;
            thuis.ptn += 1;
            uit.ptn += 1;
            thuis.vorm.push("G");
            uit.vorm.push("G");
          }
        }

        return [...tabel.values()].sort((a, b) => {
          if (b.ptn !== a.ptn) return b.ptn - a.ptn;
          const dsa = a.dv - a.dt;
          const dsb = b.dv - b.dt;
          if (dsb !== dsa) return dsb - dsa;
          if (b.dv !== a.dv) return b.dv - a.dv;
          return a.naam.localeCompare(b.naam, "nl");
        });
      }

      function openStandModal(reeksId = null) {
        const modal = document.getElementById("overview-modal");
        const title = document.getElementById("modal-title");
        const sub = document.getElementById("modal-sub");
        const toolbar = document.getElementById("modal-toolbar");
        const select = document.getElementById("modal-reeks-select");
        if (!modal || !select) return;

        if (title) title.textContent = "📊 Live berekende reeksstand";
        if (sub) sub.textContent = "Inclusief alle zojuist ingevulde uitslagen en forfaits.";
        if (toolbar) toolbar.hidden = false;

        if (reeksId && state.maps.reeksenById.has(reeksId)) {
          select.value = reeksId;
        } else if (state.selectedReeks !== "alle" && state.maps.reeksenById.has(state.selectedReeks)) {
          select.value = state.selectedReeks;
        }

        renderStandInModal(select.value);
        modal.hidden = false;
      }

      function renderStandInModal(reeksId) {
        const body = document.getElementById("modal-body");
        if (!body) return;
        const rijen = berekenStandVoorReeks(reeksId);

        if (rijen.length === 0) {
          body.innerHTML = `<p class="muted">Geen ploegen gevonden voor deze reeks.</p>`;
          return;
        }

        body.innerHTML = `
          <div class="table-wrap">
            <table class="data-table stand-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Ploeg</th>
                  <th>M</th>
                  <th>W</th>
                  <th>G</th>
                  <th>V</th>
                  <th>DS</th>
                  <th>Ptn</th>
                  <th>Vorm</th>
                </tr>
              </thead>
              <tbody>
                ${rijen
                  .map((r, i) => {
                    const ds = r.dv - r.dt;
                    const vormHtml = r.vorm
                      .slice(-5)
                      .map((v) => `<span class="vorm-dot vorm-${v}">${v}</span>`)
                      .join("");
                    return `
                      <tr>
                        <td><strong>${i + 1}</strong></td>
                        <td><strong>${escapeHtml(r.naam)}</strong></td>
                        <td>${r.m}</td>
                        <td>${r.w}</td>
                        <td>${r.g}</td>
                        <td>${r.v}</td>
                        <td>${ds > 0 ? `+${ds}` : ds}</td>
                        <td><strong class="ptn-cell">${r.ptn}</strong></td>
                        <td><div class="vorm-row">${vormHtml || "-"}</div></td>
                      </tr>`;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>`;
      }

      function openSchorsingenModal() {
        const modal = document.getElementById("overview-modal");
        const title = document.getElementById("modal-title");
        const sub = document.getElementById("modal-sub");
        const toolbar = document.getElementById("modal-toolbar");
        const body = document.getElementById("modal-body");
        if (!modal || !body) return;

        if (title) title.textContent = "🚨 Schorsingen & Op scherp";
        if (sub)
          sub.textContent =
            "Winterstop-proof: ⛔ Geschorst blijft actief tot na de eerstvolgende gespeelde wedstrijd van de ploeg.";
        if (toolbar) toolbar.hidden = true;

        const geschorst = [];
        const opScherp = [];

        for (const s of state.spelers) {
          const st = getSpelerKaartStatus(s, s.ploeg_id || null);
          if (st.code === "geschorst") geschorst.push(s);
          else if (st.code === "op_scherp") opScherp.push(s);
        }

        const renderRij = (s, badgeHtml) => {
          const ploeg = s.ploeg_id ? state.maps.ploegenById.get(s.ploeg_id) : null;
          const club = state.maps.clubsById.get(s.club_id);
          return `
            <div class="mini-row">
              <div>
                <strong>${escapeHtml(`${s.voornaam} ${s.achternaam}`)}</strong>
                <span class="muted"> — ${escapeHtml(ploeg?.naam || club?.naam || s.reeks_naam || "Onbekende ploeg")}</span>
              </div>
              <div class="row-badges">
                <span>🟨 ${s.geel || 0}</span>
                ${s.laatste_gele_kaart ? `<span class="muted">(${escapeHtml(s.laatste_gele_kaart)})</span>` : ""}
                ${badgeHtml}
              </div>
            </div>`;
        };

        body.innerHTML = `
          <h3>⛔ Momenteel geschorst (${geschorst.length})</h3>
          <div class="mini-list">
            ${
              geschorst.length
                ? geschorst.map((s) => renderRij(s, `<span class="status-tag tag-err">⛔ Geschorst</span>`)).join("")
                : `<p class="muted">Geen geschorste spelers op dit moment.</p>`
            }
          </div>
          <hr class="divider" />
          <h3>⚠️ Op scherp — 2, 5, 8... gele kaarten (${opScherp.length})</h3>
          <div class="mini-list">
            ${
              opScherp.length
                ? opScherp.slice(0, 120).map((s) => renderRij(s, `<span class="status-tag tag-warn">⚠️ Op scherp</span>`)).join("")
                : `<p class="muted">Geen spelers op scherp.</p>`
            }
          </div>`;

        modal.hidden = false;
      }

      // =====================================================================
      // TAB 2: LIVE SPELERSBEHEER
      // =====================================================================
      function renderBeheerSpelers() {
        const container = document.getElementById("beheer-spelers-lijst");
        if (!container) return;

        const zoek = normNaam(document.getElementById("beheer-speler-zoek")?.value || "");
        const alleenSchorsing = Boolean(
          document.getElementById("beheer-speler-alleen-schorsing")?.checked
        );

        if (!alleenSchorsing && zoek.length < 2) {
          container.innerHTML = `<p class="muted">Typ minstens 2 letters of vink "Alleen 🚨 Geschorst / Op scherp" aan.</p>`;
          return;
        }

        const matches = state.spelers.filter((s) => {
          if (alleenSchorsing) {
            const code = getSpelerKaartStatus(s, s.ploeg_id || null).code;
            if (code !== "geschorst" && code !== "op_scherp") return false;
          }
          if (zoek.length >= 2) {
            const ploeg = s.ploeg_id ? state.maps.ploegenById.get(s.ploeg_id) : null;
            const club = state.maps.clubsById.get(s.club_id);
            const hay = normNaam(
              `${s.voornaam} ${s.achternaam} ${ploeg?.naam || ""} ${club?.naam || ""} ${s.reeks_naam || ""}`
            );
            if (!hay.includes(zoek)) return false;
          }
          return true;
        });

        if (matches.length === 0) {
          container.innerHTML = `<p class="muted">Geen spelers gevonden.</p>`;
          return;
        }

        container.innerHTML = matches
          .slice(0, 60)
          .map((s) => {
            const ploeg = s.ploeg_id ? state.maps.ploegenById.get(s.ploeg_id) : null;
            const club = state.maps.clubsById.get(s.club_id);
            const st = getSpelerKaartStatus(s, s.ploeg_id || null);
            return `
              <div class="beheer-speler-card">
                <div>
                  <strong>${escapeHtml(`${s.voornaam} ${s.achternaam}`)}</strong> ${st.html}
                  <div class="muted">${escapeHtml(ploeg?.naam || club?.naam || "Geen ploeg")} ${s.reeks_naam ? `· ${escapeHtml(s.reeks_naam)}` : ""}</div>
                </div>
                <div class="beheer-speler-inputs">
                  <label>⚽ <input type="number" min="0" data-bsp-field="goals" data-speler-id="${s.id}" value="${Number(s.goals || 0)}" /></label>
                  <label>🟨 <input type="number" min="0" data-bsp-field="geel" data-speler-id="${s.id}" value="${Number(s.geel || 0)}" /></label>
                  <label>🟥 <input type="number" min="0" data-bsp-field="rood" data-speler-id="${s.id}" value="${Number(s.rood || 0)}" /></label>
                  <label>Datum <input type="text" data-bsp-field="laatste_gele_kaart" data-speler-id="${s.id}" value="${escapeHtml(s.laatste_gele_kaart || "")}" placeholder="12-dec" /></label>
                  <button type="button" class="btn btn-emerald btn-xs" data-save-bsp="${s.id}">✓ Bewaar</button>
                  <button type="button" class="btn btn-ghost btn-xs" data-delete-speler="${s.id}" title="Verwijder speler">🗑️</button>
                </div>
              </div>`;
          })
          .join("");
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

          await laadAlles();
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

          await laadAlles();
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

          await laadAlles();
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
          await laadAlles();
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

          await laadAlles();
          zetMelding("ploeg-csv-msg", `${rows.length} nieuwe ploegen geïmporteerd ✓`, "ok");
          toonToast("Ploegen geïmporteerd ✓", "ok");
        } catch (err) {
          console.error(err);
          zetMelding("ploeg-csv-msg", `Fout: ${err?.message || err}`, "error");
        } finally {
          if (btn) btn.disabled = false;
        }
      }

      // =====================================================================
      // VERCEL DEPLOY HOOK
      // =====================================================================
      function initDeployHook() {
        const input = document.getElementById("deploy-hook-url");
        const saved = localStorage.getItem(HOOK_STORAGE_KEY) || "";
        if (input) input.value = saved;
      }

      async function triggerVercelDeploy() {
        const url = (localStorage.getItem(HOOK_STORAGE_KEY) || "").trim();
        if (!url) {
          document.querySelector('.tab-btn[data-tab="beheer"]')?.click();
          toonToast("Vul eerst je Vercel Deploy Hook URL in bij Tab 2.", "warn");
          document.getElementById("deploy-hook-url")?.focus();
          return;
        }

        try {
          setSyncStatus("busy", "🚀 Build starten...");
          const resp = await fetch(url, { method: "POST" });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          setSyncStatus("ok", "🟢 Build gestart");
          toonToast("🚀 Build gestart! Over ~20 sec staan je uitslagen live.", "ok");
          zetMelding("deploy-hook-status", "Deploy Hook succesvol geactiveerd ✓", "ok");
        } catch (err) {
          console.error(err);
          setSyncStatus("err", "⚠️ Build-fout");
          zetMelding("deploy-hook-status", `Fout bij deploy: ${err?.message || err}`, "error");
          toonToast("Kon Vercel Deploy Hook niet starten.", "error");
        }
      }

      // =====================================================================
      // AUTHENTICATIE & INITIALISATIE
      // =====================================================================
      async function toonDashboardVoorUser(user) {
        state.user = user;
        document.getElementById("login-section").hidden = true;
        document.getElementById("dashboard-section").hidden = false;
        const emailEl = document.getElementById("admin-user-email");
        if (emailEl) emailEl.textContent = `Ingelogd als ${user.email || "admin"}`;
        await laadAlles();
      }

      function toonLoginScherm() {
        state.user = null;
        document.getElementById("dashboard-section").hidden = true;
        document.getElementById("login-section").hidden = false;
      }

      async function initAdmin() {
        initDeployHook();

        if (!hasSupabaseConfig || !supabase) {
          const warn = document.getElementById("config-warning");
          if (warn) warn.hidden = false;
          return;
        }

        const { data } = await supabase.auth.getSession();
        if (data?.session?.user) {
          await toonDashboardVoorUser(data.session.user);
        } else {
          toonLoginScherm();
        }
      }

      // =====================================================================
      // EVENT LISTENERS (DELEGATED & KEYBOARD SHORTCUTS)
      // =====================================================================
      document.addEventListener("DOMContentLoaded", () => {
        initAdmin();

        window.addEventListener("beforeunload", (e) => {
          if (state.pendingSaves > 0) {
            e.preventDefault();
            e.returnValue = "";
          }
        });

        document.addEventListener("keydown", (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            toonToast("Alle wijzigingen worden automatisch opgeslagen ✓", "info");
          } else if (e.key === "Escape") {
            document.querySelectorAll(".overflow-menu").forEach((m) => (m.hidden = true));
            const modal = document.getElementById("overview-modal");
            if (modal && !modal.hidden) modal.hidden = true;
          }
        });

        document.getElementById("global-toast-undo")?.addEventListener("click", async () => {
          if (typeof state.lastUndo === "function") {
            const fn = state.lastUndo;
            state.lastUndo = null;
            document.getElementById("global-toast").hidden = true;
            await fn();
          }
        });

        document.getElementById("login-form")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          if (!supabase) return;
          const email = document.getElementById("login-email").value.trim();
          const password = document.getElementById("login-password").value;
          const btn = document.getElementById("login-submit-btn");

          btn.disabled = true;
          zetMelding("login-error", "");

          const { data, error } = await supabase.auth.signInWithPassword({ email, password });
          btn.disabled = false;

          if (error || !data?.user) {
            zetMelding("login-error", error?.message || "Inloggen mislukt.", "error");
            return;
          }
          await toonDashboardVoorUser(data.user);
        });

        document.getElementById("logout-btn")?.addEventListener("click", async () => {
          if (supabase) await supabase.auth.signOut();
          toonLoginScherm();
        });

        document.getElementById("refresh-all-btn")?.addEventListener("click", laadAlles);
        document.getElementById("beheer-refresh-btn")?.addEventListener("click", laadAlles);
        document.getElementById("publish-btn")?.addEventListener("click", triggerVercelDeploy);
        document.getElementById("publish-btn-tab1")?.addEventListener("click", triggerVercelDeploy);

        document.getElementById("open-stand-modal-btn")?.addEventListener("click", () => openStandModal());
        document
          .getElementById("open-schorsingen-modal-btn")
          ?.addEventListener("click", openSchorsingenModal);
        document.getElementById("close-modal-btn")?.addEventListener("click", () => {
          document.getElementById("overview-modal").hidden = true;
        });
        document.getElementById("overview-modal")?.addEventListener("click", (e) => {
          if (e.target.id === "overview-modal") e.target.hidden = true;
        });
        document.getElementById("modal-reeks-select")?.addEventListener("change", (e) => {
          renderStandInModal(e.target.value);
        });

        document.getElementById("save-deploy-hook-btn")?.addEventListener("click", () => {
          const val = document.getElementById("deploy-hook-url")?.value.trim() || "";
          localStorage.setItem(HOOK_STORAGE_KEY, val);
          zetMelding(
            "deploy-hook-status",
            val ? "Deploy Hook URL opgeslagen ✓" : "URL gewist.",
            "ok"
          );
        });
        document.getElementById("test-deploy-hook-btn")?.addEventListener("click", triggerVercelDeploy);

        document.querySelectorAll(".tab-btn").forEach((btn) => {
          btn.addEventListener("click", () => {
            const target = btn.dataset.tab;
            document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
            document.getElementById("tab-uitslagen").hidden = target !== "uitslagen";
            document.getElementById("tab-beheer").hidden = target !== "beheer";
          });
        });

        const sdSelect = document.getElementById("filter-speeldag");
        sdSelect?.addEventListener("change", (e) => {
          state.selectedSpeeldag = e.target.value;
          renderUitslagenTab();
        });

        document.getElementById("prev-speeldag-btn")?.addEventListener("click", () => {
          if (!sdSelect) return;
          if (sdSelect.selectedIndex > 1) {
            sdSelect.selectedIndex -= 1;
            state.selectedSpeeldag = sdSelect.value;
            renderUitslagenTab();
          }
        });

        document.getElementById("next-speeldag-btn")?.addEventListener("click", () => {
          if (!sdSelect) return;
          if (sdSelect.selectedIndex < sdSelect.options.length - 1) {
            sdSelect.selectedIndex += 1;
            state.selectedSpeeldag = sdSelect.value;
            renderUitslagenTab();
          }
        });

        document.getElementById("jump-current-speeldag-btn")?.addEventListener("click", () => {
          state.selectedSpeeldag = bepaalActueleSpeeldag();
          if (sdSelect) sdSelect.value = state.selectedSpeeldag;
          renderUitslagenTab();
        });

        document.getElementById("filter-reeks")?.addEventListener("change", (e) => {
          state.selectedReeks = e.target.value;
          renderUitslagenTab();
        });

        document.getElementById("day-pills")?.addEventListener("click", (e) => {
          const pill = e.target.closest(".day-pill");
          if (!pill) return;
          state.selectedDay = pill.dataset.day;
          renderUitslagenTab();
        });

        document.getElementById("filter-zoek")?.addEventListener("input", (e) => {
          state.searchQuery = e.target.value;
          renderUitslagenTab();
        });

        document.getElementById("filter-alleen-open")?.addEventListener("change", (e) => {
          state.onlyOpen = e.target.checked;
          renderUitslagenTab();
        });

        document.getElementById("filter-compact")?.addEventListener("change", (e) => {
          state.compactMode = e.target.checked;
          renderUitslagenTab();
        });

        const uitslagenContainer = document.getElementById("uitslagen-lijst");
        const autoSaveTimers = new Map();

        uitslagenContainer?.addEventListener("input", (e) => {
          const box = e.target.closest(".score-box");
          if (box) {
            const matchId = box.dataset.matchId;
            clearTimeout(autoSaveTimers.get(matchId));
            autoSaveTimers.set(
              matchId,
              setTimeout(() => verwerkScoreInputOpslaan(matchId), 900)
            );
            return;
          }

          const drawerSearch = e.target.closest(".drawer-player-filter");
          if (drawerSearch) {
            const matchId = drawerSearch.dataset.filterDrawerPlayers;
            const term = normNaam(drawerSearch.value);
            document
              .querySelectorAll(`#drawer-players-${matchId} .player-stat-row`)
              .forEach((row) => {
                const pName = row.dataset.playerName || "";
                row.hidden = term !== "" && !pName.includes(term);
              });
          }
        });

        uitslagenContainer?.addEventListener("keydown", async (e) => {
          const box = e.target.closest(".score-box");
          if (box && e.key === "Enter") {
            e.preventDefault();
            const matchId = box.dataset.matchId;
            const side = box.dataset.scoreSide;

            if (side === "thuis") {
              const uitBox = document.querySelector(
                `.score-box[data-match-id="${matchId}"][data-score-side="uit"]`
              );
              if (uitBox && uitBox.value.trim() === "") {
                uitBox.focus();
                uitBox.select();
                return;
              }
            }

            clearTimeout(autoSaveTimers.get(matchId));
            await verwerkScoreInputOpslaan(matchId);
          }
        });

        uitslagenContainer?.addEventListener("click", async (e) => {
          if (!e.target.closest(".overflow-wrap")) {
            document.querySelectorAll(".overflow-menu").forEach((m) => (m.hidden = true));
          }

          if (e.target.closest("#reset-open-filter-btn")) {
            state.onlyOpen = false;
            const cb = document.getElementById("filter-alleen-open");
            if (cb) cb.checked = false;
            renderUitslagenTab();
            return;
          }

          const standBtn = e.target.closest("[data-open-reeks-stand]");
          if (standBtn) {
            openStandModal(standBtn.dataset.openReeksStand);
            return;
          }

          const saveBtn = e.target.closest("[data-save-match]");
          if (saveBtn) {
            const matchId = saveBtn.dataset.saveMatch;
            clearTimeout(autoSaveTimers.get(matchId));
            await verwerkScoreInputOpslaan(matchId);
            return;
          }

          const menuBtn = e.target.closest("[data-toggle-menu]");
          if (menuBtn) {
            const id = menuBtn.dataset.toggleMenu;
            const menu = document.getElementById(`menu-${id}`);
            const wasHidden = menu?.hidden;
            document.querySelectorAll(".overflow-menu").forEach((m) => (m.hidden = true));
            if (menu) menu.hidden = !wasHidden;
            return;
          }

          const statusBtn = e.target.closest("[data-match-status]");
          if (statusBtn) {
            const matchId = statusBtn.dataset.matchStatus;
            const status = statusBtn.dataset.status;
            document.querySelectorAll(".overflow-menu").forEach((m) => (m.hidden = true));

            if (status === "uitgesteld") {
              await slaWedstrijdUpdateOp(matchId, {
                thuis_score: null,
                uit_score: null,
                status: "uitgesteld",
              });
            } else if (status === "forfait_thuis") {
              await slaWedstrijdUpdateOp(matchId, {
                thuis_score: 5,
                uit_score: 0,
                status: "forfait_thuis",
              });
            } else if (status === "forfait_uit") {
              await slaWedstrijdUpdateOp(matchId, {
                thuis_score: 0,
                uit_score: 5,
                status: "forfait_uit",
              });
            } else if (status === "gepland") {
              await slaWedstrijdUpdateOp(matchId, {
                thuis_score: null,
                uit_score: null,
                status: "gepland",
              });
            }
            return;
          }

          const toggleDateBtn = e.target.closest("[data-toggle-date-editor]");
          if (toggleDateBtn) {
            const matchId = toggleDateBtn.dataset.toggleDateEditor;
            document.querySelectorAll(".overflow-menu").forEach((m) => (m.hidden = true));
            if (state.openDateEditors.has(matchId)) {
              state.openDateEditors.delete(matchId);
            } else {
              state.openDateEditors.add(matchId);
            }
            renderUitslagenTab();
            return;
          }

          const saveDateBtn = e.target.closest("[data-save-date]");
          if (saveDateBtn) {
            const matchId = saveDateBtn.dataset.saveDate;
            const newDate = document.getElementById(`edit-date-${matchId}`)?.value || null;
            const newTime = document.getElementById(`edit-time-${matchId}`)?.value || null;
            state.openDateEditors.delete(matchId);
            await slaWedstrijdUpdateOp(matchId, {
              datum: newDate,
              aftrap_uur: newTime,
            });
            return;
          }

          const drawerBtn = e.target.closest("[data-toggle-drawer]");
          if (drawerBtn) {
            const matchId = drawerBtn.dataset.toggleDrawer;
            if (state.openDrawers.has(matchId)) {
              state.openDrawers.delete(matchId);
            } else {
              state.openDrawers.set(matchId, "thuis");
            }
            renderUitslagenTab();
            return;
          }

          const sideBtn = e.target.closest("[data-drawer-side]");
          if (sideBtn) {
            state.openDrawers.set(sideBtn.dataset.matchId, sideBtn.dataset.drawerSide);
            renderUitslagenTab();
            return;
          }

          const expandClubBtn = e.target.closest("[data-toggle-club-players]");
          if (expandClubBtn) {
            const key = `${expandClubBtn.dataset.toggleClubPlayers}:${expandClubBtn.dataset.side}`;
            if (state.expandedClubPlayers.has(key)) {
              state.expandedClubPlayers.delete(key);
            } else {
              state.expandedClubPlayers.add(key);
            }
            renderUitslagenTab();
            return;
          }

          const applyScoreBtn = e.target.closest("[data-apply-logged-score]");
          if (applyScoreBtn) {
            const matchId = applyScoreBtn.dataset.applyLoggedScore;
            const gt = Number(applyScoreBtn.dataset.thuisGoals || 0);
            const gu = Number(applyScoreBtn.dataset.uitGoals || 0);
            await slaWedstrijdUpdateOp(matchId, {
              thuis_score: gt,
              uit_score: gu,
              status: "afgelopen",
            });
            return;
          }

          const stepBtn = e.target.closest("[data-stat-delta]");
          if (stepBtn) {
            const delta = parseInt(stepBtn.dataset.statDelta, 10);
            const type = stepBtn.dataset.statType;
            const spelerId = stepBtn.dataset.spelerId;
            const ploegId = stepBtn.dataset.ploegId;
            const matchId = stepBtn.dataset.matchId;
            await pasSpelerStatistiekAan(spelerId, type, delta, matchId, ploegId);
            return;
          }

          const saveGeelBtn = e.target.closest("[data-save-laatste-geel]");
          if (saveGeelBtn) {
            const spelerId = saveGeelBtn.dataset.saveLaatsteGeel;
            const matchId = saveGeelBtn.dataset.matchId;
            const inp = document.getElementById(`geel-dt-${matchId}-${spelerId}`);
            await slaLaatsteGeleKaartOp(spelerId, inp?.value || "");
            return;
          }

          const todayGeelBtn = e.target.closest("[data-set-today-geel]");
          if (todayGeelBtn) {
            await slaLaatsteGeleKaartOp(
              todayGeelBtn.dataset.setTodayGeel,
              todayGeelBtn.dataset.datumWaarde || ""
            );
            return;
          }

          const clearGeelBtn = e.target.closest("[data-clear-laatste-geel]");
          if (clearGeelBtn) {
            await slaLaatsteGeleKaartOp(clearGeelBtn.dataset.clearLaatsteGeel, "");
            return;
          }

          const qaBtn = e.target.closest("[data-quick-add-player]");
          if (qaBtn && supabase) {
            const matchId = qaBtn.dataset.quickAddPlayer;
            const clubId = qaBtn.dataset.clubId;
            const ploegId = qaBtn.dataset.ploegId || null;
            const reeksNaam = qaBtn.dataset.reeksNaam || null;
            const invoerVoornaam = schoonTekst(
              document.getElementById(`qa-voornaam-${matchId}`)?.value
            );
            const invoerAchternaam = schoonTekst(
              document.getElementById(`qa-achternaam-${matchId}`)?.value
            );
            if (!invoerVoornaam || !invoerAchternaam || !clubId) {
              toonToast("Vul voornaam én achternaam in.", "warn");
              return;
            }
            // Optie A: in Supabase staat de achternaam in kolom 'voornaam'
            // en de voornaam in kolom 'achternaam' (zoals de bestaande rijen).
            const dbVoornaam = invoerAchternaam;
            const dbAchternaam = invoerVoornaam;

            qaBtn.disabled = true;
            const { data, error } = await supabase
              .from("spelers")
              .insert({
                club_id: clubId,
                ploeg_id: ploegId,
                reeks_naam: reeksNaam,
                voornaam: dbVoornaam,
                achternaam: dbAchternaam,
                slug: maakSlug(`${dbVoornaam}-${dbAchternaam}-${(ploegId || clubId).slice(0, 4)}`),
                actief: true,
                goals: 0,
                geel: 0,
                rood: 0,
              })
              .select();
            qaBtn.disabled = false;
            if (error) {
              toonToast(`Fout: ${error.message}`, "error");
              return;
            }
            if (data?.[0]) {
              state.spelers.push(data[0]);
              rebuildIndexen();
              vulSelectsEnOverzichten();
              renderUitslagenTab();
              toonToast(`${dbVoornaam} ${dbAchternaam} toegevoegd ✓`, "ok");
            }
            return;
          }

          const delEvBtn = e.target.closest("[data-delete-event]");
          if (delEvBtn && supabase) {
            const tabel = delEvBtn.dataset.deleteEvent;
            const evId = delEvBtn.dataset.eventId;
            const evObj =
              tabel === "doelpunten"
                ? state.doelpunten.find((x) => x.id === evId)
                : state.kaarten.find((x) => x.id === evId);
            if (!evObj) return;

            await supabase.from(tabel).delete().eq("id", evId);
            if (tabel === "doelpunten") {
              state.doelpunten = state.doelpunten.filter((x) => x.id !== evId);
            } else {
              state.kaarten = state.kaarten.filter((x) => x.id !== evId);
            }

            const sp = state.maps.spelersById.get(evObj.speler_id);
            if (sp) {
              const veld = tabel === "doelpunten" ? "goals" : evObj.type === "rood" ? "rood" : "geel";
              const nieuw = Math.max(0, Number(sp[veld] || 0) - 1);
              await supabase.from("spelers").update({ [veld]: nieuw }).eq("id", sp.id);
              sp[veld] = nieuw;
            }

            rebuildIndexen();
            vulSelectsEnOverzichten();
            renderUitslagenTab();
            toonToast("Gebeurtenis verwijderd ✓", "ok");
          }
        });

        // ===================================================================
        // TAB 2 EVENT LISTENERS
        // ===================================================================
        document.querySelectorAll("[data-export]").forEach((btn) => {
          btn.addEventListener("click", () => downloadCsvBackup(btn.dataset.export));
        });

        document
          .getElementById("beheer-speler-zoek")
          ?.addEventListener("input", renderBeheerSpelers);
        document
          .getElementById("beheer-speler-alleen-schorsing")
          ?.addEventListener("change", renderBeheerSpelers);

        document.getElementById("beheer-spelers-lijst")?.addEventListener("click", async (e) => {
          const saveBsp = e.target.closest("[data-save-bsp]");
          if (saveBsp && supabase) {
            const spId = saveBsp.dataset.saveBsp;
            const card = saveBsp.closest(".beheer-speler-card");
            const goals = Math.max(0, Number(card.querySelector('[data-bsp-field="goals"]').value || 0));
            const geel = Math.max(0, Number(card.querySelector('[data-bsp-field="geel"]').value || 0));
            const rood = Math.max(0, Number(card.querySelector('[data-bsp-field="rood"]').value || 0));
            const laatste =
              schoonTekst(card.querySelector('[data-bsp-field="laatste_gele_kaart"]').value) || null;

            const { error } = await supabase
              .from("spelers")
              .update({ goals, geel, rood, laatste_gele_kaart: laatste })
              .eq("id", spId);
            if (error) {
              toonToast(`Fout: ${error.message}`, "error");
              return;
            }
            const sp = state.maps.spelersById.get(spId);
            if (sp) Object.assign(sp, { goals, geel, rood, laatste_gele_kaart: laatste });
            vulSelectsEnOverzichten();
            renderBeheerSpelers();
            renderUitslagenTab();
            toonToast("Speler bijgewerkt ✓", "ok");
            return;
          }

          const delSp = e.target.closest("[data-delete-speler]");
          if (delSp && supabase) {
            const spId = delSp.dataset.deleteSpeler;
            const { error } = await supabase.from("spelers").delete().eq("id", spId);
            if (error) {
              toonToast(`Kon speler niet verwijderen: ${error.message}`, "error");
              return;
            }
            state.spelers = state.spelers.filter((s) => s.id !== spId);
            rebuildIndexen();
            vulSelectsEnOverzichten();
            renderBeheerSpelers();
            renderUitslagenTab();
            toonToast("Speler verwijderd ✓", "ok");
          }
        });

        koppelBestandAanTextarea("wedstrijd-csv-file", "wedstrijd-csv-text");
        koppelBestandAanTextarea("top-csv-file", "top-csv-text");
        koppelBestandAanTextarea("kaart-csv-file", "kaart-csv-text");
        koppelBestandAanTextarea("club-info-csv-file", "club-info-csv-text");
        koppelBestandAanTextarea("ploeg-csv-file", "ploeg-csv-text");

        document
          .getElementById("wedstrijd-csv-check-btn")
          ?.addEventListener("click", controleerWedstrijdenCsv);
        document
          .getElementById("wedstrijd-csv-import-btn")
          ?.addEventListener("click", importeerWedstrijdenCsv);

        document
          .getElementById("top-csv-check-btn")
          ?.addEventListener("click", controleerTopschuttersCsv);
        document
          .getElementById("top-csv-import-btn")
          ?.addEventListener("click", importeerTopschuttersCsv);

        document
          .getElementById("kaart-csv-check-btn")
          ?.addEventListener("click", controleerKaartenCsv);
        document
          .getElementById("kaart-csv-import-btn")
          ?.addEventListener("click", importeerKaartenCsv);

        document
          .getElementById("club-info-csv-check-btn")
          ?.addEventListener("click", controleerClubsCsv);
        document
          .getElementById("club-info-csv-import-btn")
          ?.addEventListener("click", importeerClubsCsv);

        document
          .getElementById("ploeg-csv-check-btn")
          ?.addEventListener("click", controleerPloegenCsv);
        document
          .getElementById("ploeg-csv-import-btn")
          ?.addEventListener("click", importeerPloegenCsv);

        document.getElementById("lw-reeks")?.addEventListener("change", vulLosseWedstrijdPloegen);
        document.getElementById("losse-wedstrijd-form")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          if (!supabase) return;
          const reeks_id = document.getElementById("lw-reeks").value;
          const speeldag = parseInt(document.getElementById("lw-speeldag").value, 10) || 1;
          const datum = document.getElementById("lw-datum").value;
          const aftrap_uur = document.getElementById("lw-uur").value || null;
          const thuis_ploeg_id = document.getElementById("lw-thuis").value;
          const uit_ploeg_id = document.getElementById("lw-uit").value;

          if (thuis_ploeg_id === uit_ploeg_id) {
            zetMelding("lw-msg", "Thuis- en uitploeg mogen niet gelijk zijn.", "error");
            return;
          }

          const { error } = await supabase.from("wedstrijden").insert({
            reeks_id,
            speeldag,
            datum,
            aftrap_uur,
            thuis_ploeg_id,
            uit_ploeg_id,
            status: "gepland",
          });

          if (error) {
            zetMelding("lw-msg", `Fout: ${error.message}`, "error");
            return;
          }
          zetMelding("lw-msg", "Wedstrijd toegevoegd ✓", "ok");
          await laadAlles();
        });

        document.getElementById("ls-club")?.addEventListener("change", vulLosseSpelerPloegen);
        document.getElementById("losse-speler-form")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          if (!supabase) return;
          const club_id = document.getElementById("ls-club").value;
          const ploeg_id = document.getElementById("ls-ploeg")?.value || null;
          const reeksId = document.getElementById("ls-reeks")?.value || null;
          const reeks_naam = reeksId ? state.maps.reeksenById.get(reeksId)?.naam || null : null;
          const invoerVoornaam = schoonTekst(document.getElementById("ls-voornaam").value);
          const invoerAchternaam = schoonTekst(document.getElementById("ls-achternaam").value);
          const goals = Math.max(0, parseInt(document.getElementById("ls-goals").value, 10) || 0);
          const geel = Math.max(0, parseInt(document.getElementById("ls-geel").value, 10) || 0);
          const rood = Math.max(0, parseInt(document.getElementById("ls-rood").value, 10) || 0);
          const laatste_gele_kaart =
            schoonTekst(document.getElementById("ls-laatste-geel").value) || null;

          // Optie A: achternaam -> kolom 'voornaam', voornaam -> kolom 'achternaam'
          const dbVoornaam = invoerAchternaam;
          const dbAchternaam = invoerVoornaam;

          const { error } = await supabase.from("spelers").insert({
            club_id,
            ploeg_id,
            reeks_naam,
            voornaam: dbVoornaam,
            achternaam: dbAchternaam,
            slug: maakSlug(`${dbVoornaam}-${dbAchternaam}-${(ploeg_id || club_id).slice(0, 4)}`),
            actief: true,
            goals,
            geel,
            rood,
            laatste_gele_kaart,
          });

          if (error) {
            zetMelding("ls-msg", `Fout: ${error.message}`, "error");
            return;
          }
          zetMelding("ls-msg", `${dbVoornaam} ${dbAchternaam} opgeslagen ✓`, "ok");
          e.target.reset();
          await laadAlles();
        });

        document.getElementById("nieuw-seizoen-form")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          if (!supabase) return;
          const naam = schoonTekst(document.getElementById("nieuw-seizoen-naam").value);
          if (!naam) return;
          const { error } = await supabase
            .from("seizoenen")
            .insert({ naam, is_actief: state.seizoenen.length === 0 });
          if (error) {
            toonToast(`Fout: ${error.message}`, "error");
            return;
          }
          e.target.reset();
          await laadAlles();
          toonToast(`Seizoen ${naam} toegevoegd ✓`, "ok");
        });

        document.getElementById("seizoenen-lijst")?.addEventListener("click", async (e) => {
          const btn = e.target.closest("[data-activeer-seizoen]");
          if (!btn || !supabase) return;
          const targetId = btn.dataset.activeerSeizoen;
          await supabase.from("seizoenen").update({ is_actief: false }).neq("id", targetId);
          await supabase.from("seizoenen").update({ is_actief: true }).eq("id", targetId);
          await laadAlles();
          toonToast("Actief seizoen bijgewerkt ✓", "ok");
        });

        document.getElementById("nieuwe-reeks-form")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          if (!supabase) return;
          const seizoen_id = document.getElementById("nieuwe-reeks-seizoen").value;
          const naam = schoonTekst(document.getElementById("nieuwe-reeks-naam").value);
          if (!seizoen_id || !naam) return;
          const { error } = await supabase.from("reeksen").insert({
            seizoen_id,
            naam,
            slug: maakSlug(naam),
            volgorde: reeksVolgordeIndex(naam),
          });
          if (error) {
            toonToast(`Fout: ${error.message}`, "error");
            return;
          }
          e.target.reset();
          await laadAlles();
          toonToast(`Reeks ${naam} toegevoegd ✓`, "ok");
        });
      });