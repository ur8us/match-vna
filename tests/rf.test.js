import test from "node:test";
import assert from "node:assert/strict";
import {
  c,
  add,
  mul,
  div,
  sub,
  abs,
  scale,
  polar,
  gamma,
  impedance,
  metrics,
  analyze,
  validateSweep,
  validatePoints,
  averageSweeps,
  extendPort,
  matchingNetworks,
  C,
} from "../src/rf.js";
import {
  buildCalibration,
  applyCalibration,
  standardGamma,
} from "../src/calibration.js";
import { fft, timeDomain } from "../src/tdr.js";
import { toCSV, toTouchstone, parseTrace } from "../src/formats.js";
import { packet, decodeReport, identify, MatchHID } from "../src/hid.js";
const near = (a, b, t = 1e-8) => assert.ok(Math.abs(a - b) < t, `${a} ≠ ${b}`);
for (const [r, x] of [
  [50, 0],
  [25, 0],
  [100, 0],
  [37, -29],
  [1000, 250],
  [0, 20],
])
  test(`Z/Γ roundtrip ${r}+j${x}`, () => {
    const z = impedance(gamma(r, x));
    near(z.r, r);
    near(z.x, x);
  });
test("known SWR, return loss and mismatch loss", () => {
  const m = metrics({ r: 100, x: 0 });
  near(m.swr, 2);
  near(m.rl, 20 * Math.log10(3));
  near(m.loss, -10 * Math.log10(8 / 9));
  assert.equal(metrics({ r: 50, x: 0 }).swr, 1);
  assert.equal(metrics({ r: 0, x: 0 }).swr, Infinity);
});
test("sweep constraints enforce frequency limits and finite integers", () => {
  for (const cfg of [
    { start: 1e5, stop: 80e6, points: 401 },
    { start: 20e6, stop: 10e6, points: 401 },
    { start: 1e5, stop: 10e6, points: 4 },
    { start: NaN, stop: 1e6, points: 401 },
  ])
    assert.throws(() => validateSweep(cfg, 70e6));
});
test("complex averaging cancels opposite reflection phases", () => {
  const a = [1e6, 2e6].map((f) => ({ f, ...impedance(c(0.3, 0.4)) })),
    b = [1e6, 2e6].map((f) => ({ f, ...impedance(c(-0.3, -0.4)) }));
  for (const p of averageSweeps([a, b])) {
    near(p.r, 50);
    near(p.x, 0);
  }
});
test("port extension removes a known lossless delay", () => {
  const l = 4.2,
    vf = 0.66;
  const points = [1e6, 10e6, 100e6].map((f) => ({
    f,
    ...impedance(mul(c(0.2, 0.3), polar(1, (-4 * Math.PI * f * l) / (C * vf)))),
  }));
  for (const p of extendPort(points, l, vf)) {
    near(gamma(p.r, p.x).re, 0.2);
    near(gamma(p.r, p.x).im, 0.3);
  }
});
test("bandwidth crossings and resonance interpolation", () => {
  const points = [
    { f: 1e6, r: 200, x: -1 },
    { f: 2e6, r: 50, x: 0 },
    { f: 3e6, r: 200, x: 1 },
  ];
  const a = analyze(points);
  assert.equal(a.best.f, 2e6);
  near(a.resonances[0], 2e6);
  assert.ok(a.bw.low > 1e6 && a.bw.high < 3e6 && !a.bw.clipped);
});
for (const [r, x] of [
  [20, 30],
  [200, -70],
  [50, 20],
  [10, -200],
])
  test(`L networks match ${r}+j${x}`, () => {
    const ns = matchingNetworks(r, x, 50e6);
    assert.ok(ns.length >= 1);
    for (const n of ns) {
      let z = c(r, x);
      if (n.topology.includes("shunt → series")) {
        z = add(z, c(0, n.series.reactance));
        z = div(c(1), add(div(c(1), z), c(0, n.shunt.reactance)));
      } else {
        z = div(c(1), add(div(c(1), z), c(0, n.shunt.reactance)));
        z = add(z, c(0, n.series.reactance));
      }
      near(z.re, 50);
      near(z.im, 0);
    }
  });
