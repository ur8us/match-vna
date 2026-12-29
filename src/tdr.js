import { C, gamma, abs } from "./rf.js";
export function fft(re, im, inverse = false) {
  const n = re.length;
  if (n < 2 || n & (n - 1)) throw Error("FFT size must be a power of two.");
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = ((inverse ? 2 : -2) * Math.PI) / len;
    for (let i = 0; i < n; i += len)
      for (let j = 0; j < len / 2; j++) {
        const co = Math.cos(a * j),
          si = Math.sin(a * j),
          u = i + j,
          v = u + len / 2,
          tr = re[v] * co - im[v] * si,
          ti = re[v] * si + im[v] * co;
        re[v] = re[u] - tr;
        im[v] = im[u] - ti;
        re[u] += tr;
        im[u] += ti;
      }
  }
  if (inverse)
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
}
export function timeDomain(
  points,
  {
    vf = 0.66,
    z0 = 50,
    mode = "bandpass",
    window = "hann",
    maxDistance = 100,
  } = {},
) {
  if (points.length < 3) throw Error("Acquire a sweep first.");
  if (!(vf > 0 && vf <= 1 && maxDistance > 0))
    throw Error("Use velocity factor > 0 and ≤ 1 and a positive distance.");
  const df = (points.at(-1).f - points[0].f) / (points.length - 1);
  if (
    points.some(
      (p, i) => Math.abs(p.f - points[0].f - i * df) > Math.max(3, df * 1e-5),
    )
  )
    throw Error("Time domain requires a uniformly spaced frequency sweep.");
  const low = mode !== "bandpass";
  if (low && Math.abs(points[0].f - df) > Math.max(3, df * 1e-5))
    throw Error(
      "Low-pass TDR needs start = stop / points. Use “Set TDR sweep”, then acquire again.",
    );
  let n = 1;
  while (n < (low ? 2 * (points.length + 1) : points.length) * 4) n *= 2;
  const re = new Float64Array(n),
    im = new Float64Array(n);
  let weight = 0;
  const gs = points.map((p) => gamma(p.r, p.x, z0));
  points.forEach((p, i) => {
    const w =
      window === "rectangular"
        ? 1
        : low
          ? 0.5 * (1 + Math.cos((Math.PI * (i + 1)) / (points.length + 1)))
          : 0.5 * (1 - Math.cos((2 * Math.PI * i) / (points.length - 1)));
    const k = low ? i + 1 : i;
    re[k] = gs[i].re * w;
    im[k] = gs[i].im * w;
    weight += w;
    if (low) {
      re[n - k] = re[k];
      im[n - k] = -im[k];
    }
  });
  if (low) {
    re[0] = 1.5 * gs[0].re - 0.6 * gs[1].re + 0.1 * gs[2].re;
    weight = 1 + 2 * weight;
  }
  fft(re, im, true);
  const dt = 1 / (n * df),
    range = (C * vf) / (2 * df);
  const out = [];
  let step = 0;
  if (low) for (let i = n / 2 + 1; i < n; i++) step += re[i];
  for (let i = 0; i < n / 2; i++) {
    const distance = (i * dt * C * vf) / 2;
    if (distance > Math.min(maxDistance, range / 2)) break;
    step += re[i];
    out.push({
      f: distance,
      distance,
      time: i * dt * 1e9,
      value:
        mode === "step"
          ? step
          : mode === "impedance"
            ? (z0 * (1 + step)) / (1 - step)
            : low
              ? (re[i] * n) / weight
              : (Math.hypot(re[i], im[i]) * n) / weight,
    });
  }
  return {
    data: out,
    resolution: (C * vf) / (2 * (points.at(-1).f - points[0].f)),
    range: range / 2,
    dcEstimated: low,
    mode,
    window,
  };
}
