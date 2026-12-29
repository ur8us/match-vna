import {
  C,
  c,
  abs,
  gamma,
  metrics,
  analyze,
  validateSweep,
  validatePoints,
  demoSweep,
  averageSweeps,
  extendPort,
  matchingNetworks,
} from "./rf.js";
import { connect } from "./hid.js";
import { buildCalibration, applyCalibration } from "./calibration.js";
import { timeDomain } from "./tdr.js";
import {
  toCSV,
  toTouchstone,
  parseTrace,
  encodeJSON,
  decodeJSON,
} from "./formats.js";
import { cartesian, smith, colors, exportChart } from "./charts.js";
const $ = (id) => document.getElementById(id),
  value = (id) => Number($(id).value),
  set = (id, text) => ($(id).textContent = text);
const fmt = (n, d = 2) =>
  Number.isFinite(n) ? n.toFixed(d) : Number.isNaN(n) ? "—" : "∞";
const STORAGE = "match-vna-v1";
const settingsIds = [
  "start",
  "stop",
  "points",
  "averages",
  "z0",
  "vf",
  "extension",
  "tdr-mode",
  "tdr-window",
  "tdr-scale",
  "tdr-distance",
  "layout",
  "swr-ceiling",
  "rx-model",
  "rx-limit",
];
export const state = {
  link: null,
  deviceKey: null,
  demo: false,
  busy: false,
  raw: [],
  data: [],
  name: "",
  source: "",
  created: null,
  meta: {},
  memories: [],
  profiles: [],
  profileId: null,
  captures: {},
  markers: [{ f: 50e6 }],
  activeMarker: 0,
  view: null,
  abort: null,
  analysis: null,
  calApplied: false,
  tab: "overview",
};
let storageWarning = false;
function notice(message, type = "") {
  set(
    "notice",
    message +
      (storageWarning
        ? " Storage is unavailable: changes remain only in this tab. Export a full session to preserve them."
        : ""),
  );
  $("notice").className = storageWarning ? "error" : type;
}
function guard(fn) {
  return async (...args) => {
    try {
      return await fn(...args);
    } catch (e) {
      notice(e.message || String(e), "error");
    }
  };
}
function settings() {
  return Object.fromEntries(settingsIds.map((id) => [id, $(id).value]));
}
function persist() {
  try {
    localStorage.setItem(
      STORAGE,
      encodeJSON({
        schema: 1,
        settings: settings(),
        memories: state.memories,
        profiles: state.profiles,
        profileId: state.profileId,
        theme: document.body.classList.contains("light"),
      }),
    );
    storageWarning = false;
  } catch {
    storageWarning = true;
    notice("Could not save browser settings and memories.", "error");
  }
}
function validProfiles(profiles) {
  if (!Array.isArray(profiles) || profiles.length > 10)
    throw Error("Invalid calibration profile list.");
  for (const p of profiles) {
    if (
      typeof p.name !== "string" ||
      p.name.length > 200 ||
      !Array.isArray(p.coefficients) ||
      p.coefficients.length < 2 ||
      p.coefficients.length > 4097
    )
      throw Error("Invalid calibration profile.");
    let prev = 0;
    for (const q of p.coefficients) {
      if (
        !Number.isFinite(q.f) ||
        q.f <= prev ||
        !["a", "b", "c"].every(
          (k) => Number.isFinite(q[k]?.re) && Number.isFinite(q[k]?.im),
        )
      )
        throw Error("Invalid calibration coefficients.");
      prev = q.f;
    }
  }
  return profiles;
}
function validMemories(memories) {
  if (!Array.isArray(memories) || memories.length > 20)
    throw Error("A session supports up to 20 memories.");
  for (const m of memories) {
    validatePoints(m.points);
    if (typeof m.name !== "string" || m.name.length > 200)
      throw Error("Invalid memory name.");
  }
  return memories;
}
function restore() {
  try {
    const saved = decodeJSON(localStorage.getItem(STORAGE) || "null");
    if (!saved) return;
    const memories = validMemories(saved.memories || []),
      profiles = validProfiles(saved.profiles || []);
    for (const id of settingsIds)
      if (saved.settings?.[id] !== undefined) $(id).value = saved.settings[id];
    state.memories = memories;
    state.profiles = profiles;
    state.profileId = saved.profileId;
    document.body.classList.toggle("light", !!saved.theme);
  } catch {
    notice(
      "Stored workspace could not be restored. Import a previously exported session.",
      "error",
    );
  }
}
function config() {
  return validateSweep(
    {
      start: Math.round(value("start") * 1e6),
      stop: Math.round(value("stop") * 1e6),
      points: value("points"),
    },
    state.demo ? 690e6 : state.link?.info.max || 690e6,
  );
}
function processingSettings() {
  const z0 = value("z0"),
    vf = value("vf"),
    extension = value("extension");
  if (!(
    z0 >= 1 &&
    z0 <= 1000 &&
    vf > 0 &&
    vf <= 1 &&
    Number.isFinite(extension) &&
    Math.abs(extension) <= 10000
  ))
    throw Error(
      "Reference impedance must be 1–1000 Ω, velocity factor > 0 and ≤ 1, and extension within ±10 km.",
    );
  return { z0, vf, extension };
}
function updateCenter() {
  const a = value("start"),
    b = value("stop");
  $("center").value = +((a + b) / 2).toFixed(6);
  $("span").value = +(b - a).toFixed(6);
}
function updateConnection() {
  set("mode-badge", state.demo ? "DEMO" : "USB");
  $("dot").className =
    "status-dot" + (state.link ? " connected" : state.demo ? " demo" : "");
  set(
    "device-label",
    state.link
      ? "MATCH connected"
      : state.demo
        ? "Demo instrument"
        : "Instrument offline",
  );
  set(
    "device-detail",
    state.link
      ? `${state.link.info.license} · ${state.link.info.version} · ${state.link.info.max / 1e6} MHz`
      : "USB · one-port analysis",
  );
  $("connect").hidden = !!state.link;
  $("disconnect").hidden = !state.link;
  set("demo", state.demo ? "Leave demo" : "Explore demo");
}
function busy(on) {
  state.busy = on;
  for (const id of [
    "sweep",
    "connect",
    "disconnect",
    "demo",
    "cal-build",
    "cal-clear",
    "cal-enabled",
    "import",
    "cal-open",
    "cal-short",
    "cal-load",
    "cal-delay",
    "sweep-view",
    "tdr-preset",
    "device-memories",
    "z0",
    "vf",
    "extension",
    "cable-preset",
  ])
    $(id).disabled = on;
  $("acquisition").disabled = on;
  $("stop-sweep").disabled = !on;
  document.querySelectorAll("[data-capture]").forEach((b) => (b.disabled = on));
  if (!on) $("progress").value = 0;
}
async function fingerprint(s) {
  const data = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(s),
  );
  return Array.from(new Uint8Array(data), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
$("connect").onclick = guard(async () => {
  busy(true);
  state.abort = new AbortController();
  notice("Connecting to MATCH…");
  try {
    state.link = await connect({ signal: state.abort.signal });
    state.deviceKey = await fingerprint(state.link.info.identity);
    state.demo = false;
    state.link.ondisconnect = () => {
      state.abort?.abort();
      state.link = null;
      state.deviceKey = null;
      updateConnection();
      notice(
        "MATCH disconnected. Saved measurements remain available.",
        "error",
      );
    };
    updateConnection();
    notice(
      `MATCH ${state.link.info.license} ready · ${state.link.info.max / 1e6} MHz limit. Set a sweep and measure.`,
      "success",
    );
  } finally {
    state.abort = null;
    busy(false);
  }
});
$("disconnect").onclick = guard(async () => {
  await state.link?.close();
  state.link = null;
  state.deviceKey = null;
  updateConnection();
  notice("MATCH disconnected.");
});
$("demo").onclick = guard(async () => {
  if (state.link) await state.link.close();
  state.link = null;
  state.deviceKey = null;
  state.demo = !state.demo;
  updateConnection();
  if (state.demo) {
    $("cal-enabled").checked = false;
    await startSweep();
  } else notice("Demo ended. Connect MATCH for real measurements.");
});
export async function startSweep(capture = null) {
  if (state.busy) return;
  if (!state.demo && !state.link)
    throw Error("Connect your MATCH first, or select Explore demo.");
  if (capture && state.demo)
    throw Error(
      "Calibration requires real standards and a connected MATCH. Demo traces cannot be used for calibration.",
    );
  processingSettings();
  const cfg = config(),
    count = value("averages");
  if (!capture && $("cal-enabled").checked) {
    const p = profile();
    if (!p || p.deviceKey !== state.deviceKey)
      throw Error("Select a calibration profile for this instrument.");
    if (
      cfg.start < p.coefficients[0].f - 2 ||
      cfg.stop > p.coefficients.at(-1).f + 2
    )
      throw Error(
        "Sweep is outside the calibration range. Disable OSL or capture this range.",
      );
  }
  if (![1, 2, 4, 8, 16].includes(count))
    throw Error("Invalid averaging count.");
  if (
    capture &&
    Object.values(state.captures).some(
      (x) =>
        encodeJSON(x.config) !== encodeJSON(cfg) ||
        x.deviceKey !== state.deviceKey,
    )
  )
    throw Error(
      "Sweep or instrument changed. Clear captures and recapture all standards.",
    );
  busy(true);
  state.abort = new AbortController();
  const started = performance.now();
  try {
    do {
      const sweeps = [];
      for (let i = 0; i < count; i++) {
        notice(
          capture
            ? `Capturing ${capture} standard · sweep ${i + 1}/${count}…`
            : `${state.demo ? "DEMO · " : ""}Measuring · average ${i + 1}/${count}…`,
        );
        if (state.demo) {
          await new Promise((r) => setTimeout(r, 140));
          if (state.abort.signal.aborted)
            throw new DOMException("Sweep stopped.", "AbortError");
          sweeps.push(demoSweep(cfg));
          $("progress").value = (i + 1) / count;
        } else
          sweeps.push(
            await state.link.sweep(cfg, {
              signal: state.abort.signal,
              onProgress: (f) => {
                $("progress").value = (i + f) / count;
              },
            }),
          );
      }
      const points = averageSweeps(sweeps, 50);
      if (capture) {
        state.captures[capture] = {
          points,
          config: cfg,
          deviceKey: state.deviceKey,
        };
        set(
          "capture-" + capture,
          `${points.length} points · ${cfg.start / 1e6}–${cfg.stop / 1e6} MHz ✓`,
        );
        notice(
          `${capture[0].toUpperCase() + capture.slice(1)} captured. Connect the next standard before capturing it.`,
          "success",
        );
        break;
      }
      const previousTrace = { ...state };
      state.raw = points;
      state.source = state.demo ? "DEMO" : "USB";
      state.name = state.demo
        ? "6 m antenna · demonstration"
        : "Antenna measurement";
      state.created = new Date().toISOString();
      state.meta = {
        config: cfg,
        averages: count,
        device: state.link
          ? {
              model: "MATCH",
              version: state.link.info.version,
              license: state.link.info.license,
            }
          : null,
        deviceKey: state.deviceKey,
        duration: (performance.now() - started) / 1000,
      };
      state.view = null;
      try {
        processTrace();
      } catch (error) {
        Object.assign(state, previousTrace);
        render();
        throw error;
      }
      if (state.data.length) {
        state.markers[0].f = state.analysis.best.f;
        state.activeMarker = 0;
        render();
      }
      notice(
        `${state.demo ? "DEMO · " : ""}${points.length} points acquired · ${fmt((performance.now() - started) / 1000, 1)} s. ${state.calApplied ? "Host OSL applied." : "Instrument-reported impedance."}`,
        "success",
      );
      persist();
    } while (
      !capture &&
      $("continuous").checked &&
      !state.abort.signal.aborted
    );
  } catch (e) {
    if (e.name === "AbortError")
      notice("Sweep stopped. The previous complete measurement is preserved.");
    else throw e;
  } finally {
    busy(false);
    state.abort = null;
  }
}
$("sweep-form").onsubmit = (e) => {
  e.preventDefault();
  guard(startSweep)();
};
$("stop-sweep").onclick = () => state.abort?.abort();
function profile() {
  return state.profiles.find((p) => p.id === state.profileId);
}
function processTrace() {
  const { z0, vf, extension } = processingSettings();
  let points = state.raw;
  state.calApplied = false;
  if (points.length && $("cal-enabled").checked) {
    const p = profile();
    if (!p) throw Error("Capture or select an OSL profile first.");
    if (state.source === "DEMO")
      throw Error("Real calibration cannot be applied to demo data.");
    if (!state.meta.deviceKey || p.deviceKey !== state.meta.deviceKey)
      throw Error(
        "This OSL profile belongs to a different instrument or the trace has no matching instrument identity.",
      );
    points = applyCalibration(points, p);
    state.calApplied = true;
  }
  if (points.length && extension)
    points = extendPort(points, extension, vf, z0);
  state.analysis = points.length ? analyze(points, z0) : null;
  state.data = state.analysis?.data || [];
  render();
}
function setMarker(f) {
  if (!state.data.length) return;
  const p = nearest(f);
  state.markers[state.activeMarker].f = p.f;
  render();
}
function nearest(f) {
  return state.data.reduce((a, b) =>
    Math.abs(a.f - f) < Math.abs(b.f - f) ? a : b,
  );
}
function overlays() {
  const z0 = value("z0");
  return state.memories
    .filter((m) => m.visible)
    .map((m, i) => ({
      name: m.name,
      color: colors[i % colors.length],
      data: analyze(m.points, z0).data,
    }));
}
function render() {
  const a = state.analysis;
  set("trace-title", state.name || "A clearer view of your antenna");
  set("source-label", state.source || "NO TRACE");
  set(
    "live-name",
    state.source === "DEMO" ? "Demo trace" : state.name || "Active trace",
  );
  if (a) {
    set("metric-swr", fmt(a.best.swr, 3) + " : 1");
    set("metric-frequency", "at " + fmt(a.best.f / 1e6, 5) + " MHz");
    set(
      "metric-z",
      `${fmt(a.best.r, 1)} ${a.best.x < 0 ? "−" : "+"} j${fmt(Math.abs(a.best.x), 1)}`,
    );
    set(
      "metric-bw",
      a.bw
        ? `${a.bw.clipped ? "≥ " : ""}${fmt((a.bw.high - a.bw.low) / 1e6, 3)} MHz`
        : "—",
    );
    set(
      "metric-range",
      a.bw
        ? `${fmt(a.bw.low / 1e6, 3)}–${fmt(a.bw.high / 1e6, 3)} MHz${a.bw.clipped ? " · span limited" : ""}`
        : "No interval below 2:1",
    );
    set("metric-rl", fmt(a.best.rl, 2) + " dB");
    set("metric-points", state.raw.length + " measured samples");
    set(
      "acquisition-info",
      `${state.source} · ${state.created ? new Date(state.created).toLocaleString() : ""} · ${state.calApplied ? "Host OSL" : "No host OSL"}${value("extension") ? " · Port extension " + value("extension") + " m" : ""}`,
    );
  }
  set(
    "cal-state",
    state.calApplied
      ? `${profile()?.name} · host OSL applied`
      : "Instrument calibration · no host correction",
  );
  const ov = overlays();
  $("overlay-legend").replaceChildren();
  for (const m of ov) {
    const span = document.createElement("span");
    span.textContent = " ┄ " + m.name;
    span.style.color = m.color;
    $("overlay-legend").append(span);
  }
  const common = {
    data: state.data,
    overlays: ov,
    markers: state.markers,
    view: state.view,
    onSelect: setMarker,
    onZoom: (view) => {
      state.view = view;
      render();
    },
  };
  const draw = (id, key, color = "var(--green)", options = {}) =>
    cartesian($(id), { ...common, series: [{ key, color }], ...options });
  if (state.tab === "overview") {
    draw("chart-swr", "swr", "var(--green)", {
      yRange: [
        1,
        $("swr-ceiling").value === "auto"
          ? Math.max(
              3,
              Math.min(
                20,
                Math.max(
                  3,
                  ...state.data.map((p) => p.swr).filter(Number.isFinite),
                ),
              ),
            )
          : value("swr-ceiling"),
      ],
      threshold: 2,
    });
    cartesian($("chart-rx"), {
      ...common,
      series: [
        {
          key: $("rx-model").value === "parallel" ? "rp" : "r",
          color: "var(--green)",
        },
        {
          key: $("rx-model").value === "parallel" ? "xp" : "x",
          color: "var(--orange)",
        },
      ],
      yRange:
        value("rx-limit") > 0 ? [-value("rx-limit"), value("rx-limit")] : null,
    });
    smith($("chart-smith"), { ...common, z0: value("z0") });
    draw("chart-rl", "rl");
    draw("chart-phase", "phase", "var(--orange)", { yRange: [-180, 180] });
    renderTDR("chart-tdr", "bandpass");
  }
  if (state.tab === "impedance") {
    smith($("chart-smith-large"), { ...common, z0: value("z0") });
    draw("chart-z", "z");
    draw("chart-delay", "delay");
    draw("chart-loss", "loss");
  }
  if (state.tab === "time") renderTDR("chart-time", $("tdr-mode").value);
  $("overview-charts").classList.toggle(
    "essential",
    $("layout").value === "essential",
  );
  renderMarkers();
  renderTools();
  renderComparison();
}
function renderTDR(id, mode) {
  if (id === "chart-time")
    set(
      "tdr-cursor",
      "Click the time-domain chart to inspect distance, delay and response.",
    );
  try {
    if (!state.data.length) {
      cartesian($(id), { xLabel: "m", xScale: 1 });
      return;
    }
    const t = timeDomain(state.data, {
      vf: value("vf"),
      z0: value("z0"),
      mode,
      window: $("tdr-window").value,
      maxDistance: value("tdr-distance"),
    });
    cartesian($(id), {
      data: t.data,
      series: [{ key: "value", color: "var(--green)" }],
      xLabel: "Distance · m",
      xScale: 1,
      yRange:
        id === "chart-time" && $("tdr-scale").value !== "auto"
          ? $("tdr-scale").value.split(",").map(Number)
          : null,
      onSelect: (d) => {
        const p = t.data.reduce((a, b) =>
          Math.abs(a.distance - d) < Math.abs(b.distance - d) ? a : b,
        );
        set(
          "tdr-cursor",
          `${fmt(p.distance, 3)} m · round trip ${fmt(p.time, 3)} ns · response ${fmt(p.value, 5)}${mode === "impedance" ? " Ω" : ""}`,
        );
      },
    });
    if (id === "chart-time") {
      set(
        "tdr-info",
        `Nominal resolution ${fmt(t.resolution, 3)} m · positive-time display range ${fmt(t.range, 1)} m · ${t.window} window${t.dcEstimated ? " · DC extrapolated from first three points" : ""}.`,
      );
      set(
        "tdr-units",
        mode === "impedance"
          ? "Impedance · Ω / m"
          : mode === "step"
            ? "Reflection coefficient / m"
            : "Impulse / m",
      );
    }
  } catch (e) {
    $(id).replaceChildren();
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = e.message;
    $(id).append(p);
    if (id === "chart-time") set("tdr-info", e.message);
  }
}
function renderMarkers() {
  const tbody = $("markers");
  tbody.replaceChildren();
  if (!state.data.length) {
    const tr = document.createElement("tr"),
      td = document.createElement("td");
    td.colSpan = 9;
    td.textContent = "Acquire or import a trace to inspect linked markers.";
    tr.append(td);
    tbody.append(tr);
    return;
  }
  for (const [i, m] of state.markers.entries()) {
    const p = nearest(m.f);
    m.f = p.f;
    const tr = document.createElement("tr");
    const cell = () => {
      const td = document.createElement("td");
      tr.append(td);
      return td;
    };
    const button = document.createElement("button");
    button.textContent = "M" + (i + 1);
    button.className = i === state.activeMarker ? "active-marker" : "";
    button.onclick = () => {
      state.activeMarker = i;
      render();
    };
    cell().append(button);
    const input = document.createElement("input");
    input.type = "number";
    input.step = "any";
    input.value = fmt(p.f / 1e6, 6);
    input.setAttribute("aria-label", `Marker ${i + 1} frequency MHz`);
    input.onchange = () => {
      state.activeMarker = i;
      setMarker(Number(input.value) * 1e6);
    };
    cell().append(input);
    for (const n of [
      p.swr,
      p.r,
      p.x,
      p.rl,
      p.phase,
      (p.f - state.markers[0].f) / 1e6,
    ])
      cell().textContent = fmt(n, 3);
    const remove = document.createElement("button");
    remove.textContent = "×";
    remove.setAttribute("aria-label", "Remove marker " + (i + 1));
    remove.disabled = state.markers.length === 1;
    remove.onclick = () => {
      state.markers.splice(i, 1);
      state.activeMarker = Math.min(
        state.activeMarker,
        state.markers.length - 1,
      );
      render();
    };
    cell().append(remove);
    tbody.append(tr);
  }
}
$("add-marker").onclick = () => {
  if (!state.data.length) return;
  if (state.markers.length === 4)
    return notice("Up to four linked markers are available.");
  state.markers.push({
    f: state.data[
      Math.floor((state.data.length * (state.markers.length + 1)) / 5)
    ].f,
  });
  state.activeMarker = state.markers.length - 1;
  render();
};
$("min-marker").onclick = () =>
  state.analysis && setMarker(state.analysis.best.f);
$("resonance-marker").onclick = () => {
  if (!state.analysis) return;
  const rs = state.analysis.resonances;
  if (!rs.length)
    return notice("No reactance zero crossing in this sweep. Widen the sweep.");
  const current = state.markers[state.activeMarker].f;
  setMarker(
    rs.find((f) => f > current + (state.data[1].f - state.data[0].f)) || rs[0],
  );
  notice(
    "Marker placed on the nearest measured sample to an interpolated X = 0 crossing.",
  );
};
$("reset-zoom").onclick = () => {
  state.view = null;
  render();
};
$("sweep-view").onclick = guard(async () => {
  if (!state.view)
    throw Error(
      "Drag across a frequency chart to select a narrower span first.",
    );
  $("start").value = state.view[0] / 1e6;
  $("stop").value = state.view[1] / 1e6;
  updateCenter();
  await startSweep();
});
for (const el of document.querySelectorAll(".plot"))
  el.onkeydown = (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key) || !state.data.length)
      return;
    e.preventDefault();
    const p = nearest(state.markers[state.activeMarker].f),
      i = state.data.indexOf(p);
    setMarker(
      state.data[
        Math.max(
          0,
          Math.min(
            state.data.length - 1,
            i + (e.key === "ArrowRight" ? 1 : -1),
          ),
        )
      ].f,
    );
  };