const distort = (g) =>
  div(
    add(mul(c(0.9, 0.05), g), c(0.03, -0.01)),
    add(mul(c(0.04, 0.02), g), c(1)),
  );
function calibrationFixture(kit = {}) {
  const fs = [1e6, 2e6, 3e6];
  const captures = Object.fromEntries(
    ["open", "short", "load"].map((k) => [
      k,
      fs.map((f) => ({ f, ...impedance(distort(standardGamma(k, f, kit))) })),
    ]),
  );
  return buildCalibration(captures, kit);
}
test("three-term OSL recovers independent complex loads", () => {
  const p = calibrationFixture();
  for (const g of [c(0), c(0.2, 0.4), c(-0.7, 0.1)]) {
    const out = applyCalibration(
      [1e6, 1.5e6, 3e6].map((f) => ({ f, ...impedance(distort(g)) })),
      p,
    );
    for (const q of out) {
      const got = gamma(q.r, q.x);
      near(got.re, g.re);
      near(got.im, g.im);
    }
  }
});
test("nonideal standard models recover the known device", () => {
  const p = calibrationFixture({
    openPF: 2,
    shortNH: 5,
    loadOhm: 49.6,
    delayPS: 70,
  });
  const out = applyCalibration(
    [1e6, 2e6, 3e6].map((f) => ({ f, ...impedance(distort(c(0.3, -0.2))) })),
    p,
  );
  near(gamma(out[1].r, out[1].x).im, -0.2);
});
test("OSL refuses degenerate captures and extrapolation", () => {
  const same = [
    { f: 1e6, r: 50, x: 0 },
    { f: 2e6, r: 50, x: 0 },
  ];
  assert.throws(
    () => buildCalibration({ open: same, short: same, load: same }),
    /indistinguishable/,
  );
  assert.throws(
    () => applyCalibration([{ f: 5e5, r: 50, x: 0 }], calibrationFixture()),
    /outside/,
  );
});
test("FFT roundtrip", () => {
  const re = Float64Array.from([1, 2, -3, 4, 0, 2, 1, -1]),
    im = Float64Array.from([0, 2, 1, 0, 4, 3, 1, 0]),
    orig = Array.from(re);
  fft(re, im);
  fft(re, im, true);
  re.forEach((v, i) => near(v, orig[i]));
});
const cable = (start, stop, n, l = 12, vf = 0.66, rho = 0.5) =>
  Array.from({ length: n }, (_, i) => {
    const f = start + (i * (stop - start)) / (n - 1);
    return { f, ...impedance(polar(rho, (-4 * Math.PI * f * l) / (C * vf))) };
  });
for (const window of ["hann", "rectangular"])
  test(`bandpass distance and amplitude ${window}`, () => {
    const t = timeDomain(cable(1e6, 101e6, 401), { maxDistance: 100, window });
    const peak = t.data.reduce((a, b) => (a.value > b.value ? a : b));
    near(peak.distance, 12, 0.3);
    near(peak.value, 0.5, 0.005);
    near(t.resolution, (C * 0.66) / 200e6);
  });
test("lowpass TDR open versus short sign and step plateau", () => {
  for (const rho of [0.5, -0.5]) {
    const data = cable(1e6, 401e6, 401, 12, 0.66, rho);
    const impulse = timeDomain(data, { mode: "lowpass", maxDistance: 40 });
    const peak = impulse.data.reduce((a, b) =>
      Math.abs(a.value) > Math.abs(b.value) ? a : b,
    );
    near(peak.distance, 12, 0.2);
    assert.equal(Math.sign(peak.value), Math.sign(rho));
    const step = timeDomain(data, { mode: "step", maxDistance: 40 });
    near(step.data.find((p) => p.distance > 20).value, rho, 0.03);
  }
});
test("time domain rejects wrong grids and lowpass extrapolation of a narrow band", () => {
  assert.throws(
    () => timeDomain(cable(40e6, 60e6, 401), { mode: "step" }),
    /start = stop/,
  );
  const points = cable(1e6, 10e6, 11);
  points[4].f += 10000;
  assert.throws(() => timeDomain(points), /uniformly/);
});
const trace = [
  { f: 1e6, r: 50, x: 0 },
  { f: 2e6, r: 40, x: -20 },
  { f: 3e6, r: 75, x: 30 },
];
for (const type of ["CSV", "Touchstone"])
  test(`${type} roundtrip`, () => {
    const read = parseTrace(
      type === "CSV" ? toCSV(trace) : toTouchstone(trace, 75),
    );
    read.points.forEach((p, i) => {
      near(p.f, trace[i].f);
      near(p.r, trace[i].r);
      near(p.x, trace[i].x);
    });
  });
