import { gamma } from "./rf.js";
const NS = "http://www.w3.org/2000/svg";
export const colors = ["#d7a4f6", "#eab866", "#79b8f2", "#f58eaa", "#b7cc79"];
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (x) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        x
      ],
  );
const num = (x) =>
  Number.isFinite(x)
    ? Math.abs(x) >= 1000
      ? x.toFixed(0)
      : Math.abs(x) >= 10
        ? x.toFixed(1)
        : x.toFixed(2)
    : "∞";
let uid = 0;
function path(data, x, y) {
  let s = "",
    up = false;
  for (const p of data) {
    const a = x(p),
      b = y(p);
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      up = false;
      continue;
    }
    s += (up ? "L" : "M") + a.toFixed(2) + "," + b.toFixed(2);
    up = true;
  }
  return s;
}
export function cartesian(
  el,
  {
    data = [],
    series = [{ key: "swr", color: "var(--green)" }],
    overlays = [],
    markers = [],
    view = null,
    yRange = null,
    threshold = null,
    xLabel = "MHz",
    xScale = 1e6,
    onSelect,
    onZoom,
  },
) {
  const W = 580,
    H = 250,
    L = 54,
    R = 17,
    T = 16,
    B = 36,
    w = W - L - R,
    h = H - T - B;
  const id = "clip" + uid++;
  const domain = view || [data[0]?.f || 0, data.at(-1)?.f || 1];
  let vals = [];
  const shown = data.filter((p) => p.f >= domain[0] && p.f <= domain[1]);
  for (const s of series)
    for (const p of shown) if (Number.isFinite(p[s.key])) vals.push(p[s.key]);
  for (const m of overlays)
    for (const p of m.data)
      if (
        p.f >= domain[0] &&
        p.f <= domain[1] &&
        Number.isFinite(p[series[0].key])
      )
        vals.push(p[series[0].key]);
  let min = yRange?.[0] ?? vals.reduce((a, b) => Math.min(a, b), 0),
    max = yRange?.[1] ?? vals.reduce((a, b) => Math.max(a, b), 1);
  if (max === min) max = min + 1;
  if (!yRange) {
    const pad = (max - min) * 0.09;
    max += pad;
    min -= min < 0 ? pad : 0;
  }
  const x = (p) => L + ((p.f - domain[0]) / (domain[1] - domain[0])) * w,
    y = (v) => T + ((max - v) / (max - min)) * h;
  let svg = `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(el.getAttribute("aria-label") || "Measurement chart")}"><defs><clipPath id="${id}"><rect x="${L}" y="${T}" width="${w}" height="${h}"/></clipPath></defs>`;
  for (let i = 0; i <= 4; i++) {
    const py = T + (h * i) / 4,
      v = max - ((max - min) * i) / 4;
    svg += `<path class="grid" d="M${L},${py}H${W - R}"/><text x="${L - 8}" y="${py + 4}" text-anchor="end">${num(v)}</text>`;
  }
  for (let i = 0; i <= 5; i++) {
    const px = L + (w * i) / 5;
    svg += `<path class="grid" d="M${px},${T}V${H - B}"/><text x="${px}" y="${H - 16}" text-anchor="middle">${num((domain[0] + ((domain[1] - domain[0]) * i) / 5) / xScale)}</text>`;
  }
  svg += `<text x="${W - R}" y="${H - 2}" text-anchor="end">${esc(xLabel)}</text><g clip-path="url(#${id})">`;
  if (threshold !== null)
    svg += `<path class="threshold" d="M${L},${y(threshold)}H${W - R}"/>`;
  for (const m of overlays)
    svg += `<path class="trace" style="stroke:${m.color};opacity:.65;stroke-dasharray:5 4" d="${path(m.data, x, (p) => y(p[series[0].key]))}"/>`;
  for (const s of series)
    svg += `<path class="trace" style="stroke:${s.color}" d="${path(data, x, (p) => y(p[s.key]))}"/>`;
  for (const [i, m] of markers.entries()) {
    if (!data.length) continue;
    const p = data.reduce((a, b) =>
      Math.abs(a.f - m.f) < Math.abs(b.f - m.f) ? a : b,
    );
    if (
      p.f < domain[0] ||
      p.f > domain[1] ||
      !Number.isFinite(p[series[0].key])
    )
      continue;
    svg += `<path class="marker-line" d="M${x(p)},${T}V${H - B}"/><circle class="marker-dot" cx="${x(p)}" cy="${y(p[series[0].key])}" r="4"/><text class="marker-text" x="${x(p) + 5}" y="${T + 12}">M${i + 1}</text>`;
  }
  svg += "</g>";
  if (!data.length)
    svg += `<text class="empty-label" x="${W / 2}" y="${H / 2}" text-anchor="middle">Your next measurement starts here</text>`;
  svg += "</svg>";
  el.innerHTML = svg;
  el._domain = domain;
  let down = null;
  const frequency = (e) => {
    const box = el.querySelector("svg").getBoundingClientRect();
    const scale = Math.min(box.width / W, box.height / H),
      left = box.left + (box.width - W * scale) / 2;
    return (
      domain[0] +
      Math.max(0, Math.min(1, ((e.clientX - left) / scale - L) / w)) *
        (domain[1] - domain[0])
    );
  };
  el.onpointerdown = (e) => {
    if (e.button === 0) {
      down = { x: e.clientX, f: frequency(e) };
      el.setPointerCapture?.(e.pointerId);
    }
  };
  el.onpointerup = (e) => {
    if (!down) return;
    const f = frequency(e);
    if (Math.abs(e.clientX - down.x) > 12 && onZoom)
      onZoom([Math.min(down.f, f), Math.max(down.f, f)]);
    else onSelect?.(f);
    down = null;
  };
  el.ondblclick = () => onZoom?.(null);
}
export function smith(
  el,
  { data = [], overlays = [], markers = [], z0 = 50, onSelect },
) {
  const W = 420,
    H = 270,
    cx = W / 2,
    cy = H / 2,
    rad = 116,
    id = "smith" + uid++;
  const coords = (g) => [cx + rad * g.re, cy - rad * g.im];
  let svg = `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Smith chart of normalized impedance"><defs><clipPath id="${id}"><circle cx="${cx}" cy="${cy}" r="${rad}"/></clipPath></defs><g clip-path="url(#${id})"><circle class="grid" fill="none" cx="${cx}" cy="${cy}" r="${rad}"/><path class="grid" d="M${cx - rad},${cy}H${cx + rad}"/>`;
  for (const r of [0.2, 0.5, 1, 2, 5]) {
    svg += `<circle class="grid" fill="none" cx="${cx + (rad * r) / (1 + r)}" cy="${cy}" r="${rad / (1 + r)}"/>`;
    svg += `<text x="${cx + (rad * (r - 1)) / (r + 1)}" y="${cy - 4}" text-anchor="middle">${r}</text>`;
  }
  for (const x of [0.2, 0.5, 1, 2, 5])
    for (const sign of [-1, 1])
      svg += `<circle class="grid" fill="none" cx="${cx + rad}" cy="${cy - (sign * rad) / x}" r="${rad / x}"/>`;
  const gp = (p) => p.g || gamma(p.r, p.x, z0);
  for (const m of overlays)
    svg += `<path class="trace" style="stroke:${m.color};stroke-dasharray:4 4;opacity:.7" d="${path(
      m.data,
      (p) => coords(gp(p))[0],
      (p) => coords(gp(p))[1],
    )}"/>`;
  svg += `<path class="trace" style="stroke:var(--green)" d="${path(
    data,
    (p) => coords(gp(p))[0],
    (p) => coords(gp(p))[1],
  )}"/>`;
  for (const [i, m] of markers.entries()) {
    if (!data.length) continue;
    const p = data.reduce((a, b) =>
      Math.abs(a.f - m.f) < Math.abs(b.f - m.f) ? a : b,
    );
    const [x, y] = coords(gp(p));
    svg += `<circle class="marker-dot" cx="${x}" cy="${y}" r="4"/><text class="marker-text" x="${x + 6}" y="${y - 6}">M${i + 1}</text>`;
  }
  svg += `</g><circle class="axis" fill="none" cx="${cx}" cy="${cy}" r="${rad}"/><text x="${cx}" y="12" text-anchor="middle">+jX · inductive</text><text x="${cx}" y="${H - 3}" text-anchor="middle">−jX · capacitive</text><text x="${cx - rad - 10}" y="${cy + 4}" text-anchor="end">SHORT</text><text x="${cx + rad + 10}" y="${cy + 4}">OPEN</text><text x="15" y="${H - 12}">Z₀ ${z0} Ω</text></svg>`;
  el.innerHTML = svg;
  el.onclick = (e) => {
    if (!data.length) return;
    const b = el.querySelector("svg").getBoundingClientRect();
    const scale = Math.min(b.width / W, b.height / H),
      ox = b.left + (b.width - W * scale) / 2,
      oy = b.top + (b.height - H * scale) / 2;
    const x = (e.clientX - ox) / scale,
      y = (e.clientY - oy) / scale;
    let best = data[0],
      dist = Infinity;
    for (const p of data) {
      const [px, py] = coords(gp(p)),
        d = (x - px) ** 2 + (y - py) ** 2;
      if (d < dist) {
        dist = d;
        best = p;
      }
    }
    onSelect?.(best.f);
  };
}
export function exportChart(el) {
  const svg = el.querySelector("svg").cloneNode(true);
  const styles = getComputedStyle(document.body);
  for (const n of svg.querySelectorAll("*")) {
    const computed = getComputedStyle(el.querySelector(`[id="${n.id}"]`) || el);
    for (const k of [
      "green",
      "orange",
      "muted",
      "text",
      "grid",
      "border",
      "panel",
    ])
      if (n.getAttribute("style")?.includes(`var(--${k})`))
        n.setAttribute(
          "style",
          n
            .getAttribute("style")
            .replaceAll(`var(--${k})`, styles.getPropertyValue("--" + k)),
        );
  }
  const style = document.createElementNS(NS, "style");
  style.textContent = `text{fill:${styles.getPropertyValue("--muted")};font:10px monospace}.grid{stroke:${styles.getPropertyValue("--grid")};stroke-width:1}.axis{stroke:${styles.getPropertyValue("--border")}}.trace{fill:none;stroke-width:2}.marker-line{stroke:${styles.getPropertyValue("--muted")};stroke-dasharray:3 4}.marker-dot{fill:${styles.getPropertyValue("--green")};stroke:${styles.getPropertyValue("--panel")};stroke-width:2}.marker-text{fill:${styles.getPropertyValue("--text")}}.threshold{stroke:${styles.getPropertyValue("--orange")};stroke-dasharray:4 4}`;
  svg.prepend(style);
  svg.style.background = styles.getPropertyValue("--panel");
  return new XMLSerializer().serializeToString(svg);
}