function tab(name) {
  state.tab = name;
  for (const el of document.querySelectorAll(".panel"))
    el.classList.toggle("active", el.id === "panel-" + name);
  for (const b of document.querySelectorAll("[data-tab]")) {
    b.classList.toggle("active", b.dataset.tab === name);
    b.setAttribute("aria-current", b.dataset.tab === name ? "page" : "false");
  }
  render();
}
for (const b of document.querySelectorAll("[data-tab]"))
  b.onclick = () => tab(b.dataset.tab);
$("help-shortcut").onclick = () => tab("guide");
for (const id of ["start", "stop"])
  $(id).onchange = () => {
    updateCenter();
    $("band").value = "";
    persist();
  };
for (const id of ["center", "span"])
  $(id).onchange = () => {
    $("start").value = +(value("center") - value("span") / 2).toFixed(6);
    $("stop").value = +(value("center") + value("span") / 2).toFixed(6);
    $("band").value = "";
    persist();
  };
$("band").onchange = () => {
  if (!$("band").value) return;
  const [a, b] = $("band").value.split(",");
  $("start").value = a;
  $("stop").value = b;
  updateCenter();
  persist();
};
for (const id of ["z0", "vf", "extension", "cal-enabled"])
  $(id).onchange = guard(() => {
    try {
      processTrace();
      persist();
    } catch (e) {
      if (id === "cal-enabled") {
        $("cal-enabled").checked = false;
        processTrace();
      }
      throw e;
    }
  });