test("Touchstone MA and DB with unit conversion", () => {
  for (const text of [
    "# MHz S MA R 50\n1 .5 90\n2 .5 0",
    "# MHz S DB R 50\n1 -6.020599913279624 90\n2 -6.020599913279624 0",
  ]) {
    const p = parseTrace(text).points;
    near(p[0].f, 1e6);
    near(gamma(p[0].r, p[0].x).im, 0.5);
  }
});
test("file validation rejects malformed, nonmonotonic and multiport data", () => {
  for (const text of [
    "# Hz S RI R 50\n1 0 0 0 0 0 0 0 0",
    "frequency_hz,r_ohm,x_ohm\n2,50,0\n1,50,0",
    "1,nan,0\n2,50,0",
    "[Version] 2.0",
  ])
    assert.throws(() => parseTrace(text));
});
test("measurement transport allows no firmware or persistent-setting commands", () => {
  for (const cmd of ["RESET", "FLASHW", "LIC3", "SET", "cal", "FQ-1"])
    assert.throws(() => packet(cmd));
  assert.equal(packet("FRX400")[0], 7);
});
test("HID reports honor length, offset and fragmented line data", () => {
  const b = new Uint8Array([99, 4, 79, 75, 13, 10, 88]);
  assert.equal(decodeReport(7, new DataView(b.buffer, 1, 6)), "OK\r\n");
  assert.throws(() =>
    decodeReport(7, new DataView(new Uint8Array([63, 1]).buffer)),
  );
});
test("device identity and license bounds", () => {
  const info = identify("180000001,1.15.2a,LIC3", "NAME\tMatch\n");
  assert.equal(info.max, 690e6);
  for (const s of ["180100001,1.0,LIC2", "123400001,1.0,LIC2"])
    assert.throws(() => identify(s, "NAME\tMatch\n"));
});
test("constant resistance TDR step settles to known reflection and impedance", () => {
  const p = Array.from({ length: 401 }, (_, i) => ({
    f: (i + 1) * 1e6,
    r: 150,
    x: 0,
  }));
  const t = timeDomain(p, { mode: "step", maxDistance: 30 });
  near(t.data.at(-1).value, 0.5, 0.005);
  const z = timeDomain(p, { mode: "impedance", maxDistance: 30 });
  near(z.data.at(-1).value, 150, 1);
});
test("AntScope2 ASD and legacy Zplots CSV interoperability", () => {
  const a = parseTrace(
    JSON.stringify({
      DotsNumber: 2,
      Measurements: [
        { fq: 1, r: 50, x: 0 },
        { fq: 2, r: 75, x: -10 },
      ],
    }),
  );
  near(a.points[0].f, 1e6);
  const b = parseTrace(
    '"Zplots file generated by AntScope"\n"Freq(MHz)","Rs","Xs"\n1,50,0\n2,75,-10',
  );
  assert.deepEqual(a.points, b.points);
});
test("ideal open circuit survives Touchstone, CSV and metrics", () => {
  const p = parseTrace("# Hz S RI R 50\n1000000 1 0\n2000000 1 0").points;
  assert.equal(p[0].r, Infinity);
  assert.equal(metrics(p[0]).swr, Infinity);
  assert.equal(metrics(p[0]).rl, 0);
  assert.equal(parseTrace(toCSV(p)).points[0].r, Infinity);
  assert.equal(parseTrace(toTouchstone(p)).points[0].r, Infinity);
});
