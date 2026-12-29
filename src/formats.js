import { gamma, impedance, polar, validatePoints } from "./rf.js";
export const encodeJSON = (value, _replacer = null, space) =>
  JSON.stringify(value, (key, v) => (v === Infinity ? "Infinity" : v), space);
export const decodeJSON = (text) =>
  JSON.parse(text, (key, v) =>
    key === "r" && v === "Infinity" ? Infinity : v,
  );
export function toCSV(trace, z0 = 50) {
  return (
    "# MATCH VNA; frequency Hz; impedance ohms; Z0 " +
    z0 +
    "\nfrequency_hz,r_ohm,x_ohm\n" +
    trace.map((p) => `${p.f},${p.r},${p.x}`).join("\n") +
    "\n"
  );
}
export function toTouchstone(trace, z0 = 50) {
  return (
    "! MATCH VNA one-port reflection\n# Hz S RI R " +
    z0 +
    "\n" +
    trace
      .map((p) => {
        const g = gamma(p.r, p.x, z0);
        return `${p.f} ${g.re} ${g.im}`;
      })
      .join("\n") +
    "\n"
  );
}
export function parseTrace(text, name = "Imported") {
  if (text.length > 8e6) throw Error("File is too large (8 MB maximum).");
  if (text.trim().startsWith("{")) {
    const obj = decodeJSON(text);
    const points = obj.Measurements
      ? obj.Measurements.map((p) => ({ f: p.fq * 1e6, r: p.r, x: p.x }))
      : obj.points || obj.raw;
    validatePoints(points);
    return { name: obj.name || name, points };
  }
  const touch =
    /\.s1p$/i.test(name) ||
    /#\s*(HZ|KHZ|MHZ|GHZ)\s+[SYZ]\s+(RI|MA|DB)/i.test(text);
  let unit = 1e9,
    format = "MA",
    z0 = 50,
    csvUnit = 1;
  const points = [];
  for (let line of text.split(/\r?\n/)) {
    line = line.split("!")[0].trim();
    if (!line) continue;
    if (/^"?Zplots file/i.test(line)) continue;
    if (/^"?Freq\(MHz\)/i.test(line)) {
      csvUnit = 1e6;
      continue;
    }
    if (line.startsWith("["))
      throw Error("Use Touchstone 1.x single-port .s1p format.");
    if (line.startsWith("#")) {
      if (touch) {
        const a = line.slice(1).trim().toUpperCase().split(/\s+/);
        unit = { HZ: 1, KHZ: 1e3, MHZ: 1e6, GHZ: 1e9 }[a[0]];
        format = a[2];
        z0 = Number(a[a.indexOf("R") + 1] || 50);
        if (
          !unit ||
          a[1] !== "S" ||
          !["RI", "MA", "DB"].includes(format) ||
          !(z0 > 0)
        )
          throw Error("Unsupported Touchstone options.");
      }
      continue;
    }
    if (/^(frequency|freq|f)[,_\s]/i.test(line)) continue;
    const a = line.split(/[\s,;]+/).map(Number);
    if (
      a.length !== 3 ||
      (!a.every(Number.isFinite) &&
        !(!touch && Number.isFinite(a[0]) && a[1] === Infinity && a[2] === 0))
    )
      throw Error(
        "Expected three numeric columns: frequency, R, X (CSV) or S11 (.s1p).",
      );
    if (touch) {
      const g =
        format === "RI"
          ? { re: a[1], im: a[2] }
          : polar(
              format === "DB" ? 10 ** (a[1] / 20) : a[1],
              (a[2] * Math.PI) / 180,
            );
      points.push({ f: a[0] * unit, ...impedance(g, z0) });
    } else points.push({ f: a[0] * csvUnit, r: a[1], x: a[2] });
  }
  validatePoints(points);
  return { name, points };
}
