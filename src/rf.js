export const C = 299792458;
export const c = (re = 0, im = 0) => ({ re, im });
export const add = (a, b) => c(a.re + b.re, a.im + b.im);
export const sub = (a, b) => c(a.re - b.re, a.im - b.im);
export const mul = (a, b) =>
  c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
export const scale = (a, k) => c(a.re * k, a.im * k);
export const abs = (a) => Math.hypot(a.re, a.im);
export const div = (a, b) => {
  const d = b.re * b.re + b.im * b.im;
  if (d < 1e-28) throw Error("Singular complex division");
  return c((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
};
export const polar = (r, a) => c(r * Math.cos(a), r * Math.sin(a));
export const gamma = (r, x, z0 = 50) =>
  r === Infinity && x === 0 ? c(1) : div(c(r - z0, x), c(r + z0, x));
export const impedance = (g, z0 = 50) => {
  if (abs(sub(c(1), g)) < 1e-12) return { r: Infinity, x: 0 };
  const z = scale(div(add(c(1), g), sub(c(1), g)), z0);
  return { r: z.re, x: z.im };
};
export function metrics(p, z0 = 50) {
  const g = p.g ?? gamma(p.r, p.x, z0),
    rho = abs(g);
  return {
    ...p,
    g,
    rho,
    swr: rho >= 1 ? Infinity : (1 + rho) / (1 - rho),
    rl: rho === 0 ? Infinity : rho === 1 ? 0 : -20 * Math.log10(rho),
    phase: (Math.atan2(g.im, g.re) * 180) / Math.PI,
    z: Math.hypot(p.r, p.x),
    loss: rho >= 1 ? Infinity : -10 * Math.log10(1 - rho * rho),
    rp:
      p.r === 0 || p.r === Infinity ? Infinity : (p.r * p.r + p.x * p.x) / p.r,
    xp: p.x === 0 ? Infinity : (p.r * p.r + p.x * p.x) / p.x,
    q: p.r > 0 ? Math.abs(p.x) / p.r : Infinity,
  };
}
export function validateSweep({ start, stop, points }, max = 500e6) {
  if (
    ![start, stop, points].every(Number.isFinite) ||
    start < 1e5 ||
    stop > max ||
    start >= stop ||
    !Number.isInteger(points) ||
    points < 11 ||
    points > 4097
  )
    throw Error(
      `Use 0.1–${max / 1e6} MHz, start below stop, and 11–4097 points.`,
    );
  return { start, stop, points };
}
export function validatePoints(points) {
  if (!Array.isArray(points) || points.length < 2 || points.length > 16385)
    throw Error("A trace needs 2–16385 points.");
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (
      !Number.isFinite(p.f) ||
      !(
        (Number.isFinite(p.r) &&
          Number.isFinite(p.x) &&
          Math.abs(p.r) <= 1e12 &&
          Math.abs(p.x) <= 1e12) ||
        (p.r === Infinity && p.x === 0)
      ) ||
      p.f <= 0 ||
      (i && p.f <= points[i - 1].f)
    )
      throw Error(
        "Trace must contain finite R/X and increasing positive frequencies.",
      );
  }
  return points;
}
export function analyze(points, z0 = 50) {
  const data = points.map((p) => metrics(p, z0));
  let best = data[0];
  for (const p of data) if (p.swr < best.swr) best = p;
  const resonances = [];
  for (let i = 1; i < data.length; i++) {
    const a = data[i - 1],
      b = data[i];
    if (a.x === 0 && Number.isFinite(a.r)) resonances.push(a.f);
    else if (a.x * b.x < 0)
      resonances.push(a.f + ((b.f - a.f) * -a.x) / (b.x - a.x));
  }
  const k = data.indexOf(best);
  let lo = k,
    hi = k;
  while (lo > 0 && data[lo - 1].swr <= 2) lo--;
  while (hi < data.length - 1 && data[hi + 1].swr <= 2) hi++;
  const crossing = (a, b) =>
    a.f + ((2 - a.swr) * (b.f - a.f)) / (b.swr - a.swr);
  const bw =
    best.swr <= 2
      ? {
          low: lo ? crossing(data[lo - 1], data[lo]) : data[lo].f,
          high:
            hi < data.length - 1
              ? crossing(data[hi], data[hi + 1])
              : data[hi].f,
          clipped: lo === 0 || hi === data.length - 1,
        }
      : null;
  let prev = 0,
    offset = 0;
  data.forEach((p, i) => {
    if (i) {
      const d = p.phase - prev;
      if (d > 180) offset -= 360;
      else if (d < -180) offset += 360;
    }
    prev = p.phase;
    p.unwrapped = p.phase + offset;
  });
  data.forEach((p, i) => {
    const a = data[Math.max(0, i - 1)],
      b = data[Math.min(data.length - 1, i + 1)];
    p.delay = (-(b.unwrapped - a.unwrapped) / 360 / (b.f - a.f)) * 1e9;
  });
  return { data, best, resonances, bw };
}
export function extendPort(points, length, vf, z0 = 50) {
  return points.map((p) => {
    const g = mul(
      gamma(p.r, p.x, z0),
      polar(1, (4 * Math.PI * p.f * length) / (C * vf)),
    );
    return { f: p.f, ...impedance(g, z0) };
  });
}
export function averageSweeps(sweeps, z0 = 50) {
  const ref = sweeps[0];
  return ref.map((p, i) => {
    let g = c();
    for (const s of sweeps) {
      if (s.length !== ref.length || Math.abs(s[i].f - p.f) > 2)
        throw Error("Averaged sweep grids differ.");
      g = add(g, gamma(s[i].r, s[i].x, z0));
    }
    return { f: p.f, ...impedance(scale(g, 1 / sweeps.length), z0) };
  });
}
export function demoSweep({ start, stop, points }) {
  return Array.from({ length: points }, (_, i) => {
    const f = start + ((stop - start) * i) / (points - 1);
    const x = 2 * Math.PI * f * 0.65e-6 - 1 / (2 * Math.PI * f * 15.42e-12);
    return { f, r: 48 + 5 * Math.sin(f / 8e6) ** 2, x };
  });
}
export function matchingNetworks(r, x, f, z0 = 50) {
  if (!(r > 0 && f > 0 && z0 > 0)) return [];
  const solutions = [];
  const element = (v, shunt) => ({
    kind: shunt ? (v > 0 ? "C" : "L") : v > 0 ? "L" : "C",
    value: shunt
      ? v > 0
        ? v / (2 * Math.PI * f)
        : -1 / (2 * Math.PI * f * v)
      : v > 0
        ? v / (2 * Math.PI * f)
        : -1 / (2 * Math.PI * f * v),
    reactance: v,
  });
  if (r <= z0) {
    for (const sign of [-1, 1]) {
      const xt = sign * Math.sqrt(r * (z0 - r));
      const xs = xt - x,
        b = xt / (r * z0);
      if (Math.abs(xs) > 1e-12 && Math.abs(b) > 1e-12)
        solutions.push({
          topology: "Source → shunt → series → load",
          series: element(xs, false),
          shunt: element(b, true),
        });
    }
  }
  const y = div(c(1), c(r, x));
  if (y.re <= 1 / z0 && y.re > 0) {
    for (const sign of [-1, 1]) {
      const bt = sign * Math.sqrt(y.re / z0 - y.re * y.re);
      const b = bt - y.im,
        xs = (bt * z0) / y.re;
      if (Math.abs(xs) > 1e-12 && Math.abs(b) > 1e-12)
        solutions.push({
          topology: "Source → series → shunt → load",
          series: element(xs, false),
          shunt: element(b, true),
        });
    }
  }
  return solutions;
}