for (const id of [
  "tdr-mode",
  "tdr-window",
  "tdr-scale",
  "tdr-distance",
  "layout",
  "swr-ceiling",
  "rx-model",
  "rx-limit",
])
  $(id).onchange = guard(() => {
    render();
    persist();
  });
$("tdr-preset").onclick = guard(() => {
  const stop = state.link?.info.max || 70e6;
  const pts = Math.min(
    value("points"),
    ...[4097, 1601, 801, 401, 101].filter((n) => n <= stop / 1e5).slice(0, 1),
  );
  $("points").value = pts;
  $("start").value = +(stop / pts / 1e6).toFixed(6);
  $("stop").value = stop / 1e6;
  updateCenter();
  notice(
    "Harmonic TDR sweep configured. Run a new sweep; recapture OSL if using a different calibration range.",
  );
  persist();
});
$("theme").onclick = () => {
  document.body.classList.toggle("light");
  persist();
  render();
};
function saveMemory(name) {
  if (!state.data.length) throw Error("Acquire a trace before saving.");
  if (state.memories.length >= 20)
    throw Error(
      "Twenty memories are saved. Export a session and remove a memory before adding another.",
    );
  state.memories.push({
    id: crypto.randomUUID(),
    name: name.trim() || "Untitled trace",
    points: state.data.map(({ f, r, x }) => ({ f, r, x })),
    created: state.created,
    source: state.source,
    meta: {
      ...state.meta,
      deviceKey: undefined,
      z0: value("z0"),
      extension: value("extension"),
      calibration: state.calApplied ? profile()?.name : null,
    },
    visible: true,
  });
  persist();
  renderMemories();
  render();
  notice(
    "Trace added to memory. Export a session for a portable backup.",
    "success",
  );
}
$("save-memory").onclick = guard(() => {
  if (!state.data.length) throw Error("Acquire a trace before saving.");
  $("memory-name").value = state.name + " " + (state.memories.length + 1);
  $("save-dialog").showModal();
});
$("save-dialog").addEventListener(
  "close",
  guard(() => {
    if ($("save-dialog").returnValue === "save")
      saveMemory($("memory-name").value);
  }),
);
function renderMemories() {
  const selected = $("compare-memory").value;
  $("compare-memory").replaceChildren(new Option("No reference", ""));
  for (const m of state.memories)
    $("compare-memory").add(new Option(m.name, m.id));
  $("compare-memory").value = selected;
  set("memory-count", state.memories.length);
  const list = $("memory-list");
  list.replaceChildren();
  if (!state.memories.length) {
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent =
      "No memories yet. Save a measurement to compare it with your next sweep.";
    list.append(p);
  }
  for (const m of state.memories) {
    const row = document.createElement("div");
    row.className = "memory-row";
    const info = document.createElement("div"),
      name = document.createElement("input");
    name.type = "text";
    name.value = m.name;
    name.maxLength = 60;
    name.setAttribute("aria-label", "Memory name");
    name.onchange = () => {
      m.name = name.value.trim() || "Untitled";
      persist();
      render();
    };
    info.append(name);
    const small = document.createElement("small");
    small.textContent = `${m.source || "FILE"} · ${m.points.length} points · ${fmt(m.points[0].f / 1e6, 3)}–${fmt(m.points.at(-1).f / 1e6, 3)} MHz`;
    info.append(small);
    row.append(info);
    const actions = document.createElement("div");
    actions.className = "toolbar";
    const label = document.createElement("label");
    label.className = "check";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = !!m.visible;
    box.onchange = () => {
      m.visible = box.checked;
      persist();
      render();
    };
    label.append(box, document.createTextNode("Overlay"));
    actions.append(label);
    for (const [text, fn] of [
      [
        "Recall",
        () => {
          if (state.busy)
            throw Error(
              "Stop the current acquisition before recalling a memory.",
            );
          state.raw = m.points.map((p) => ({ ...p }));
          state.source = "MEMORY";
          state.name = m.name;
          state.created = m.created;
          state.meta = {};
          $("cal-enabled").checked = false;
          $("extension").value = 0;
          state.view = null;
          processTrace();
          tab("overview");
          notice(
            "Recalled processed memory. Host OSL and port extension reset to avoid applying corrections twice.",
          );
        },
      ],
      [
        "Export",
        () => download(m.name + ".s1p", toTouchstone(m.points, value("z0"))),
      ],
      [
        "Delete",
        () => {
          state.memories = state.memories.filter((x) => x !== m);
          persist();
          renderMemories();
          render();
        },
      ],
    ]) {
      const b = document.createElement("button");
      b.textContent = text;
      b.onclick = guard(fn);
      actions.append(b);
    }
    row.append(actions);
    list.append(row);
  }
}
function download(name, text, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type })),
    a = document.createElement("a");
  a.href = url;
  a.download = name.replace(/[^\w.\- ]/g, "_").slice(0, 100);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
