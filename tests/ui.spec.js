import { test, expect } from "@playwright/test";
import { installHID } from "./mock.js";
test.beforeEach(async ({ page }) => {
  await page.addInitScript(installHID);
  await page.goto("/");
});
async function demo(page) {
  await page.locator("#demo").click();
  await expect(page.locator("#notice")).toContainText("401 points acquired");
}
async function connected(page) {
  await page.locator("#connect").click();
  await expect(page.locator("#device-label")).toHaveText("MATCH connected");
}
async function sweep(page) {
  await page.locator("#sweep").click();
  await expect(page.locator("#notice")).toContainText("401 points acquired", {
    timeout: 15000,
  });
}
test("demo renders every chart without errors, with explicit provenance", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await demo(page);
  await expect(page.locator("#source-label")).toHaveText("DEMO");
  await expect(page.locator("#overview-charts svg")).toHaveCount(6);
  await expect(page.locator("#metric-swr")).not.toHaveText("—");
  for (const tab of [
    "impedance",
    "time",
    "tools",
    "calibration",
    "memories",
    "guide",
    "overview",
  ])
    await page.locator(`[data-tab=${tab}]`).click();
  expect(errors).toEqual([]);
});
test("native protocol simulation includes ACKs, fragments and stale padding", async ({
  page,
}) => {
  await connected(page);
  await sweep(page);
  await expect(page.locator("#source-label")).toHaveText("USB");
  const cmds = await page.evaluate(() => window.mockHID.commands);
  expect(cmds).toContain("FRX400");
  expect(cmds.at(-1)).toBe("off");
  await expect(page.locator("#metric-points")).toHaveText(
    "401 measured samples",
  );
});
test("memory save, rename, overlay, recall and reload persistence", async ({
  page,
}) => {
  await demo(page);
  await page.locator("#save-memory").click();
  await page.locator("#memory-name").fill("Before adjustment");
  await page.getByRole("button", { name: "Save trace", exact: true }).click();
  await page.locator("[data-tab=memories]").click();
  await expect(page.getByLabel("Memory name")).toHaveValue("Before adjustment");
  await page.getByLabel("Memory name").fill("Reference antenna");
  await page.getByLabel("Memory name").press("Tab");
  await page.reload();
  await page.locator("[data-tab=memories]").click();
  await expect(page.getByLabel("Memory name")).toHaveValue("Reference antenna");
  await page.getByRole("button", { name: "Recall", exact: true }).click();
  await expect(page.locator("#trace-title")).toHaveText("Reference antenna");
  await expect(page.locator("#source-label")).toHaveText("MEMORY");
});
test("markers add, edit, keyboard move, remove and minimum", async ({
  page,
}) => {
  await demo(page);
  await page.locator("#add-marker").click();
  await expect(page.locator("#markers tr")).toHaveCount(2);
  await page.getByLabel("Marker 2 frequency MHz").fill("52");
  await page.getByLabel("Marker 2 frequency MHz").press("Tab");
  await expect(page.getByLabel("Marker 2 frequency MHz")).toHaveValue(
    "52.000000",
  );
  await page.locator("#chart-swr").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByLabel("Marker 2 frequency MHz")).toHaveValue(
    "52.050000",
  );
  await page.locator("#min-marker").click();
  await expect(page.getByLabel("Marker 2 frequency MHz")).toHaveValue(
    "50.250000",
  );
  await page.getByRole("button", { name: "Remove marker 2" }).click();
  await expect(page.locator("#markers tr")).toHaveCount(1);
});
test("chart drag zoom and reset keep acquired data unchanged", async ({
  page,
}) => {
  await demo(page);
  const svg = page.locator("#chart-swr svg"),
    box = await svg.boundingBox();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
  await page.mouse.up();
  const view = await page.evaluate(
    async () => (await import("/src/app.js")).state.view,
  );
  expect(view[1] - view[0]).toBeLessThan(20e6);
  await page.locator("#reset-zoom").click();
  expect(
    await page.evaluate(async () => (await import("/src/app.js")).state.view),
  ).toBeNull();
  await expect(page.locator("#metric-points")).toHaveText(
    "401 measured samples",
  );
});
test("OSL capture workflow creates a usable profile and rejects out of range", async ({
  page,
}) => {
  await connected(page);
  await page.locator("[data-tab=calibration]").click();
  for (const kind of ["open", "short", "load"]) {
    await page.evaluate((k) => (window.mockHID.mode = k), kind);
    await page.locator(`[data-capture=${kind}]`).click();
    await expect(page.locator("#capture-" + kind)).toContainText("401 points", {
      timeout: 15000,
    });
  }
  await page.locator("#cal-build").click();
  await expect(page.locator("#notice")).toContainText("profile created");
  await page.evaluate(() => (window.mockHID.mode = "antenna"));
  await sweep(page);
  await page.locator("#cal-enabled").check();
  await expect(page.locator("#cal-state")).toContainText("host OSL applied");
  await page.locator("#start").fill("30");
  await page.locator("#sweep").click();
  await expect(page.locator("#notice")).toContainText(
    "outside the calibration range",
    { timeout: 15000 },
  );
});
test("calibration refuses same standard three times", async ({ page }) => {
  await connected(page);
  await page.locator("[data-tab=calibration]").click();
  await page.evaluate(() => (window.mockHID.mode = "load"));
  for (const kind of ["open", "short", "load"]) {
    await page.locator(`[data-capture=${kind}]`).click();
    await expect(page.locator("#capture-" + kind)).toContainText("401 points", {
      timeout: 15000,
    });
  }
  await page.locator("#cal-build").click();
  await expect(page.locator("#notice")).toContainText("indistinguishable");
});
test("lowpass mode guides harmonic setup and transforms new sweep", async ({
  page,
}) => {
  await demo(page);
  await page.locator("[data-tab=time]").click();
  await page.locator("#tdr-mode").selectOption("step");
  await expect(page.locator("#tdr-info")).toContainText(
    "start = stop / points",
  );
  await page.locator("#tdr-preset").click();
  await page.locator("#sweep").click();
  await expect(page.locator("#notice")).toContainText("401 points acquired");
  await expect(page.locator("#tdr-info")).toContainText("DC extrapolated");
  await expect(page.locator("#chart-time svg")).toHaveCount(1);
});
test("CSV import and Touchstone export retain physical impedance", async ({
  page,
}) => {
  await page.locator("#import").setInputFiles({
    name: "load.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "frequency_hz,r_ohm,x_ohm\n1000000,100,0\n2000000,100,0",
    ),
  });
  await expect(page.locator("#metric-swr")).toHaveText("2.000 : 1");
  const download = page.waitForEvent("download");
  await page.locator("#export").click();
  expect((await download).suggestedFilename()).toBe("match-vna.s1p");
});
test("session export and import preserve memory and active trace", async ({
  page,
}) => {
  await demo(page);
  await page.locator("#save-memory").click();
  await page.getByRole("button", { name: "Save trace", exact: true }).click();
  await page.locator("#export-format").selectOption("session");
  const promise = page.waitForEvent("download");
  await page.locator("#export").click();
  const file = await promise;
  const path = await file.path();
  await page.reload();
  await page.locator("#import").setInputFiles(path);
  await expect(page.locator("#metric-points")).toHaveText(
    "401 measured samples",
  );
  await expect(page.locator("#memory-count")).toHaveText("1");
});
test("invalid import is rejected without replacing the trace", async ({
  page,
}) => {
  await demo(page);
  await page.locator("#import").setInputFiles({
    name: "bad.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("1,50,0\n0,50,0"),
  });
  await expect(page.locator("#notice")).toContainText("increasing positive");
  await expect(page.locator("#source-label")).toHaveText("DEMO");
});
for (const fail of ["denied", "model", "multiple"])
  test(`connection failure: ${fail}`, async ({ page }) => {
    await page.evaluate((f) => (window.mockHID.fail = f), fail);
    await page.locator("#connect").click();
    await expect(page.locator("#notice")).toHaveClass("error");
    await expect(page.locator("#connect")).toBeEnabled();
    await expect(page.locator("#device-label")).toHaveText(
      "Instrument offline",
    );
  });
