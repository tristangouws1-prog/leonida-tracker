(() => {
  "use strict";

  const TILE_BASE = "https://fbritoferreira.github.io/gta6";
  const SOURCE_MAP = "https://fbritoferreira.github.io/gta6/";
  const STORE = "leonida-tracker";
  const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
  const FOUND_RING = "#3DDBC4";
  const MARKER_EDGE = "#0E1630";
  const PICK_ZOOM = 2;

  const $ = (id) => document.getElementById(id);
  const fmt = new Intl.NumberFormat("en");

  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(`${STORE}:${key}`);
        return raw === null ? fallback : JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(`${STORE}:${key}`, JSON.stringify(value));
      } catch {}
    },
  };

  const state = {
    found: new Set(store.get("found", [])),
    types: new Set(),
    regions: new Set(),
    showFound: store.get("showFound", true) !== false,
    grid: store.get("grid", true) !== false,
    style: store.get("style", "night") === "day" ? "day" : "night",
    square: null,
  };

  const itemById = new Map();
  const typeById = new Map();
  const regionById = new Map();
  const markers = new Map();
  const typeInputs = new Map();
  const typeCountEls = new Map();
  const regionChips = new Map();
  const regionCountEls = new Map();
  const markerLayer = L.layerGroup();

  let data;
  let grid;
  let map;
  let tiles;
  let gridLines;
  let highlight;
  let popup;
  let openId = null;
  let popupClosedAt = 0;
  let rulerFrame = 0;
  let toastTimer = 0;
  let resetArmedAt = 0;
  let installEvent = null;

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function squareCode(c, r) {
    return `${String.fromCharCode(65 + c)}${r + 1}`;
  }

  function colOf(x) {
    return Math.floor((x - grid.x0) / grid.cell);
  }

  function rowOf(y) {
    return Math.floor((y - grid.y0) / grid.cell);
  }

  function inGrid(c, r) {
    return c >= 0 && c < grid.cols && r >= 0 && r < grid.rows;
  }

  function parseSquare(text) {
    const m = /^\s*([A-Za-z])\s*-?\s*(\d{1,2})\s*$/.exec(text || "");
    if (!m) return null;
    const c = m[1].toUpperCase().charCodeAt(0) - 65;
    const r = Number(m[2]) - 1;
    return inGrid(c, r) ? { c, r } : null;
  }

  function squareBounds(c, r) {
    const x = grid.x0 + c * grid.cell;
    const y = grid.y0 + r * grid.cell;
    return L.latLngBounds([-(y + grid.cell), x], [-y, x + grid.cell]);
  }

  function reducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  async function boot() {
    try {
      const res = await fetch("data/collectibles.json");
      if (!res.ok) throw new Error(String(res.status));
      data = await res.json();
    } catch {
      $("loading").textContent = "Couldn’t load the collectible list. Check your connection, then reload the page.";
      return;
    }

    grid = data.grid;
    data.types.forEach((t) => typeById.set(t.id, t));
    data.regions.forEach((r) => regionById.set(r.id, r));
    data.items.forEach((i) => itemById.set(i.id, i));
    [...state.found].forEach((id) => itemById.has(id) || state.found.delete(id));

    const savedTypes = store.get("types", null);
    const savedRegions = store.get("regions", null);
    state.types = new Set((savedTypes || data.types.filter((t) => t.default).map((t) => t.id)).filter((id) => typeById.has(id)));
    state.regions = new Set((savedRegions || data.regions.map((r) => r.id)).filter((id) => regionById.has(id)));
    if (!state.regions.size) data.regions.forEach((r) => state.regions.add(r.id));

    buildMap();
    buildMarkers();
    buildFilters();
    bindUi();
    applyStyle();
    applyGrid();
    applyFilters(false);
    $("loading").hidden = true;
    if (!selectSquare(location.hash.slice(1), { instant: true })) drawRulers();
  }

  function buildMap() {
    map = L.map("map", {
      crs: L.CRS.Simple,
      minZoom: -1,
      maxZoom: 6,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 100,
      zoomControl: false,
      renderer: L.canvas({ tolerance: 12, padding: 0.4 }),
      maxBounds: L.latLngBounds([-900, 80], [-80, 720]),
      maxBoundsViscosity: 0.8,
    });
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');

    const Tiles = L.TileLayer.extend({
      getTileUrl(c) {
        const dir = c.z < 0 ? "tiles-low" : "tiles";
        return `${TILE_BASE}/${dir}/${state.style}/${c.z}/${c.z},${c.y},${c.x}.webp`;
      },
    });

    tiles = new Tiles("", {
      tileSize: 256,
      minZoom: -2,
      maxZoom: 7,
      minNativeZoom: -2,
      maxNativeZoom: 5,
      noWrap: true,
      bounds: L.latLngBounds([-1024, 0], [0, 1024]),
      crossOrigin: "anonymous",
      errorTileUrl: BLANK,
      attribution:
        '<a href="https://github.com/fbritoferreira/gta6" target="_blank" rel="noopener">Open GTA 6 Map</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, modified',
    }).addTo(map);

    map.createPane("grid");
    map.getPane("grid").style.zIndex = 350;
    map.getPane("grid").style.pointerEvents = "none";
    const gridRenderer = L.svg({ pane: "grid", padding: 0.5 });

    const x1 = grid.x0 + grid.cols * grid.cell;
    const y1 = grid.y0 + grid.rows * grid.cell;
    const segments = [];
    for (let c = 0; c <= grid.cols; c++) {
      const x = grid.x0 + c * grid.cell;
      segments.push([[-grid.y0, x], [-y1, x]]);
    }
    for (let r = 0; r <= grid.rows; r++) {
      const y = grid.y0 + r * grid.cell;
      segments.push([[-y, grid.x0], [-y, x1]]);
    }
    gridLines = L.polyline(segments, {
      renderer: gridRenderer,
      pane: "grid",
      color: "#ffffff",
      opacity: 0.17,
      weight: 1,
      interactive: false,
    });
    highlight = L.rectangle(squareBounds(0, 0), {
      renderer: gridRenderer,
      pane: "grid",
      color: "#FF4FA3",
      weight: 3,
      fillColor: "#FF4FA3",
      fillOpacity: 0.08,
      interactive: false,
      className: "sq-highlight",
    });

    popup = L.popup({
      className: "item-popup",
      maxWidth: 290,
      minWidth: 230,
      autoPanPaddingTopLeft: L.point(44, 40),
      autoPanPaddingBottomRight: L.point(16, 24),
    });

    const view = store.get("view", null);
    if (view && Number.isFinite(view.zoom) && Number.isFinite(view.lat) && Number.isFinite(view.lng)) {
      map.setView([view.lat, view.lng], view.zoom);
    } else {
      map.fitBounds(L.latLngBounds([-765, 208], [-212, 595]), { paddingTopLeft: [36, 28], paddingBottomRight: [6, 6] });
    }

    markerLayer.addTo(map);

    map.on("move zoom resize", scheduleRulers);
    map.on("zoomanim", () => document.body.classList.add("is-zooming"));
    map.on("zoomend", () => {
      document.body.classList.remove("is-zooming");
      resizeMarkers();
      scheduleRulers();
    });
    map.on("moveend", () => {
      const c = map.getCenter();
      store.set("view", { lat: Number(c.lat.toFixed(2)), lng: Number(c.lng.toFixed(2)), zoom: map.getZoom() });
    });
    map.on("popupopen", hideToast);
    map.on("popupclose", () => {
      openId = null;
      popupClosedAt = performance.now();
    });
    map.on("click", onMapClick);
  }

  function radius() {
    return Math.max(2.6, Math.min(10, 3.4 + map.getZoom() * 1.5));
  }

  function markerStyle(item) {
    const t = typeById.get(item.type);
    const r = radius();
    const thin = map.getZoom() < 1;
    if (state.found.has(item.id)) {
      return { radius: r * 0.85, color: FOUND_RING, weight: thin ? 1.5 : 2, opacity: 0.95, fillColor: t.colour, fillOpacity: 0.16 };
    }
    return { radius: r, color: MARKER_EDGE, weight: thin ? 1 : 1.5, opacity: 1, fillColor: t.colour, fillOpacity: 0.95 };
  }

  function buildMarkers() {
    for (const item of data.items) {
      const m = L.circleMarker([-item.y, item.x], { ...markerStyle(item), bubblingMouseEvents: false });
      m.itemId = item.id;
      m.on("click", (e) => {
        if (state.grid && map.getZoom() < PICK_ZOOM) pickSquareAt(e.latlng);
        else openItem(item.id);
      });
      markers.set(item.id, m);
    }
  }

  function resizeMarkers() {
    markerLayer.eachLayer((m) => m.setStyle(markerStyle(itemById.get(m.itemId))));
  }

  function restyleAll() {
    for (const item of data.items) markers.get(item.id).setStyle(markerStyle(item));
  }

  function matches(item) {
    return state.types.has(item.type) && state.regions.has(item.region);
  }

  function visible(item) {
    return (
      matches(item) &&
      (state.showFound || !state.found.has(item.id)) &&
      (!state.square || item.square === state.square)
    );
  }

  function applyFilters(fromUser) {
    markerLayer.clearLayers();
    let shown = 0;
    for (const item of data.items) {
      if (!visible(item)) continue;
      markerLayer.addLayer(markers.get(item.id));
      shown++;
    }
    if (openId && !visible(itemById.get(openId))) map.closePopup();
    store.set("types", [...state.types]);
    store.set("regions", [...state.regions]);
    store.set("showFound", state.showFound);
    const totals = updateCounts();
    renderSquareCard();
    if (fromUser && shown === 0 && !state.square) {
      if (!state.types.size) toast("Pick at least one type to see items on the map.");
      else if (totals.total && totals.done === totals.total) toast("You’ve found everything that matches these filters.");
      else toast("Nothing matches these filters.");
    }
  }

  function bump(target, key, found) {
    const c = target.get(key) || { n: 0, f: 0 };
    c.n += 1;
    c.f += found;
    target.set(key, c);
  }

  function updateCounts() {
    const byType = new Map();
    const byRegion = new Map();
    let total = 0;
    let done = 0;
    for (const item of data.items) {
      const f = state.found.has(item.id) ? 1 : 0;
      const typeOn = state.types.has(item.type);
      const regionOn = state.regions.has(item.region);
      if (regionOn) bump(byType, item.type, f);
      if (typeOn) bump(byRegion, item.region, f);
      if (typeOn && regionOn) {
        total += 1;
        done += f;
      }
    }
    $("foundCount").textContent = fmt.format(done);
    $("totalCount").textContent = fmt.format(total);
    $("progressFill").style.width = total ? `${(done / total) * 100}%` : "0";
    for (const [id, node] of typeCountEls) {
      const c = byType.get(id) || { n: 0, f: 0 };
      node.textContent = `${fmt.format(c.f)}/${fmt.format(c.n)}`;
    }
    for (const [id, node] of regionCountEls) {
      const c = byRegion.get(id) || { n: 0, f: 0 };
      node.textContent = `${fmt.format(c.f)}/${fmt.format(c.n)}`;
    }
    $("filterSummary").textContent = summary();
    return { total, done };
  }

  function summary() {
    const nt = state.types.size;
    const nr = state.regions.size;
    const typesText = nt === 0 ? "No types" : nt === 1 ? typeById.get([...state.types][0]).name : `${nt} types`;
    const regionsText =
      nr === data.regions.length
        ? "all regions"
        : nr === 1
          ? regionById.get([...state.regions][0]).name.replace(" County", "")
          : `${nr} regions`;
    return `${typesText}, ${regionsText}`;
  }

  function openItem(id) {
    const item = itemById.get(id);
    openId = id;
    popup.setLatLng([-item.y, item.x]).setContent(popupContent(item)).openOn(map);
  }

  function addMeta(list, term, value) {
    const row = el("div");
    const dd = el("dd");
    if (value instanceof Node) dd.append(value);
    else dd.textContent = value;
    row.append(el("dt", null, term), dd);
    list.append(row);
  }

  function popupContent(item) {
    const t = typeById.get(item.type);
    const region = regionById.get(item.region);
    const done = state.found.has(item.id);
    const root = el("div", "pop");

    const kind = el("p", "pop-kind", item.label && item.type === "other" ? item.label : t.name);
    kind.style.setProperty("--c", t.colour);

    const meta = el("dl", "pop-meta");
    addMeta(meta, "Square", el("span", "sq", item.square));
    addMeta(meta, "Region", region.name);
    if (item.area && !region.name.startsWith(item.area)) addMeta(meta, "Area", item.area);

    root.append(kind, el("h2", "pop-name", item.name), meta);
    if (item.note) root.append(el("p", "pop-note", item.note));

    const actions = el("div", "pop-actions");
    if (done) actions.append(el("span", "found-tag", "Found"));
    const btn = el("button", done ? "ghost-btn" : "solid-btn", done ? "Unmark" : "Mark found");
    btn.type = "button";
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleFound(item.id);
    });
    actions.append(btn);

    const link = el("a", "pop-link", "See it on Open GTA 6 Map");
    link.href = `${SOURCE_MAP}?id=${encodeURIComponent(item.id)}`;
    link.target = "_blank";
    link.rel = "noopener";

    root.append(actions, link);
    return root;
  }

  function toggleFound(id) {
    const wasFound = state.found.has(id);
    if (wasFound) state.found.delete(id);
    else state.found.add(id);
    store.set("found", [...state.found]);

    const item = itemById.get(id);
    const m = markers.get(id);
    m.setStyle(markerStyle(item));

    if (!visible(item)) {
      markerLayer.removeLayer(m);
      map.closePopup();
      toast(wasFound ? "Unmarked" : "Marked found", { label: "Undo", run: () => toggleFound(id) });
    } else {
      if (!markerLayer.hasLayer(m)) markerLayer.addLayer(m);
      if (openId === id) popup.setContent(popupContent(item));
    }
    updateCounts();
    renderSquareCard();
  }

  function buildFilters() {
    const chips = $("regionChips");
    chips.append(chipButton("All regions", null, "all"));
    data.regions.forEach((r) => chips.append(chipButton(r.name.replace(" County", ""), r.colour, r.id)));
    chips.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-region]");
      if (!b) return;
      const id = b.dataset.region;
      const every = state.regions.size === data.regions.length;
      if (id === "all") {
        state.regions = new Set(data.regions.map((r) => r.id));
      } else if (every) {
        state.regions = new Set([id]);
      } else if (state.regions.has(id)) {
        state.regions.delete(id);
        if (!state.regions.size) state.regions = new Set(data.regions.map((r) => r.id));
      } else {
        state.regions.add(id);
      }
      syncRegionChips();
      applyFilters(true);
    });
    syncRegionChips();

    const host = $("typeGroups");
    const groups = [...new Set(data.types.map((t) => t.group))];
    for (const group of groups) {
      const section = el("section", "block");
      const head = el("div", "group-head");
      const actions = el("div", "group-actions");
      for (const [label, mode] of [["All", "all"], ["None", "none"]]) {
        const b = el("button", "text-btn small", label);
        b.type = "button";
        b.dataset.group = group;
        b.dataset.mode = mode;
        b.setAttribute("aria-label", `${label === "All" ? "Show all" : "Hide all"} ${group.toLowerCase()}`);
        actions.append(b);
      }
      head.append(el("h3", null, group), actions);

      const list = el("ul", "type-list");
      for (const t of data.types.filter((x) => x.group === group)) {
        const row = el("label", "type-row");
        row.style.setProperty("--c", t.colour);
        const input = el("input");
        input.type = "checkbox";
        input.value = t.id;
        input.checked = state.types.has(t.id);
        const count = el("span", "type-count");
        row.append(input, el("span", "type-icon", t.icon), el("span", "type-name", t.name), count);
        const li = el("li");
        li.append(row);
        list.append(li);
        typeInputs.set(t.id, input);
        typeCountEls.set(t.id, count);
      }
      section.append(head, list);
      host.append(section);
    }

    host.addEventListener("change", (e) => {
      const input = e.target;
      if (input.type !== "checkbox") return;
      if (input.checked) state.types.add(input.value);
      else state.types.delete(input.value);
      applyFilters(true);
    });
    host.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-group]");
      if (!b) return;
      for (const t of data.types) {
        if (t.group !== b.dataset.group) continue;
        if (b.dataset.mode === "all") state.types.add(t.id);
        else state.types.delete(t.id);
        typeInputs.get(t.id).checked = state.types.has(t.id);
      }
      applyFilters(true);
    });
  }

  function chipButton(text, colour, id) {
    const b = el("button", "chip");
    b.type = "button";
    b.dataset.region = id;
    if (colour) b.style.setProperty("--c", colour);
    b.append(el("span", "chip-name", text));
    if (id !== "all") {
      const count = el("span", "chip-count");
      b.append(count);
      regionCountEls.set(id, count);
    }
    regionChips.set(id, b);
    return b;
  }

  function syncRegionChips() {
    const every = state.regions.size === data.regions.length;
    for (const [id, b] of regionChips) {
      b.setAttribute("aria-pressed", String(id === "all" ? every : !every && state.regions.has(id)));
    }
  }

  function scheduleRulers() {
    if (!rulerFrame) rulerFrame = requestAnimationFrame(drawRulers);
  }

  function drawRulers() {
    rulerFrame = 0;
    if (!state.grid || !map) return;
    const colsEl = $("cols");
    const rowsEl = $("rows");
    const colsBox = colsEl.getBoundingClientRect();
    const rowsBox = rowsEl.getBoundingClientRect();
    const origin = map.latLngToContainerPoint([-grid.y0, grid.x0]);
    const cellPx = map.latLngToContainerPoint([-grid.y0, grid.x0 + grid.cell]).x - origin.x;
    const colStep = cellPx >= 20 ? 1 : cellPx >= 10 ? 2 : 4;
    const rowStep = cellPx >= 16 ? 1 : cellPx >= 8 ? 2 : 4;
    const center = map.getCenter();
    const picked = state.square ? parseSquare(state.square) : null;
    const cc = picked ? picked.c : colOf(center.lng);
    const cr = picked ? picked.r : rowOf(-center.lat);
    const centerIn = inGrid(cc, cr);

    let cols = "";
    for (let c = 0; c < grid.cols; c++) {
      const x = origin.x + (c + 0.5) * cellPx - colsBox.left;
      if (x < -12 || x > colsBox.width + 12) continue;
      const on = centerIn && c === cc;
      if (!on && c % colStep) continue;
      cols += `<span${on ? ' class="on"' : ""} style="left:${x.toFixed(1)}px">${String.fromCharCode(65 + c)}</span>`;
    }
    colsEl.innerHTML = cols;

    let rows = "";
    for (let r = 0; r < grid.rows; r++) {
      const y = origin.y + (r + 0.5) * cellPx - rowsBox.top;
      if (y < -12 || y > rowsBox.height + 12) continue;
      const on = centerIn && r === cr;
      if (!on && r % rowStep) continue;
      rows += `<span${on ? ' class="on"' : ""} style="top:${y.toFixed(1)}px">${r + 1}</span>`;
    }
    rowsEl.innerHTML = rows;

    const corner = $("corner");
    const code = centerIn ? squareCode(cc, cr) : "–";
    corner.textContent = code;
    corner.setAttribute("aria-label", `${picked ? "Selected square" : "Square at the centre of the map"} ${code}. Go to another square`);
  }

  function onMapClick(e) {
    if (!state.grid) return;
    if (performance.now() - popupClosedAt < 350) return;
    pickSquareAt(e.latlng);
  }

  function pickSquareAt(latlng) {
    const c = colOf(latlng.lng);
    const r = rowOf(-latlng.lat);
    if (!inGrid(c, r)) {
      clearSquare();
      return;
    }
    const code = squareCode(c, r);
    if (code !== state.square) selectSquare(code, { focus: "auto" });
  }

  function countText(left, done) {
    if (!left && !done) return "Nothing here with your filters";
    if (!left) return `All ${fmt.format(done)} found`;
    return `${fmt.format(left)} to find${done ? `, ${fmt.format(done)} found` : ""}`;
  }

  function cardOffset() {
    const card = $("squareCard");
    return card.hidden ? 16 : card.getBoundingClientRect().height + 24;
  }

  function selectSquare(text, options = {}) {
    const sq = parseSquare(text);
    if (!sq) return false;
    if (!state.grid) {
      state.grid = true;
      store.set("grid", true);
      applyGrid();
    }
    const code = squareCode(sq.c, sq.r);
    const bounds = squareBounds(sq.c, sq.r);
    hideToast();
    state.square = code;
    if (openId && itemById.get(openId).square !== code) map.closePopup();

    highlight.setBounds(bounds);
    if (!map.hasLayer(highlight)) highlight.addTo(map);
    const path = highlight.getElement();
    if (path) {
      path.classList.remove("pulse");
      void path.getBoundingClientRect();
      path.classList.add("pulse");
    }

    applyFilters(false);
    focusSquare(bounds, options);
    if (location.hash !== `#${code}`) history.replaceState(null, "", `#${code}`);
    scheduleRulers();
    return true;
  }

  function focusSquare(bounds, options) {
    const size = map.getSize();
    const nw = map.latLngToContainerPoint(bounds.getNorthWest());
    const se = map.latLngToContainerPoint(bounds.getSouthEast());
    const bottom = size.y - cardOffset();
    const cellPx = se.x - nw.x;
    const inView = nw.x >= 36 && nw.y >= 28 && se.x <= size.x - 4 && se.y <= bottom;
    if (options.focus === "auto" && cellPx >= 150 && inView) return;
    map.flyToBounds(bounds, {
      paddingTopLeft: [44, 40],
      paddingBottomRight: [16, cardOffset()],
      maxZoom: Math.max(4, options.focus === "auto" ? map.getZoom() : 4),
      animate: !reducedMotion() && !options.instant,
      duration: 0.6,
    });
  }

  function clearSquare() {
    if (!state.square) return;
    state.square = null;
    highlight.remove();
    applyFilters(false);
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
    scheduleRulers();
  }

  function renderSquareCard() {
    const card = $("squareCard");
    document.body.classList.toggle("has-square", Boolean(state.square));
    if (!state.square) {
      card.hidden = true;
      popup.options.autoPanPaddingBottomRight = L.point(16, 24);
      return;
    }
    const byType = new Map();
    let left = 0;
    let done = 0;
    for (const item of data.items) {
      if (item.square !== state.square || !matches(item)) continue;
      const f = state.found.has(item.id);
      if (f) done += 1;
      else left += 1;
      if (!byType.has(item.type)) byType.set(item.type, []);
      byType.get(item.type).push(item);
    }

    $("squareCode").textContent = state.square;
    $("squareSummary").textContent = countText(left, done);

    const list = $("squareList");
    const strip = $("squareTypes");
    const rows = [];
    const badges = [];
    for (const t of data.types) {
      const group = byType.get(t.id);
      if (!group) continue;
      const tLeft = group.filter((i) => !state.found.has(i.id)).length;
      const row = el("section", "sc-type");
      const badge = el("button", tLeft ? "sc-badge" : "sc-badge is-done");
      badge.type = "button";
      badge.style.setProperty("--c", t.colour);
      badge.append(el("span", "type-icon", t.icon), el("span", "sc-badge-count", tLeft ? fmt.format(tLeft) : "✓"));
      badge.setAttribute("aria-label", `${t.name}: ${countText(tLeft, group.length - tLeft)}`);
      badge.addEventListener("click", () => row.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" }));
      badges.push(badge);
      row.style.setProperty("--c", t.colour);
      const head = el("div", "sc-type-head");
      head.append(el("span", "type-icon", t.icon), el("h3", "sc-type-name", t.name), el("span", "sc-type-count", countText(tLeft, group.length - tLeft)));
      const chips = el("div", "sc-items");
      for (const item of group) {
        const f = state.found.has(item.id);
        if (f && !state.showFound) continue;
        const b = el("button", f ? "sc-item is-found" : "sc-item", item.name);
        b.type = "button";
        if (f) b.setAttribute("aria-label", `${item.name}, found`);
        b.addEventListener("click", () => openItem(item.id));
        chips.append(b);
      }
      row.append(head);
      if (chips.childElementCount) row.append(chips);
      rows.push(row);
    }
    if (!rows.length) {
      const empty = el("div", "sc-empty");
      const p = el("p", null, "No items in this square match your filters.");
      const b = el("button", "text-btn small", "Change filters");
      b.type = "button";
      b.addEventListener("click", () => openSheet(false));
      empty.append(p, b);
      rows.push(empty);
    }
    list.replaceChildren(...rows);
    strip.replaceChildren(...badges);
    strip.hidden = badges.length < 2;
    card.hidden = false;
    popup.options.autoPanPaddingBottomRight = L.point(16, cardOffset());
  }

  function toast(message, action) {
    const box = $("toast");
    box.replaceChildren(typeof message === "string" ? el("span", null, message) : message);
    if (action) {
      const b = el("button", "toast-btn", action.label);
      b.type = "button";
      b.addEventListener("click", () => {
        hideToast();
        action.run();
      });
      box.append(b);
    }
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, action ? 5500 : 3500);
  }

  function hideToast() {
    $("toast").hidden = true;
  }

  function openSheet(focusSquare) {
    $("sheet").hidden = false;
    $("scrim").hidden = false;
    $("openFilters").setAttribute("aria-expanded", "true");
    requestAnimationFrame(() => document.body.classList.add("sheet-open"));
    if (focusSquare) {
      const input = $("squareInput");
      input.value = "";
      input.removeAttribute("aria-invalid");
      input.focus({ preventScroll: true });
      input.scrollIntoView({ block: "center" });
    } else {
      $("closeSheet").focus({ preventScroll: true });
    }
  }

  function closeSheet() {
    if ($("sheet").hidden) return;
    document.body.classList.remove("sheet-open");
    $("sheet").hidden = true;
    $("scrim").hidden = true;
    $("openFilters").setAttribute("aria-expanded", "false");
  }

  function applyStyle() {
    document.body.classList.toggle("day", state.style === "day");
    $("toggleStyle").setAttribute("aria-label", state.style === "day" ? "Switch to the night map" : "Switch to the day map");
  }

  function applyGrid() {
    document.body.classList.toggle("grid-off", !state.grid);
    $("toggleGrid").setAttribute("aria-pressed", String(state.grid));
    $("toggleGrid").setAttribute("aria-label", state.grid ? "Hide grid" : "Show grid");
    if (state.grid) {
      gridLines.addTo(map);
      scheduleRulers();
    } else {
      gridLines.remove();
      clearSquare();
      highlight.remove();
    }
  }

  function backup() {
    const payload = { app: "leonida-tracker", version: 1, saved: new Date().toISOString(), found: [...state.found] };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload)], { type: "application/json" }));
    const a = el("a");
    a.href = url;
    a.download = `leonida-progress-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    toast(`Backup saved with ${fmt.format(state.found.size)} found items`);
  }

  async function restore(file) {
    try {
      const payload = JSON.parse(await file.text());
      const ids = Array.isArray(payload) ? payload : payload && payload.found;
      if (!Array.isArray(ids)) throw new Error("bad file");
      let added = 0;
      for (const id of ids) {
        if (itemById.has(id) && !state.found.has(id)) {
          state.found.add(id);
          added += 1;
        }
      }
      store.set("found", [...state.found]);
      restyleAll();
      applyFilters(false);
      toast(`Restored ${fmt.format(added)} found items`);
    } catch {
      toast("That file isn’t a Leonida Tracker backup.");
    }
  }

  function bindUi() {
    $("openFilters").addEventListener("click", () => openSheet(false));
    $("closeSheet").addEventListener("click", closeSheet);
    $("scrim").addEventListener("click", closeSheet);
    $("corner").addEventListener("click", () => openSheet(true));

    $("toggleGrid").addEventListener("click", () => {
      state.grid = !state.grid;
      store.set("grid", state.grid);
      applyGrid();
    });

    $("toggleStyle").addEventListener("click", () => {
      state.style = state.style === "day" ? "night" : "day";
      store.set("style", state.style);
      applyStyle();
      tiles.redraw();
    });

    $("showFound").checked = state.showFound;
    $("showFound").addEventListener("change", (e) => {
      state.showFound = e.target.checked;
      applyFilters(true);
    });

    $("squareForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = $("squareInput");
      if (selectSquare(input.value)) {
        input.removeAttribute("aria-invalid");
        input.blur();
        closeSheet();
      } else {
        input.setAttribute("aria-invalid", "true");
        toast("Use a letter from A to T and a number from 1 to 29, like H13.");
      }
    });

    $("backup").addEventListener("click", backup);
    $("restoreFile").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) restore(file);
      e.target.value = "";
    });

    $("resetProgress").addEventListener("click", (e) => {
      const b = e.currentTarget;
      if (resetArmedAt && Date.now() - resetArmedAt < 4000) {
        resetArmedAt = 0;
        state.found.clear();
        store.set("found", []);
        restyleAll();
        applyFilters(false);
        b.textContent = "Clear all progress";
        toast("Progress cleared");
        return;
      }
      resetArmedAt = Date.now();
      b.textContent = "Tap again to clear everything";
      setTimeout(() => {
        if (resetArmedAt && Date.now() - resetArmedAt >= 4000) {
          resetArmedAt = 0;
          b.textContent = "Clear all progress";
        }
      }, 4100);
    });

    $("installApp").addEventListener("click", async () => {
      if (!installEvent) return;
      installEvent.prompt();
      await installEvent.userChoice.catch(() => null);
      installEvent = null;
      $("installApp").hidden = true;
    });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (!$("sheet").hidden) closeSheet();
      else if (openId) map.closePopup();
      else clearSquare();
    });

    $("clearSquare").addEventListener("click", clearSquare);

    window.addEventListener("hashchange", () => {
      const code = location.hash.slice(1);
      if (code) selectSquare(code);
      else clearSquare();
    });
    window.addEventListener("resize", scheduleRulers);
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvent = e;
    const b = $("installApp");
    if (b) b.hidden = false;
  });

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
  }

  boot();
})();
