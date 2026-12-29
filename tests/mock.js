export function installHID() {
  const control = { mode: "antenna", fail: null, delay: 0, commands: [] };
  let center = 50e6,
    span = 20e6,
    generation = 0;
  class Device extends EventTarget {
    constructor() {
      super();
      this.vendorId = 0x0483;
      this.productId = 0xa1de;
      this.productName = "Match";
      this.opened = false;
    }
    async open() {
      this.opened = true;
    }
    async close() {
      this.opened = false;
    }
    reply(text) {
      const bytes = new TextEncoder().encode(text);
      for (let i = 0; i < bytes.length; i += 23) {
        const chunk = bytes.slice(i, i + 23),
          b = new Uint8Array(63).fill(88);
        b[0] = chunk.length;
        b.set(chunk, 1);
        const e = new Event("inputreport");
        e.reportId = 7;
        e.data = new DataView(b.buffer);
        this.dispatchEvent(e);
      }
    }
    async sendReport(id, buf) {
      if (id !== 7) throw Error("Unexpected nonmeasurement report");
      const cmd = new TextDecoder().decode(buf.slice(1, 1 + buf[0])).trim();
      control.commands.push(cmd);
      if (cmd === "VER")
        return this.reply(
          (control.fail === "model" ? "180100001" : "180000001") +
            ",1.15.2a,LIC3\r\n",
        );
      if (cmd === "FULLINFO")
        return this.reply("NAME\tMatch\r\nFW\t1.15\r\nSET\t777\r\n");
      if (cmd.startsWith("FQ")) {
        center = +cmd.slice(2);
        return this.reply("OK\r\n");
      }
      if (cmd.startsWith("SW")) {
        span = +cmd.slice(2);
        return this.reply("OK\r\n");
      }
      if (cmd === "off") {
        generation++;
        return this.reply("OK\r\n");
      }
      if (cmd === "FLASHH")
        return this.reply("0,50000,10000,2:Saved antenna\r\nOK\r\n");
      if (cmd === "FLASHFRX0")
        return this.reply("45,40,-20\r\n50,50,0\r\n55,60,20\r\nOK\r\n");
      if (cmd.startsWith("FRX")) {
        const n = +cmd.slice(3) + 1,
          gen = ++generation;
        if (control.fail === "reject") return this.reply("ERROR\r\n");
        if (control.fail === "timeout") return;
        let i = 0;
        const emit = () => {
          if (gen !== generation) return;
          if (i >= n) {
            this.reply("OK\r\n");
            return;
          }
          const f = center - span / 2 + (span * i) / (n - 1);
          let r = 50,
            x = 2 * Math.PI * f * 0.65e-6 - 1 / (2 * Math.PI * f * 15.42e-12);
          if (control.mode === "open") {
            r = 1e6;
            x = 0;
          }
          if (control.mode === "short") {
            r = 0.01;
            x = 0;
          }
          if (control.mode === "load") {
            r = 50;
            x = 0;
          }
          if (control.fail === "invalid") r = NaN;
          if (control.fail === "wrong-frequency" && i === 2)
            this.reply(`${(f + 1e6) / 1e6},${r},${x}\r\n`);
          else if (!(control.fail === "short" && i === n - 1))
            this.reply(`${f / 1e6},${r},${x}\r\n`);
          i++;
          setTimeout(emit, control.delay);
        };
        emit();
      }
    }
  }
  const device = new Device(),
    hid = new EventTarget();
  hid.getDevices = async () =>
    control.fail === "multiple" ? [device, device] : [];
  hid.requestDevice = async () =>
    control.fail === "pending-chooser"
      ? new Promise(() => {})
      : control.fail === "denied"
        ? []
        : [device];
  Object.defineProperty(navigator, "hid", { configurable: true, value: hid });
  window.mockHID = control;
  control.disconnect = () => {
    const e = new Event("disconnect");
    e.device = device;
    hid.dispatchEvent(e);
  };
}
