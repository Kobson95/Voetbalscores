import { supabase, hasSupabaseConfig } from "../../lib/supabase";

import {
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
} from "./state.js";

import {
  setCsvReloadHandler,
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
} from "./csv.js";

import {
  vulSelectsEnOverzichten,
  vulLosseWedstrijdPloegen,
  vulLosseSpelerPloegen,
  getGefilterdeWedstrijdenZonderDag,
  renderUitslagenTab,
  renderMatchCardHtml,
  renderEventsDrawerHtml,
  berekenStandVoorReeks,
  openStandModal,
  renderStandInModal,
  openSchorsingenModal,
  renderBeheerSpelers,
} from "./render.js";

setCsvReloadHandler(laadAlles);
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