$("export").onclick = guard(() => {
  const type = $("export-format").value;
  if (type === "session") {
    download(
      "match-vna-session.json",
      encodeJSON(
        {
          schema: 1,
          kind: "match-vna-session",
          settings: settings(),
          raw: state.raw,
          name: state.name,
          source: state.source,
          created: state.created,
          meta: state.meta,
          memories: state.memories,
          profiles: state.profiles,
          profileId: state.profileId,
          calEnabled: $("cal-enabled").checked,
        },
        null,
        2,
      ),
      "application/json",
    );
    return;
  }
  if (!state.data.length) throw Error("Acquire or import a trace first.");
  const points = state.data.map(({ f, r, x }) => ({ f, r, x }));
  if (type === "s1p")
    download("match-vna.s1p", toTouchstone(points, value("z0")));
  if (type === "asd")
    download(
      "match-vna.asd",
      encodeJSON(
        {
          DotsNumber: points.length,
          Measurements: points.map((p) => ({ fq: p.f / 1e6, r: p.r, x: p.x })),
        },
        null,
        2,
      ),
    );
  if (type === "csv") download("match-vna.csv", toCSV(points, value("z0")));
  if (type === "json")
    download(
      "match-vna-trace.json",
      encodeJSON(
        {
          schema: 1,
          name: state.name,
          points,
          z0: value("z0"),
          source: state.source,
          created: state.created,
        },
        null,
        2,
      ),
    );
  if (type === "svg") {
    const plot = document.querySelector(
      ".panel.active .plot svg",
    )?.parentElement;
    if (!plot) throw Error("Open a chart view before exporting SVG.");
    download("match-vna-chart.svg", exportChart(plot), "image/svg+xml");
  }
});
$("import").onchange = guard(async () => {
  const file = $("import").files[0];
  if (!file) return;
  const previous = { ...state };
  const previousSettings = settings();
  const previousCal = $("cal-enabled").checked;
  try {
    if (file.size > 8e6) throw Error("File is too large (8 MB maximum).");
    const text = await file.text();
    let obj = null;
    if (text.trim().startsWith("{")) obj = decodeJSON(text);
    if (obj?.kind === "match-vna-session") {
      if (obj.schema !== 1) throw Error("Unsupported session version.");
      if (obj.raw?.length) validatePoints(obj.raw);
      const memories = validMemories(obj.memories || []),
        profiles = validProfiles(obj.profiles || []);
      state.raw = obj.raw || [];
      state.memories = memories;
      state.profiles = profiles;
      state.profileId = obj.profileId;
      state.name = String(obj.name || "Imported session");
      state.source = String(obj.source || "FILE");
      state.created = obj.created;
      state.meta = obj.meta || {};
      for (const id of settingsIds)
        if (obj.settings?.[id] !== undefined) $(id).value = obj.settings[id];
      $("cal-enabled").checked = !!obj.calEnabled;
    } else {
      const trace = parseTrace(text, file.name);
      state.raw = trace.points;
      state.name = trace.name;
      state.source = "FILE";
      state.created = new Date().toISOString();
      state.meta = {};
      $("cal-enabled").checked = false;
      $("extension").value = 0;
    }
    state.view = null;
    updateCenter();
    processTrace();
    renderMemories();
    renderProfiles();
    persist();
    notice("Imported successfully. Measurement data remains local.", "success");
  } catch (error) {
    Object.assign(state, previous);
    for (const id of settingsIds) $(id).value = previousSettings[id];
    $("cal-enabled").checked = previousCal;
    updateCenter();
    processTrace();
    renderMemories();
    renderProfiles();
    throw error;
  } finally {
    $("import").value = "";
  }
});
for (const b of document.querySelectorAll("[data-capture]"))
  b.onclick = guard(() => startSweep(b.dataset.capture));
