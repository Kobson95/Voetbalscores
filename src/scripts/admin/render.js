import {
  state,
  escapeHtml,
  normNaam,
  parseSpeeldagNummer,
  formatDatumKortNl,
  formatDatumKaartBadge,
  getDagCodeVanIso,
  reeksVolgordeIndex,
  getSpelersVoorPloeg,
  getDoelpuntenVoorSpelerInPloeg,
  isWedstrijdEffectiefGespeeld,
  getSpelerKaartStatus,
} from "./state.js";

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

      export {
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
};