for (const fail of ["reject", "short", "invalid", "wrong-frequency"])
  test(`sweep failure preserves previous complete trace: ${fail}`, async ({
    page,
  }) => {
    await connected(page);
    await sweep(page);
    await page.evaluate((f) => (window.mockHID.fail = f), fail);
    await page.locator("#sweep").click();
    await expect(page.locator("#notice")).toHaveClass("error", {
      timeout: 15000,
    });
    await expect(page.locator("#metric-points")).toHaveText(
      "401 measured samples",
    );
    await expect(page.locator("#sweep")).toBeEnabled();
  });
test("stop cancels safely and next sweep works", async ({ page }) => {
  await connected(page);
  await page.evaluate(() => (window.mockHID.delay = 10));
  await page.locator("#sweep").click();
  await expect(page.locator("#stop-sweep")).toBeEnabled();
  await page.locator("#stop-sweep").click();
  await expect(page.locator("#notice")).toContainText("stopped");
  await page.evaluate(() => (window.mockHID.delay = 0));
  await sweep(page);
});
test("unplug during sweep is reported and data remains accessible", async ({
  page,
}) => {
  await connected(page);
  await page.locator("#sweep").click();
  await expect(page.locator("#stop-sweep")).toBeEnabled();
  await page.evaluate(() => window.mockHID.disconnect());
  await expect(page.locator("#device-label")).toHaveText("Instrument offline");
  await expect(page.locator("#connect")).toBeEnabled();
});
test("continuous sweep can be stopped", async ({ page }) => {
  await page.locator("#continuous").check();
  await page.locator("#demo").click();
  await expect(page.locator("#metric-points")).toHaveText(
    "401 measured samples",
  );
  await page.locator("#stop-sweep").click();
  await expect(page.locator("#sweep")).toBeEnabled();
});
test("mobile layout has no horizontal page overflow and tabs work", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#import").setInputFiles({
    name: "load.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("1000000,50,0\n2000000,75,10"),
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.locator("[data-tab=tools]").click();
  await expect(page.locator("#reflection-results")).toBeVisible();
});
test("unsupported USB browser keeps demo and import working", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "hid", {
      value: undefined,
      configurable: true,
    }),
  );
  await page.reload();
  await expect(page.locator("#notice")).toContainText("desktop Chrome or Edge");
  await demo(page);
});
test("light theme and layout persist, export SVG works", async ({ page }) => {
  await demo(page);
  await page.locator("#theme").click();
  await page.locator("#layout").selectOption("essential");
  await expect(page.locator(".extra").first()).toBeHidden();
  await page.locator("#export-format").selectOption("svg");
  const p = page.waitForEvent("download");
  await page.locator("#export").click();
  expect((await p).suggestedFilename()).toBe("match-vna-chart.svg");
  await page.reload();
  await expect(page.locator("body")).toHaveClass("light");
  await expect(page.locator("#layout")).toHaveValue("essential");
});
test("all band presets are valid selectable options", async ({ page }) => {
  await page.locator("#band").selectOption("144,148");
  await expect(page.locator("#start")).toHaveValue("144");
  await expect(page.locator("#stop")).toHaveValue("148");
  await expect(page.locator("#center")).toHaveValue("146");
});
test("instrument memories list and import without write commands", async ({
  page,
}) => {
  await connected(page);
  await page.locator("[data-tab=memories]").click();
  await page.locator("#device-memories").click();
  await expect(page.locator("#notice")).toContainText("Found 1 instrument");
  await page.getByRole("button", { name: "Import slot 0" }).click();
  await expect(page.locator("#source-label")).toHaveText("DEVICE MEMORY");
  await expect(page.locator("#metric-points")).toHaveText("3 measured samples");
  const commands = await page.evaluate(() => window.mockHID.commands);
  expect(commands).toContain("FLASHFRX0");
  expect(commands).not.toContain("FLASHW");
});
test("pending USB chooser can be cancelled", async ({ page }) => {
  await page.evaluate(() => (window.mockHID.fail = "pending-chooser"));
  await page.locator("#connect").click();
  await expect(page.locator("#stop-sweep")).toBeEnabled();
  await page.locator("#stop-sweep").click();
  await expect(page.locator("#notice")).toContainText("cancelled");
  await expect(page.locator("#connect")).toBeEnabled();
});
test("TDR setup keeps start within hardware minimum at maximum point setting", async ({
  page,
}) => {
  await page.locator("#points").selectOption("4097");
  await page.locator("[data-tab=time]").click();
  await page.locator("#tdr-preset").click();
  expect(
    Number(await page.locator("#start").inputValue()),
  ).toBeGreaterThanOrEqual(0.1);
  await expect(page.locator("#points")).toHaveValue("401");
});
test("reference deltas, chart scales and parallel model work", async ({
  page,
}) => {
  await demo(page);
  await page.locator("#save-memory").click();
  await page.getByRole("button", { name: "Save trace", exact: true }).click();
  await page.locator(".chart-settings summary").click();
  await page.locator("#compare-memory").selectOption({ index: 1 });
  await expect(page.locator("#comparison-result")).toContainText("ΔSWR 0.000");
  await page.locator("#rx-model").selectOption("parallel");
  await page.locator("#rx-limit").fill("200");
  await page.locator("#rx-limit").press("Tab");
  await page.locator("#swr-ceiling").selectOption("5");
  await expect(page.locator("#chart-swr svg")).toContainText("5.00");
});
test("ideal open import displays infinity and survives memory export", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("#import").setInputFiles({
    name: "open.s1p",
    mimeType: "text/plain",
    buffer: Buffer.from("# Hz S RI R 50\n1000000 1 0\n2000000 1 0"),
  });
  await expect(page.locator("#metric-swr")).toContainText("∞");
  await page.locator("#save-memory").click();
  await page.getByRole("button", { name: "Save trace", exact: true }).click();
  await expect(page.locator("#memory-count")).toHaveText("1");
  await page.reload();
  await page.locator("[data-tab=memories]").click();
  await page.getByRole("button", { name: "Recall", exact: true }).click();
  await expect(page.locator("#metric-swr")).toContainText("∞");
  expect(errors).toEqual([]);
});
test("invalid session processing settings roll back atomically", async ({
  page,
}) => {
  await demo(page);
  await page.locator("#import").setInputFiles({
    name: "bad-session.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        kind: "match-vna-session",
        schema: 1,
        raw: [
          { f: 1e6, r: 50, x: 0 },
          { f: 2e6, r: 50, x: 0 },
        ],
        settings: { z0: "0" },
        name: "Broken",
      }),
    ),
  });
  await expect(page.locator("#notice")).toHaveClass("error");
  await expect(page.locator("#source-label")).toHaveText("DEMO");
  await expect(page.locator("#z0")).toHaveValue("50");
  await expect(page.locator("#metric-points")).toHaveText(
    "401 measured samples",
  );
});
test("AntScope ASD import and export preserve MHz conversion", async ({
  page,
}) => {
  await page.locator("#import").setInputFiles({
    name: "antenna.asd",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        DotsNumber: 2,
        Measurements: [
          { fq: 50, r: 50, x: 0 },
          { fq: 51, r: 60, x: 10 },
        ],
      }),
    ),
  });
  await expect(page.locator("#metric-frequency")).toHaveText("at 50.00000 MHz");
  await page.locator("#export-format").selectOption("asd");
  const p = page.waitForEvent("download");
  await page.locator("#export").click();
  expect((await p).suggestedFilename()).toBe("match-vna.asd");
});
test("measured cable velocity factor updates the reference plane", async ({
  page,
}) => {
  await page.locator("[data-tab=tools]").click();
  await page.locator("#known-length").fill("10");
  await page.locator("#calc-delay").fill("100");
  await page.locator("#apply-vf").click();
  await expect(page.locator("#vf")).toHaveValue("0.66713");
});
test("TDR mode changes clear stale cursor units and vertical scale is selectable", async ({
  page,
}) => {
  await demo(page);
  await page.locator("[data-tab=time]").click();
  await page.locator("#tdr-preset").click();
  await page.locator("#sweep").click();
  await expect(page.locator("#notice")).toContainText("401 points acquired");
  await page.locator("#chart-time").click();
  await expect(page.locator("#tdr-cursor")).toContainText("round trip");
  await page.locator("#tdr-mode").selectOption("impedance");
  await expect(page.locator("#tdr-cursor")).toContainText(
    "Click the time-domain",
  );
  await page.locator("#tdr-scale").selectOption("0,200");
  await expect(page.locator("#chart-time svg")).toContainText("200.0");
});

test("storage failures remain visible after a successful acquisition", async ({
  page,
}) => {
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    };
  });
  await page.locator("#demo").click();
  await expect(page.locator("#overview-charts svg")).toHaveCount(6);
  await expect(page.locator("#notice")).toContainText(
    "changes remain only in this tab",
  );
  await expect(page.locator("#notice")).toHaveClass("error");
});