$("cal-clear").onclick = () => {
  state.captures = {};
  for (const k of ["open", "short", "load"])
    set("capture-" + k, "Not captured");
  notice("Calibration captures cleared.");
};
$("cal-build").onclick = guard(() => {
  if (!["open", "short", "load"].every((k) => state.captures[k]))
    throw Error("Capture open, short and load standards first.");
  if (state.profiles.length >= 10)
    throw Error("Remove an old calibration profile first (maximum 10).");
  const kit = {
    openPF: value("cal-open"),
    shortNH: value("cal-short"),
    loadOhm: value("cal-load"),
    delayPS: value("cal-delay"),
  };
  if (
    !Object.values(kit).every(Number.isFinite) ||
    kit.openPF < 0 ||
    kit.shortNH < 0 ||
    kit.loadOhm <= 0 ||
    kit.delayPS < 0
  )
    throw Error("Invalid standard model.");
  const p = buildCalibration(
    Object.fromEntries(
      Object.entries(state.captures).map(([k, v]) => [k, v.points]),
    ),
    kit,
    $("cal-name").value || "OSL",
  );
  p.id = crypto.randomUUID();
  p.deviceKey = state.captures.open.deviceKey;
  state.profiles.push(p);
  state.profileId = p.id;
  $("cal-enabled").checked = false;
  processTrace();
  renderProfiles();
  persist();
  notice(
    "OSL profile created. Reconnect your antenna, acquire a sweep, then enable host OSL.",
    "success",
  );
});
function renderProfiles() {
  const el = $("cal-profiles");
  el.replaceChildren();
  for (const p of state.profiles) {
    const row = document.createElement("div");
    row.className = "profile-row";
    const text = document.createElement("span");
    text.textContent = `${p.name} · ${fmt(p.coefficients[0].f / 1e6, 3)}–${fmt(p.coefficients.at(-1).f / 1e6, 3)} MHz`;
    row.append(text);
    const actions = document.createElement("div");
    actions.className = "toolbar";
    const use = document.createElement("button");
    use.textContent = p.id === state.profileId ? "Selected" : "Select";
    use.onclick = guard(() => {
      state.profileId = p.id;
      $("cal-enabled").checked = false;
      processTrace();
      persist();
      renderProfiles();
    });
    const del = document.createElement("button");
    del.textContent = "Delete";
    del.onclick = guard(() => {
      state.profiles = state.profiles.filter((q) => q !== p);
      if (state.profileId === p.id) {
        state.profileId = null;
        $("cal-enabled").checked = false;
      }
      processTrace();
      persist();
      renderProfiles();
    });
    actions.append(use, del);
    row.append(actions);
    el.append(row);
  }
}
function component(e) {
  return e.kind === "L"
    ? fmt(e.value * 1e9, 2) + " nH"
    : fmt(e.value * 1e12, 2) + " pF";
}
function renderTools() {
  const f = value("calc-freq") * 1e6,
    factor = value("calc-factor"),
    vf = value("vf");
  set(
    "length-results",
    f > 0 && factor > 0 && factor <= 1
      ? `λ ${fmt(C / f, 3)} m · cable λ ${fmt((C * vf) / f, 3)} m\nHalf-wave wire ${fmt(((C / f) * factor) / 2, 3)} m · quarter-wave ${fmt(((C / f) * factor) / 4, 3)} m`
      : "Enter positive frequency and shortening factor ≤ 1.",
  );
  try {
    const r = value("calc-r"),
      x = value("calc-x");
    if (r < 0 || ![r, x].every(Number.isFinite)) throw Error();
    const m = metrics({ r, x }, value("z0"));
    set(
      "reflection-results",
      `SWR ${fmt(m.swr, 3)} : 1 · RL ${fmt(m.rl, 2)} dB\n|Γ| ${fmt(m.rho, 4)} · phase ${fmt(m.phase, 2)}°\nMismatch loss ${fmt(m.loss, 3)} dB`,
    );
  } catch {
    set(
      "reflection-results",
      "Enter a finite, nonnegative resistance and finite reactance.",
    );
  }
  const estimatedVF =
    (2 * value("known-length")) / (C * value("calc-delay") * 1e-9);
  set(
    "vf-results",
    estimatedVF > 0 && estimatedVF <= 1
      ? `Measured velocity factor ${fmt(estimatedVF, 5)}`
      : "Known length and delay must imply 0 < VF ≤ 1.",
  );
  set(
    "cable-results",
    value("calc-delay") >= 0
      ? `Cable length ${fmt((value("calc-delay") * 1e-9 * C * vf) / 2, 3)} m at VF ${vf}`
      : "Enter a nonnegative delay.",
  );
  const el = $("matching-results");
  el.replaceChildren();
  if (!state.data.length) {
    el.textContent = "Acquire a trace and select a marker.";
    return;
  }
  const p = nearest(state.markers[state.activeMarker].f);
  const label = document.createElement("p");
  label.className = "hint";
  label.textContent = `M${state.activeMarker + 1} · ${fmt(p.f / 1e6, 5)} MHz · Q = ${fmt(p.q, 2)} · ${p.x >= 0 ? "series L " + fmt((p.x / (2 * Math.PI * p.f)) * 1e9, 2) + " nH" : "series C " + fmt((-1 / (2 * Math.PI * p.f * p.x)) * 1e12, 2) + " pF"}`;
  el.append(label);
  const networks = matchingNetworks(p.r, p.x, p.f, value("z0"));
  if (!networks.length)
    el.append(
      document.createTextNode(
        "No finite two-element solution at this point; the load may already be matched.",
      ),
    );
  for (const n of networks) {
    const row = document.createElement("div");
    row.className = "network";
    row.textContent = `Series ${n.series.kind} ${component(n.series)} · Shunt ${n.shunt.kind} ${component(n.shunt)}`;
    const small = document.createElement("small");
    small.textContent = n.topology;
    row.append(small);
    el.append(row);
  }
}
for (const id of [
  "calc-freq",
  "calc-factor",
  "calc-r",
  "calc-x",
  "calc-delay",
  "known-length",
])
  $(id).oninput = renderTools;
