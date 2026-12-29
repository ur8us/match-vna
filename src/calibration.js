import {
  c,
  add,
  sub,
  mul,
  div,
  abs,
  scale,
  polar,
  gamma,
  impedance,
  validatePoints,
} from "./rf.js";
// Solve measured = (a * ideal + b) / (c * ideal + 1).
export function solve3(rows, values) {
  const m = rows.map((r, i) => [...r, values[i]]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let j = col + 1; j < 3; j++)
      if (abs(m[j][col]) > abs(m[pivot][col])) pivot = j;
    if (abs(m[pivot][col]) < 1e-10)
      throw Error(
        "Calibration standards are indistinguishable or ill-conditioned.",
      );
    [m[col], m[pivot]] = [m[pivot], m[col]];
    const d = m[col][col];
    m[col] = m[col].map((v) => div(v, d));
    for (let j = 0; j < 3; j++)
      if (j !== col) {
        const k = m[j][col];
        m[j] = m[j].map((v, n) => sub(v, mul(k, m[col][n])));
      }
  }
  return m.map((r) => r[3]);
}
export function standardGamma(kind, f, kit = {}) {
  const z0 = 50,
    w = 2 * Math.PI * f;
  let g;
  if (kind === "open") {
    const capacitance = (kit.openPF || 0) * 1e-12;
    g = capacitance ? gamma(0, -1 / (w * capacitance), z0) : c(1);
  } else if (kind === "short") g = gamma(0, w * (kit.shortNH || 0) * 1e-9, z0);
  else g = gamma(kit.loadOhm ?? 50, 0, z0);
  return mul(g, polar(1, -2 * w * (kit.delayPS || 0) * 1e-12));
}
export function buildCalibration(captures, kit = {}, name = "OSL") {
  const kinds = ["open", "short", "load"];
  for (const k of kinds) validatePoints(captures[k]);
  const reference = captures.open;
  if (kinds.some((k) => captures[k].length !== reference.length))
    throw Error("All calibration standards need the same frequency grid.");
  const coefficients = reference.map((p, i) => {
    const measured = kinds.map((k) => {
      const q = captures[k][i];
      if (Math.abs(q.f - p.f) > 2)
        throw Error("Calibration frequency grids differ.");
      return gamma(q.r, q.x, 50);
    });
    const ideal = kinds.map((k) => standardGamma(k, p.f, kit));
    const [a, b, d] = solve3(
      ideal.map((g, j) => [g, c(1), scale(mul(measured[j], g), -1)]),
      measured,
    );
    return { f: p.f, a, b, c: d };
  });
  return {
    schema: 1,
    name,
    created: new Date().toISOString(),
    kit,
    coefficients,
  };
}
export function applyCalibration(points, profile) {
  if (!profile?.coefficients?.length) throw Error("No calibration profile.");
  const cs = profile.coefficients;
  if (points[0].f < cs[0].f - 2 || points.at(-1).f > cs.at(-1).f + 2)
    throw Error(
      "Sweep is outside the calibration range. Disable OSL or capture this range.",
    );
  let j = 0;
  return points.map((p) => {
    while (j < cs.length - 2 && cs[j + 1].f < p.f) j++;
    const a = cs[j],
      b = cs[Math.min(j + 1, cs.length - 1)],
      t = Math.max(0, Math.min(1, (p.f - a.f) / (b.f - a.f || 1)));
    const mix = (k) => add(scale(a[k], 1 - t), scale(b[k], t));
    const m = gamma(p.r, p.x, 50),
      g = div(sub(mix("b"), m), sub(mul(m, mix("c")), mix("a")));
    return { f: p.f, ...impedance(g, 50) };
  });
}
