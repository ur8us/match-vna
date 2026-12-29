import { validateSweep } from "./rf.js";
export const USB = { vendorId: 0x0483, productId: 0xa1de };
export function packet(command) {
  if (
    !/^(VER|FULLINFO|off|ON|FQ\d+|SW\d+|FRX\d+|FLASHH|FLASHFRX\d+)$/.test(
      command,
    )
  )
    throw Error("Unsupported measurement command.");
  const text = new TextEncoder().encode(command + "\r");
  if (text.length > 62) throw Error("Command too long.");
  const data = new Uint8Array(63);
  data[0] = text.length;
  data.set(text, 1);
  return data;
}
export function decodeReport(reportId, data) {
  if (reportId !== 7) return "";
  if (data.byteLength < 1) throw Error("Empty HID report.");
  const n = data.getUint8(0);
  if (n > 62 || n > data.byteLength - 1)
    throw Error("Malformed HID report length.");
  return new TextDecoder().decode(
    new Uint8Array(data.buffer, data.byteOffset + 1, n),
  );
}
export function identify(ver, info) {
  const m = /^(1800|1810)\d{5},([\w.]+),LIC(\d+)\s*$/.exec(ver.trim());
  if (!m || !/^NAME\s+Match\s*$/im.test(info))
    throw Error("This is not a supported RigExpert MATCH (revision 1 or 3).");
  const licenses = {
    0: ["Base", 70e6],
    1: ["Advanced", 230e6],
    2: ["RFE", 500e6],
    3: ["Pro", 690e6],
  };
  const [license, max] = licenses[m[3]] || ["Unknown", 70e6];
  return {
    model: "MATCH",
    revision: m[1] === "1800" ? "1" : "3",
    version: m[2],
    license,
    max,
    identity: m[0].split(",")[0],
  };
}
export class MatchHID {
  constructor(device, hid = navigator.hid) {
    this.device = device;
    this.hid = hid;
    this.lines = [];
    this.buffer = "";
    this.waiter = null;
    this.closed = false;
    this.lastReport = 0;
    this.busy = false;
    this.onReport = (e) => {
      try {
        this.lastReport = Date.now();
        this.buffer += decodeReport(e.reportId, e.data);
        if (this.buffer.length > 16384) throw Error("Device line is too long.");
        let n;
        while ((n = this.buffer.indexOf("\n")) >= 0) {
          const line = this.buffer.slice(0, n).trim();
          this.buffer = this.buffer.slice(n + 1);
          if (line) {
            this.lines.push(line);
            if (this.lines.length > 20000)
              throw Error("Device sent too much data.");
          }
        }
        this.flush();
      } catch (e) {
        this.fail(e);
      }
    };
    this.onDisconnect = (e) => {
      if (e.device === device) {
        this.closed = true;
        this.fail(Error("MATCH disconnected. Reconnect USB to continue."));
        this.ondisconnect?.();
      }
    };
  }
  async open() {
    if (
      this.device.vendorId !== USB.vendorId ||
      this.device.productId !== USB.productId
    )
      throw Error("Unsupported USB identity.");
    await this.device.open();
    this.device.addEventListener("inputreport", this.onReport);
    this.hid.addEventListener("disconnect", this.onDisconnect);
    return this;
  }
  flush() {
    if (this.waiter && this.lines.length) {
      const w = this.waiter;
      this.waiter = null;
      clearTimeout(w.timer);
      w.resolve(this.lines.shift());
    }
  }
  fail(e) {
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      clearTimeout(w.timer);
      w.reject(e);
    }
    this.fault = e;
  }
  async send(cmd) {
    if (this.closed) throw Error("USB connection is closed.");
    await this.device.sendReport(7, packet(cmd));
  }
  line(timeout = 5000) {
    if (this.closed) return Promise.reject(Error("USB connection is closed."));
    if (this.fault) return Promise.reject(this.fault);
    if (this.lines.length) return Promise.resolve(this.lines.shift());
    if (this.waiter) return Promise.reject(Error("Concurrent USB reader."));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(
          Error(
            "MATCH response timed out. Check USB and close other analyzer programs.",
          ),
        );
      }, timeout);
      this.waiter = { resolve, reject, timer };
    });
  }
  async quiet(ms = 150) {
    const end = Date.now() + 1500;
    do {
      await new Promise((r) => setTimeout(r, ms));
    } while (Date.now() - this.lastReport < ms && Date.now() < end);
    this.lines = [];
    this.buffer = "";
  }
  async ack(cmd) {
    await this.send(cmd);
    const s = await this.line();
    if (s !== "OK")
      throw Error("MATCH rejected " + cmd.replace(/\d+/g, "") + ".");
  }
  async identify() {
    await this.quiet();
    await this.send("VER");
    const ver = await this.line();
    await this.quiet();
    await this.send("FULLINFO");
    let info = "";
    for (let i = 0; i < 30; i++) {
      const s = await this.line();
      info += s + "\n";
      if (s.startsWith("SET") || s === "OK") break;
    }
    await this.quiet();
    this.info = identify(ver, info);
    return this.info;
  }
  async sweep(config, { signal, onProgress = () => {} } = {}) {
    validateSweep(config, this.info?.max || 70e6);
    if (this.busy) throw Error("A sweep is already running.");
    this.busy = true;
    const abort = () =>
      this.fail(new DOMException("Sweep stopped.", "AbortError"));
    signal?.addEventListener("abort", abort, { once: true });
    const out = [];
    try {
      if (signal?.aborted)
        throw new DOMException("Sweep stopped.", "AbortError");
      this.fault = null;
      await this.quiet();
      await this.ack("FQ" + Math.round((config.start + config.stop) / 2));
      await this.ack("SW" + Math.round(config.stop - config.start));
      await this.send("FRX" + (config.points - 1));
      while (true) {
        const s = await this.line(15000);
        if (s === "OK") {
          if (out.length !== config.points)
            throw Error(
              `Incomplete sweep: ${out.length}/${config.points} points.`,
            );
          break;
        }
        if (s === "ERROR")
          throw Error(
            "MATCH rejected the sweep. Check the licensed frequency range.",
          );
        const a = s.split(",").map(Number);
        if (a.length !== 3 || !a.every(Number.isFinite))
          throw Error("Invalid measurement returned by MATCH.");
        const p = { f: a[0] * 1e6, r: a[1], x: a[2] },
          expected =
            config.start +
            (out.length * (config.stop - config.start)) / (config.points - 1);
        if (
          out.length >= config.points ||
          Math.abs(p.f - expected) >
            Math.max(3, (config.stop - config.start) * 1e-6)
        )
          throw Error("Unexpected measurement frequency or point count.");
        out.push(p);
        onProgress(out.length / config.points, p);
      }
      return out;
    } finally {
      signal?.removeEventListener("abort", abort);
      if (!this.closed) {
        await this.send("off").catch(() => {});
        await this.quiet(200);
      }
      this.fault = null;
      this.busy = false;
    }
  }
  async memories() {
    if (this.busy) throw Error("An acquisition is running.");
    this.busy = true;
    try {
      await this.quiet();
      await this.send("FLASHH");
      const slots = [];
      while (true) {
        const line = await this.line();
        if (line === "OK") return slots;
        if (line === "ERROR")
          throw Error("Instrument memory listing is unavailable.");
        const m = /^(\d+),\s*([\d.]+),\s*([\d.]+),\s*(\d+):(.*)$/.exec(line);
        if (!m || slots.length >= 1000)
          throw Error("Unrecognized instrument memory directory.");
        slots.push({
          slot: Number(m[1]),
          center: Number(m[2]) * 1000,
          span: Number(m[3]) * 1000,
          intervals: Number(m[4]),
          name: m[5].trim(),
        });
      }
    } finally {
      this.busy = false;
      await this.quiet();
    }
  }
  async readMemory(slot, { signal, onProgress = () => {} } = {}) {
    if (this.busy || !Number.isInteger(slot) || slot < 0 || slot > 999)
      throw Error("Invalid memory request.");
    this.busy = true;
    const abort = () =>
      this.fail(new DOMException("Memory read stopped.", "AbortError"));
    signal?.addEventListener("abort", abort, { once: true });
    try {
      this.fault = null;
      if (signal?.aborted)
        throw new DOMException("Memory read stopped.", "AbortError");
      await this.quiet();
      await this.send("FLASHFRX" + slot);
      const points = [];
      while (true) {
        const line = await this.line(15000);
        if (line === "OK") {
          if (points.length < 2) throw Error("Instrument memory is empty.");
          return points;
        }
        const a = line.split(",").map(Number);
        if (
          a.length !== 3 ||
          !a.every(Number.isFinite) ||
          a[0] <= 0 ||
          points.length >= 16385 ||
          (points.length && a[0] * 1e6 <= points.at(-1).f)
        )
          throw Error("Invalid instrument memory data.");
        points.push({ f: a[0] * 1e6, r: a[1], x: a[2] });
        onProgress(points.length);
      }
    } finally {
      signal?.removeEventListener("abort", abort);
      if (!this.closed) {
        await this.send("off").catch(() => {});
        await this.quiet(200);
      }
      this.fault = null;
      this.busy = false;
    }
  }
  async close() {
    this.fail(Error("Connection closed."));
    if (!this.closed) await this.send("off").catch(() => {});
    this.closed = true;
    this.device.removeEventListener("inputreport", this.onReport);
    this.hid.removeEventListener("disconnect", this.onDisconnect);
    if (this.device.opened) await this.device.close().catch(() => {});
  }
}
export async function connect({ signal } = {}) {
  if (!navigator.hid)
    throw Error(
      "USB measurement requires desktop Chrome or Edge over HTTPS or localhost. Imported traces and demo work in other browsers.",
    );
  let devices = (await navigator.hid.getDevices()).filter(
    (d) => d.vendorId === USB.vendorId && d.productId === USB.productId,
  );
  if (!devices.length) {
    const request = navigator.hid.requestDevice({ filters: [USB] });
    devices = await new Promise((resolve, reject) => {
      const abort = () =>
        reject(new DOMException("Connection cancelled.", "AbortError"));
      if (signal?.aborted) return abort();
      signal?.addEventListener("abort", abort, { once: true });
      request
        .then(resolve, reject)
        .finally(() => signal?.removeEventListener("abort", abort));
    });
  }
  if (signal?.aborted)
    throw new DOMException("Connection cancelled.", "AbortError");
  if (devices.length !== 1)
    throw Error(
      devices.length ? "Connect only one MATCH." : "No MATCH selected.",
    );
  const link = await new MatchHID(devices[0]).open();
  try {
    await link.identify();
    if (signal?.aborted)
      throw new DOMException("Connection cancelled.", "AbortError");
    return link;
  } catch (e) {
    await link.close();
    throw e;
  }
}