$("apply-vf").onclick = guard(() => {
  const vf = (2 * value("known-length")) / (C * value("calc-delay") * 1e-9);
  if (!(vf > 0 && vf <= 1))
    throw Error("Length and delay imply an invalid velocity factor.");
  $("vf").value = vf.toFixed(5);
  processTrace();
  persist();
  notice("Measured velocity factor applied.");
});
$("cable-preset").onchange = guard(() => {
  if ($("cable-preset").value) {
    $("vf").value = $("cable-preset").value;
    processTrace();
    persist();
  }
});
$("compare-memory").onchange = renderComparison;
function renderComparison() {
  const m = state.memories.find((m) => m.id === $("compare-memory").value);
  if (!m || !state.data.length)
    return set(
      "comparison-result",
      "Choose a memory to see deltas at the active marker. Values are interpolated within its measured span.",
    );
  const p = nearest(state.markers[state.activeMarker].f);
  if (p.f < m.points[0].f || p.f > m.points.at(-1).f)
    return set(
      "comparison-result",
      "The active marker is outside the reference memory span.",
    );
  let i = 0;
  while (i < m.points.length - 2 && m.points[i + 1].f < p.f) i++;
  const a = m.points[i],
    b = m.points[i + 1],
    t = (p.f - a.f) / (b.f - a.f);
  const ref = metrics(
    { r: a.r + (b.r - a.r) * t, x: a.x + (b.x - a.x) * t },
    value("z0"),
  );
  set(
    "comparison-result",
    `Active − ${m.name} at ${fmt(p.f / 1e6, 5)} MHz: ΔSWR ${fmt(p.swr - ref.swr, 3)} · ΔR ${fmt(p.r - ref.r, 3)} Ω · ΔX ${fmt(p.x - ref.x, 3)} Ω · ΔRL ${fmt(p.rl - ref.rl, 3)} dB`,
  );
}
$("device-memories").onclick = guard(async () => {
  if (!state.link) throw Error("Connect MATCH to read instrument memory.");
  busy(true);
  try {
    const slots = await state.link.memories();
    const list = $("device-memory-list");
    list.replaceChildren();
    if (!slots.length) list.textContent = "No saved instrument measurements.";
    for (const slot of slots) {
      const row = document.createElement("div");
      row.className = "memory-row";
      const label = document.createElement("span");
      label.textContent = `Slot ${slot.slot} · ${slot.name || "Unnamed"} · center ${fmt(slot.center / 1e6, 3)} MHz · ${slot.intervals + 1} points`;
      const button = document.createElement("button");
      button.textContent = "Import slot " + slot.slot;
      button.onclick = guard(async () => {
        if (state.busy) throw Error("Wait for the current acquisition.");
        if (!state.link) throw Error("Connect MATCH first.");
        busy(true);
        state.abort = new AbortController();
        try {
          const points = await state.link.readMemory(slot.slot, {
            signal: state.abort.signal,
            onProgress: (n) => {
              $("progress").value = n / (slot.intervals + 1);
            },
          });
          state.raw = points;
          state.source = "DEVICE MEMORY";
          state.name = slot.name || "MATCH slot " + slot.slot;
          state.created = new Date().toISOString();
          state.meta = { deviceKey: state.deviceKey };
          $("cal-enabled").checked = false;
          $("extension").value = 0;
          state.view = null;
          processTrace();
          tab("overview");
          notice(
            `Read ${points.length} points from instrument slot ${slot.slot}. Use Save memory to retain them in this browser.`,
            "success",
          );
        } finally {
          state.abort = null;
          busy(false);
        }
      });
      row.append(label, button);
      list.append(row);
    }
    notice(`Found ${slots.length} instrument memory slots.`, "success");
  } finally {
    busy(false);
  }
});
restore();
updateCenter();
updateConnection();
renderMemories();
renderProfiles();
render();
if (!navigator.hid)
  notice(
    "This browser supports files and demos. USB measurement requires desktop Chrome or Edge.",
  );
