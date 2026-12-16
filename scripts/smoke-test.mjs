/**
 * Browser smoke test: serves the production build, opens it in headless
 * Chromium and walks through the main flow like a person would:
 *   add a box → drill a hole with a cylinder (Remove) → check model → export STL.
 * Fails on any console error. Run after `npm run build`.
 *
 * In GitHub Actions, problems are reported as annotations. With
 * SMOKE_SCREENSHOTS=1 it also attaches small screenshots (as base64 notices)
 * so they can be reviewed without downloading artifacts.
 */
import { execFileSync, spawn } from "node:child_process";
import { createServer as createHttpsServer } from "node:https";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { preview } from "vite";

const inCI = process.env.GITHUB_ACTIONS === "true";
const wantShots = process.env.SMOKE_SCREENSHOTS === "1";
// GitHub keeps only 50 annotations per job (about 12 screenshots), so SMOKE_SHOW can name just the ones wanted.
const showOnly = (process.env.SMOKE_SHOW ?? "").split(",").map((x) => x.trim()).filter(Boolean);
const shotDir = "smoke-screenshots";
mkdirSync(shotDir, { recursive: true });

const annotate = (level, title, message) => {
  if (inCI) console.log(`::${level} title=${title}::${String(message).replace(/%/g, "%25").replace(/\r?\n/g, "%0A")}`);
  else console.log(`[${level}] ${title}: ${message}`);
};

let autoDims = 0;
let holeCallout = "";
let step = "starting";
const server = await preview({ preview: { port: 4173, strictPort: true }, logLevel: "warn" });
// The site's base path (e.g. "/JuraCAD/"), the same one vite.config.ts builds and previews with.
const basePath = server.config.base;
const browser = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1180, height: 760 }, acceptDownloads: true });
// Use the download / file-picker way of saving and opening (the Save-as windows can't be driven headless).
await page.addInitScript(() => {
  for (const k of ["showSaveFilePicker", "showOpenFilePicker"]) Object.defineProperty(window, k, { value: undefined, configurable: true });
});
const consoleErrors = [];
page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
page.on("pageerror", (e) => consoleErrors.push(e.message));

/** Click a toolbar tool by name — straight away, or from the ▾ list of its family when another of them is showing. */
async function tool(name) {
  const direct = page.getByRole("button", { name, exact: true });
  if (await direct.count()) return direct.first().click();
  await page.locator(`.tool-split-arrow[data-items*="|${name}|"]`).first().click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

/**
 * The open colour chooser is wholly inside the window, and every colour, finish and the Other… box is
 * wholly inside it and not covered (so none is cut off or hidden by a panel). Throws otherwise.
 */
async function popoverFits(pg, where) {
  const problem = await pg.evaluate(() => {
    const pop = document.querySelector(".colour-popover");
    if (!pop) return "the colour chooser didn't open";
    const W = window.innerWidth;
    const H = window.innerHeight;
    const b = pop.getBoundingClientRect();
    const r = (x) => Math.round(x);
    if (b.left < 0 || b.top < 0 || b.right > W + 0.5 || b.bottom > H + 0.5) return `the colour chooser (${r(b.left)}, ${r(b.top)} to ${r(b.right)}, ${r(b.bottom)}) goes outside the window`;
    const items = [...pop.querySelectorAll(".colour-choice, .finish-choice, .colour-custom input")];
    const colours = pop.querySelectorAll(".colour-choice").length;
    const finishes = pop.querySelectorAll(".finish-choice").length;
    if (colours < 10 || finishes < 8) return `only ${colours} colours and ${finishes} finishes are in the chooser`;
    for (const el of items) {
      const e = el.getBoundingClientRect();
      const name = el.getAttribute("aria-label") || el.textContent?.trim() || "Other…";
      if (e.width < 12 || e.height < 12) return `${name} is only ${r(e.width)} × ${r(e.height)} px`;
      if (e.left < b.left - 0.5 || e.right > b.right + 0.5 || e.top < b.top - 0.5 || e.bottom > b.bottom + 0.5) return `${name} is cut off (outside the chooser's visible area)`;
      const hit = document.elementFromPoint((e.left + e.right) / 2, (e.top + e.bottom) / 2);
      if (!hit || !(hit === el || el.contains(hit) || hit.contains(el))) return `${name} is covered by ${hit?.className || hit?.tagName}`;
    }
    return null;
  });
  if (problem) throw new Error(`colour chooser at ${where}: ${problem}`);
}

let shotNumber = 0;
/** A PNG's pixels as RGBA bytes (8-bit RGBA only — what browsers save), undoing each row's filter. */
async function pngPixels(png) {
  const { inflateSync } = await import("node:zlib");
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const chunks = [];
  for (let at = 8; at < png.length; ) {
    const len = png.readUInt32BE(at);
    const type = png.subarray(at + 4, at + 8).toString("latin1");
    if (type === "IDAT") chunks.push(png.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * 4;
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const left = i >= 4 ? out[y * stride + i - 4] : 0;
      const up = y > 0 ? out[(y - 1) * stride + i] : 0;
      const upLeft = y > 0 && i >= 4 ? out[(y - 1) * stride + i - 4] : 0;
      let v = row[i];
      if (filter === 1) v += left;
      else if (filter === 2) v += up;
      else if (filter === 3) v += (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
        v += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      out[y * stride + i] = v & 255;
    }
  }
  return out;
}

/** A screenshot; `clip` takes just part of the page, `width` is the small copy's (560 unless given), `pg` another tab. */
async function shot(name, { pg = page, clip, width = 560 } = {}) {
  shotNumber++;
  const base = `${shotDir}/${shotNumber}-${name}`;
  const buffer = await pg.screenshot({ type: "jpeg", quality: 70, ...(clip ? { clip } : {}) });
  writeFileSync(`${base}.jpg`, buffer);
  if (wantShots && (showOnly.length === 0 || showOnly.includes(name) || name === "failure")) {
    // A small copy, sent back as annotations by the next CI steps.
    const small = await pg.evaluate(async ({ b64, w }) => {
      const img = new Image();
      img.src = `data:image/jpeg;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = Math.min(w, img.width);
      c.height = Math.round((img.height / img.width) * c.width);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", 0.5).split(",")[1];
    }, { b64: buffer.toString("base64"), w: width });
    writeFileSync(`${base}.b64`, small);
  }
}

/**
 * Live with Claude looks for Claude chats on its ports; the browser logs each one nothing answers on (even a try
 * still on its way when the test disconnects). Expected, not a fault: only refused connections to those ports.
 */
const liveProbeRefused = (e) => /^WebSocket connection to 'ws:\/\/127\.0\.0\.1:476(1[5-9]|2[0-4])\/juracad-live' failed: .*net::ERR_CONNECTION_REFUSED/.test(e);

const statusText = () => page.locator(".status-strip").innerText();

try {
  step = "loading the app";
  await page.goto(`http://localhost:4173${basePath}?smoke`);
  await page.waitForSelector(".topbar", { timeout: 30_000 });

  step = "waiting for the geometry engine";
  await page.waitForSelector(".engine-status", { state: "detached", timeout: 120_000 });

  step = "adding a box";
  await tool("Box");
  await page.locator("#param-width").fill("40");
  await page.getByRole("button", { name: "Accept" }).click();
  await page.waitForFunction(() => document.querySelector(".part-list")?.textContent?.includes("Part 1"), null, {
    timeout: 30_000,
  });

  step = "the geometry engine stopping part-way, then restarted";
  {
    // A worker error (as running out of memory gives) after the engine started: the design is kept, a Restart button
    // starts a fresh engine and everything is rebuilt.
    const kernelWorker = page.workers().find((w) => w.url().includes("kernel.worker"));
    if (!kernelWorker) throw new Error("couldn't find the geometry engine's worker");
    await kernelWorker.evaluate(() => {
      setTimeout(() => {
        throw new Error("pretend the engine ran out of memory");
      });
    });
    await page.waitForSelector(".engine-status >> text=Your design is safe", { timeout: 10_000 });
    await page.getByRole("button", { name: "Restart the geometry engine" }).click();
    await page.waitForSelector(".engine-status", { state: "detached", timeout: 120_000 });
    await page.waitForFunction(() => document.querySelector(".part-list")?.textContent?.includes("Part 1") && !document.querySelector(".feature-row.failed"), null, { timeout: 30_000 });
  }

  step = "the Part Studio's toolbar fits a 1280 px window";
  let toolbarReport;
  {
    await page.setViewportSize({ width: 1280, height: 760 });
    const bar = page.locator('.toolbar[aria-label="Tools"]');
    await page.waitForFunction(() => {
      const b = document.querySelector('.toolbar[aria-label="Tools"]');
      return b && b.clientWidth > 1200;
    });
    const sizes = await bar.evaluate((b) => [b.scrollWidth, b.clientWidth]);
    if (sizes[0] > sizes[1]) throw new Error(`the Part Studio toolbar needs ${sizes[0]} px but a 1280 px window gives it ${sizes[1]}`);
    // The room left: the tools' own widths (the gap before the right-hand ones stretches to fill whatever is over).
    const spare = await bar.evaluate((b) => {
      const gap = b.querySelector(".toolbar-spacer");
      return Math.round(gap ? gap.getBoundingClientRect().width : b.clientWidth - b.scrollWidth);
    });
    // The ‹ › arrows follow the window's size a moment later (it was 1180 px, too narrow, a moment ago).
    await page.getByLabel("Scroll tools right").waitFor({ state: "detached", timeout: 5_000 }).catch(() => {
      throw new Error(`the toolbar still shows a scroll arrow at 1280 px (${spare} px to spare)`);
    });
    await shot("toolbar1280", { clip: { x: 0, y: 0, width: 1280, height: 130 }, width: 1280 });
    // A group's ▾ list: planes and connectors, then (after a line) the curves.
    await page.locator('.tool-split-arrow[data-items*="|Helix|"]').click();
    await page.waitForSelector('[role="menu"] >> text=Mate connector');
    const menuBreaks = await page.locator('[role="menu"] .menu-break').count();
    if (menuBreaks !== 1) throw new Error(`the planes and curves list has ${menuBreaks} section lines, not 1`);
    await shot("toolbarmenu", { clip: { x: 0, y: 0, width: 1280, height: 520 }, width: 960 });
    await page.keyboard.press("Escape");
    await page.waitForSelector('[role="menu"]', { state: "detached" });
    await page.setViewportSize({ width: 1180, height: 760 });
    toolbarReport = `The Part Studio toolbar fits 1280 px with ${spare} px to spare`;
    // Its own notice: the long summary at the end is cut short in GitHub's annotations.
    annotate(spare < 40 ? "warning" : "notice", "Toolbar room", `${toolbarReport} (${sizes[1]} px wide)`);
  }

  step = "every top-bar button is on screen at laptop and tablet widths";
  for (const width of [1024, 1100, 1180, 1280, 1366]) {
    await page.setViewportSize({ width, height: 760 });
    await page.waitForTimeout(100);
    const cut = await page.evaluate(() => {
      const bar = document.querySelector(".topbar").getBoundingClientRect();
      return [...document.querySelectorAll(".topbar button")]
        .filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && (r.right > bar.right + 0.5 || r.left < bar.left - 0.5);
        })
        .map((b) => b.getAttribute("aria-label") || b.textContent.trim());
    });
    if (cut.length) throw new Error(`at ${width} px the top bar cuts off: ${cut.join(", ")}`);
  }
  await page.setViewportSize({ width: 1180, height: 760 });

  step = "drilling a hole with a cylinder";
  await page.locator('.tool-split-arrow[data-items*="|Cylinder|"]').click();
  await page.waitForSelector('[role="menu"] >> text=Coil');
  await shot("toolmenu");
  await page.keyboard.press("Escape");
  await page.waitForSelector('[role="menu"]', { state: "detached" });
  await tool("Cylinder");
  await page.getByRole("radio", { name: "Remove" }).click();
  await page.locator("#param-diameter").fill("10");
  await page.locator("#param-height").fill("20");
  await page.locator("#param-x").fill("40 / 2");
  await page.locator("#param-y").fill("15");
  await page.getByRole("button", { name: "Accept" }).click();
  await page.waitForTimeout(1500);
  const failed = await page.locator(".feature-row.failed").count();
  if (failed > 0) throw new Error(`${failed} feature(s) failed to build`);
  const features = await page.locator(".feature-row:not(.datum)").count();
  if (features !== 2) throw new Error(`expected 2 features in the list, found ${features}`);

  step = "orbiting right over the top";
  {
    const vp = await page.locator(".viewport").boundingBox();
    const cx = vp.x + vp.width * 0.5;
    const cy = vp.y + vp.height * 0.5;
    await page.mouse.move(cx, cy - vp.height * 0.2);
    await page.mouse.down({ button: "right" });
    for (let i = 1; i <= 10; i++) await page.mouse.move(cx, cy - vp.height * 0.2 + vp.height * 0.04 * i);
    await page.mouse.up({ button: "right" });
    const up = await page.evaluate(() => window.juracadViewport.current.cameraUp());
    // From the starting (isometric) view, 0.4 of the view's height turns ~130°: past straight down onto the top.
    if (!(up[2] < 0)) throw new Error(`orbiting stopped at the top (screen up is ${up.map((n) => n.toFixed(2)).join(", ")})`);
    await page.evaluate(() => window.juracadViewport.current.setView("iso", false));
  }

  step = "the 3D view rests when nothing changes, and still updates";
  {
    // Drawn on demand: with nothing happening no frames are drawn; an orbit drag and a hover draw it again.
    const vp = await page.locator(".viewport").boundingBox();
    const frames = () => page.evaluate(() => window.juracadViewport.current.framesDrawn);
    const canvasShot = () => page.screenshot({ clip: { x: vp.x, y: vp.y, width: vp.width, height: vp.height } });
    const waitIdle = async (what) => {
      // (A rebuild or a status message may still be settling: wait for a quiet second, up to 15 s.)
      const until = Date.now() + 15_000;
      for (;;) {
        const a = await frames();
        await page.waitForTimeout(1000);
        const b = await frames();
        if (b === a) return;
        if (Date.now() > until) throw new Error(`the 3D view kept redrawing with nothing happening (${what}): ${b - a} frames in a second`);
      }
    };
    await page.mouse.move(vp.x + 30, vp.y + vp.height - 30);
    await waitIdle("at rest");
    const before = await frames();
    const still = await canvasShot();
    const cx = vp.x + vp.width * 0.5;
    const cy = vp.y + vp.height * 0.5;
    await page.mouse.move(cx - 60, cy + vp.height * 0.3);
    await page.mouse.down({ button: "right" });
    for (let i = 1; i <= 6; i++) await page.mouse.move(cx - 60 + 10 * i, cy + vp.height * 0.3);
    await page.mouse.up({ button: "right" });
    await page.waitForTimeout(300);
    if (!((await frames()) > before)) throw new Error("orbiting didn't redraw the 3D view");
    if ((await canvasShot()).equals(still)) throw new Error("the 3D view looks the same after orbiting it");
    await page.evaluate(() => window.juracadViewport.current.setView("iso", false));
    await page.mouse.move(vp.x + 30, vp.y + vp.height - 30);
    await waitIdle("after orbiting");
    const unhovered = await canvasShot();
    const hoverFrames = await frames();
    await page.mouse.move(vp.x + vp.width * 0.5, vp.y + vp.height * 0.55);
    await page.waitForTimeout(400);
    if (!((await frames()) > hoverFrames)) throw new Error("hovering a face didn't redraw the 3D view");
    if ((await canvasShot()).equals(unhovered)) throw new Error("hovering a face didn't light it up on screen");
    await waitIdle("hovering a face");
    console.log(`  idle view: no frames drawn at rest; ${(await frames()) - before} frames for an orbit and a hover`);
  }

  step = "hovering and selecting a face";
  const box = await page.locator(".viewport").boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.55);
  await page.waitForTimeout(300);
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.55);
  await page.waitForTimeout(300);
  const selected = await statusText();
  await page.waitForSelector(".measure-panel td", { timeout: 10_000 });
  const measured = (await page.locator(".measure-panel tr").first().innerText()).replace(/\s+/g, " ");
  await shot("drilled-block");

  step = "hovering and picking a corner";
  let cornerReport;
  {
    // The block's front top right corner (40, 0, 20): a dot under the pointer, and a click picks it; Measure shows where it is.
    const partId = await page.evaluate(() => window.juracadStore.getState().parts[0].id);
    const at = await page.evaluate((id) => window.juracadViewport.current.cornerOnScreen(id, [40, 0, 20]), partId);
    if (!at) throw new Error("the block's corner isn't on screen");
    // A couple of pixels off: corners are picked when the pointer is near them.
    await page.mouse.move(box.x + at.x + 2, box.y + at.y - 1);
    await page.waitForTimeout(300);
    const kind = await page.evaluate(([x, y]) => window.juracadViewport.current.pickKindAt(x, y), [at.x + 2, at.y - 1]);
    if (kind !== "vertex") throw new Error(`hovering near the block's corner should pick the corner, not ${kind}`);
    await page.mouse.click(box.x + at.x + 2, box.y + at.y - 1);
    await page.waitForFunction(() => document.querySelector(".measure-panel")?.textContent?.includes("Corner"), null, { timeout: 10_000 }).catch(async () => {
      const panel = await page.locator(".measure-panel").innerText().catch(() => "(no measure panel)");
      throw new Error(`Measure didn't show the corner picked: ${panel.replace(/\n/g, " | ")}`);
    });
    cornerReport = (await page.locator(".measure-panel tr").first().innerText()).replace(/\s+/g, " ");
    if (!/40(\.0+)? mm \/ 0(\.0+)? mm \/ 20(\.0+)? mm/.test(cornerReport)) throw new Error(`the corner should be at 40 / 0 / 20: ${cornerReport}`);
    if (!(await statusText()).includes("Corner")) throw new Error(`the status line should say a corner is selected: ${await statusText()}`);
    await shot("corner");
    // The face again, as before.
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.55);
    await page.waitForTimeout(300);
  }

  step = "mass properties of the drilled block";
  let massReport;
  {
    // 40 × 30 × 20 less a Ø10 hole right through: 22,429 mm³, in PLA 27.8 g, its centre of mass in the middle.
    await page.getByRole("button", { name: "Mass", exact: true }).click();
    await page.waitForFunction(() => document.querySelector(".mass-panel")?.textContent?.includes("Centre of mass"), null, { timeout: 15_000 }).catch(async () => {
      const panel = await page.locator(".mass-panel").innerText().catch(() => "(no mass properties panel)");
      throw new Error(`Mass properties showed nothing: ${panel.replace(/\n/g, " | ")}`);
    });
    const text = (await page.locator(".mass-panel").innerText()).replace(/\s+/g, " ");
    if (!text.includes("27.8 g")) throw new Error(`the drilled block should weigh 27.8 g in PLA: ${text}`);
    if (!/Centre of mass 20(\.0+)? mm, 15(\.0+)? mm, 10(\.0+)? mm/.test(text)) throw new Error(`the drilled block's centre of mass should be (20, 15, 10): ${text}`);
    massReport = text.slice(0, 160);
    await shot("mass");
    // Made small it's a chip saying the weight; clicked, it opens again.
    await page.getByRole("button", { name: "Make mass properties small" }).click();
    const chip = (await page.locator(".readout-chip").innerText({ timeout: 5_000 })).trim();
    if (!chip.includes("27.8 g")) throw new Error(`the small mass chip should say the weight: ${chip}`);
    await page.locator(".readout-chip").click();
    await page.waitForSelector(".mass-panel", { timeout: 5_000 });
    await page.getByRole("button", { name: "Close mass properties" }).click();
    await page.waitForSelector(".mass-panel", { state: "detached" });
  }

  step = "searching the feature list";
  {
    const search = page.getByLabel("Search features");
    await search.fill("cylinder");
    await page.waitForFunction(() => document.querySelectorAll(".feature-row:not(.datum)").length === 1);
    await search.press("Escape");
    await page.waitForFunction(() => document.querySelectorAll(".feature-row:not(.datum)").length === 2);
    if ((await search.inputValue()) !== "") throw new Error("Esc didn't clear the feature search");
  }

  step = "double-clicking a face opens the feature that made it";
  {
    // The block's top face: the hole only trimmed it, so it's still the Box's.
    const top = await page.evaluate(() => {
      const part = window.juracadStore.getState().parts[0];
      const i = part.faceRefs.findIndex((f) => f.kind === "face" && f.surface === "PLANE" && f.normal[2] > 0.99);
      return { i, at: window.juracadViewport.current.screenPointOnFace(part.id, i) };
    });
    if (top.i < 0 || !top.at) throw new Error("couldn't find the block's top face on screen");
    await page.mouse.dblclick(box.x + top.at.x, box.y + top.at.y);
    await page.waitForFunction(() => window.juracadStore.getState().editing?.draft.type === "box", null, { timeout: 10_000 }).catch(async () => {
      const why = await page.evaluate(([x, y]) => {
        const st = window.juracadStore.getState();
        return JSON.stringify({ editing: st.editing?.draft.type ?? null, sketch: !!st.sketch, under: window.juracadViewport.current.pickKindAt(x, y), selection: st.selection });
      }, [top.at.x, top.at.y]);
      throw new Error(`double-clicking the block's top face didn't open the Box: ${why}`);
    });
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.waitForFunction(() => window.juracadStore.getState().editing === null);
  }

  step = "colouring the part";
  await page.getByRole("button", { name: "Colour of Part 1" }).click();
  await page.getByRole("button", { name: "Blue", exact: true }).click();
  await page.waitForFunction(() => document.querySelector(".colour-swatch")?.getAttribute("style")?.includes("61, 127, 217"));

  step = "giving the part a glossy finish";
  await page.getByRole("button", { name: "Colour of Part 1" }).click();
  await page.getByRole("radio", { name: "Glossy plastic" }).click();
  await page.waitForFunction(() => Object.values(window.juracadStore.getState().history.present.finishes ?? {}).includes("glossy"));
  await popoverFits(page, "1180 × 760");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".colour-popover", { state: "detached" });
  await shot("glossy");

  // The colour chooser shows every colour and finish, whatever the window: short (the Parts list low down), and narrow too.
  step = "checking the colour chooser fits small windows";
  for (const [width, height] of [[1180, 460], [620, 420], [1180, 380]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    await page.getByRole("button", { name: "Colour of Part 1" }).click();
    await popoverFits(page, `${width} × ${height}`);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".colour-popover", { state: "detached" });
  }
  await page.setViewportSize({ width: 1180, height: 760 });
  await page.waitForTimeout(200);

  step = "select other, the selection filter, a named view and copying a feature";
  {
    const vb = await page.locator(".viewport").boundingBox();
    const at = { x: vb.x + vb.width * 0.5, y: vb.y + vb.height * 0.55 };
    const st = (fn) => page.evaluate(fn);
    // A right-click (no drag) on the part lists what's under the pointer.
    await page.mouse.click(at.x, at.y, { button: "right" });
    const menu = page.getByRole("menu", { name: "Select other" });
    await menu.waitFor({ timeout: 10_000 });
    const rows = await menu.getByRole("menuitem").allInnerTexts();
    if (!rows.some((r) => /whole part/.test(r)) || !rows.some((r) => /face of/i.test(r))) throw new Error(`Select other lists ${JSON.stringify(rows)}`);
    await menu.getByRole("menuitem", { name: /whole part/ }).first().click();
    await page.waitForFunction(() => window.juracadStore.getState().selectedParts.length === 1);
    await st(() => window.juracadStore.getState().setSelectedParts([]));
    // Selection filter: Parts only, so a plain click picks the whole part.
    await page.getByRole("button", { name: "Selection filter" }).click();
    await page.getByRole("dialog", { name: "Selection filter" }).getByRole("checkbox", { name: /^Parts/ }).check();
    await page.keyboard.press("Escape");
    await page.mouse.click(at.x, at.y);
    await page.waitForFunction(() => window.juracadStore.getState().selectedParts.length === 1 && window.juracadStore.getState().selection.length === 0, null, { timeout: 5_000 });
    await st(() => {
      window.juracadStore.getState().setSelectFilter([]);
      window.juracadStore.getState().setSelectedParts([]);
    });
    // A named view: saved, the view turned away, then back to it.
    await page.getByRole("button", { name: "Named views" }).click();
    const views = page.getByRole("dialog", { name: "Named views" });
    await views.getByLabel("Name for this view").fill("Smoke view");
    await views.getByRole("button", { name: "Save this view" }).click();
    await page.waitForFunction(() => (window.juracadStore.getState().history.present.namedViews ?? []).some((v) => v.name === "Smoke view"));
    await page.keyboard.press("Escape");
    const saved = await st(() => window.juracadViewport.current.cameraState());
    await st(() => window.juracadViewport.current.setView("top", false));
    await page.getByRole("button", { name: "Named views" }).click();
    await views.getByRole("button", { name: "Smoke view", exact: true }).click();
    await page.waitForFunction(() => !window.juracadViewport.current.cameraMoving());
    const back = await st(() => window.juracadViewport.current.cameraState());
    if (Math.hypot(...back.dir.map((d, i) => d - saved.dir[i])) > 1e-3) throw new Error(`the named view came back looking along ${back.dir} (saved ${saved.dir})`);
    await page.keyboard.press("Escape");
    await st(() => window.juracadStore.getState().undo());
    // Copy the first feature (Ctrl+C) and paste it (the list's Paste: headless Chromium's clipboard stays empty, and
    // Ctrl+V pastes only features found on the clipboard): one more feature, one undo step.
    const before = await page.locator(".feature-row:not(.datum)").count();
    await page.locator(".feature-row:not(.datum)").first().click();
    await page.keyboard.press("Control+C");
    await page.locator(".feature-row:not(.datum)").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Paste features/ }).click();
    await page.waitForFunction((n) => document.querySelectorAll(".feature-row:not(.datum)").length === n + 1, before, { timeout: 10_000 });
    await st(() => window.juracadStore.getState().undo());
    await page.waitForFunction((n) => document.querySelectorAll(".feature-row:not(.datum)").length === n, before);
    if ((await st(() => window.juracadStore.getState().history.present.namedViews ?? [])).length) throw new Error("undo didn't take the named view back");
    // Several features picked (click, then Shift + click) and suppressed together from the menu: one undo step.
    const featRows = page.locator(".feature-row:not(.datum)");
    if ((await featRows.count()) >= 2) {
      await featRows.nth(0).click();
      await featRows.nth(1).click({ modifiers: ["Shift"] });
      await page.waitForFunction(() => document.querySelectorAll(".feature-row.selected:not(.datum)").length === 2);
      const stepsWas = await st(() => window.juracadStore.getState().history.past.length);
      await featRows.nth(1).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Suppress these 2" }).click();
      await page.waitForFunction(() => document.querySelectorAll(".feature-row.suppressed:not(.datum)").length === 2);
      if ((await st(() => window.juracadStore.getState().history.past.length)) !== stepsWas + 1) throw new Error("suppressing two features took more than one undo step");
      await st(() => window.juracadStore.getState().undo());
      await page.waitForFunction(() => document.querySelectorAll(".feature-row.suppressed:not(.datum)").length === 0);
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => document.querySelectorAll(".feature-row.selected:not(.datum)").length === 0);
    }
    // F2 renames the highlighted feature in place; Enter keeps the new name.
    await featRows.nth(0).click();
    const oldName = (await featRows.nth(0).locator(".feature-name").innerText()).trim();
    await page.keyboard.press("F2");
    const renameBox = featRows.nth(0).locator("input.feature-rename");
    await renameBox.waitFor({ timeout: 5_000 });
    await renameBox.fill("Smoke renamed");
    await renameBox.press("Enter");
    await page.locator(".feature-row", { hasText: "Smoke renamed" }).waitFor({ timeout: 5_000 });
    await st(() => window.juracadStore.getState().undo());
    await page.locator(".feature-row", { hasText: oldName }).first().waitFor({ timeout: 5_000 });
    await st(() => window.juracadViewport.current.setView("iso", false));
    await st(() => window.juracadStore.getState().selectFeature(null));
  }

  step = "right-click menus on empty space and on a face, Ctrl+A, and extruding a face";
  {
    const st = (fn, arg) => page.evaluate(fn, arg);
    const vb = await page.locator(".viewport canvas").first().boundingBox();
    // Empty space (top left, clear of the part and the view cube): Fit, planes and views.
    await page.mouse.click(vb.x + 60, vb.y + 60, { button: "right" });
    const space = page.getByRole("menu", { name: "View" });
    await space.waitFor({ timeout: 10_000 });
    const spaceRows = await space.getByRole("menuitem").allInnerTexts();
    for (const want of ["Fit (F)", "Isometric view (Shift+7)"]) if (!spaceRows.includes(want)) throw new Error(`the empty-space menu lists ${JSON.stringify(spaceRows)}`);
    if (!spaceRows.some((r) => /planes \(P\)/.test(r))) throw new Error(`the empty-space menu has no Show/Hide planes: ${JSON.stringify(spaceRows)}`);
    await space.getByRole("menuitem", { name: "Fit (F)" }).click();
    await space.waitFor({ state: "detached", timeout: 5_000 });
    // Ctrl+A in a Part Studio picks the parts, never the page's words.
    await page.mouse.click(vb.x + 60, vb.y + 60);
    await page.keyboard.press("Control+A");
    await page.waitForFunction(() => window.juracadStore.getState().selectedParts.length >= 1, null, { timeout: 5_000 });
    if (await st(() => (window.getSelection()?.toString() ?? "").length)) throw new Error("Ctrl+A selected the page's text");
    await st(() => window.juracadStore.getState().setSelectedParts([]));
    // The top face's own menu: a sketch on it, Extrude it, View normal to, Hide / Show only this part.
    const topAt = () =>
      st(() => {
        const s = window.juracadStore.getState();
        const part = s.parts.find((p) => p.name === "Part 1");
        const i = part.faceRefs.findIndex((f) => f.surface === "PLANE" && f.normal[2] > 0.99);
        return window.juracadViewport.current.screenPointOnFace(part.id, i);
      });
    const top = await topAt();
    if (!top) throw new Error("couldn't find the block's top face on screen");
    await page.mouse.click(vb.x + top.x, vb.y + top.y, { button: "right" });
    const faceMenu = page.getByRole("menu", { name: "Select other" });
    await faceMenu.waitFor({ timeout: 10_000 });
    const faceRows = await faceMenu.getByRole("menuitem").allInnerTexts();
    for (const want of ["New sketch on this face", "Extrude this face…", "View normal to", "Show only this part"]) if (!faceRows.includes(want)) throw new Error(`the face menu lists ${JSON.stringify(faceRows)}`);
    await page.keyboard.press("Escape");
    // Extrude the top face itself: click it, Shift+E, 7 mm, accept — the block is 7 mm taller, one part, no sketch.
    const tallBefore = await st(() => Math.max(...[...window.juracadStore.getState().parts.find((p) => p.name === "Part 1").vertices].filter((_, k) => k % 3 === 2)));
    await page.mouse.click(vb.x + top.x, vb.y + top.y);
    await page.waitForFunction(() => window.juracadStore.getState().selection.some((x) => x.kind === "face"), null, { timeout: 5_000 });
    await page.keyboard.press("Shift+E");
    const dlg = page.locator(".feature-dialog");
    await dlg.getByRole("list", { name: "Faces to extrude" }).waitFor({ timeout: 10_000 });
    const op = await st(() => window.juracadStore.getState().editing?.draft.operation);
    if (op !== "add") throw new Error(`a face extrude started as ${op}, not Add`);
    await page.locator("#param-depth").fill("7");
    await page.locator("#param-depth").press("Tab");
    await dlg.locator(".dialog-ok").click();
    await page.waitForFunction(
      (was) => {
        const s = window.juracadStore.getState();
        const part = s.parts.find((p) => p.name === "Part 1");
        if (!part || s.editing) return false;
        let z = -Infinity;
        for (let k = 2; k < part.vertices.length; k += 3) z = Math.max(z, part.vertices[k]);
        return Math.abs(z - (was + 7)) < 1e-3;
      },
      tallBefore,
      { timeout: 30_000 },
    );
    const made = await st(() => {
      const s = window.juracadStore.getState();
      const f = s.history.present.features.at(-1);
      return { faces: f?.extrude?.faces?.length ?? 0, sketch: f?.sketchRef ?? null, errors: Object.keys(s.featureErrors).length, parts: s.parts.filter((p) => !p.surface).length };
    });
    if (made.faces !== 1 || made.sketch || made.errors) throw new Error(`the face extrude came out as ${JSON.stringify(made)}`);
    await st(() => window.juracadStore.getState().undo());
    await page.waitForFunction((was) => {
      const part = window.juracadStore.getState().parts.find((p) => p.name === "Part 1");
      let z = -Infinity;
      for (let k = 2; k < part.vertices.length; k += 3) z = Math.max(z, part.vertices[k]);
      return Math.abs(z - was) < 1e-3;
    }, tallBefore, { timeout: 30_000 });
    await st(() => window.juracadStore.getState().setSelection([]));
    await st(() => window.juracadViewport.current.setView("iso", false));
  }

  step = "saving a picture of the view";
  let pictureReport;
  {
    await tool("Picture");
    const dialog = page.getByRole("dialog", { name: "Save a picture" });
    await dialog.getByRole("radio", { name: /Twice as big/ }).check();
    await dialog.getByRole("radio", { name: /See-through/ }).check();
    const picturePromise = page.waitForEvent("download", { timeout: 60_000 });
    await dialog.getByRole("button", { name: "Save picture" }).click();
    const picture = await picturePromise;
    const { readFileSync: readPng } = await import("node:fs");
    const png = readPng(await picture.path());
    if (png.subarray(1, 4).toString() !== "PNG" || !picture.suggestedFilename().endsWith(".png")) throw new Error(`the picture doesn't look like a PNG (${picture.suggestedFilename()})`);
    const pw = png.readUInt32BE(16);
    const ph = png.readUInt32BE(20);
    const view = await page.locator(".viewport-canvas").boundingBox();
    if (Math.abs(pw - 2 * Math.round(view.width)) > 2 || Math.abs(ph - 2 * Math.round(view.height)) > 2) throw new Error(`the 2× picture is ${pw} × ${ph}, the view ${view.width} × ${view.height}`);
    if (png[25] !== 6 || png[24] !== 8) throw new Error(`the see-through picture is PNG colour type ${png[25]}, depth ${png[24]}`);
    // Really see-through round the parts (a corner's alpha is 0), and the parts really drawn (solid pixels in the middle).
    const pixels = await pngPixels(png);
    const alphaAt = (x, y) => pixels[(y * pw + x) * 4 + 3];
    const corners = [alphaAt(0, 0), alphaAt(pw - 1, 0), alphaAt(0, ph - 1), alphaAt(pw - 1, ph - 1)];
    if (corners.some((a) => a !== 0)) throw new Error(`the see-through picture's corners aren't see-through (alpha ${corners.join(", ")})`);
    let solid = 0;
    for (let y = Math.floor(ph * 0.3); y < ph * 0.7; y += 4) for (let x = Math.floor(pw * 0.3); x < pw * 0.7; x += 4) if (alphaAt(x, y) === 255) solid++;
    if (solid < 100) throw new Error(`the picture has hardly any solid pixels in the middle (${solid}): the parts weren't drawn`);
    await dialog.waitFor({ state: "detached", timeout: 10_000 });
    await shot("after-picture");
    pictureReport = `a glossy finish and a ${pw} × ${ph} see-through picture (${png.length} bytes)`;
  }

  step = "cutting the block open with a section view";
  await page.getByRole("button", { name: "Section", exact: true }).click();
  await page.waitForSelector(".section-panel");
  await page.getByRole("radio", { name: "Front" }).click();
  await page.waitForTimeout(400);
  await page.keyboard.press("Shift+Digit7");
  await page.waitForTimeout(500);
  await shot("section");
  await page.getByRole("button", { name: "Close section view" }).click();
  await page.waitForSelector(".section-panel", { state: "detached" });

  step = "checking it fits on a print bed";
  await tool("Print bed");
  await page.waitForSelector(".print-bed-panel >> text=Fits on the bed", { timeout: 5_000 });
  await page.locator("#print-bed-printer").selectOption("custom");
  await page.getByLabel("Bed X (width)").fill("10");
  await page.waitForSelector(".print-bed-panel >> text=too wide", { timeout: 5_000 });
  await shot("print-bed");
  await page.getByRole("button", { name: "Close print bed" }).click();
  await page.waitForSelector(".print-bed-panel", { state: "detached" });

  step = "switching to the top view";
  await page.keyboard.press("Shift+Digit5");
  await page.waitForTimeout(600);
  await shot("top-view");
  await page.keyboard.press("Shift+Digit4");
  await page.waitForTimeout(600);
  await shot("right-view");
  await page.keyboard.press("Shift+Digit7");
  await page.waitForTimeout(600);

  step = "checking the model";
  await page.getByRole("button", { name: "Check model" }).click();
  await page.waitForSelector(".check-headline", { timeout: 30_000 });
  const headline = await page.locator(".check-headline").innerText();
  await shot("check-model");
  if (!/Ready to export/.test(headline)) throw new Error(`check said: ${headline}`);
  await page.getByRole("button", { name: "Close", exact: true }).first().click();

  step = "exporting STL (typing a file name)";
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("radio", { name: /STL/ }).check();
  const nameBox = page.locator("#export-name");
  await nameBox.click();
  await nameBox.press("Control+a");
  await page.keyboard.type("bracket v2", { delay: 25 });
  const typed = await nameBox.inputValue();
  if (typed !== "bracket v2") throw new Error(`the file name box lost the typing: it says "${typed}"`);
  const downloadPromise = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("button", { name: "Check & export" }).click();
  const download = await downloadPromise;
  const path = await download.path();
  const { statSync } = await import("node:fs");
  const bytes = statSync(path).size;
  if (bytes < 84 + 50 * 12) throw new Error(`STL file is suspiciously small (${bytes} bytes)`);
  if (download.suggestedFilename() !== "bracket v2.stl") throw new Error(`file was named ${download.suggestedFilename()}`);

  step = "exporting STEP";
  await page.getByRole("button", { name: "Export", exact: true }).click();
  if (!(await page.getByRole("radio", { name: /STEP/ }).isChecked())) throw new Error("STEP isn't the default format");
  const stepPromise = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("button", { name: "Check & export" }).click();
  const stepDownload = await stepPromise;
  const { readFileSync } = await import("node:fs");
  const stepText = readFileSync(await stepDownload.path(), "utf8");
  if (!stepText.startsWith("ISO-10303-21")) throw new Error(`the STEP file doesn't look like STEP: ${stepText.slice(0, 40)}`);
  if (!stepDownload.suggestedFilename().endsWith(".step")) throw new Error(`STEP file was named ${stepDownload.suggestedFilename()}`);

  step = "exporting 3MF";
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("radio", { name: /3MF/ }).check();
  const mfPromise = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("button", { name: "Check & export" }).click();
  const mfDownload = await mfPromise;
  const mfBytes = readFileSync(await mfDownload.path());
  if (mfBytes[0] !== 0x50 || mfBytes[1] !== 0x4b || !mfDownload.suggestedFilename().endsWith(".3mf")) {
    throw new Error(`the 3MF file doesn't look right (${mfDownload.suggestedFilename()})`);
  }

  step = "exporting OBJ and glTF";
  {
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await page.getByRole("radio", { name: /OBJ/ }).check();
    const objPromise = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByRole("button", { name: "Check & export" }).click();
    const objDownload = await objPromise;
    const objBytes = readFileSync(await objDownload.path());
    // A zip holding the .obj and its .mtl.
    if (objBytes[0] !== 0x50 || objBytes[1] !== 0x4b || !objDownload.suggestedFilename().endsWith(".zip")) throw new Error(`the OBJ download doesn't look right (${objDownload.suggestedFilename()})`);
    const zipText = objBytes.toString("latin1");
    if (!/\.obj/.test(zipText) || !/\.mtl/.test(zipText) || !/\nv [-\d.]+ [-\d.]+ [-\d.]+\n/.test(zipText) || !/newmtl /.test(zipText)) throw new Error("the OBJ zip is missing its .obj or .mtl");
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await page.getByRole("radio", { name: /glTF/ }).check();
    const glbPromise = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByRole("button", { name: "Check & export" }).click();
    const glbDownload = await glbPromise;
    const glb = readFileSync(await glbDownload.path());
    if (!glbDownload.suggestedFilename().endsWith(".glb") || glb.toString("latin1", 0, 4) !== "glTF" || glb.readUInt32LE(4) !== 2 || glb.readUInt32LE(8) !== glb.length || glb.length < 500) {
      throw new Error(`the glTF file doesn't look right (${glbDownload.suggestedFilename()}, ${glb.length} bytes)`);
    }
    const json = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
    if (!json.meshes?.length || !json.materials?.length) throw new Error("the glTF file has no meshes or materials");
  }

  step = "colouring a face and exporting a multi-colour 3MF";
  {
    // Right-click the block's top face: "Colour this face…", PETG, a Bambu PETG HF colour.
    const top = await page.evaluate(() => {
      const s = window.juracadStore.getState();
      const part = s.parts.find((p) => p.name === "Part 1");
      const i = part.faceRefs.findIndex((f) => f.surface === "PLANE" && f.normal[2] > 0.99);
      return window.juracadViewport.current.screenPointOnFace(part.id, i);
    });
    if (!top) throw new Error("couldn't find the block's top face on screen");
    const vb = await page.locator(".viewport canvas").first().boundingBox();
    await page.mouse.click(vb.x + top.x, vb.y + top.y, { button: "right" });
    await page.getByRole("menuitem", { name: "Colour this face…" }).click();
    const pop = page.getByRole("dialog", { name: "Colour this face" });
    await pop.getByRole("tab", { name: "PETG" }).click();
    await pop.locator(".spool-line", { hasText: "PETG HF" }).locator(".spool-choice", { hasText: "Black" }).first().click();
    await page.waitForFunction(() => Object.values(window.juracadStore.getState().history.present.faceAppearance ?? {}).flat().length === 1);
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await page.getByRole("radio", { name: /3MF/ }).check();
    await page.waitForSelector(".dialog-note >> text=multi-colour print");
    const painted = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByRole("button", { name: "Check & export" }).click();
    const paintedText = readFileSync(await (await painted).path()).toString("latin1");
    if (!/paint_color="8"/.test(paintedText) || !/key="extruder" value="1"/.test(paintedText)) throw new Error("the multi-colour 3MF has no painted face or no filament for the part");
    await page.evaluate(() => window.juracadStore.getState().undo());
    await page.waitForFunction(() => !window.juracadStore.getState().history.present.faceAppearance);
  }

  step = "checking the block for 3D printing";
  await tool("3D print");
  // The print bed step above left a 10 mm wide custom printer chosen: the check uses the same printer setting.
  await page.waitForSelector(".print-panel >> text=Too big for the printer", { timeout: 60_000 });
  await page.getByRole("button", { name: /Printer settings/ }).click();
  await page.locator("#print-printer").selectOption("prusa-mk4");
  {
    const panelText = () => page.locator(".print-panel").innerText().then((t) => t.replace(/\s+/g, " "));
    try {
      await page.waitForSelector(".print-panel .check-headline >> text=Ready to print.", { timeout: 60_000 });
    } catch {
      throw new Error(`the print check didn't say "Ready to print.": ${await panelText()}`);
    }
  }
  const printFindings = (await page.locator(".print-panel .check-part").innerText()).replace(/\s+/g, " ");
  if (!/Fits on the bed/.test(printFindings) || !/rests flat on the bed/.test(printFindings)) throw new Error(`the print check said: ${printFindings}`);

  step = "laying the block on its front face for printing";
  await page.getByRole("button", { name: "Lay flat on a face…" }).click();
  await page.waitForSelector(".print-panel >> text=Click a flat face of a part");
  {
    const at = await page.evaluate(() => {
      const s = window.juracadStore.getState();
      const part = s.parts.find((p) => p.name === "Part 1");
      const front = part.faceRefs.findIndex((f) => f.surface === "PLANE" && f.normal[1] < -0.99);
      return window.juracadViewport.current.screenPointOnFace(part.id, front);
    });
    if (!at) throw new Error("couldn't find the block's front face on screen");
    const vp = await page.locator(".viewport canvas").first().boundingBox();
    await page.mouse.click(vp.x + at.x, vp.y + at.y);
  }
  await page.waitForSelector(".print-panel >> text=Lying on the face you chose.", { timeout: 10_000 });
  // On its side the hole runs sideways: the top of its inside hangs over.
  await page.waitForSelector(".print-panel >> text=needs support", { timeout: 60_000 });
  const printSelection = await page.evaluate(() => window.juracadStore.getState().selection.length);
  if (printSelection !== 0) throw new Error("picking the bed face left the face selected");
  await shot("print-check");

  step = "saving a 3MF for the slicer";
  await page.getByRole("combobox", { name: "Slicer" }).selectOption("prusa");
  const slicerPromise = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("button", { name: "Save 3MF for PrusaSlicer" }).click();
  const slicerDownload = await slicerPromise;
  const slicerBytes = readFileSync(await slicerDownload.path());
  const slicerText = slicerBytes.toString("latin1");
  if (slicerBytes[0] !== 0x50 || slicerBytes[1] !== 0x4b || !slicerDownload.suggestedFilename().endsWith(".3mf")) {
    throw new Error(`the slicer 3MF doesn't look right (${slicerDownload.suggestedFilename()})`);
  }
  if (!/<object id="\d+" type="model" name="Part 1"/.test(slicerText) || !/<item objectid="\d+" transform="1 0 0 0 1 0 0 0 1 /.test(slicerText)) {
    throw new Error("the slicer 3MF is missing the named part or its place on the bed");
  }
  {
    // Laid on its front face the 40 × 30 × 20 block stands 30 mm tall, from the bed up.
    const zs = [...slicerText.matchAll(/<vertex x="[^"]+" y="[^"]+" z="([^"]+)"\/>/g)].map((m) => Number(m[1]));
    const zMin = Math.min(...zs);
    const zMax = Math.max(...zs);
    if (Math.abs(zMin) > 1e-6 || Math.abs(zMax - 30) > 1e-3) throw new Error(`the slicer 3MF's part stands from ${zMin} to ${zMax} mm (expected 0 to 30)`);
  }
  await page.waitForSelector(".print-sent >> text=open it in PrusaSlicer yourself", { timeout: 5_000 });
  await page.getByRole("button", { name: "Close 3D print" }).click();
  await page.waitForSelector(".print-panel", { state: "detached" });

  step = "checking the block's strength (held at one end, pushed down at the other)";
  let strengthReport;
  {
    await tool("Strength");
    await page.waitForSelector(".strength-panel >> text=Pick the faces that are held still.", { timeout: 10_000 });
    // The block's end faces (all their corners at the lowest / highest x), picked as clicks in the view would pick them.
    const picked = await page.evaluate(() => {
      const part = window.juracadStore.getState().parts.find((p) => !p.surface);
      if (!part) return null;
      const v = part.vertices;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < v.length; i += 3) {
        lo = Math.min(lo, v[i]);
        hi = Math.max(hi, v[i]);
      }
      const at = (x) =>
        part.faceGroups.findIndex((g) => {
          for (let i = g.start; i < g.start + g.count; i++) if (Math.abs(v[3 * part.triangles[i]] - x) > 1e-6) return false;
          return true;
        });
      window.juracadStrength.setState({ partId: part.id, fixed: [at(lo)], loads: [at(hi)], picking: null, direction: "-z", amount: "50", unit: "N" });
      return [at(lo), at(hi)];
    });
    if (!picked || picked.some((i) => i < 0)) throw new Error(`couldn't find the block's end faces (${JSON.stringify(picked)})`);
    await page.getByRole("button", { name: "Check strength" }).click();
    await page.waitForSelector(".strength-panel .check-headline >> text=Comfortably strong", { timeout: 60_000 });
    const text = (await page.locator(".strength-panel").innerText()).replace(/\s+/g, " ");
    const bend = Number(/Bends up to ([0-9.]+) mm/.exec(text)?.[1]);
    const stress = Number(/Highest stress ([0-9.]+) MPa/.exec(text)?.[1]);
    // A 40 mm PLA block 30 × 20 in section: a few µm and well under 1 MPa (it has a hole, so not exactly the beam sums).
    if (!(bend > 0 && bend < 0.1) || !(stress > 0 && stress < 5)) throw new Error(`the strength check gave a bend of ${bend} mm and stress of ${stress} MPa: ${text}`);
    if (!/Make it stronger:/.test(text) || !/Safety factor/.test(text)) throw new Error(`the strength report is missing parts: ${text}`);
    await shot("strength");
    await page.getByRole("radio", { name: /Bend/ }).click();
    await page.waitForSelector(".strength-panel >> text=times bigger than it really is", { timeout: 5_000 });
    await shot("strength-bend");
    await page.getByRole("button", { name: "Close strength check" }).click();
    await page.waitForSelector(".strength-panel", { state: "detached" });
    strengthReport = (`strength check: held at one end and pushed down 50 N at the other, the block bends ${bend} mm, highest stress ${stress} MPa`);
  }

  step = "exporting the block's top face for a laser cutter";
  let laserReport;
  {
    // Reached from the Export dialog's link (the toolbar's Laser button does the same).
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await page.getByRole("button", { name: "Export for laser", exact: true }).click();
    await page.waitForSelector(".laser-panel");
    const at = await page.evaluate(() => {
      const s = window.juracadStore.getState();
      const part = s.parts.find((p) => p.name === "Part 1");
      const top = part.faceRefs.findIndex((f) => f.surface === "PLANE" && f.normal[2] > 0.99);
      return window.juracadViewport.current.screenPointOnFace(part.id, top);
    });
    if (!at) throw new Error("couldn't find the block's top face on screen");
    const vp = await page.locator(".viewport canvas").first().boundingBox();
    await page.mouse.click(vp.x + at.x, vp.y + at.y);
    try {
      await page.waitForFunction(() => /Faces and parts you select \(1\)/.test(document.querySelector("#laser-source")?.selectedOptions?.[0]?.textContent ?? ""), null, { timeout: 10_000 });
      await page.waitForFunction(() => /40 × 30 mm/.test(document.querySelector(".laser-size")?.textContent ?? ""), null, { timeout: 30_000 });
    } catch {
      throw new Error(`the laser panel didn't show the top face at 40 × 30 mm: ${(await page.locator(".laser-panel").innerText()).replace(/\s+/g, " ")}`);
    }
    await shot("laser");
    const svgPromise = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByRole("button", { name: "Save SVG" }).click();
    const svgDownload = await svgPromise;
    const laserSvgText = readFileSync(await svgDownload.path(), "utf8");
    if (!laserSvgText.includes('width="40mm" height="30mm" viewBox="0 0 40 30"')) throw new Error(`the laser SVG isn't 40 × 30 mm: ${laserSvgText.slice(0, 400)}`);
    if (!/<circle [^>]*r="5" [^>]*stroke="#FF0000"/.test(laserSvgText)) throw new Error("the laser SVG has no red 10 mm hole");
    if (!/stroke="#FF0000"/.test(laserSvgText)) throw new Error("the laser SVG has no red outline");
    if (svgDownload.suggestedFilename() !== "Part 1.svg") throw new Error(`the laser SVG was named ${svgDownload.suggestedFilename()}`);
    const dxfPromise = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByRole("button", { name: "Save DXF" }).click();
    const laserDxfText = readFileSync(await (await dxfPromise).path(), "utf8");
    if (!/\nPOLYLINE\n8\nCUT\n/.test(laserDxfText) || !/\nCIRCLE\n8\nCUT\n/.test(laserDxfText)) throw new Error("the laser DXF is missing its CUT layer");
    // The link with JuraCUT: a pretend JuraCUT tab on the site's channel takes what "Send to JuraCUT" sends, then sends
    // a design back, which becomes a new sketch (undone again, so the steps after see the design as it was).
    await page.evaluate(() => {
      const cut = { inbox: [], cadTab: null, channel: new BroadcastChannel("jura-link.v1") };
      window.fakeJuraCUT = cut;
      cut.channel.onmessage = (e) => {
        const m = e.data;
        cut.inbox.push(m);
        if (m.type === "here" && m.app === "juracad") cut.cadTab = m.tab;
        if (m.type === "who") cut.channel.postMessage({ type: "here", app: "juracut", tab: "cut-tab" });
        if (m.type === "parcel" && m.tab === "cut-tab") cut.channel.postMessage({ type: "got", tab: "cut-tab", id: m.parcel.id, ok: true, message: "It's on JuraCUT's bed." });
      };
      cut.channel.postMessage({ type: "who", from: "juracut", tab: "cut-tab" });
    });
    await page.waitForFunction(() => window.fakeJuraCUT.cadTab, null, { timeout: 10_000 });
    await page.getByRole("button", { name: "Send to JuraCUT" }).click();
    await page.waitForFunction(() => window.fakeJuraCUT.inbox.some((m) => m.type === "parcel" && m.parcel.to === "juracut"), null, { timeout: 10_000 });
    const sentToCut = await page.evaluate(() => window.fakeJuraCUT.inbox.find((m) => m.type === "parcel" && m.parcel.to === "juracut").parcel);
    if (sentToCut.kind !== "svg" || !sentToCut.content.includes('width="40mm" height="30mm"') || sentToCut.name !== "Part 1") throw new Error(`Send to JuraCUT sent ${JSON.stringify({ ...sentToCut, content: sentToCut.content.slice(0, 200) })}`);
    await page.waitForSelector(".toast:has-text('Sent to JuraCUT')", { timeout: 10_000 });
    const featuresBefore = await page.evaluate(() => window.juracadStore.getState().history.present.features.length);
    await page.evaluate((dxf) => {
      const cut = window.fakeJuraCUT;
      cut.channel.postMessage({ type: "parcel", tab: cut.cadTab, parcel: { id: "from-cut-1", from: "juracut", to: "juracad", name: "Tag", kind: "dxf", content: dxf } });
    }, laserDxfText);
    await page.waitForFunction(() => window.fakeJuraCUT.inbox.some((m) => m.type === "got" && m.id === "from-cut-1"), null, { timeout: 10_000 });
    const cadGot = await page.evaluate(() => window.fakeJuraCUT.inbox.find((m) => m.type === "got" && m.id === "from-cut-1"));
    const linkedSketch = await page.evaluate(() => window.juracadStore.getState().history.present.features.at(-1));
    if (!cadGot.ok || linkedSketch.type !== "sketch" || linkedSketch.name !== "From JuraCUT: Tag" || !linkedSketch.sketch.data.curves.some((c) => c.type === "circle"))
      throw new Error(`JuraCUT's design didn't become a sketch: ${JSON.stringify(cadGot)} ${linkedSketch?.name}`);
    // A loch's depths from JuraCUT's Loch depths: the Loch depth model window opens, and saves a 3MF.
    await page.evaluate(() => {
      const cut = window.fakeJuraCUT;
      const sq = (c, h, ccw = true) => {
        const r = [[c - h, c - h], [c + h, c - h], [c + h, c + h], [c - h, c + h]];
        return ccw ? r : r.reverse();
      };
      const loch = { format: "jura-depth-bands", version: 1, name: "Loch Smoke", units: "ft", width: 60, height: 60, bands: [{ depth: 0, rings: [sq(30, 30), sq(15, 3, false)] }, { depth: 25, rings: [sq(35, 15)] }, { depth: 50, rings: [sq(35, 6)] }] };
      cut.channel.postMessage({ type: "parcel", tab: cut.cadTab, parcel: { id: "from-cut-2", from: "juracut", to: "juracad", name: "Loch Smoke", kind: "depth-bands", content: JSON.stringify(loch) } });
    });
    await page.waitForFunction(() => window.fakeJuraCUT.inbox.some((m) => m.type === "got" && m.id === "from-cut-2"), null, { timeout: 10_000 });
    const lochGot = await page.evaluate(() => window.fakeJuraCUT.inbox.find((m) => m.type === "got" && m.id === "from-cut-2"));
    if (!lochGot.ok) throw new Error(`JuraCAD refused the loch: ${lochGot.message}`);
    const lochWindow = page.locator(".modal[aria-label='Loch depth model — Loch Smoke']");
    await lochWindow.waitFor({ timeout: 10_000 });
    const lochParts = await lochWindow.locator(".loch-model-parts li").count();
    if (lochParts !== 4) throw new Error(`the loch model has ${lochParts} parts, not 4 (land, two terraces, the base)`);
    const lochFile = page.waitForEvent("download", { timeout: 30_000 });
    await lochWindow.getByRole("button", { name: "Save the model (.3mf)" }).click();
    const lochDownload = await lochFile;
    const lochBytes = readFileSync(await lochDownload.path());
    if (!lochDownload.suggestedFilename().endsWith(".3mf") || lochBytes.subarray(0, 2).toString() !== "PK") throw new Error(`the loch model saved as ${lochDownload.suggestedFilename()} (${lochBytes.length} bytes)`);
    await lochWindow.locator(".modal-footer button:has-text('Close')").click();
    await lochWindow.waitFor({ state: "detached" });
    await page.evaluate(() => {
      window.fakeJuraCUT.channel.close();
      window.juracadStore.getState().undo();
    });
    const featuresAfter = await page.evaluate(() => window.juracadStore.getState().history.present.features.length);
    if (featuresAfter !== featuresBefore) throw new Error(`undo didn't take JuraCUT's sketch back out (${featuresBefore} → ${featuresAfter})`);
    await page.getByRole("button", { name: "Close export for laser" }).click();
    await page.waitForSelector(".laser-panel", { state: "detached" });
    await page.keyboard.press("Escape");
    laserReport = `the top face saved for a laser as a 40 × 30 mm SVG (${laserSvgText.length} characters) and a DXF, sent to JuraCUT, a design from JuraCUT made into a sketch, and a loch from JuraCUT saved as a stepped 3MF`;
  }

  step = "editing a feature three times, then undoing once";
  const boxRow = page.locator(".feature-row:not(.datum)").first();
  for (const x of ["10", "20", "30"]) {
    await boxRow.dblclick();
    await page.locator("#param-x").fill(x);
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForTimeout(400);
  }
  // Accepting without changes must not add an undo step.
  await boxRow.dblclick();
  await page.getByRole("button", { name: "Accept" }).click();
  await page.waitForTimeout(300);
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(500);
  await boxRow.dblclick();
  const xAfterUndo = await page.locator("#param-x").inputValue();
  if (xAfterUndo !== "20") throw new Error(`one undo should go back one step (x = 20), but x = ${xAfterUndo}`);

  step = "pressing undo while a feature dialog is open";
  await page.getByRole("radio", { name: "Add" }).click(); // focus on a button, not a text box
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(400);
  if ((await page.locator(".feature-dialog").count()) !== 1) throw new Error("undo closed the open feature dialog");
  if ((await page.locator("#param-x").inputValue()) !== "20") throw new Error("undo changed the feature being edited");
  await page.getByRole("button", { name: "Cancel" }).click();

  step = "selecting, viewing and hiding the default planes";
  const topRow = page.locator(".feature-row.datum", { hasText: "Top" });
  await topRow.click();
  if (!(await topRow.getAttribute("class")).includes("selected")) throw new Error("clicking Top didn't select it");
  const planeStatus = await statusText();
  if (!planeStatus.includes("Top plane selected")) throw new Error(`status said: ${planeStatus}`);
  await page.keyboard.press("n");
  await page.waitForTimeout(600);
  await shot("top-plane-selected");
  await page.locator(".feature-row.datum", { hasText: "Front" }).dblclick();
  await page.waitForTimeout(500);
  const rightRow = page.locator(".feature-row.datum", { hasText: "Right" });
  await rightRow.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Hide", exact: true }).click();
  if (!(await rightRow.getAttribute("class")).includes("hidden")) throw new Error("hiding the Right plane didn't work");
  await rightRow.hover();
  await page.getByRole("button", { name: "Show Right" }).click();
  if ((await rightRow.getAttribute("class")).includes("hidden")) throw new Error("showing the Right plane didn't work");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+Digit7");

  step = "scrolling the toolbar with the mouse wheel";
  {
    const bar = page.locator('.toolbar[aria-label="Tools"]');
    const wide = await bar.evaluate((b) => b.scrollWidth > b.clientWidth);
    if (wide) {
      await bar.evaluate((b) => (b.scrollLeft = 0));
      await page.getByLabel("Scroll tools right").waitFor({ timeout: 5_000 }).catch(async () => {
        const info = await bar.evaluate((b) => `scrollLeft ${b.scrollLeft}, client ${b.clientWidth}, scroll ${b.scrollWidth}, parent ${b.parentElement?.className}`);
        throw new Error(`no arrow to show more tools (${info})`);
      });
      const tb = await bar.boundingBox();
      await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
      await page.mouse.wheel(0, 400);
      await page.waitForFunction(() => document.querySelector('.toolbar[aria-label="Tools"]').scrollLeft > 0);
      await page.getByLabel("Scroll tools left").waitFor();
      await bar.evaluate((b) => (b.scrollLeft = 0));
    }
  }

  step = "the Help screen's surprise";
  {
    await page.getByRole("button", { name: "Help and shortcuts" }).click();
    const win = page.getByRole("radio", { name: "Windows" });
    for (let i = 0; i < 10; i++) await win.click();
    await page.locator(".easter-egg img").waitFor({ timeout: 5_000 });
    await page.locator(".easter-egg").click();
    await page.locator(".easter-egg").waitFor({ state: "detached", timeout: 5_000 });
    step = "the Help screen's Claude extension download";
    // "Use JuraCAD with Claude": the link downloads the extension built into the site.
    const link = page.getByRole("link", { name: "Download the JuraCAD extension for Claude" });
    const href = await link.getAttribute("href");
    if (href !== `${basePath}juracad-claude.mcpb`) throw new Error(`The Claude extension link goes to ${href}`);
    const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
    const size = (await readFile(await download.path())).length;
    if (download.suggestedFilename() !== "juracad-claude.mcpb" || size < 1_000_000) throw new Error(`The Claude extension download is ${download.suggestedFilename()}, ${size} bytes`);
    await page.keyboard.press("Escape");
  }

  step = "Connect to Claude with no extension running";
  let liveReport = "not tried";
  {
    // Nothing is listening yet: a friendly "not connected" with what to do (and the file route).
    await page.getByRole("button", { name: "Connect to Claude" }).click();
    const dialog = page.getByRole("dialog", { name: "Claude isn't connected" });
    await dialog.waitFor({ timeout: 30_000 });
    const help = await dialog.innerText();
    if (!/Claude desktop app is open/.test(help) || !/\.juracad file/.test(help)) throw new Error(`The "not connected" message doesn't say what to do: ${help}`);
    await shot("live-not-connected");
    // Shortcut keys pressed while this popup is open belong to it: P mustn't hide the planes behind it.
    const stepsBefore = await page.evaluate(() => window.juracadStore.getState().history.past.length);
    await page.keyboard.press("p");
    await page.waitForTimeout(200);
    const afterP = await page.evaluate(() => ({ steps: window.juracadStore.getState().history.past.length, hidden: window.juracadStore.getState().history.present.hiddenDatums }));
    if (afterP.steps !== stepsBefore || afterP.hidden) throw new Error(`P changed the design while the Connect to Claude popup was open: ${JSON.stringify(afterP)}`);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    liveReport = "Connect to Claude with no extension said what to do";
  }

  // With the extension built (CI builds it before this test): start it the way Claude does, connect, and let
  // "Claude" (this test, talking MCP to it) add a feature, which must appear in the open design.
  const extensionServer = "build/claude-extension/server/index.mjs";
  if (existsSync(extensionServer)) {
    step = "Live with Claude: starting two extensions (two Claude chats)";
    const designs = mkdtempSync(join(tmpdir(), "juracad-smoke-live-"));
    /** One extension process, as Claude starts one for each chat, and a little MCP client to drive it. */
    const startExtension = (name) => {
      // JURACAD_LIVE_DEV=1: this test serves JuraCAD from localhost, which the shipped extension otherwise turns away.
      const ext = spawn(process.execPath, [extensionServer, designs], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, JURACAD_LIVE_DEV: "1" } });
      let extLog = "";
      ext.stderr.on("data", (d) => (extLog += d));
      const replies = new Map();
      let pending = "";
      ext.stdout.on("data", (d) => {
        pending += d;
        let nl;
        while ((nl = pending.indexOf("\n")) >= 0) {
          const line = pending.slice(0, nl).trim();
          pending = pending.slice(nl + 1);
          if (!line) continue;
          const msg = JSON.parse(line);
          replies.get(msg.id)?.(msg);
        }
      });
      let nextId = 1;
      const mcp = (method, params) =>
        new Promise((resolve, reject) => {
          const id = nextId++;
          const timer = setTimeout(() => reject(new Error(`${name}'s extension didn't answer ${method}\n${extLog.slice(-1500)}`)), 120_000);
          replies.set(id, (m) => {
            clearTimeout(timer);
            resolve(m);
          });
          ext.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
        });
      const tool = async (toolName, args = {}) => {
        const r = await mcp("tools/call", { name: toolName, arguments: args });
        const text = (r.result?.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
        if (r.error || r.result?.isError) throw new Error(`${name}: ${toolName} failed: ${JSON.stringify(r.error) ?? text}`);
        return text;
      };
      const ready = async () => {
        await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } });
        ext.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
        for (let i = 0; i < 100 && !/Live link ready/.test(extLog); i++) await page.waitForTimeout(100);
        if (!/Live link ready/.test(extLog)) throw new Error(`${name}'s live link didn't start:\n${extLog.slice(-1500)}`);
      };
      /** Wait until live_status says `want` (the tab links new chats every few seconds). */
      const waitStatus = async (want, seconds = 15) => {
        let status = "";
        for (let i = 0; i < seconds * 5; i++) {
          status = await tool("live_status");
          if (want.test(status)) return status;
          await page.waitForTimeout(200);
        }
        throw new Error(`${name}: live_status never matched ${want}: ${status}`);
      };
      return { tool, ready, waitStatus, log: () => extLog, kill: () => ext.kill() };
    };
    const chats = [];
    try {
      const chat1 = startExtension("chat 1");
      chats.push(chat1);
      await chat1.ready();
      const chat2 = startExtension("chat 2");
      chats.push(chat2);
      await chat2.ready();
      const tool = chat1.tool;

      step = "Live with Claude: connecting";
      await page.getByRole("button", { name: "Connect to Claude" }).click();
      await page.locator(".live-badge").waitFor({ timeout: 30_000 });
      await chat1.waitStatus(/Live: connected/);
      await chat2.waitStatus(/Live: connected/);
      await page.locator(".live-badge").click();
      const details = page.getByRole("dialog", { name: "Live with Claude" });
      await details.waitFor();
      if (!/2 Claude chats linked/.test(await details.innerText())) throw new Error(`the details don't say 2 chats are linked: ${await details.innerText()}`);
      await page.keyboard.press("Escape");
      await details.waitFor({ state: "detached" });
      const before = await page.locator(".feature-row:not(.datum)").count();

      step = "Live with Claude: Claude (in the second chat) adds a feature";
      const added = await chat2.tool("add_feature", { type: "box", name: "Box from Claude", width: 6, depth: 6, height: 6, x: -20, y: -20, z: 0, operation: "new" });
      if (!/Live: this now shows/.test(added)) throw new Error(`add_feature didn't reach the app: ${added}`);
      await page.locator(".feature-row", { hasText: "Box from Claude" }).waitFor({ timeout: 30_000 });
      await page.locator(".toast", { hasText: "Claude: added Box from Claude" }).waitFor({ timeout: 10_000 });
      await page.waitForTimeout(800);
      await shot("live-connected");
      // The first chat sees it too.
      let seen = "";
      for (let i = 0; i < 50 && !/Box from Claude/.test(seen); i++) {
        seen = await tool("describe_design");
        if (!/Box from Claude/.test(seen)) await page.waitForTimeout(100);
      }
      if (!/Box from Claude/.test(seen)) throw new Error("the first chat doesn't see the second chat's box");

      step = "Live with Claude: the user undoes it in the app";
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await page.locator(".feature-row", { hasText: "Box from Claude" }).waitFor({ state: "detached", timeout: 10_000 });
      const after = await page.locator(".feature-row:not(.datum)").count();
      if (after !== before) throw new Error(`after undo the feature list has ${after} features, not ${before}`);
      for (const chat of [chat1, chat2]) {
        let described = "";
        for (let i = 0; i < 50; i++) {
          described = await chat.tool("describe_design");
          if (!/Box from Claude/.test(described)) break;
          await page.waitForTimeout(100);
        }
        if (/Box from Claude/.test(described)) throw new Error("Claude still sees the box after the user undid it");
      }

      step = "Live with Claude: a chat started after connecting is linked by itself";
      const chat3 = startExtension("chat 3");
      chats.push(chat3);
      await chat3.ready();
      await chat3.waitStatus(/Live: connected/);
      // ...and when it stops, the others carry on.
      chat3.kill();
      await page.waitForTimeout(1500);
      await page.locator(".live-badge").waitFor();
      await chat1.waitStatus(/Live: connected/);

      step = "Live with Claude: disconnecting";
      await page.locator(".live-badge").click();
      await page.getByRole("button", { name: "Disconnect" }).click();
      await page.getByRole("button", { name: "Connect to Claude" }).waitFor();
      await chat1.waitStatus(/Live: not connected/, 10);
      await chat2.waitStatus(/Live: not connected/, 10);
      liveReport += `; live with 2 Claude chats: the second added a box to the open design (${before} → ${before + 1} features) and the first saw it, the user undid it and both saw that; a third chat started later was linked by itself, and dropped when it stopped`;

      // Safari's way: the tab opens the extension's small link window (http://127.0.0.1) and talks to it with
      // postMessage; the window opens the WebSockets. ?liveRelay makes any browser use it, so it's tested here for real.
      step = "Live with Claude through the link window (Safari's way)";
      {
        const relayContext = await browser.newContext({ viewport: { width: 1180, height: 760 } });
        try {
          const relayTab = await relayContext.newPage();
          relayTab.on("pageerror", (e) => consoleErrors.push(`(link window tab) ${e.message}`));
          await relayTab.goto(`http://localhost:4173${basePath}?smoke&liveRelay`);
          const connectButton = relayTab.getByRole("button", { name: "Connect to Claude" });
          await connectButton.waitFor({ timeout: 60_000 });
          const [linkWindow] = await Promise.all([relayTab.waitForEvent("popup", { timeout: 30_000 }), connectButton.click()]);
          await relayTab.locator(".live-badge").waitFor({ timeout: 60_000 });
          if (!/^http:\/\/127\.0\.0\.1:476(1[5-9]|2[0-4])\/juracad-relay$/.test(linkWindow.url())) throw new Error(`the link window is at ${linkWindow.url()}`);
          const windowText = await linkWindow.locator("#status").innerText();
          if (!/Keep this window open/.test(windowText)) throw new Error(`the link window says: ${windowText}`);
          await chat1.waitStatus(/Live: connected/);
          await chat2.waitStatus(/Live: connected/);
          await relayTab.locator(".live-badge").click();
          const relayDetails = relayTab.getByRole("dialog", { name: "Live with Claude" });
          await relayDetails.waitFor();
          const relayDetailsText = await relayDetails.innerText();
          if (!/2 Claude chats linked/.test(relayDetailsText) || !/keep it open/.test(relayDetailsText)) throw new Error(`the details (link window) say: ${relayDetailsText}`);
          await relayTab.keyboard.press("Escape");
          await relayDetails.waitFor({ state: "detached" });
          const viaWindow = await chat1.tool("add_feature", { type: "box", name: "Box via the link window", width: 5, depth: 5, height: 5, x: 30, y: 30, z: 0, operation: "new" });
          if (!/Live: this now shows/.test(viaWindow)) throw new Error(`add_feature through the link window didn't reach the app: ${viaWindow}`);
          await relayTab.locator(".feature-row", { hasText: "Box via the link window" }).waitFor({ timeout: 30_000 });
          // Closing the link window disconnects, and says why.
          await linkWindow.close();
          const closedNotice = relayTab.getByRole("dialog", { name: "Connect to Claude" });
          await closedNotice.waitFor({ timeout: 15_000 });
          if (!/window was closed/.test(await closedNotice.innerText())) throw new Error(`after closing the link window the app says: ${await closedNotice.innerText()}`);
          await chat1.waitStatus(/Live: not connected/, 10);
          await chat2.waitStatus(/Live: not connected/, 10);
          liveReport += "; through Safari's link window (a popup from the extension, forced with ?liveRelay): linked both chats, Claude added a box, and closing the window disconnected";
        } finally {
          await relayContext.close();
        }
      }

      // The real site is https and the link is ws:// — check Chromium allows that to 127.0.0.1 (it isn't
      // "mixed content", because 127.0.0.1 is this computer). A blank https page with a throwaway certificate.
      step = "Live with Claude: ws:// to 127.0.0.1 from an https page";
      const livePort = Number(/Live link ready on 127\.0\.0\.1:(\d+)/.exec(chat1.log())?.[1]);
      const certDir = mkdtempSync(join(tmpdir(), "juracad-smoke-cert-"));
      try {
        execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(certDir, "key.pem"), "-out", join(certDir, "cert.pem"), "-days", "1", "-subj", "/CN=localhost"], { stdio: "ignore" });
        const httpsServer = createHttpsServer({ key: await readFile(join(certDir, "key.pem")), cert: await readFile(join(certDir, "cert.pem")) }, (_req, res) => {
          res.writeHead(200, { "Content-Type": "text/html" });
          res.end("<!doctype html><title>https page</title><p>https</p>");
        });
        await new Promise((resolve) => httpsServer.listen(4443, "127.0.0.1", resolve));
        const context = await browser.newContext({ ignoreHTTPSErrors: true });
        try {
          const securePage = await context.newPage();
          await securePage.goto("https://localhost:4443/");
          const result = await securePage.evaluate(
            (port) =>
              new Promise((resolve) => {
                let ws;
                try {
                  ws = new WebSocket(`ws://127.0.0.1:${port}/juracad-live`, "juracad-live.1");
                } catch (e) {
                  resolve(`refused: ${e.message}`);
                  return;
                }
                ws.onopen = () => {
                  resolve(`open (secure context: ${window.isSecureContext})`);
                  ws.close();
                };
                ws.onerror = () => resolve("error");
                setTimeout(() => resolve("timed out"), 15_000);
              }),
            livePort,
          );
          if (!result.startsWith("open")) throw new Error(`an https page couldn't open ws://127.0.0.1:${livePort}: ${result}`);
          liveReport += `; an https page opened ws://127.0.0.1 (${result})`;
        } finally {
          await context.close();
          httpsServer.close();
        }
      } finally {
        rmSync(certDir, { recursive: true, force: true });
      }
    } finally {
      chats.forEach((c) => c.kill());
      rmSync(designs, { recursive: true, force: true });
    }
  }

  step = "starting a sketch and picking the Top plane";
  await page.getByRole("button", { name: "Sketch", exact: true }).click();
  await page.waitForSelector(".sketch-panel");
  await page.locator(".feature-row.datum", { hasText: "Top" }).click();
  await page.waitForFunction(() => document.querySelector(".sketch-plane-row")?.textContent?.includes("Top plane"));
  await page.waitForTimeout(600); // camera turns to look down on the sketch
  const vp = await page.locator(".viewport").boundingBox();
  const cx = vp.x + vp.width / 2;
  const cy = vp.y + vp.height / 2;

  step = "a new sketch starts with Select; right-click on empty space hides and shows constraints";
  {
    const startTool = await page.evaluate(() => window.juracadStore.getState().sketch?.tool);
    if (startTool !== "select") throw new Error(`a new sketch started with the ${startTool} tool, not Select`);
    for (const [label, want] of [["Hide all constraints", false], ["Show all constraints", true]]) {
      await page.mouse.click(cx + 150, cy - 100, { button: "right" });
      await page.getByRole("menuitem", { name: label }).click({ timeout: 10_000 });
      await page.waitForFunction((w) => JSON.parse(localStorage.getItem("juracad.sketchView") ?? "{}").constraints === w, want, { timeout: 5_000 });
    }
  }

  step = "drawing a rectangle";
  await page.keyboard.press("r");
  await page.mouse.click(cx - 90, cy + 60);
  await page.mouse.move(cx + 40, cy - 20, { steps: 4 });
  await page.mouse.click(cx + 90, cy - 60);
  await page.waitForFunction(() => document.querySelector(".sketch-status")?.textContent?.includes("1 closed shape"));
  // Its sizes are offered straight away; Esc skips them.
  await page.locator(".dimension-editor input").waitFor({ timeout: 5_000 });
  await page.keyboard.press("Escape");
  await page.locator(".dimension-editor").waitFor({ state: "detached", timeout: 5_000 });

  step = "dimensioning the rectangle's width by typing";
  await page.keyboard.press("d");
  await page.mouse.click(cx + 30, cy + 60); // the bottom edge
  await page.mouse.click(cx + 30, cy + 110); // where the value goes
  const editor = page.locator(".dimension-editor input");
  await editor.waitFor();
  await editor.fill("50");
  await editor.press("Enter");
  await page.waitForFunction(() => [...document.querySelectorAll(".dimension-label")].some((e) => e.textContent === "50"));

  step = "adding a circle inside (it becomes a hole)";
  await page.keyboard.press("c");
  await page.mouse.click(cx, cy);
  await page.mouse.click(cx + 20, cy);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelector(".sketch-status")?.textContent?.includes("1 closed shape"));
  const sketchStatusText = await page.locator(".sketch-status").innerText();
  await shot("sketch");

  step = "finishing the sketch";
  await page.locator(".sketch-panel").getByRole("button", { name: "Accept" }).click();
  await page.waitForSelector(".sketch-panel", { state: "detached" });

  step = "extruding the sketch";
  await page.getByRole("button", { name: "Extrude", exact: true }).click();
  await page.getByRole("radio", { name: "New" }).click();
  await page.locator("#param-depth").fill("15");
  step = "clicking an area of the sketch in the 3D view (the disc in the plate's hole)";
  await page.evaluate(() => window.juracadViewport.current.fit(false));
  await page.waitForTimeout(300);
  const areaSpots = await page.evaluate(() => window.juracadViewport.current.areaScreenPoints());
  if (areaSpots.length !== 2) throw new Error(`expected 2 clickable areas in the 3D view, got ${areaSpots.length}`);
  const disc = areaSpots.reduce((a, b) => (b.box < a.box ? b : a));
  const discKind = await page.evaluate(([x, y]) => window.juracadViewport.current.pickKindAt(x, y), [disc.x, disc.y]);
  if (discKind !== "sketchArea") throw new Error(`a click on the disc would pick ${discKind}, not the sketch area`);
  const vpBox = await page.locator(".viewport").boundingBox();
  await page.mouse.click(vpBox.x + disc.x, vpBox.y + disc.y);
  // The 2D map opens by itself and agrees; the feature remembers just the disc (its size is π × r²).
  await page.waitForFunction(() => document.querySelector(".area-picker")?.textContent?.includes("1 area picked"));
  const clickedAreas = await page.evaluate(() => window.juracadStore.getState().editing.draft.areas);
  if (clickedAreas?.length !== 1 || !(clickedAreas[0][2] > 0)) throw new Error(`expected one picked area, got ${JSON.stringify(clickedAreas)}`);
  const pickedInMap = await page.locator(".area-map .area-shape.picked").count();
  if (pickedInMap !== 1) throw new Error(`the 2D map shows ${pickedInMap} picked areas, expected 1`);
  await shot("area-clicked");
  // Clicking it again leaves it out: back to every closed shape.
  await page.mouse.click(vpBox.x + disc.x, vpBox.y + disc.y);
  await page.waitForFunction(() => !window.juracadStore.getState().editing.draft.areas);

  step = "picking an area in the extrude dialog, then going back to all closed shapes";
  if ((await page.locator(".area-map").count()) === 0) await page.getByRole("button", { name: "pick them on a map…" }).click();
  const areaShapes = page.locator(".area-map .area-shape");
  await areaShapes.first().waitFor({ timeout: 10_000 });
  const areaCount = await areaShapes.count();
  if (areaCount !== 2) throw new Error(`expected 2 areas (the plate and the disc in its hole), got ${areaCount}`);
  // With nothing picked, only the plate is shaded as used (the disc is a hole).
  const usedCount = await page.locator(".area-map .area-shape.all").count();
  if (usedCount !== 1) throw new Error(`expected only the plate to show as used, got ${usedCount} areas`);
  await areaShapes.nth(1).click(); // the disc (smaller areas are drawn on top)
  await page.waitForFunction(() => document.querySelector(".area-picker")?.textContent?.includes("1 area picked"));
  await page.getByRole("button", { name: "Use all closed shapes" }).click();
  await page.waitForFunction(() => document.querySelector(".area-picker")?.textContent?.includes("Using every closed shape"));

  step = "dragging the Extrude's depth arrow (a manipulator)";
  {
    await page.waitForFunction(() => window.juracadViewport.current.manipulatorsShown().some((m) => m.id === "depth"), null, { timeout: 30_000 });
    // (Looking straight down at the sketch the arrow points at you and can't be grabbed: turn to the usual 3D view.)
    await page.evaluate(() => {
      window.juracadViewport.current.setView("iso", false);
      window.juracadViewport.current.fit(false);
    });
    await page.waitForTimeout(300);
    const plan = await page.evaluate(() => {
      const v = window.juracadViewport.current;
      const m = v.manipulatorsShown().find((x) => x.id === "depth");
      const on = v.manipulatorOnScreen("depth");
      const at = (k) => v.worldToScreen(m.origin.map((c, i) => c + m.dir[i] * k));
      const a = at(m.value);
      const b = at(m.value + 1);
      const perMm = Math.hypot(b.x - a.x, b.y - a.y);
      const grab = { x: on.foot.x * 0.4 + on.tip.x * 0.6, y: on.foot.y * 0.4 + on.tip.y * 0.6 };
      return { grab, dir: [(b.x - a.x) / perMm, (b.y - a.y) / perMm], perMm, mmPerPixel: v.mmPerPixel(), handle: v.triadHandleAt(grab.x, grab.y), start: m.value };
    });
    if (plan.handle?.kind !== "manip" || plan.handle.id !== "depth") throw new Error(`the depth arrow isn't under its own middle on screen (found ${JSON.stringify(plan.handle)})`);
    if (!(plan.perMm > 0.3)) throw new Error(`the depth arrow is seen almost end-on (${plan.perMm} px per mm)`);
    const stepsBefore = await page.evaluate(() => window.juracadStore.getState().draftSteps?.drafts.length ?? 0);
    const vp = await page.locator(".viewport canvas").first().boundingBox();
    const pixels = 60;
    await page.mouse.move(vp.x + plan.grab.x, vp.y + plan.grab.y);
    await page.mouse.down();
    for (let k = 1; k <= 6; k++) await page.mouse.move(vp.x + plan.grab.x + (plan.dir[0] * pixels * k) / 6, vp.y + plan.grab.y + (plan.dir[1] * pixels * k) / 6);
    // While dragging, the box follows live.
    const live = Number.parseFloat(await page.locator("#param-depth").inputValue());
    await page.mouse.up();
    // The step a drag snaps to (manipStep in manipulatorDrag.ts): 1 mm at usual zooms.
    const least = 4 * plan.mmPerPixel;
    const fine = [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 50, 100, 500, 1000].find((x) => x >= least) ?? 1000;
    const step = least * 10 < 1 ? fine : Math.max(fine, 1);
    const expected = Math.round((plan.start + pixels / plan.perMm) / step) * step;
    const typed = Number.parseFloat(await page.locator("#param-depth").inputValue());
    if (!(Math.abs(typed - expected) <= step) || typed !== live || !(typed > plan.start)) {
      throw new Error(`dragging the depth arrow ${pixels} px (${(pixels / plan.perMm).toFixed(2)} mm) put ${typed} in Depth (live ${live}; expected about ${expected}, steps of ${step})`);
    }
    if (Math.abs(typed / step - Math.round(typed / step)) > 1e-6) throw new Error(`the dragged depth ${typed} isn't a whole number of ${step} mm steps`);
    const stepsAfter = await page.evaluate(() => window.juracadStore.getState().draftSteps?.drafts.length ?? 0);
    if (stepsAfter !== stepsBefore + 1) throw new Error(`one drag of the depth arrow made ${stepsAfter - stepsBefore} undo steps in the dialog`);
    await shot("extrude-arrow");
    // Ctrl+Z (the dialog's own undo) takes the drag back.
    await page.keyboard.press("Control+z");
    await page.waitForFunction(() => window.juracadStore.getState().editing?.draft.params.depth === "15", null, { timeout: 5_000 }).catch(async () => {
      throw new Error(`Ctrl+Z didn't put Depth back to 15 (it says ${await page.locator("#param-depth").inputValue()})`);
    });
  }
  step = "extruding the sketch";
  await page.getByRole("button", { name: "Accept" }).click();
  await page.waitForFunction(() => document.querySelector(".part-list")?.textContent?.includes("Part 2"), null, { timeout: 30_000 });
  const failedAfterExtrude = await page.locator(".feature-row.failed").count();
  if (failedAfterExtrude > 0) throw new Error(`${failedAfterExtrude} feature(s) failed after extruding`);
  await page.keyboard.press("Shift+Digit7");
  await page.keyboard.press("f");
  await page.waitForTimeout(600);
  await shot("extruded");

  step = "checking the extruded part";
  await page.getByRole("button", { name: "Check model" }).click();
  await page.waitForSelector(".check-headline", { timeout: 30_000 });
  const extrudeCheck = await page.locator(".check-report").innerText();
  if (!/Part 2/.test(extrudeCheck)) throw new Error(`check report didn't include Part 2: ${extrudeCheck}`);
  await page.getByRole("button", { name: "Close", exact: true }).first().click();

  step = "showing and hiding the extruded sketch and the Top plane with their eyes";
  {
    const sketchInfo = () =>
      page.evaluate(() => {
        // The sketch just extruded (the last one so far).
        const f = window.juracadStore.getState().history.present.features.filter((x) => x.type === "sketch").at(-1);
        window.__smokeSketch = f.id;
        return { name: f.name, visible: f.visible };
      });
    const { name: sketchName, visible: before } = await sketchInfo();
    // Used by the extrude, so (as in Onshape) it hid by itself: its eye offers to show it.
    if (before !== undefined) throw new Error(`the sketch's visibility was set before anyone clicked its eye: ${before}`);
    const sketchRow = page.locator(".feature-row:not(.datum)", { hasText: sketchName }).first();
    await sketchRow.getByRole("button", { name: `Show ${sketchName}` }).click();
    await page.waitForFunction(() => window.juracadStore.getState().history.present.features.find((x) => x.type === "sketch" && x.id === window.__smokeSketch).visible === true);
    await sketchRow.hover();
    await sketchRow.getByRole("button", { name: `Hide ${sketchName}` }).click();
    await page.waitForFunction(() => window.juracadStore.getState().history.present.features.find((x) => x.type === "sketch" && x.id === window.__smokeSketch).visible === false);
    // Right-click: Show all sketches.
    await sketchRow.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Show all sketches" }).click();
    await page.waitForFunction(() => window.juracadStore.getState().history.present.features.filter((x) => x.type === "sketch").every((x) => x.visible === true));
    // The Top plane: hide it, then show it again (saved in the design).
    const topRow = page.locator(".feature-row.datum", { hasText: "Top" });
    await topRow.hover();
    await topRow.getByRole("button", { name: "Hide Top" }).click();
    await page.waitForFunction(() => window.juracadStore.getState().history.present.hiddenDatums?.includes("Top"));
    await topRow.getByRole("button", { name: "Show Top" }).click();
    await page.waitForFunction(() => !window.juracadStore.getState().history.present.hiddenDatums);
    // Undo all five changes: the sketch is back to automatic (hidden, as it's used) for the steps after this.
    await page.evaluate(() => {
      const st = window.juracadStore.getState();
      for (let i = 0; i < 5; i++) st.undo();
    });
    await page.waitForFunction(
      () =>
        window.juracadStore.getState().history.present.features.find((x) => x.type === "sketch" && x.id === window.__smokeSketch).visible === undefined &&
        !window.juracadStore.getState().history.present.hiddenDatums,
    );
    if ((await page.locator(".feature-row.failed").count()) > 0) throw new Error("a feature failed after undoing the show/hide steps");
  }

  step = "pressing P to hide and show all planes, then undoing it";
  {
    await page.evaluate(() => document.activeElement?.blur?.());
    const datums = () => page.evaluate(() => JSON.stringify(window.juracadStore.getState().history.present.hiddenDatums ?? []));
    const steps = await page.evaluate(() => window.juracadStore.getState().history.past.length);
    await page.keyboard.press("p");
    await page.waitForFunction(() => JSON.stringify(window.juracadStore.getState().history.present.hiddenDatums) === JSON.stringify(["Top", "Front", "Right"]));
    // The Origin is left alone (as in Onshape), and the rows show the planes as hidden.
    if ((await page.locator(".feature-row.datum.hidden", { hasText: "Top" }).count()) !== 1) throw new Error("the Top row didn't show as hidden after P");
    await page.keyboard.press("p");
    await page.waitForFunction(() => !window.juracadStore.getState().history.present.hiddenDatums);
    const after = await page.evaluate(() => window.juracadStore.getState().history.past.length);
    if (after !== steps + 2) throw new Error(`P should be one undo step each time: ${steps} → ${after}`);
    // Undo: back to hidden (the second press), then shown again (the first).
    await page.keyboard.press("Control+z");
    await page.waitForFunction(() => window.juracadStore.getState().history.present.hiddenDatums?.length === 3);
    await page.keyboard.press("Control+z");
    await page.waitForFunction(() => !window.juracadStore.getState().history.present.hiddenDatums);
    if ((await datums()) !== "[]") throw new Error(`planes weren't all shown after undo: ${await datums()}`);
  }

  step = "filleting the edges of a face";
  await page.keyboard.press("Shift+Digit5");
  await page.keyboard.press("f");
  await page.waitForTimeout(600);
  const area = await page.locator(".viewport").boundingBox();
  await page.mouse.click(area.x + area.width * 0.5, area.y + area.height * 0.5);
  await page.waitForTimeout(300);
  await page.keyboard.press("Shift+KeyF");
  await page.waitForSelector(".feature-dialog .pick-list li", { timeout: 5_000 });
  const pickCount = await page.locator(".feature-dialog .pick-list li").count();
  await page.locator("#param-radius").fill("1");
  await page.getByRole("button", { name: "Accept" }).click();
  await page.waitForSelector(".feature-row:not(.datum) >> text=Fillet 1", { timeout: 10_000 });
  await page.waitForTimeout(2_000);
  const failedAfterFillet = await page.locator(".feature-row.failed").count();
  if (failedAfterFillet > 0) {
    const why = await page.locator(".feature-row.failed").first().getAttribute("title");
    throw new Error(`the fillet failed: ${why}`);
  }
  await page.keyboard.press("Shift+Digit7");
  await page.keyboard.press("f");
  await page.waitForTimeout(600);
  await shot("filleted");

  step = "deleting the sketch with the features that use it (Delete with dependents…), then undoing it";
  {
    const before = await page.evaluate(() => {
      const st = window.juracadStore.getState();
      const fs = st.history.present.features;
      const sk = fs.find((f) => f.id === window.__smokeSketch);
      const ex = fs.find((f) => f.sketchRef === sk.id);
      const fillet = fs.find((f) => f.name === "Fillet 1");
      return { names: fs.map((f) => f.name), sketch: sk.name, extrude: ex?.name, extrudeId: ex?.id, filletOn: (fillet?.picks ?? []).map((p) => p.partId.split(/[~@]/)[0]), steps: st.history.past.length };
    });
    if (!before.extrude) throw new Error(`no extrude uses ${before.sketch}`);
    // Round one straight edge of the extruded part too (Fillet 2), so it's sketch → extrude → fillet.
    await page.keyboard.press("Escape");
    const edgeAt = await page.evaluate((id) => {
      const v = window.juracadViewport.current;
      for (let i = 0; i < 400; i++) {
        const at = v.screenPointOnEdge(id, i);
        if (!at) break;
        if (v.pickKindAt(at.x, at.y) === "edge:LINE" && v.pickPartAt(at.x, at.y) === id) return at;
      }
      return null;
    }, before.extrudeId);
    if (!edgeAt) throw new Error(`couldn't find a straight edge of ${before.extrude}'s part to click`);
    await page.locator(".viewport-canvas").click({ position: edgeAt });
    await page.waitForTimeout(300);
    await page.keyboard.press("Shift+KeyF");
    await page.waitForSelector(".feature-dialog .pick-list li", { timeout: 5_000 });
    await page.locator("#param-radius").fill("0.5");
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForSelector(".feature-row:not(.datum) >> text=Fillet 2", { timeout: 10_000 });
    await page.waitForTimeout(2_000);
    if ((await page.locator(".feature-row.failed").count()) > 0) throw new Error(`Fillet 2 failed: ${await page.locator(".feature-row.failed").first().getAttribute("title")}`);
    const fillet2On = await page.evaluate(() => (window.juracadStore.getState().history.present.features.find((f) => f.name === "Fillet 2")?.picks ?? []).map((p) => p.partId.split(/[~@]/)[0]));
    if (!fillet2On.length || fillet2On.some((id) => id !== before.extrudeId)) throw new Error(`Fillet 2 should round ${before.extrude}'s part, not ${fillet2On.join(", ")}`);
    before.names.push("Fillet 2");
    before.steps += 1;
    // Fillet 1 goes too when every edge it rounds is on the extrude's part (else it rounds the box, and stays).
    const filletGoes = before.filletOn.length > 0 && before.filletOn.every((id) => id === before.extrudeId);
    await page.locator(".feature-row:not(.datum)", { hasText: before.sketch }).first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete with dependents…" }).click();
    await page.waitForSelector(".delete-question");
    const question = await page.locator(".delete-question").innerText();
    const expected = filletGoes ? `Delete ${before.sketch} and the 3 features that use it: ${before.extrude}, Fillet 1 and Fillet 2?` : `Delete ${before.sketch} and the 2 features that use it: ${before.extrude} and Fillet 2?`;
    if (question !== expected) throw new Error(`the Delete question should be "${expected}", not "${question}"`);
    await page.locator(".modal-footer .primary-button").click();
    const gone = [before.sketch, before.extrude, ...(filletGoes ? ["Fillet 1"] : []), "Fillet 2"];
    await page.waitForFunction((g) => !window.juracadStore.getState().history.present.features.some((f) => g.includes(f.name)), gone);
    const after = await page.evaluate(() => ({ names: window.juracadStore.getState().history.present.features.map((f) => f.name), steps: window.juracadStore.getState().history.past.length }));
    if (after.names.length !== before.names.length - gone.length) throw new Error(`expected exactly ${gone.join(", ")} to go: ${before.names.join(", ")} → ${after.names.join(", ")}`);
    console.log(`Delete with dependents removed ${gone.join(", ")} in one step${filletGoes ? "" : " (Fillet 1 rounds another part's edges, so it stayed)"}.`);
    if (after.steps !== before.steps + 1) throw new Error(`Delete with dependents should be one undo step: ${before.steps} → ${after.steps}`);
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press("Control+z");
    await page.waitForFunction((n) => JSON.stringify(window.juracadStore.getState().history.present.features.map((f) => f.name)) === n, JSON.stringify(before.names));
    await page.waitForFunction(() => document.querySelector(".part-list")?.textContent?.includes("Part 2"), null, { timeout: 30_000 });
    await page.waitForTimeout(1_500);
    if ((await page.locator(".feature-row.failed").count()) > 0) throw new Error("a feature failed after undoing Delete with dependents");
    // And take Fillet 2 off again, so the steps after this see the design as before.
    await page.keyboard.press("Control+z");
    await page.waitForFunction(() => !window.juracadStore.getState().history.present.features.some((f) => f.name === "Fillet 2"));
    await page.waitForTimeout(1_500);
  }

  step = "editing an early feature: the Part Studio rolled back to it, then Final ticked shows everything";
  {
    const plan = await page.evaluate(() => {
      const fs = window.juracadStore.getState().history.present.features;
      const ex = fs.find((f) => f.sketchRef === window.__smokeSketch && f.type === "extrude");
      const at = fs.indexOf(ex);
      const early = fs.slice(0, at).find((f) => f.type !== "sketch" && !f.suppressed);
      return ex && early ? { early: early.id, earlyName: early.name, extrude: ex.id } : null;
    });
    if (!plan) throw new Error("no earlier feature before the extrude to edit");
    const shows = (id) => page.evaluate((x) => window.juracadStore.getState().parts.some((p) => p.id.split(/[~@]/)[0] === x), id);
    if (!(await shows(plan.extrude))) throw new Error("the extruded part should be shown before editing");
    await page.evaluate(() => window.juracadStore.getState().setShowFinal(false));
    await page.evaluate((id) => window.juracadStore.getState().startEdit(id), plan.early);
    await page.waitForSelector(".feature-dialog .final-toggle", { timeout: 10_000 });
    await page.waitForFunction((x) => !window.juracadStore.getState().parts.some((p) => p.id.split(/[~@]/)[0] === x) && !window.juracadStore.getState().rebuildBusy, plan.extrude, { timeout: 60_000 });
    if ((await page.locator(".feature-row.rolled-back").count()) === 0) throw new Error("the features after the one being edited should look rolled back");
    await page.locator(".feature-dialog .final-toggle input").check();
    await page.waitForFunction((x) => window.juracadStore.getState().parts.some((p) => p.id.split(/[~@]/)[0] === x) && !window.juracadStore.getState().rebuildBusy, plan.extrude, { timeout: 60_000 });
    if ((await page.locator(".feature-row.rolled-back").count()) !== 0) throw new Error("with Final ticked nothing should look rolled back");
    console.log(`Editing ${plan.earlyName}: later parts hidden with Final off, shown with Final ticked.`);
    // Untick (the usual) and close: the whole design comes back.
    await page.locator(".feature-dialog .final-toggle input").uncheck();
    await page.locator(".feature-dialog .dialog-cancel").click();
    await page.waitForFunction((x) => !window.juracadStore.getState().editing && window.juracadStore.getState().parts.some((p) => p.id.split(/[~@]/)[0] === x) && !window.juracadStore.getState().rebuildBusy, plan.extrude, { timeout: 60_000 });
    await page.waitForTimeout(1_000);
    if ((await page.locator(".feature-row.failed").count()) > 0) throw new Error("a feature failed after closing the edit");
  }

  step = "sketching a profile with a construction line to spin around";
  await page.getByRole("button", { name: "Sketch", exact: true }).click();
  await page.waitForSelector(".sketch-panel");
  await page.locator(".feature-row.datum", { hasText: "Front" }).click();
  await page.waitForFunction(() => document.querySelector(".sketch-plane-row")?.textContent?.includes("Front plane"));
  await page.waitForTimeout(600);
  await page.keyboard.press("q"); // new shapes are construction geometry
  await page.keyboard.press("l");
  await page.mouse.click(cx - 120, cy - 80);
  await page.mouse.click(cx - 120, cy + 80);
  await page.keyboard.press("Escape"); // stop the chain of lines
  await page.keyboard.press("Escape"); // leave the line tool
  await page.keyboard.press("Escape"); // clear any selection
  await page.keyboard.press("q"); // back to normal shapes
  await page.keyboard.press("r");
  await page.mouse.click(cx - 60, cy + 50);
  await page.mouse.move(cx, cy, { steps: 4 });
  await page.mouse.click(cx + 20, cy - 50);
  await page.waitForFunction(() => document.querySelector(".sketch-status")?.textContent?.includes("1 closed shape"));
  await page.locator(".sketch-panel").getByRole("button", { name: "Accept" }).click();
  await page.waitForSelector(".sketch-panel", { state: "detached" });

  step = "revolving the sketch";
  await tool("Revolve");
  const axisChoice = await page.locator("#revolve-axis option:checked").innerText();
  if (!/Construction line/.test(axisChoice)) throw new Error(`revolve didn't pick the construction line, it picked "${axisChoice}"`);
  await page.getByRole("radio", { name: "New" }).click();
  await page.getByRole("button", { name: "Accept" }).click();
  await page.waitForFunction(() => document.querySelector(".part-list")?.textContent?.includes("Part 3"), null, { timeout: 30_000 });
  const failedAfterRevolve = await page.locator(".feature-row.failed").count();
  if (failedAfterRevolve > 0) {
    const why = await page.locator(".feature-row.failed").first().getAttribute("title");
    throw new Error(`the revolve failed: ${why}`);
  }
  await page.keyboard.press("Shift+Digit7");
  await page.keyboard.press("f");
  await page.waitForTimeout(600);
  await shot("revolved");

  step = "repeating the revolve with a linear pattern";
  await tool("Linear pattern");
  await page.waitForSelector(".feature-dialog .pick-list li", { timeout: 5_000 });
  const patternSource = await page.locator(".feature-dialog .pick-list li").first().innerText();
  {
    // Its first box (How many, far down) has the focus, yet the dialog's name, Accept and Cancel stay in sight.
    const seen = await page.evaluate(() => {
      const d = document.querySelector(".feature-dialog").getBoundingClientRect();
      const h = document.querySelector(".feature-dialog-header").getBoundingClientRect();
      return { focus: document.activeElement?.id, top: h.top - d.top };
    });
    if (seen.focus !== "param-count" || Math.abs(seen.top) > 2) throw new Error(`opening Linear pattern hid its Accept button (${JSON.stringify(seen)})`);
  }
  await page.locator("#param-count").fill("2");
  await page.locator("#param-spacing").fill("80");
  // Skipping copy 2 of 2 would leave nothing: explained, and not kept.
  await page.locator("#pattern-skip").fill("2");
  await page.waitForSelector(".feature-dialog >> text=That skips every copy", { timeout: 5_000 });
  await page.locator("#pattern-skip").fill("");
  await page.getByRole("button", { name: "Accept" }).click();
  await page.waitForSelector(".feature-row:not(.datum) >> text=Linear pattern 1", { timeout: 10_000 });
  await page.waitForTimeout(2_000);
  const failedAfterPattern = await page.locator(".feature-row.failed").count();
  if (failedAfterPattern > 0) {
    const why = await page.locator(".feature-row.failed").first().getAttribute("title");
    throw new Error(`the pattern failed: ${why}`);
  }
  await page.keyboard.press("f");
  await page.waitForTimeout(600);
  await shot("patterned");

  step = "choosing a mirror plane by clicking a face";
  await tool("Mirror");
  const mirrorBox = '.feature-dialog fieldset[aria-label="Mirror plane"]';
  await page.waitForSelector(`${mirrorBox} >> text=Click a flat face, a plane or a sketch line in the view`, { timeout: 5_000 });
  if (!(await page.getByRole("button", { name: "Accept" }).isDisabled())) throw new Error("a mirror with no plane chosen could be accepted");
  {
    // A spot on a flat face that isn't under the dialog: look across the view, right of the dialog.
    const dialog = await page.locator(".feature-dialog").boundingBox();
    const canvasBox = await page.locator(".viewport-canvas").boundingBox();
    const free = await page.evaluate(({ left, w, h }) => {
      const v = window.juracadViewport.current;
      for (let y = h * 0.2; y < h * 0.9; y += 12) for (let x = left; x < w * 0.9; x += 12) if (v.pickKindAt(x, y) === "face:PLANE") return { x, y };
      return null;
    }, { left: dialog && canvasBox ? dialog.x + dialog.width - canvasBox.x + 20 : 300, w: canvasBox?.width ?? 800, h: canvasBox?.height ?? 600 });
    if (!free) throw new Error("couldn't find a flat face to click for the mirror plane");
    await page.locator(".viewport-canvas").click({ position: free });
    await page.waitForSelector(`${mirrorBox} .reference-chip >> text=Flat face of`, { timeout: 5_000 }).catch(async () => {
      const said = (await page.locator(".toast").allInnerTexts()).join(" / ");
      const box = await page.locator(mirrorBox).innerText();
      throw new Error(`clicking a flat face at (${Math.round(free.x)}, ${Math.round(free.y)}) didn't set the mirror plane. Box: ${box}. Toast: ${said || "none"}`);
    });
    await shot("mirrorplane");
    await page.locator(mirrorBox).getByRole("radio", { name: "Top" }).click();
    await page.waitForSelector(`${mirrorBox} .reference-chip >> text=Top plane`, { timeout: 5_000 });
    await page.getByRole("button", { name: "Clear the mirror plane" }).click();
    await page.waitForSelector(`${mirrorBox} >> text=Click a flat face, a plane or a sketch line in the view`, { timeout: 5_000 });
    await page.getByRole("button", { name: "Cancel" }).click();
  }

  step = "choosing a circular pattern's axis";
  await tool("Circular pattern");
  const axisBox = '.feature-dialog fieldset[aria-label="Axis"]';
  await page.waitForSelector(`${axisBox} >> text=Click a round face, an edge or a sketch line in the view`, { timeout: 5_000 });
  await page.locator(axisBox).getByRole("radio", { name: "Z" }).click();
  await page.waitForSelector(`${axisBox} .reference-chip >> text=Z axis`, { timeout: 5_000 });
  await page.getByRole("button", { name: "Cancel" }).click();

  step = "opening the hole tool";
  await tool("Hole");
  await page.waitForSelector(".feature-dialog >> text=Where and what");
  await page.locator("#hole-standard").selectOption("M4");
  if ((await page.locator("#param-diameter").inputValue()) !== "4.5") throw new Error("choosing M4 didn't fill in the 4.5 mm clearance size");
  await page.getByRole("radio", { name: "Tapped" }).click();
  if ((await page.locator("#param-diameter").inputValue()) !== "3.3") throw new Error("tapped M4 should be a 3.3 mm drill");
  await page.getByRole("radio", { name: "Up to next" }).click();
  if ((await page.locator("#param-depth").count()) !== 0) throw new Error("up to next shouldn't ask for a depth");
  if ((await page.locator("#param-threadDepth").count()) !== 1) throw new Error("a tapped hole should have a thread depth box");
  await page.getByLabel("Model the thread (for 3D printing)").check();
  step = "giving the hole a printed sliding fit";
  {
    // A tapped hole isn't offered one (it says why); a clearance hole is.
    await page.waitForSelector(".printed-fit:has-text(\"Printed fits are for plain holes\")", { timeout: 5_000 });
    await page.getByRole("radio", { name: "Clearance" }).click();
    const varsBefore = await page.evaluate(() => (window.juracadStore.getState().history.present.variables ?? []).length);
    await page.locator("#hole-printed-fit").selectOption("sliding");
    const fitted = await page.locator("#param-diameter").inputValue();
    if (fitted !== "4 mm + 0.3 mm") throw new Error(`a sliding printed fit on M4 made the size "${fitted}"`);
    await page.waitForSelector(".printed-fit >> text=Hole 4.3 mm across", { timeout: 5_000 });
    // The fit variables only come in when the hole is accepted.
    const varsNow = await page.evaluate(() => (window.juracadStore.getState().history.present.variables ?? []).length);
    if (varsNow !== varsBefore) throw new Error("choosing a printed fit changed the design's variables before Accept");
    await page.getByRole("button", { name: "Cancel" }).click();
  }

  step = "dragging a Hole's depth arrow, then typing its depth by the arrow";
  {
    await tool("Hole");
    await page.waitForSelector(".feature-dialog >> text=Where and what");
    // A sketch with somewhere to drill (a point or a circle's centre).
    const sketchSelect = page.getByLabel("Sketch with the hole positions");
    const choices = await sketchSelect.locator("option").evaluateAll((os) => os.map((o) => o.value).filter(Boolean));
    let found = false;
    for (const value of choices) {
      await sketchSelect.selectOption(value);
      if (await page.locator(".feature-dialog >> text=one at each point and circle centre").count()) {
        found = true;
        break;
      }
    }
    if (!found) throw new Error("no sketch with points or circles to drill at");
    await page.getByRole("radio", { name: "To a depth" }).click();
    await page.locator("#param-depth").fill("10");
    await page.waitForFunction(() => window.juracadViewport.current.manipulatorsShown().some((m) => m.id === "depth" && !m.locked && m.value === 10), null, { timeout: 30_000 });
    await page.evaluate(() => {
      window.juracadViewport.current.setView("iso", false);
      window.juracadViewport.current.fit(false);
    });
    await page.waitForTimeout(300);
    const plan = await page.evaluate(() => {
      const v = window.juracadViewport.current;
      const m = v.manipulatorsShown().find((x) => x.id === "depth");
      const on = v.manipulatorOnScreen("depth");
      const at = (k) => v.worldToScreen(m.origin.map((c, i) => c + m.dir[i] * k));
      const a = at(m.value);
      const b = at(m.value + 1);
      const perMm = Math.hypot(b.x - a.x, b.y - a.y);
      const grab = { x: on.foot.x * 0.4 + on.tip.x * 0.6, y: on.foot.y * 0.4 + on.tip.y * 0.6 };
      return { grab, dir: [(b.x - a.x) / perMm, (b.y - a.y) / perMm], perMm, handle: v.triadHandleAt(grab.x, grab.y), down: m.dir[2] };
    });
    if (plan.handle?.kind !== "manip" || plan.handle.id !== "depth") throw new Error(`the hole's depth arrow isn't under its own middle on screen (found ${JSON.stringify(plan.handle)})`);
    if (!(plan.down < -0.99)) throw new Error(`the hole's depth arrow should point down into the part (its direction's z is ${plan.down})`);
    const stepsBefore = await page.evaluate(() => window.juracadStore.getState().draftSteps?.drafts.length ?? 0);
    const vp = await page.locator(".viewport canvas").first().boundingBox();
    const pixels = 50;
    await page.mouse.move(vp.x + plan.grab.x, vp.y + plan.grab.y);
    await page.mouse.down();
    for (let k = 1; k <= 5; k++) await page.mouse.move(vp.x + plan.grab.x + (plan.dir[0] * pixels * k) / 5, vp.y + plan.grab.y + (plan.dir[1] * pixels * k) / 5);
    await page.mouse.up();
    const dragged = Number.parseFloat(await page.locator("#param-depth").inputValue());
    if (!(dragged > 10)) throw new Error(`dragging the hole's depth arrow ${pixels} px deeper left Depth at ${dragged}`);
    const stepsAfter = await page.evaluate(() => window.juracadStore.getState().draftSteps?.drafts.length ?? 0);
    if (stepsAfter !== stepsBefore + 1) throw new Error(`one drag of the hole's depth arrow made ${stepsAfter - stepsBefore} undo steps in the dialog`);
    await shot("hole-arrow");
    // Double-click the arrow: a box by its tip to type the depth in (a sum is fine), Enter sets it.
    await page.waitForTimeout(500);
    const on2 = await page.evaluate(() => window.juracadViewport.current.manipulatorOnScreen("depth"));
    const mid = { x: on2.foot.x * 0.4 + on2.tip.x * 0.6, y: on2.foot.y * 0.4 + on2.tip.y * 0.6 };
    await page.mouse.dblclick(vp.x + mid.x, vp.y + mid.y);
    const box = page.locator(".manip-edit input");
    await box.waitFor({ timeout: 5_000 }).catch(() => {
      throw new Error("double-clicking the hole's depth arrow didn't open a box to type the depth in");
    });
    if (Number.parseFloat(await box.inputValue()) !== dragged) throw new Error(`the box by the arrow starts with "${await box.inputValue()}", not the depth ${dragged}`);
    await box.fill("12 + 3");
    await box.press("Enter");
    await page.waitForFunction(() => window.juracadStore.getState().editing?.draft.params.depth === "12 + 3", null, { timeout: 5_000 }).catch(async () => {
      throw new Error(`typing "12 + 3" by the arrow didn't set Depth (it says ${await page.locator("#param-depth").inputValue()})`);
    });
    if (await page.locator(".manip-edit").count()) throw new Error("the box by the arrow stayed open after Enter");
    if ((await page.evaluate(() => window.juracadStore.getState().draftSteps?.drafts.length ?? 0)) !== stepsAfter + 1) throw new Error("typing by the arrow wasn't one step of the dialog's undo");
    // A sum can't be dragged: the arrow is greyed (and the arrow's foot moved to 15 mm down).
    await page.waitForFunction(() => window.juracadViewport.current.manipulatorsShown().some((m) => m.id === "depth" && m.locked && m.value === 15), null, { timeout: 30_000 });
    // Esc in the box closes it and changes nothing.
    const on3 = await page.evaluate(() => window.juracadViewport.current.manipulatorOnScreen("depth"));
    await page.mouse.dblclick(vp.x + on3.foot.x * 0.4 + on3.tip.x * 0.6, vp.y + on3.foot.y * 0.4 + on3.tip.y * 0.6);
    await box.waitFor({ timeout: 5_000 });
    if ((await box.inputValue()) !== "12 + 3") throw new Error(`the box by a greyed arrow starts with "${await box.inputValue()}", not its sum`);
    await box.fill("99");
    await box.press("Escape");
    if (await page.locator(".manip-edit").count()) throw new Error("Esc didn't close the box by the arrow");
    if (!(await page.locator(".feature-dialog").count())) throw new Error("Esc in the box by the arrow closed the Hole dialog");
    if ((await page.evaluate(() => window.juracadStore.getState().editing?.draft.params.depth)) !== "12 + 3") throw new Error("Esc in the box by the arrow changed the depth");
    // Ctrl+Z (the dialog's undo) takes the typing back, then the drag.
    await page.keyboard.press("Control+z");
    await page.waitForFunction((d) => Number.parseFloat(window.juracadStore.getState().editing?.draft.params.depth ?? "") === d, dragged, { timeout: 5_000 });
    await page.getByRole("button", { name: "Cancel" }).click();
  }

  step = "moving a copy of a part";
  // Parts of features really in the design: a cancelled dialog's preview (the circular pattern above makes parts of
  // its own) may still be in the list until the next rebuild lands, so it isn't counted.
  const realParts = () =>
    page.evaluate(() => {
      const s = window.juracadStore.getState();
      const ids = new Set(s.history.present.features.map((f) => f.id));
      return s.parts.filter((p) => !p.configuration && ids.has(p.id.split("~")[0])).length;
    });
  const partsBeforeMove = await realParts();
  await tool("Move");
  await page.waitForSelector(".feature-dialog >> text=Make a copy");
  await page.getByLabel("Make a copy (keep the original where it is)").check();
  await page.locator("#param-dz").fill("60");
  await page.getByRole("button", { name: "Accept" }).click();
  await page.waitForSelector(".feature-row:not(.datum) >> text=Transform 1", { timeout: 10_000 });
  // The copy is one more part (the pattern of the revolve already made its own part, as in Onshape); wait for that rebuild.
  await page
    .waitForFunction(
      (n) => {
        const s = window.juracadStore.getState();
        const ids = new Set(s.history.present.features.map((f) => f.id));
        return !s.rebuildBusy && s.parts.filter((p) => !p.configuration && ids.has(p.id.split("~")[0])).length === n + 1;
      },
      partsBeforeMove,
      { timeout: 30_000 },
    )
    .catch(async () => {
      const s = await page.evaluate(() => {
        const st = window.juracadStore.getState();
        return `busy ${st.rebuildBusy}; parts ${st.parts.map((p) => `${p.name}=${p.id}${p.studioId ? "@" + p.studioId : ""}`).join(", ")}; errors ${JSON.stringify(st.featureErrors)}`;
      });
      throw new Error(`the copy didn't appear as one more part (had ${partsBeforeMove}): ${s}`);
    });
  await page.waitForFunction(() => !window.juracadStore.getState().rebuildBusy, null, { timeout: 60_000 });
  if ((await page.locator(".feature-row.failed").count()) > 0) {
    const info = await page.evaluate(() => {
      const s = window.juracadStore.getState();
      const t = s.history.present.features.find((f) => f.type === "transform");
      return `moves ${t?.transform?.partId}; parts ${s.parts.map((p) => `${p.name}=${p.id}`).join(", ")}`;
    });
    throw new Error(`the move failed: ${await page.locator(".feature-row.failed").first().getAttribute("title")} (${info})`);
  }

  step = "dragging the Move triad's X arrow";
  {
    await tool("Move");
    await page.waitForSelector(".feature-dialog >> text=How to move it");
    // The triad appears once the preview is built (it needs the part's centre).
    await page.waitForFunction(() => !!window.juracadViewport.current.triadShown(), null, { timeout: 30_000 });
    const moved = await page.evaluate(() => window.juracadStore.getState().editing.draft.transform.partId);
    const minX = () =>
      page.evaluate((id) => {
        const p = window.juracadStore.getState().parts.find((q) => q.id === id);
        let m = Infinity;
        for (let i = 0; i < p.vertices.length; i += 3) m = Math.min(m, p.vertices[i]);
        return m;
      }, moved);
    const before = await minX();
    // Bring the triad to the middle of the view, then find its X arrow on screen and how many pixels 1 mm along X is.
    const plan = await page.evaluate(() => {
      const v = window.juracadViewport.current;
      const vp = document.querySelector(".viewport").getBoundingClientRect();
      let t = v.triadShown();
      let o = v.worldToScreen(t.frame.origin);
      v.panBy(vp.width * 0.6 - o.x, vp.height * 0.55 - o.y);
      t = v.triadShown();
      const size = v.triadSize();
      const at = (k) => v.worldToScreen(t.frame.origin.map((c, i) => c + t.frame.x[i] * k));
      o = at(0);
      const grab = at(size * 0.62);
      const one = at(1);
      const perMm = Math.hypot(one.x - o.x, one.y - o.y);
      return { grab, dir: [(one.x - o.x) / perMm, (one.y - o.y) / perMm], perMm, mmPerPixel: v.mmPerPixel(), handle: v.triadHandleAt(grab.x, grab.y) };
    });
    if (plan.handle?.kind !== "arrow" || plan.handle.axis !== 0) throw new Error(`the X arrow isn't under its own middle on screen (found ${JSON.stringify(plan.handle)})`);
    const vp = await page.locator(".viewport canvas").first().boundingBox();
    const pixels = 120;
    await page.mouse.move(vp.x + plan.grab.x, vp.y + plan.grab.y);
    await page.mouse.down();
    for (let k = 1; k <= 6; k++) await page.mouse.move(vp.x + plan.grab.x + (plan.dir[0] * pixels * k) / 6, vp.y + plan.grab.y + (plan.dir[1] * pixels * k) / 6);
    // While dragging, the box follows live.
    const live = Number.parseFloat(await page.locator("#param-dx").inputValue());
    await page.mouse.up();
    const step = [1, 5, 10, 50, 100, 500, 1000].find((x) => x >= 3 * plan.mmPerPixel);
    const expected = Math.round(pixels / plan.perMm / step) * step;
    const typed = Number.parseFloat(await page.locator("#param-dx").inputValue());
    if (!(Math.abs(typed - expected) <= step) || typed !== live || typed <= 0) {
      throw new Error(`dragging the X arrow ${pixels} px (${(pixels / plan.perMm).toFixed(2)} mm) put ${typed} in Move X (live ${live}; expected about ${expected}, steps of ${step})`);
    }
    // One change to the draft, rebuilt: the part is that much further along X.
    await page.waitForFunction(
      ([id, want, was]) => {
        const s = window.juracadStore.getState();
        const p = s.parts.find((q) => q.id === id);
        if (s.rebuildBusy || !p) return false;
        let m = Infinity;
        for (let i = 0; i < p.vertices.length; i += 3) m = Math.min(m, p.vertices[i]);
        return Math.abs(m - was - want) < 0.01;
      },
      [moved, typed, before],
      { timeout: 30_000 },
    ).catch(async () => {
      throw new Error(`after dragging, the part's left side went from ${before} to ${await minX()} (Move X says ${typed})`);
    });
    const steps = await page.evaluate(() => window.juracadStore.getState().draftSteps?.drafts.length ?? 0);
    if (steps !== 1) throw new Error(`one drag made ${steps} undo steps in the dialog`);
    await shot("triad-drag");
    // Ctrl+Z (the dialog's own undo) takes the drag back.
    await page.keyboard.press("Control+z");
    await page.waitForFunction(() => (window.juracadStore.getState().editing?.draft.params.dx ?? "") === "0", null, { timeout: 5_000 });
    if ((await page.locator("#param-dx").inputValue()) !== "0") throw new Error("Ctrl+Z didn't put Move X back to 0");
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.waitForFunction(() => !window.juracadStore.getState().editing && !window.juracadViewport.current.triadShown(), null, { timeout: 5_000 });
  }

  step = "turning with the Move triad's X ring after a turn about Z";
  {
    await tool("Move");
    await page.waitForSelector(".feature-dialog >> text=How to move it");
    // Reopened after Cancel: nothing from the last time to undo.
    if ((await page.getByRole("button", { name: "Undo last change here" }).count()) > 0) throw new Error("Move opened again after Cancel still offers to undo the last dialog's drag");
    await page.locator("#param-rz").fill("40");
    await page.locator("#param-rz").blur();
    await page.waitForFunction(() => !!window.juracadViewport.current.triadShown() && !window.juracadStore.getState().rebuildBusy, null, { timeout: 30_000 });
    const ring = await page.evaluate(() => {
      const v = window.juracadViewport.current;
      const vp = document.querySelector(".viewport").getBoundingClientRect();
      let t = v.triadShown();
      const o = v.worldToScreen(t.frame.origin);
      v.panBy(vp.width * 0.6 - o.x, vp.height * 0.55 - o.y);
      t = v.triadShown();
      const r = 0.78 * v.triadSize();
      const at = (deg) => {
        const a = (deg * Math.PI) / 180;
        return v.worldToScreen(t.frame.origin.map((c, i) => c + r * (Math.cos(a) * t.frame.y[i] + Math.sin(a) * t.frame.z[i])));
      };
      // A place on the X ring where it is the handle under the pointer, then points on round it.
      for (const start of [45, 135, 225, 315, 90, 270, 0, 180]) {
        const p = at(start);
        const h = v.triadHandleAt(p.x, p.y);
        if (h?.kind === "ring" && h.axis === 0) return { path: [0, 10, 20, 30, 40, 50, 60].map((d) => at(start + d)) };
      }
      return null;
    });
    if (!ring) throw new Error("couldn't find the X ring on screen");
    const vp = await page.locator(".viewport canvas").first().boundingBox();
    await page.mouse.move(vp.x + ring.path[0].x, vp.y + ring.path[0].y);
    await page.mouse.down();
    for (const p of ring.path.slice(1)) await page.mouse.move(vp.x + p.x, vp.y + p.y);
    await page.mouse.up();
    const turns = await page.evaluate(() => {
      const d = window.juracadStore.getState().editing.draft.params;
      return [d.rx, d.ry, d.rz].map(Number);
    });
    // The turn now = a turn about X (the ring's drawn axis) on top of the 40° about Z: so it carries X to X.
    const rot = (axis, deg) => {
      const a = (deg * Math.PI) / 180;
      const c = Math.cos(a);
      const s1 = Math.sin(a);
      return axis === 0 ? [[1, 0, 0], [0, c, -s1], [0, s1, c]] : axis === 1 ? [[c, 0, s1], [0, 1, 0], [-s1, 0, c]] : [[c, -s1, 0], [s1, c, 0], [0, 0, 1]];
    };
    const mul = (a, b) => a.map((row) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));
    const after = mul(rot(2, turns[2]), mul(rot(1, turns[1]), rot(0, turns[0])));
    const extra = mul(after, rot(2, -40));
    const angle = (Math.acos(Math.max(-1, Math.min(1, (extra[0][0] + extra[1][1] + extra[2][2] - 1) / 2))) * 180) / Math.PI;
    if (Math.abs(extra[0][0] - 1) > 1e-3 || angle < 20) {
      throw new Error(`dragging the X ring after 40° about Z gave turns ${turns.join(", ")} — that's not a turn about X on top (${angle.toFixed(1)}° extra)`);
    }
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.waitForFunction(() => !window.juracadStore.getState().editing && !window.juracadStore.getState().draftSteps, null, { timeout: 5_000 });
  }

  step = "adding a variable";
  await tool("Variables");
  await page.getByRole("button", { name: "+ Add variable" }).click();
  await page.getByRole("textbox", { name: "Variable name" }).fill("gap");
  await page.getByRole("textbox", { name: "Value of gap" }).fill("1/4 in");
  const worksOut = await page.locator(".variable-result").first().innerText();
  if (!/6\.35 mm/.test(worksOut)) throw new Error(`the variable worked out as "${worksOut}"`);
  await page.getByRole("button", { name: "Done" }).click();
  await page.waitForSelector(".variables-table", { state: "detached" });

  step = "configurations";
  await tool("Configurations");
  await page.getByLabel("New configuration name").fill("Wide gap");
  await page.getByRole("button", { name: "+ Add configuration" }).click();
  await page.waitForFunction(() => document.querySelectorAll('.configurations-table input[aria-label="Configuration name"]').length === 2, null, { timeout: 5_000 });
  await page.getByRole("button", { name: "Done" }).click();
  // In "Wide gap", gap = 2 mm; back in Default it's 1/4 in again.
  await tool("Variables");
  await page.getByRole("textbox", { name: "Value of gap" }).fill("2");
  await page.getByRole("button", { name: "Done" }).click();
  await page.waitForSelector(".variables-table", { state: "detached" });
  const defaultId = await page.locator("#configuration-select option", { hasText: "Default" }).getAttribute("value");
  await page.locator("#configuration-select").selectOption(defaultId);
  await tool("Variables");
  const gapNow = await page.getByRole("textbox", { name: "Value of gap" }).inputValue();
  if (gapNow !== "1/4 in") throw new Error(`back in Default, gap is "${gapNow}"`);
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.waitForSelector(".variables-table", { state: "detached" });

  step = "versions: saving a version";
  const gapValue = () => page.evaluate(() => window.juracadStore.getState().history.present.variables?.find((v) => v.name === "gap")?.value);
  const versionCount = () => page.evaluate(() => (window.juracadStore.getState().versionView?.stash.present ?? window.juracadStore.getState().history.present).versions?.length ?? 0);
  await page.getByRole("button", { name: "Versions", exact: true }).click();
  await page.getByRole("textbox", { name: "Version name" }).fill("Before the gap change");
  await page.getByRole("textbox", { name: "Version note" }).fill("gap is a quarter inch");
  await page.getByRole("button", { name: "Save version" }).click();
  await page.waitForSelector('tr[data-version="Before the gap change"]', { timeout: 10_000 });
  if ((await versionCount()) !== 1) throw new Error(`saving a version left ${await versionCount()} versions`);
  await page.getByRole("button", { name: "Done" }).click();

  step = "versions: changing something, then comparing with now";
  await tool("Variables");
  await page.getByRole("textbox", { name: "Value of gap" }).fill("3");
  await page.getByRole("button", { name: "Done" }).click();
  await page.waitForSelector(".variables-table", { state: "detached" });
  if ((await gapValue()) !== "3") throw new Error(`gap is "${await gapValue()}" after changing it`);
  await page.getByRole("button", { name: "Versions", exact: true }).click();
  await page.locator('tr[data-version="Before the gap change"]').getByRole("button", { name: "Compare with now" }).click();
  await page.waitForSelector(".version-changes", { timeout: 10_000 });
  // The old version is built too, for its parts list; wait for it.
  await page.waitForFunction(() => !document.querySelector(".version-changes")?.textContent?.includes("Building the old version"), null, { timeout: 120_000 });
  const compared = await page.locator(".version-changes").innerText();
  if (!/gap/.test(compared) || !/1\/4 in/.test(compared) || !/→\s*3/.test(compared)) throw new Error(`the comparison doesn't show gap 1/4 in → 3: ${compared.slice(0, 400)}`);
  if (!/The same parts/.test(compared)) throw new Error(`changing a variable nothing uses shouldn't add or remove parts: ${compared.slice(0, 400)}`);
  await shot("versions-compare");
  await page.getByRole("button", { name: "Show the old one in 3D" }).click();
  await page.waitForSelector(".compare-panel", { timeout: 10_000 });
  const ghosts = await page.evaluate(() => window.juracadStore.getState().parts.filter((p) => p.configuration?.startsWith("version:")).length);
  if (ghosts === 0) throw new Error("the old version's parts weren't built for the see-through view");
  await shot("versions-ghost");
  await page.getByRole("button", { name: "Stop comparing" }).first().click();
  await page.waitForSelector(".compare-panel", { state: "detached" });
  await page.waitForFunction(() => !window.juracadStore.getState().parts.some((p) => p.configuration?.startsWith("version:")), null, { timeout: 60_000 });

  step = "versions: opening one to look at (read-only)";
  await page.getByRole("button", { name: "Versions", exact: true }).click();
  await page.locator('tr[data-version="Before the gap change"]').getByRole("button", { name: "Open", exact: true }).click();
  await page.waitForSelector(".version-banner", { timeout: 10_000 });
  if ((await gapValue()) !== "1/4 in") throw new Error(`the open version shows gap = "${await gapValue()}"`);
  await page.evaluate(() => window.juracadStore.getState().deleteFeature(window.juracadStore.getState().history.present.features[0].id));
  if ((await gapValue()) !== "1/4 in" || (await page.evaluate(() => window.juracadStore.getState().history.past.length)) !== 0) throw new Error("an old version open to look at was changed");
  await shot("versions-open");
  await page.getByRole("button", { name: "Back to the current design" }).click();
  await page.waitForSelector(".version-banner", { state: "detached" });
  if ((await gapValue()) !== "3") throw new Error(`back in the current design, gap is "${await gapValue()}"`);

  step = "versions: restoring one, then undo";
  await page.getByRole("button", { name: "Versions", exact: true }).click();
  await page.locator('tr[data-version="Before the gap change"]').getByRole("button", { name: "Restore…" }).click();
  await page.getByRole("group", { name: "Restore a version" }).getByRole("button", { name: "Restore", exact: true }).click();
  await page.waitForFunction(() => window.juracadStore.getState().history.present.variables?.find((v) => v.name === "gap")?.value === "1/4 in", null, { timeout: 10_000 });
  // What there was is kept as an automatic version.
  if ((await versionCount()) !== 2) throw new Error(`restoring left ${await versionCount()} versions (expected 2: the one saved and an automatic one)`);
  await page.evaluate(() => window.juracadStore.getState().undo());
  // Undo brings the design back; versions aren't undone (as in Onshape), so the automatic one stays.
  if ((await gapValue()) !== "3" || (await versionCount()) !== 2) throw new Error(`undo after restoring: gap "${await gapValue()}", ${await versionCount()} versions (expected 2)`);

  step = "saving the design to a file";
  const featureCount = await page.locator(".feature-row:not(.datum)").count();
  const savePromise = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // Saving asks for the file's name first (this browser has no Save window of its own here).
  const saveWindow = page.locator(".modal[aria-label='Save']");
  await saveWindow.locator("input[aria-label='File name']").fill("Smoke test design");
  await saveWindow.getByRole("button", { name: "Save", exact: true }).click();
  const saved = await savePromise;
  if (saved.suggestedFilename() !== "Smoke test design.juracad") throw new Error(`saved as ${saved.suggestedFilename()}, not the name typed`);
  const savedPath = await saved.path();
  const savedText = readFileSync(savedPath, "utf8");
  if (!saved.suggestedFilename().endsWith(".juracad")) throw new Error(`saved as ${saved.suggestedFilename()}`);
  // The format id inside the file keeps the app's old name, so files open in older versions too.
  if (!/"format": "partsmith"/.test(savedText) || !/"gap"/.test(savedText)) throw new Error("the saved file is missing the design or its variables");
  if (!/"versions": \[/.test(savedText) || !/"Before the gap change"/.test(savedText)) throw new Error("the saved file is missing its version");
  await page.waitForSelector(".save-state:not(.unsaved)");

  step = "starting a new design, then opening the saved file";
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll(".feature-row:not(.datum)").length === 0);
  const chooserPromise = page.waitForEvent("filechooser", { timeout: 10_000 });
  await page.getByRole("button", { name: "Open", exact: true }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles(savedPath);
  await page.waitForFunction((n) => document.querySelectorAll(".feature-row:not(.datum)").length === n, featureCount, { timeout: 10_000 });
  await page.waitForFunction(() => document.querySelector(".part-list")?.textContent?.includes("Part 3"), null, { timeout: 30_000 });
  if ((await versionCount()) !== 2) throw new Error(`the opened file has ${await versionCount()} versions (expected 2)`);

  step = "importing the STEP and STL files exported earlier";
  const importModel = async (file, label) => {
    const before = await page.locator(".part-row").count();
    const failedBefore = await page.locator(".feature-row.failed").count();
    const importChooser = page.waitForEvent("filechooser", { timeout: 10_000 });
    await tool("Import");
    await (await importChooser).setFiles(file);
    await page.waitForSelector('form[aria-label="Import feature"]', { timeout: 10_000 });
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForSelector('form[aria-label="Import feature"]', { state: "detached" });
    await page.waitForFunction((n) => document.querySelectorAll(".part-row").length > n, before, { timeout: 60_000 });
    const failed = await page.locator(".feature-row.failed").count();
    if (failed > failedBefore) throw new Error(`importing ${label} left a feature with a problem`);
    return (await page.locator(".part-row").count()) - before;
  };
  const stepParts = await importModel(await stepDownload.path(), "STEP");
  const stlParts = await importModel(path, "STL");
  await shot("imported");

  step = "importing the STL again with Simplify on (tidied into real faces), then undo";
  let simplifySmoke = "";
  {
    const facesOfLast = () => page.evaluate(() => { const ps = window.juracadStore.getState().parts; return ps[ps.length - 1].faceGroups.length; });
    const plainFaces = await facesOfLast();
    const before = await page.locator(".part-row").count();
    const importChooser = page.waitForEvent("filechooser", { timeout: 10_000 });
    await tool("Import");
    await (await importChooser).setFiles(path);
    await page.waitForSelector('form[aria-label="Import feature"]', { timeout: 10_000 });
    await page.getByLabel("Simplify: tidy into real faces (for editing)").check();
    const note = page.locator('form[aria-label="Import feature"] .dialog-note');
    await note.waitFor({ timeout: 90_000 });
    const report = (await note.textContent()).trim();
    if (!/faces? → \d+ faces?:/.test(report) || !/round/.test(report)) throw new Error(`the Simplify summary says "${report}"`);
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForSelector('form[aria-label="Import feature"]', { state: "detached" });
    await page.waitForFunction((n) => document.querySelectorAll(".part-row").length > n, before, { timeout: 60_000 });
    const tidyFaces = await facesOfLast();
    if (!(tidyFaces < plainFaces)) throw new Error(`Simplify left ${tidyFaces} faces (the plain STL import has ${plainFaces})`);
    const saved = await page.evaluate(() => window.juracadStore.getState().history.present.features.at(-1)?.simplify);
    if (saved !== "normal") throw new Error(`the import's Simplify setting is ${saved}`);
    simplifySmoke = `${plainFaces} faces → ${tidyFaces} ("${report}")`;
    await page.evaluate(() => window.juracadStore.getState().undo());
    await page.waitForFunction((n) => document.querySelectorAll(".part-row").length === n, before, { timeout: 30_000 });
  }

  step = "importing the STEP file again at Scale 2 (the size shown doubles), then cancelling";
  let scaleSmoke = "";
  {
    const importChooser = page.waitForEvent("filechooser", { timeout: 10_000 });
    await tool("Import");
    await (await importChooser).setFiles(await stepDownload.path());
    const form = page.locator('form[aria-label="Import feature"]');
    await form.waitFor({ timeout: 10_000 });
    const sizeLine = form.locator(".import-size");
    await sizeLine.waitFor({ timeout: 60_000 });
    const sizes = async () => ((await sizeLine.textContent()) ?? "").match(/[\d.]+/g)?.map(Number) ?? [];
    const before = await sizes();
    await page.locator("#param-scale").fill("2");
    await page.waitForFunction((b) => {
      const t = document.querySelector('form[aria-label="Import feature"] .import-size')?.textContent ?? "";
      const n = t.match(/[\d.]+/g)?.map(Number) ?? [];
      return n.length === 3 && n.every((v, i) => Math.abs(v - 2 * b[i]) < 0.02);
    }, before, { timeout: 60_000 });
    scaleSmoke = `${before.join(" × ")} → ${(await sizes()).join(" × ")} mm`;
    await page.getByRole("button", { name: "Cancel" }).click();
    await form.waitFor({ state: "detached" });
  }

  step = "selecting several parts by dragging down the Parts list";
  {
    const rows = page.locator(".part-row .feature-name");
    const first = await rows.nth(0).boundingBox();
    const third = await rows.nth(2).boundingBox();
    await page.mouse.move(first.x + 20, first.y + first.height / 2);
    await page.mouse.down();
    await page.mouse.move(first.x + 20, first.y + first.height, { steps: 4 });
    await page.mouse.move(third.x + 20, third.y + third.height / 2, { steps: 8 });
    await page.mouse.up();
    const picked = await page.locator(".part-row.selected").count();
    if (picked !== 3) throw new Error(`dragging down the Parts list selected ${picked} parts, not 3`);
    await page.waitForSelector(".parts-selection-bar >> text=3 parts selected");
    await shot("partselect");
    await page.getByRole("button", { name: "Export", exact: true }).first().click();
    await page.waitForSelector('#export-parts option[value="selected"]', { state: "attached" });
    if ((await page.locator("#export-parts").inputValue()) !== "selected") throw new Error("the export didn't start with the selected parts");
    await page.keyboard.press("Escape");
    const clear = page.getByRole("button", { name: "Clear selection" });
    if (await clear.count()) await clear.click();
    if ((await page.locator(".part-row.selected").count()) !== 0) throw new Error("the part selection didn't clear");
    // Picking a part lights up the features that made it.
    await page.locator(".part-row .feature-name").first().click();
    if ((await page.locator(".feature-row.linked").count()) < 1) throw new Error("picking a part didn't light up its features");
    // Duplicate it (right-click › Duplicate…, then accept the Move/copy dialog).
    const partsBefore = await page.locator(".part-row").count();
    await page.locator(".part-row .feature-name").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Duplicate…" }).click();
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForFunction((n) => document.querySelectorAll(".part-row").length === n + 1, partsBefore, { timeout: 30_000 });
    await shot("duplicated");
    await page.keyboard.press("Escape");
  }

  step = "making an assembly";
  await page.getByRole("button", { name: "Add a tab" }).click();
  await page.getByRole("menuitem", { name: "Assembly" }).click();
  await page.waitForSelector('[aria-label="Assembly tools"]');
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  await page.getByRole("button", { name: "Insert Part 1", exact: true }).click();
  await page.getByRole("button", { name: "Insert Part 1", exact: true }).click();
  await page.getByRole("button", { name: "Insert Part 2", exact: true }).click();
  await page.waitForSelector(".feature-row >> text=Part 1 <2>");
  const bom = await page.locator(".bom-table").innerText();
  if (!/Part 1\s+2\b/.test(bom) || !/Part 2\s+1\b/.test(bom)) throw new Error(`the parts list reads "${bom.replace(/\n/g, " / ")}"`);
  await page.getByRole("button", { name: "Done" }).click();
  await page.locator(".feature-row >> text=Part 1 <2>").click();
  await page.getByLabel("Z (blue)", { exact: true }).fill("30");
  await page.getByLabel("Z (blue)", { exact: true }).press("Enter");
  await page.getByLabel("Z", { exact: true }).fill("90");
  await page.getByLabel("Z", { exact: true }).press("Enter");
  await page.waitForTimeout(300);
  if ((await page.getByLabel("Z (blue)", { exact: true }).inputValue()) !== "30") throw new Error("the typed position didn't stick");
  await page.evaluate(() => (document.activeElement)?.blur?.());
  await page.keyboard.press("f");
  await page.waitForTimeout(600);
  await shot("assembly");
  const instanceCount = await page.locator(".feature-row").count();

  step = "fastening two parts together with a mate";
  // Where the top faces of Part 1 <2> and Part 2 <1> are on screen (Part 1 <1> sits under the dialog).
  const tops = await page.evaluate(() => {
    const v = window.juracadViewport.current;
    return v.shownParts().slice(1, 3).map((p) => {
      const i = p.faceRefs.findIndex((f) => f.surface === "PLANE" && f.normal[2] > 0.99);
      return v.screenPointOnFace(p.id, i);
    });
  });
  if (tops.some((t) => !t)) throw new Error("couldn't find the top faces to click");
  const canvas = page.locator(".viewport-canvas");
  await page.getByRole("button", { name: "Fasten", exact: true }).click();
  await page.waitForSelector('form[aria-label="Mate"]');
  const dialogBox = await page.locator('form[aria-label="Mate"]').boundingBox();
  const canvasBox = await canvas.boundingBox();
  for (const t of tops) {
    if (dialogBox && canvasBox && t.x + canvasBox.x < dialogBox.x + dialogBox.width && t.y + canvasBox.y < dialogBox.y + dialogBox.height) throw new Error(`a face to click (${Math.round(t.x)}, ${Math.round(t.y)}) is under the mate dialog`);
  }
  // While mating, a corner wins only when the pointer is right on its dot: a few pixels in from a corner of a top face
  // picks the face (or its edge), not the corner — so thin faces and small parts can be mated by their faces.
  {
    const probe = await page.evaluate(([top]) => {
      const v = window.juracadViewport.current;
      const p = v.shownParts()[2];
      const c = p.faceRefs.find((f) => f.surface === "PLANE" && f.normal[2] > 0.99).center;
      // The top face's corners: the ones nearest points far off in each direction, level with it.
      for (const near of [[1, -1], [-1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => [c[0] + sx * 1e4, c[1] + sy * 1e4, c[2]])) {
        const at = v.cornerOnScreen(p.id, near);
        if (!at || v.pickKindAt(at.x, at.y) !== "vertex") continue;
        const d = Math.hypot(top.x - at.x, top.y - at.y);
        if (d < 20) continue;
        const ux = (top.x - at.x) / d, uy = (top.y - at.y) / d;
        return { on: v.pickKindAt(at.x + ux, at.y + uy), off: v.pickKindAt(at.x + 4 * ux, at.y + 4 * uy) };
      }
      return null;
    }, [tops[1]]);
    if (!probe) throw new Error("no corner of Part 2 <1>'s top could be found on screen while mating");
    if (probe.on !== "vertex") throw new Error(`a pixel from a corner should still pick the corner while mating, not ${probe.on}`);
    if (probe.off === "vertex" || !probe.off) throw new Error(`4 pixels in from a corner should pick the face or its edge while mating, not ${probe.off}`);
  }
  await canvas.click({ position: tops[0] });
  // Onshape's live preview: with the first face picked, the pointer over the second shows the part moved there, see-through.
  {
    const cbox = await canvas.boundingBox();
    await page.mouse.move(cbox.x + tops[1].x + 3, cbox.y + tops[1].y + 2, { steps: 4 });
    await page.mouse.move(cbox.x + tops[1].x, cbox.y + tops[1].y, { steps: 2 });
    await page
      .waitForFunction(() => window.juracadViewport.current.ghostsShown() > 0, null, { timeout: 5_000 })
      .catch(() => {
        throw new Error("hovering the second face while mating didn't show the part moved there (see-through)");
      });
  }
  await canvas.click({ position: tops[1] });
  await page.waitForSelector(".connector-slot.filled >> nth=1", { timeout: 5_000 });
  await page.getByRole("button", { name: "Accept" }).click();
  // The mate tool stays ready for the next one of the same kind (Onshape's), until Esc.
  await page.waitForFunction(() => document.querySelector('form[aria-label="Mate"] .feature-name-input')?.value === "Fasten 2", null, { timeout: 5_000 }).catch(() => {
    throw new Error("after accepting a mate, the mate tool didn't stay ready for another Fasten");
  });
  await page.keyboard.press("Escape");
  await page.waitForSelector('form[aria-label="Mate"]', { state: "detached" });
  await page.waitForSelector(".panel-section.mates .feature-row >> text=Fasten 1");
  // The mate is drawn in the view as an icon; Show mates turns them off and on.
  await page.waitForSelector(".mate-icon", { timeout: 5_000 });
  await page.getByRole("button", { name: "Show mates", exact: true }).click();
  await page.waitForSelector(".mate-icon", { state: "detached", timeout: 5_000 });
  await page.getByRole("button", { name: "Show mates", exact: true }).click();
  await page.waitForSelector(".mate-icon", { timeout: 5_000 });
  if ((await page.locator(".panel-section.mates .feature-row.failed").count()) > 0) {
    throw new Error(`the mate has a problem: ${await page.locator(".panel-section.mates .feature-row.failed").first().getAttribute("title")}`);
  }
  await page.locator(".feature-row >> text=Part 2 <1>").click();
  await page.waitForSelector(".instance-panel >> text=Placed by");
  await page.keyboard.press("Escape");
  await page.keyboard.press("f");
  await page.waitForTimeout(600);
  await shot("mated");

  step = "using the Isometric button";
  await page.getByRole("button", { name: "Isometric", exact: true }).click();
  await page.waitForTimeout(400);

  step = "dragging a part with the mouse";
  await page.locator(".feature-row >> text=Part 1 <1>").click();
  await page.getByRole("button", { name: "Unfix", exact: true }).click();
  const xBefore = await page.getByLabel("X (red)", { exact: true }).inputValue();
  await page.keyboard.press("Escape");
  const grabAt = await page.evaluate(() => {
    const v = window.juracadViewport.current;
    const p = v.shownParts()[0];
    return v.screenPointOnFace(p.id, p.faceRefs.findIndex((f) => f.surface === "PLANE" && f.normal[2] > 0.99));
  });
  const cb = await canvas.boundingBox();
  await page.mouse.move(cb.x + grabAt.x, cb.y + grabAt.y);
  await page.mouse.down();
  await page.mouse.move(cb.x + grabAt.x - 40, cb.y + grabAt.y + 25, { steps: 6 });
  await page.mouse.up();
  await page.waitForSelector(".instance-panel");
  await page
    .waitForFunction((before) => document.querySelector("#instance-x-red-")?.value !== before, xBefore, { timeout: 5_000 })
    .catch(() => {});
  const xAfter = await page.getByLabel("X (red)", { exact: true }).inputValue();
  if (xAfter === xBefore) {
    const toast = (await page.locator(".toast").allInnerTexts()).join(" / ");
    const debug = await page.evaluate(() => window.juracadViewport.current?.lastDragDebug ?? "");
    throw new Error(`dragging didn't move the part (X stayed ${xBefore}) at (${Math.round(grabAt.x)}, ${Math.round(grabAt.y)}); message: ${toast || "none"}; ${debug}`);
  }
  await page.keyboard.press("Escape");

  step = "fastening a part by dragging it in Snap mode";
  {
    await page.getByRole("button", { name: "Snap", exact: true }).click();
    const ends = await page.evaluate(() => {
      const v = window.juracadViewport.current;
      const up = (p) => v.screenPointOnFace(p.id, p.faceRefs.findIndex((f) => f.surface === "PLANE" && f.normal[2] > 0.99));
      const shown = v.shownParts();
      return { grab: up(shown[0]), drop: up(shown[2]) };
    });
    if (!ends.grab || !ends.drop) throw new Error("couldn't find faces to drag between in Snap mode");
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + ends.grab.x, box.y + ends.grab.y);
    await page.mouse.down();
    await page.mouse.move(box.x + (ends.grab.x + ends.drop.x) / 2, box.y + (ends.grab.y + ends.drop.y) / 2, { steps: 5 });
    await page.mouse.move(box.x + ends.drop.x, box.y + ends.drop.y, { steps: 5 });
    await page.mouse.up();
    await page.waitForSelector(".panel-section.mates .feature-row >> text=Fasten 2", { timeout: 5_000 }).catch(async () => {
      const toast = (await page.locator(".toast").allInnerTexts()).join(" / ");
      const debug = await page.evaluate(() => window.juracadViewport.current?.lastDragDebug ?? "");
      throw new Error(`dropping a part on another's face in Snap mode didn't fasten it (message: ${toast || "none"}; ${debug})`);
    });
    if ((await page.locator(".panel-section.mates .feature-row.failed").count()) > 0) {
      throw new Error(`the Snap mate has a problem: ${await page.locator(".panel-section.mates .feature-row.failed").first().getAttribute("title")}`);
    }
    await page.waitForFunction(() => document.querySelectorAll(".mate-icon").length >= 2, null, { timeout: 5_000 });
    await shot("snapmate");
    // Back as it was for what comes next: Snap mode off, the Snap mate undone (it was one undo step, drag and all).
    await page.getByRole("button", { name: "Snap", exact: true }).click();
    await page.keyboard.press("Control+z");
    await page.waitForSelector(".panel-section.mates .feature-row >> text=Fasten 2", { state: "detached", timeout: 5_000 });
  }
  await page.getByRole("button", { name: "Part Studio 1" }).click();
  await page.waitForSelector('[aria-label="Tools"]');

  step = "renaming a part";
  await page.locator(".part-row >> text=Part 1").first().dblclick();
  await page.getByLabel("New name for Part 1").fill("Bracket");
  await page.getByLabel("New name for Part 1").press("Enter");
  await page.waitForSelector(".part-row >> text=Bracket", { timeout: 30_000 });
  await page.getByRole("button", { name: "Assembly 1" }).click();
  await page.waitForSelector(".feature-row >> text=Bracket <2>");
  if (!/Bracket/.test(await page.locator(".bom-table").innerText())) throw new Error("the parts list didn't pick up the new name");
  await page.getByRole("button", { name: "Part Studio 1" }).click();

  step = "checking and exporting the assembly";
  await page.getByRole("button", { name: "Assembly 1" }).click();
  await page.getByRole("button", { name: "Check model" }).click();
  await page.waitForSelector(".check-headline", { timeout: 30_000 });
  const asmHeadline = await page.locator(".check-headline").innerText();
  await shot("assembly-check");
  // The clash check's choices: list touching parts too, then put it back.
  await page.getByLabel("Touching tolerance").waitFor({ timeout: 5_000 });
  await page.getByLabel("Ignore parts that only touch").uncheck();
  await page.waitForSelector(".check-headline", { timeout: 30_000 });
  await page.getByLabel("Ignore parts that only touch").check();
  await page.waitForSelector(".check-headline", { timeout: 30_000 });
  // The fit check: a Fits section; the parts Fasten 1 joins marked as a press fit and judged, then the mark taken away again.
  step = "checking fits in the assembly";
  await page.getByLabel("Check fits (interference and clearance)").check();
  await page.waitForSelector(".check-part h4 >> text=Fits", { timeout: 30_000 });
  await page.getByLabel("Mate to mark as a fit").selectOption({ label: "Fasten 1" });
  await page.getByRole("button", { name: "Save fit" }).click();
  // Judged in the Fits section (they only touch, or overlap: either way it's a marked press fit line with "Change…").
  try {
    await page.locator(".check-part li", { hasText: "press fit" }).getByRole("button", { name: "Change…" }).waitFor({ timeout: 30_000 });
  } catch {
    const shown = await page.locator(".check-report").innerText().catch(() => "(no report)");
    throw new Error(`the marked press fit isn't judged in the Fits section: "${shown.replace(/\n/g, " / ")}"`);
  }
  if (!(await page.evaluate(() => window.juracadStore.getState().history.present.assemblies?.[0]?.fits?.length === 1))) throw new Error("the press fit wasn't saved in the assembly");
  await shot("assembly-fits");
  await page.locator(".check-part li", { hasText: "press fit" }).getByRole("button", { name: "Change…" }).click();
  await page.getByRole("button", { name: "Remove the mark" }).click();
  await page.waitForFunction(() => !window.juracadStore.getState().history.present.assemblies?.[0]?.fits, null, { timeout: 10_000 });
  await page.getByLabel("Check fits (interference and clearance)").uncheck();
  await page.waitForSelector(".check-headline", { timeout: 30_000 });
  await page.getByRole("button", { name: "Close" }).first().click();

  step = "suppressing a part";
  await page.locator(".feature-row >> text=Part 2 <1>").click();
  await page.getByRole("button", { name: "Suppress", exact: true }).click();
  await page.waitForSelector(".feature-row.suppressed >> text=Part 2 <1>", { timeout: 5_000 });
  const bomOff = await page.locator(".bom-table").innerText();
  if (/Part 2/.test(bomOff)) throw new Error(`a suppressed part is still in the parts list: "${bomOff.replace(/\n/g, " / ")}"`);
  await page.waitForSelector(".panel-section.mates .feature-row.suppressed >> text=Fasten 1", { timeout: 5_000 });
  await page.locator(".feature-row >> text=Part 2 <1>").click();
  await page.getByRole("button", { name: "Unsuppress", exact: true }).click();
  await page.waitForFunction(() => /Part 2/.test(document.querySelector(".bom-table")?.textContent ?? ""), null, { timeout: 5_000 });
  if ((await page.locator(".panel-section.mates .feature-row.failed").count()) > 0) throw new Error("the mate broke after unsuppressing its part");
  await page.keyboard.press("Escape");

  step = "giving a part a part number";
  await page.locator(".bom-table tr", { hasText: "Part 2" }).dblclick();
  const propsDialog = page.getByRole("dialog", { name: /Properties of Part 2/ });
  await propsDialog.getByLabel("Part number").fill("PS-002");
  await propsDialog.getByLabel("Description").fill("Top block");
  await propsDialog.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForFunction(() => /PS-002/.test(document.querySelector(".bom-table")?.textContent ?? ""), null, { timeout: 5_000 });
  if (!/Top block/.test(await page.locator(".bom-table").innerText())) throw new Error("the parts list didn't show the description");
  // Emptying the boxes takes them off again (and keeps the parts list as later steps expect it).
  await page.locator(".bom-table tr", { hasText: "Part 2" }).dblclick();
  await propsDialog.getByLabel("Part number").fill("");
  await propsDialog.getByLabel("Description").fill("");
  await propsDialog.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForFunction(() => !/PS-002|Top block/.test(document.querySelector(".bom-table")?.textContent ?? ""), null, { timeout: 5_000 });
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.waitForSelector('#export-parts option[value="all"]', { state: "attached" });
  const allOption = await page.locator('#export-parts option[value="all"]').innerText();
  if (!/whole assembly/.test(allOption)) throw new Error(`the export choice reads "${allOption}"`);
  const asmDownload = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("button", { name: /Check & export/ }).click();
  // Clashes only warn; export anyway if asked.
  const anyway = page.getByRole("button", { name: "Export anyway" });
  await Promise.race([asmDownload, anyway.waitFor({ timeout: 60_000 }).then(() => anyway.click()).catch(() => {})]);
  const asmStep = await asmDownload;
  const asmStepText = readFileSync(await asmStep.path(), "utf8");
  // The assembly's structure is kept: each part once (named after the part), each copy a named, placed use of it.
  if (!/PRODUCT\('Bracket'/.test(asmStepText) || !/NEXT_ASSEMBLY_USAGE_OCCURRENCE\('[^']*','Bracket <2>'/.test(asmStepText)) throw new Error("the assembly STEP file doesn't name its parts and copies");
  step = "exploding the assembly";
  await page.getByRole("button", { name: "Explode", exact: true }).click();
  await page.waitForSelector('[aria-label="Exploded view"]', { timeout: 5_000 });
  await page.locator("#explode-spread").fill("2");
  await page.locator("#explode-spread").dispatchEvent("pointerup");
  await page.waitForFunction(() => document.querySelector('[aria-label="Exploded view"] .field-label')?.textContent?.includes("200%"));
  await shot("exploded");
  step = "adding an exploded view step";
  await page.locator(".feature-row >> text=Part 2 <1>").click();
  await page.getByRole("button", { name: /Move the selected part/ }).click();
  await page.waitForSelector(".explode-step >> text=Part 2 <1>", { timeout: 5_000 });
  step = "patterning a part in the assembly";
  await page.getByRole("button", { name: "Explode", exact: true }).click();
  await page.locator(".feature-row >> text=Part 2 <1>").click();
  await tool("Pattern");
  await page.waitForSelector('[aria-label="Pattern Pattern 1"]', { timeout: 5_000 });
  await page.getByLabel("How many (including the original)").fill("4");
  await page.getByLabel("How many (including the original)").press("Enter");
  await page.waitForSelector(".feature-row >> text=Part 2 <4>", { timeout: 5_000 });
  if (!/Part 2\s+4\b/.test(await page.locator(".bom-table").innerText())) throw new Error("the parts list didn't count the pattern's copies");
  await page.keyboard.press("f");
  await page.waitForTimeout(400);
  await shot("pattern");
  await page.getByRole("button", { name: "Delete pattern (and its copies)" }).click();
  await page.waitForFunction(() => ![...document.querySelectorAll(".feature-row")].some((r) => r.textContent?.includes("Part 2 <2>")), null, { timeout: 5_000 });
  step = "grouping parts in the assembly";
  {
    await page.locator(".feature-row >> text=Part 2 <1>").click();
    await page.locator(".feature-row >> text=Bracket <2>").click({ modifiers: ["Shift"] });
    await page.getByRole("button", { name: "Group", exact: true }).click();
    await page.waitForSelector(".panel-section.groups .feature-row >> text=Group 1", { timeout: 5_000 });
    await shot("group");
    // Its row's buttons show on hover.
    await page.locator(".panel-section.groups .feature-row").first().hover();
    await page.getByRole("button", { name: "Ungroup Group 1" }).click();
    await page.waitForSelector(".panel-section.groups", { state: "detached", timeout: 5_000 });
  }
  step = "duplicating a part in the assembly";
  {
    await page.locator(".feature-row >> text=Part 2 <1>").click();
    await tool("Duplicate");
    await page.waitForSelector(".feature-row >> text=Part 2 <2>", { timeout: 5_000 });
    // The copy is selected: delete it again so the rest of the test sees the same assembly.
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.waitForFunction(() => ![...document.querySelectorAll(".feature-row")].some((r) => r.textContent?.includes("Part 2 <2>")), null, { timeout: 5_000 });
  }
  step = "putting an assembly inside another (sub-assemblies)";
  let subReport = "";
  {
    // Assembly 2: two copies of Assembly 1 (Bracket ×2 and Part 2, fastened) and a Part 2 of its own.
    await page.getByRole("button", { name: "Add a tab" }).click();
    await page.getByRole("menuitem", { name: "Assembly" }).click();
    await page.waitForSelector(".tab.active >> text=Assembly 2");
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    // Assembly 2 can't go inside itself: only Assembly 1 is offered.
    if ((await page.getByRole("button", { name: "Insert Assembly 2", exact: true }).count()) !== 0) throw new Error("an assembly is offered for inserting into itself");
    await page.getByRole("button", { name: "Insert Assembly 1", exact: true }).click();
    await page.getByRole("button", { name: "Insert Assembly 1", exact: true }).click();
    await page.getByRole("button", { name: "Insert Part 2", exact: true }).click();
    await page.waitForSelector(".feature-row >> text=Assembly 1 <2>");
    await page.getByRole("button", { name: "Done" }).click();
    const flat = await page.locator(".bom-table").innerText();
    if (!/Bracket\s+4\b/.test(flat) || !/Part 2\s+3\b/.test(flat)) throw new Error(`the flattened parts list reads "${flat.replace(/\n/g, " / ")}"`);
    // Its parts show in the list under it.
    await page.getByRole("button", { name: "Show the parts in Assembly 1 <1>" }).click();
    await page.waitForSelector(".feature-row.nested >> text=Bracket <2>", { timeout: 5_000 });
    await page.getByRole("button", { name: "Hide the parts in Assembly 1 <1>" }).click();
    await page.keyboard.press("f");
    await page.waitForTimeout(600);
    await shot("subassembly");

    // Fasten Part 2 <1> to the top of a part inside the second copy: the whole copy moves.
    const asm2 = await page.evaluate(() => {
      const s = window.juracadStore.getState();
      const a = s.history.present.assemblies.find((x) => x.name === "Assembly 2");
      return { id: a.id, second: a.instances.find((i) => i.name === "Assembly 1 <2>").id, own: a.instances.find((i) => i.name === "Part 2 <1>").id };
    });
    // Fix Part 2 <1>, so it's the sub-assembly that moves to meet it. (Just inserted, it may be selected already.)
    const ownRow = page.locator(".feature-row", { hasText: "Part 2 <1>" }).first();
    if (!/\bselected\b/.test((await ownRow.getAttribute("class")) ?? "")) await ownRow.click();
    await page.getByRole("button", { name: "Fix", exact: true }).click();
    await page.keyboard.press("Escape");
    const before = await page.evaluate(({ id, second }) => JSON.stringify(window.juracadStore.getState().history.present.assemblies.find((x) => x.id === id).instances.find((i) => i.id === second).placement), asm2);
    await page.getByRole("button", { name: "Fasten", exact: true }).click();
    await page.waitForSelector('form[aria-label="Mate"]');
    const spots = await page.evaluate(({ second, own }) => {
      const v = window.juracadViewport.current;
      const up = (p) => v.screenPointOnFace(p.id, p.faceRefs.findIndex((f) => f.surface === "PLANE" && f.normal[2] > 0.99));
      const shown = v.shownParts();
      const inside = shown.filter((p) => p.id.startsWith(`${second}/`)).map(up).filter(Boolean);
      return { own: up(shown.find((p) => p.id === own)), inside: inside[inside.length - 1] ?? null, keys: shown.map((p) => p.id) };
    }, asm2);
    if (!spots.own || !spots.inside) throw new Error(`couldn't find faces to mate (meshes: ${spots.keys.join(", ")})`);
    await canvas.click({ position: spots.own });
    await canvas.click({ position: spots.inside });
    await page.waitForSelector(".connector-slot.filled >> nth=1", { timeout: 5_000 });
    await page.getByRole("button", { name: "Accept" }).click();
    await page.keyboard.press("Escape");
    await page.waitForSelector('form[aria-label="Mate"]', { state: "detached" });
    await page.waitForSelector(".panel-section.mates .feature-row >> text=Fasten 1");
    if ((await page.locator(".panel-section.mates .feature-row.failed").count()) > 0) {
      throw new Error(`the mate to a part inside the sub-assembly has a problem: ${await page.locator(".panel-section.mates .feature-row.failed").first().getAttribute("title")}`);
    }
    const mated = await page.evaluate(({ id, second }) => {
      const a = window.juracadStore.getState().history.present.assemblies.find((x) => x.id === id);
      const m = a.mates[0];
      return { b: m.b.instanceId, path: m.b.path ?? null, a: m.a.instanceId, placement: JSON.stringify(a.instances.find((i) => i.id === second).placement) };
    }, asm2);
    if (!mated.path?.length || (mated.a !== asm2.second && mated.b !== asm2.second)) throw new Error(`the mate isn't on a part inside the sub-assembly: ${JSON.stringify(mated)}`);
    if (mated.placement === before) throw new Error("the sub-assembly didn't move to meet the mate");
    await page.keyboard.press("f");
    await page.waitForTimeout(600);
    await shot("subassembly-mated");
    // Structured parts list: the sub-assembly on one line, what's in one of it underneath.
    await page.getByRole("button", { name: "Structured", exact: true }).click();
    const structured = await page.locator(".bom-table").innerText();
    if (!/Assembly 1\s+2\b/.test(structured) || !/1\.1\s+Bracket\s+2\b/.test(structured)) throw new Error(`the structured parts list reads "${structured.replace(/\n/g, " / ")}"`);
    await shot("subassembly-structured");
    await page.getByRole("button", { name: "Flattened", exact: true }).click();

    // Its STEP file keeps the structure: Assembly 1 defined once and used twice, each part's shape written once.
    step = "exporting an assembly with sub-assemblies as STEP";
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await page.waitForSelector('#export-parts option[value="all"]', { state: "attached" });
    const subDownload = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByRole("button", { name: /Check & export/ }).click();
    const subAnyway = page.getByRole("button", { name: "Export anyway" });
    await Promise.race([subDownload, subAnyway.waitFor({ timeout: 60_000 }).then(() => subAnyway.click()).catch(() => {})]);
    const subStep = readFileSync(await (await subDownload).path(), "utf8");
    const uses = [...subStep.matchAll(/NEXT_ASSEMBLY_USAGE_OCCURRENCE\('[^']*','(Assembly 1 <[12]>)','',#\d+,(#\d+)/g)];
    const shapes = (subStep.match(/MANIFOLD_SOLID_BREP\(/g) ?? []).length;
    if (uses.length !== 2 || uses[0][2] !== uses[1][2]) throw new Error(`the STEP file doesn't use Assembly 1 twice as one sub-assembly (${uses.map((u) => u[1]).join(", ")})`);
    if (!/PRODUCT\('Assembly 2'/.test(subStep) || !/PRODUCT\('Assembly 1'/.test(subStep)) throw new Error("the STEP file doesn't name its assemblies");
    if (shapes < 1 || shapes > 2) throw new Error(`the STEP file holds ${shapes} part shapes; Bracket and Part 2 should each be written once`);

    // Exploded: a part inside one copy moves on its own.
    step = "exploding a part inside a sub-assembly";
    // The Explode button zooms the view to fit a moment after the click (animated): screen spots are only right once it's there.
    const atFit = () => page.waitForFunction(() => window.juracadViewport.current.restingAtFit(), null, { timeout: 10_000 });
    await page.getByRole("button", { name: "Explode", exact: true }).click();
    await page.waitForSelector('[aria-label="Exploded view"]', { timeout: 5_000 });
    await atFit();
    const innerSpot = await page.evaluate(({ second }) => {
      const v = window.juracadViewport.current;
      const p = v.shownParts().find((m) => m.id.startsWith(`${second}/`));
      return p ? { key: p.id, at: v.screenPointOnFace(p.id, p.faceRefs.findIndex((f) => f.surface === "PLANE" && f.normal[2] > 0.99)) } : null;
    }, asm2);
    if (!innerSpot?.at) throw new Error("couldn't find a part inside the sub-assembly to click");
    await canvas.click({ position: innerSpot.at });
    await page.getByRole("button", { name: /Move the selected part/ }).click();
    await page.waitForSelector(".explode-step >> text=Assembly 1 <2> /", { timeout: 5_000 });
    const explodedStep = await page.evaluate(({ id }) => window.juracadStore.getState().history.present.assemblies.find((x) => x.id === id).explodeSteps?.[0] ?? null, asm2);
    if (!explodedStep?.parts?.length || explodedStep.instances.length) throw new Error(`the exploded view step doesn't move just the inner part: ${JSON.stringify(explodedStep)}`);
    await shot("subassembly-exploded");
    await page.getByRole("button", { name: "Explode", exact: true }).click();
    await page.waitForSelector('[aria-label="Exploded view"]', { state: "detached", timeout: 5_000 });
    // (Put back together, the view zooms to fit again: wait until it's there before reading screen spots.)
    await atFit();

    // Mirror Part 2 <1> across a face of a part inside the sub-assembly, as the same part (it's a symmetric block).
    step = "mirroring a part across a face";
    const part2Before = Number(/Part 2\s+(\d+)\b/.exec(await page.locator(".bom-table").innerText())?.[1] ?? NaN);
    await page.locator(".feature-row", { hasText: "Part 2 <1>" }).first().click();
    await tool("Mirror");
    await page.waitForSelector('[aria-label="Pattern Mirror 1"]', { timeout: 5_000 });
    await page.locator("#asm-mirror-plane").selectOption("face");
    await page.waitForSelector("text=Click a flat face in the view to mirror across.", { timeout: 5_000 });
    // (A part of the first copy: the second copy's top face has Part 2 <1> fastened on it.)
    const sideSpot = await page.evaluate(({ id }) => {
      const v = window.juracadViewport.current;
      const first = window.juracadStore.getState().history.present.assemblies.find((x) => x.id === id).instances.find((i) => i.name === "Assembly 1 <1>").id;
      // A flat face whose spot isn't under the Mirror panel (or anything else drawn over the view).
      const box = v.canvas.getBoundingClientRect();
      for (const p of v.shownParts().filter((m) => m.id.startsWith(`${first}/`))) {
        for (let k = 0; k < p.faceRefs.length; k++) {
          if (p.faceRefs[k].surface !== "PLANE") continue;
          const at = v.screenPointOnFace(p.id, k);
          // (The click must land on this very part — not on the mirror's new copy or another part in front.)
          if (at && document.elementFromPoint(box.left + at.x, box.top + at.y) === v.canvas && v.pickKindAt(at.x, at.y) === "face:PLANE" && v.pickPartAt(at.x, at.y) === p.id) return at;
        }
      }
      return null;
    }, asm2);
    if (!sideSpot) throw new Error("couldn't find a face to mirror across");
    if (await page.evaluate(() => window.juracadViewport.current.cameraMoving())) throw new Error("the view moved while a face to mirror across was being found");
    await canvas.click({ position: sideSpot });
    await page.waitForSelector("text=A face of", { timeout: 5_000 }).then(() => {}, async () => {
      const toast = (await page.locator(".toast").allInnerTexts().catch(() => [])).join(" / ");
      throw new Error(`clicking a flat face didn't set the mirror plane (panel: "${(await page.locator('[aria-label="Pattern Mirror 1"]').innerText()).replace(/\n/g, " / ")}"; message: "${toast}")`);
    });
    await page.getByLabel("Same part for symmetric parts").check();
    const mirrorState = await page.evaluate(({ id }) => {
      const a = window.juracadStore.getState().history.present.assemblies.find((x) => x.id === id);
      const p = a.patterns.find((x) => x.kind === "mirror");
      return { plane: !!p?.plane, inner: !!p?.plane?.path?.length, same: !!p?.samePart, copies: a.instances.filter((i) => i.copyOf?.pattern === p?.id).map((i) => !!i.mirrored) };
    }, asm2);
    if (!mirrorState.plane || !mirrorState.same || mirrorState.copies.length !== 1) throw new Error(`the mirror isn't across the face: ${JSON.stringify(mirrorState)}`);
    if ((await page.locator('[aria-label="Pattern Mirror 1"] .param-message.error').count()) > 0) {
      throw new Error(`the mirror has a problem: ${await page.locator('[aria-label="Pattern Mirror 1"] .param-message.error').innerText()}`);
    }
    const mirroredBom = await page.locator(".bom-table").innerText();
    const sameHand = !mirrorState.copies[0];
    if (sameHand ? !new RegExp(`Part 2\\s+${part2Before + 1}\\b`).test(mirroredBom) : !/Part 2 \(mirrored\)\s+1\b/.test(mirroredBom)) throw new Error(`after mirroring, the parts list reads "${mirroredBom.replace(/\n/g, " / ")}"`);
    await page.keyboard.press("f");
    await page.waitForTimeout(600);
    await shot("subassembly-mirror");
    await page.getByRole("button", { name: "Close pattern" }).click();
    subReport += `; its STEP file kept the structure (Assembly 1 defined once, used twice; ${shapes} part shape(s)); an exploded view step moved one part inside a copy; Part 2 mirrored across a face${mirrorState.inner ? " of a part inside a copy" : ""} ${sameHand ? "as the same part (symmetric)" : "as a mirror image"}`;

    // Make the mated copy flexible (Onshape's Make flexible): its parts join this assembly's solve. Nothing jumps —
    // the mate on a part inside it still holds — and it says so in its row; Undo makes it rigid again.
    step = "making a sub-assembly flexible";
    const innerFace = () =>
      page.evaluate(({ second }) => {
        const v = window.juracadViewport.current;
        return v
          .shownParts()
          .filter((p) => p.id.startsWith(`${second}/`))
          .map((p) => ({ key: p.id, at: v.screenPointOnFace(p.id, p.faceRefs.findIndex((f) => f.surface === "PLANE" && f.normal[2] > 0.99)) }));
      }, asm2);
    const rigidSpots = await innerFace();
    const bomRigid = await page.locator(".bom-table").innerText();
    const copyRow = page.locator(".feature-row", { hasText: "Assembly 1 <2>" }).first();
    if (!/\bselected\b/.test((await copyRow.getAttribute("class")) ?? "")) await copyRow.click();
    await page.getByLabel("Flexible (its parts can move here)").check();
    await page.waitForSelector('.feature-row:has-text("Assembly 1 <2>") >> text=flexible', { timeout: 5_000 });
    const flexState = await page.evaluate(({ id, second }) => window.juracadStore.getState().history.present.assemblies.find((x) => x.id === id).instances.find((i) => i.id === second).flexible ?? false, asm2);
    if (flexState !== true) throw new Error("ticking Flexible didn't make the copy flexible");
    if ((await page.locator(".panel-section.mates .feature-row.failed").count()) > 0) throw new Error(`a mate fails once the copy is flexible: ${await page.locator(".panel-section.mates .feature-row.failed").first().getAttribute("title")}`);
    if ((await page.locator(".instance-panel .param-message.error").count()) > 0) throw new Error(`the flexible copy has a problem: ${await page.locator(".instance-panel .param-message.error").first().innerText()}`);
    await page.waitForTimeout(300);
    const flexSpots = await innerFace();
    for (const r of rigidSpots) {
      const f = flexSpots.find((x) => x.key === r.key);
      if (!r.at || !f?.at || Math.hypot(r.at.x - f.at.x, r.at.y - f.at.y) > 2) throw new Error(`a part inside the copy jumped when it was made flexible (${r.key}: ${JSON.stringify(r.at)} → ${JSON.stringify(f?.at)})`);
    }
    if ((await page.locator(".bom-table").innerText()) !== bomRigid) throw new Error("the parts list changed when the copy was made flexible");
    await shot("subassembly-flexible");
    // (Undo from the top bar's button, as the checkbox still has the keyboard.)
    await page.evaluate(() => document.activeElement?.blur());
    await tool("Undo");
    await page.waitForFunction(({ id, second }) => !window.juracadStore.getState().history.present.assemblies.find((x) => x.id === id).instances.find((i) => i.id === second).flexible, asm2, { timeout: 5_000 });
    subReport += `; Assembly 1 <2> made flexible (its parts stayed put, the mate on a part inside it still held), then undone`;

    // Double-click a sub-assembly to open it.
    await page.locator(".feature-row >> text=Assembly 1 <1>").dblclick();
    await page.waitForSelector(".tab.active >> text=Assembly 1", { timeout: 5_000 });
    subReport = `a sub-assembly: Assembly 1 inserted twice into Assembly 2 (Bracket ×4, Part 2 ×3), mated by a part inside it (the whole copy moved), structured parts list${subReport}`;
    // Take Assembly 2 away again, so the rest of the test sees the same document.
    await page.evaluate((id) => window.juracadStore.getState().removeAssembly(id), asm2.id);
    await page.waitForFunction(() => ![...document.querySelectorAll(".tab")].some((t) => t.textContent?.includes("Assembly 2")), null, { timeout: 5_000 });
    await page.getByRole("button", { name: "Assembly 1" }).click();
  }
  await page.getByRole("button", { name: "Part Studio 1" }).click();

  step = "adding a second Part Studio";
  await page.getByRole("button", { name: "Add a tab" }).click();
  await page.getByRole("menuitem", { name: "Part Studio" }).click();
  await page.waitForSelector(".tab.active >> text=Part Studio 2");
  if ((await page.locator(".feature-row:not(.datum)").count()) !== 0) throw new Error("the new Part Studio isn't empty");
  await tool("Box");
  await page.getByRole("button", { name: "Accept" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".part-row").length === 1, null, { timeout: 30_000 });
  await page.getByRole("button", { name: "Assembly 1" }).click();
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  await page.waitForSelector(".insert-studio >> text=Part Studio 2");
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Part Studio 1" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".part-row").length > 1);

  step = "making a drawing";
  await page.getByRole("button", { name: "Add a tab" }).click();
  await page.getByRole("menuitem", { name: "Drawing" }).click();
  await page.waitForSelector(".tab.active >> text=Drawing 1");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] polyline').length > 20, null, { timeout: 60_000 });
  const viewCount = await page.locator(".drawing-view-handle").count();
  if (viewCount !== 4) throw new Error(`the drawing has ${viewCount} views, not 4`);
  await page.getByLabel("Drawn by").fill("Smoke test");
  await page.getByLabel("Drawn by").press("Enter");
  await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => t.textContent === "Smoke test"));
  step = "dimensioning the drawing";
  await page.locator("#drawing-source").selectOption({ label: "Bracket" });
  await page.waitForFunction(() => document.querySelectorAll(".drawing-view-handle").length === 4, null, { timeout: 60_000 });
  await page.waitForTimeout(500);
  // The front view's handle is 3 mm bigger than the view all round.
  const frontBox = await page.locator(".drawing-view-handle").first().boundingBox();
  const mm = frontBox.width / (await page.locator(".drawing-view-handle").first().evaluate((el) => el.getBBox().width));
  const inset = 3 * mm;
  await tool("Dimension");
  const bottom = frontBox.y + frontBox.height - inset;
  await page.mouse.click(frontBox.x + inset, bottom);
  await page.mouse.click(frontBox.x + frontBox.width - inset, bottom);
  await page.mouse.move(frontBox.x + frontBox.width / 2, bottom + 12 * mm, { steps: 3 });
  await page.mouse.click(frontBox.x + frontBox.width / 2, bottom + 12 * mm);
  // Smart dimension: the left edge, then the right edge, gives the distance between them.
  const midY = frontBox.y + frontBox.height / 2;
  await page.mouse.click(frontBox.x + inset, midY);
  await page.mouse.click(frontBox.x + frontBox.width - inset, midY);
  await page.mouse.move(frontBox.x + frontBox.width / 2, frontBox.y - 10 * mm, { steps: 3 });
  await page.mouse.click(frontBox.x + frontBox.width / 2, frontBox.y - 10 * mm);
  await page.keyboard.press("Escape");
  await page.waitForSelector(".drawing-dim-handle", { timeout: 5_000 });
  const dimCount = await page.locator(".drawing-dim-handle").count();
  if (dimCount !== 2) throw new Error(`expected 2 dimensions (corner to corner, edge to edge), found ${dimCount}`);
  const dimTexts = await page.locator(".drawing-text").evaluateAll((els) => els.map((e) => e.textContent ?? ""));
  const dimValue = dimTexts.find((t) => /^\d+(\.\d+)?$/.test(t));
  if (!dimValue) throw new Error(`no dimension on the drawing (texts: ${dimTexts.slice(0, 30).join(", ")})`);
  await shot("drawing");
  const dxfPromise = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByRole("button", { name: "DXF", exact: true }).click();
  const dxfText = readFileSync(await (await dxfPromise).path(), "utf8");
  if (!dxfText.includes("ENTITIES") || !dxfText.includes(`\n1\n${dimValue}\n`)) throw new Error("the DXF file doesn't look right");
  const pdfPromise = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByRole("button", { name: "PDF", exact: true }).click();
  const pdf = await pdfPromise;
  const pdfText = readFileSync(await pdf.path(), "latin1");
  if (!pdfText.startsWith("%PDF-1.4") || !pdfText.includes("(Smoke test) Tj")) throw new Error("the PDF doesn't look right");
  step = "sketching on the drawing sheet and inserting a picture";
  {
    const notesNow = () => page.evaluate(() => window.juracadStore.getState().history.present.drawings[0].notes ?? []);
    const before = (await notesNow()).length;
    /** Screen point of sheet mm (y up). */
    const onSheet = (x, y) =>
      page.locator('[data-testid="drawing-sheet"]').evaluate(
        (svg, c) => {
          const H = svg.querySelector(".drawing-paper").getBBox().height;
          const pt = svg.createSVGPoint();
          pt.x = c.x;
          pt.y = H - c.y;
          const q = pt.matrixTransform(svg.getScreenCTM());
          return { x: q.x, y: q.y };
        },
        { x, y },
      );
    await tool("Line");
    const a = await onSheet(30, 60);
    const b = await onSheet(70, 61);
    await page.mouse.click(a.x, a.y);
    await page.mouse.move(b.x, b.y, { steps: 3 });
    await page.mouse.click(b.x, b.y);
    await page.waitForFunction((n) => (window.juracadStore.getState().history.present.drawings[0].notes ?? []).length === n + 1, before, { timeout: 5_000 });
    const line = (await notesNow()).at(-1);
    // (It lined up level with its first point.)
    if (line.sketch?.kind !== "line" || Math.abs(line.sketch.pts[1][1]) > 1e-9) throw new Error(`the sketched line isn't a level line: ${JSON.stringify(line.sketch)}`);
    if (!(await page.locator('[data-testid="drawing-sheet"] polyline[stroke-width="0.35"]').count())) throw new Error("the sketched line isn't drawn");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    // Insert image: a tiny PNG made here.
    const { deflateSync } = await import("node:zlib");
    const crcT = Array.from({ length: 256 }, (_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
    const crc = (buf) => {
      let c = 0xffffffff;
      for (const v of buf) c = crcT[(c ^ v) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type, data) => {
      const out = Buffer.alloc(12 + data.length);
      out.writeUInt32BE(data.length, 0);
      out.write(type, 4, "latin1");
      data.copy(out, 8);
      out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
      return out;
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(20, 0);
    head.writeUInt32BE(10, 4);
    head[8] = 8;
    head[9] = 2;
    const raw = Buffer.alloc((20 * 3 + 1) * 10, 0);
    for (let y = 0; y < 10; y++) for (let x = 0; x < 20; x++) raw[y * 61 + 1 + x * 3] = 220;
    const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
    const picChooser = page.waitForEvent("filechooser", { timeout: 10_000 });
    await tool("Insert image");
    await (await picChooser).setFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
    await page.waitForFunction((n) => (window.juracadStore.getState().history.present.drawings[0].notes ?? []).length === n + 2, before, { timeout: 10_000 });
    const pic = (await notesNow()).at(-1);
    if (!pic.image || Math.abs(pic.image.h * 2 - pic.image.w) > 0.02) throw new Error(`the picture didn't keep its proportions: ${JSON.stringify({ ...pic.image, src: undefined })}`);
    await page.waitForSelector('[data-testid="drawing-sheet"] image', { timeout: 5_000 });
    // Its corner makes it bigger, keeping its shape.
    const corner = await page.locator('[data-testid="image-resize"]').boundingBox();
    await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
    await page.mouse.down();
    await page.mouse.move(corner.x + corner.width / 2 + 10 * mm, corner.y + corner.height / 2, { steps: 4 });
    await page.mouse.up();
    await page.waitForFunction((w) => (window.juracadStore.getState().history.present.drawings[0].notes ?? []).at(-1).image.w > w + 5, pic.image.w, { timeout: 5_000 });
    const picPdf = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByRole("button", { name: "PDF", exact: true }).click();
    const picPdfText = readFileSync(await (await picPdf).path(), "latin1");
    if (!picPdfText.includes("/Subtype /Image /Width 20 /Height 10") || !picPdfText.includes("/Im1 Do")) throw new Error("the PDF doesn't carry the picture");
    await shot("drawingsketch");
    // Undo the resize, the picture and the line.
    for (let i = 0; i < 3; i++) await page.evaluate(() => window.juracadStore.getState().undo());
    await page.waitForFunction((n) => (window.juracadStore.getState().history.present.drawings[0].notes ?? []).length === n, before, { timeout: 5_000 });
    // (The picture was selected: let it go.)
    await page.evaluate(() => window.juracadStore.getState().selectDim(null));
  }

  step = "auto dimension";
  {
    await page.getByRole("button", { name: "Auto dimension", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll(".drawing-dim-handle").length > 4, null, { timeout: 5_000 }).catch(async () => {
      throw new Error(`auto dimension added too little (${await page.locator(".drawing-dim-handle").count()} dimensions in all)`);
    });
    autoDims = (await page.locator(".drawing-dim-handle").count()) - dimCount;
    await shot("autodim");
    // A hole seen end-on gets a hole callout (this part's hole runs off its edge, so it may have none).
    const autoTexts = await page.locator(".drawing-text").evaluateAll((els) => els.map((e) => e.textContent ?? ""));
    holeCallout = autoTexts.find((t) => /Ø[\d.]+( THRU| × [\d.]+ DEEP)/.test(t)) ?? "none";
    // Again: nothing more to add.
    await page.getByRole("button", { name: "Auto dimension", exact: true }).click();
    await page.waitForTimeout(300);
    if ((await page.locator(".drawing-dim-handle").count()) !== dimCount + autoDims) throw new Error("auto dimension repeated itself");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction((n) => document.querySelectorAll(".drawing-dim-handle").length === n, dimCount, { timeout: 5_000 });
  }
  step = "selecting two dimensions and deleting them";
  if (dimCount >= 2) {
    const handles = page.locator(".drawing-dim-handle");
    await handles.nth(0).click({ modifiers: ["Control"], force: true });
    await handles.nth(1).click({ modifiers: ["Control"], force: true });
    await page.waitForSelector(".drawing-panel >> text=2 selected", { timeout: 5_000 });
    await page.keyboard.press("Delete");
    await page.waitForFunction((n) => document.querySelectorAll(".drawing-dim-handle").length === n, dimCount - 2, { timeout: 5_000 });
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction((n) => document.querySelectorAll(".drawing-dim-handle").length === n, dimCount, { timeout: 5_000 });
    await page.keyboard.press("Escape");
  }
  step = "setting the 3D view's scale on the sheet";
  {
    const iso = page.locator(".drawing-view-handle").filter({ has: page.locator("title", { hasText: "3D (isometric)" }) });
    await iso.click({ force: true });
    await page.waitForSelector("#selected-view-scale", { timeout: 5_000 });
    await page.waitForSelector('[data-testid="view-resize"]', { timeout: 5_000 });
    // A scale other than the sheet's, so it's noted under the view.
    const sheetScale = (await page.locator('#selected-view-scale option[value=""]').textContent()) ?? "";
    const [value, label] = sheetScale.includes("1:5") ? ["0.5", "1:2"] : ["0.2", "1:5"];
    await page.locator("#selected-view-scale").selectOption(value);
    await page.waitForFunction((t) => [...document.querySelectorAll(".drawing-text")].some((x) => x.textContent === t), `SCALE ${label}`, { timeout: 10_000 });
    await shot("isoscale");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction(() => ![...document.querySelectorAll(".drawing-text")].some((x) => (x.textContent ?? "").startsWith("SCALE ")), null, { timeout: 10_000 });
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#selected-view-scale"), null, { timeout: 5_000 });
  }
  step = "flipping a dimension's arrows";
  if (dimCount >= 1) {
    const lines = () => page.locator('[data-testid="drawing-sheet"] polyline').count();
    const before = await lines();
    await page.locator(".drawing-dim-handle").first().click({ force: true });
    await page.getByRole("button", { name: "Flip arrows", exact: true }).click();
    // Set outside, a long dimension gets a short line past each end (or loses them, flipped back in).
    await page.waitForFunction((n) => Math.abs(document.querySelectorAll('[data-testid="drawing-sheet"] polyline').length - n) === 2, before, { timeout: 5_000 });
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction((n) => document.querySelectorAll('[data-testid="drawing-sheet"] polyline').length === n, before, { timeout: 5_000 });
    // Right-clicking its number does the same.
    await page.locator(".drawing-dim-handle").first().click({ button: "right", force: true });
    await page.waitForFunction((n) => Math.abs(document.querySelectorAll('[data-testid="drawing-sheet"] polyline').length - n) === 2, before, { timeout: 5_000 });
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction((n) => document.querySelectorAll('[data-testid="drawing-sheet"] polyline').length === n, before, { timeout: 5_000 });
    await page.keyboard.press("Escape");
  }
  step = "dragging a dimension's number (the line follows)";
  if (dimCount >= 1) {
    const id = await page.locator(".drawing-dim-handle").first().getAttribute("data-dim");
    const dimNow = () => page.evaluate((id) => window.juracadStore.getState().history.present.drawings.flatMap((d) => d.dimensions ?? []).find((x) => x.id === id), id);
    const before = await dimNow();
    if (!before || before.type !== "horizontal") throw new Error(`expected the first dimension to be horizontal, it's ${JSON.stringify(before)}`);
    // The number's own grab area (the whole of the text, not just a dot in its middle).
    const textBox = async () => {
      const b = await page.locator(`.drawing-dim-text[data-dim="${id}"]`).first().boundingBox();
      if (!b) throw new Error("the dimension's number has no grab area");
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const start = await textBox();
    // Grab it a little off-centre: it mustn't jump to the pointer.
    const grab = { x: start.x + 1.5 * mm, y: start.y + 0.5 * mm };
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(grab.x + 12 * mm, grab.y + 3 * mm, { steps: 2 });
    await page.mouse.move(grab.x + 25 * mm, grab.y + 5 * mm, { steps: 4 });
    await page.mouse.up();
    await page.waitForFunction(([id, along]) => (window.juracadStore.getState().history.present.drawings.flatMap((d) => d.dimensions ?? []).find((x) => x.id === id)?.textAlong ?? 0) !== along, [id, before.textAlong ?? 0], { timeout: 5_000 });
    const after = await dimNow();
    // 25 mm along (to the right), 5 mm further out (down the screen, below the part): the line moves with it.
    const along = (after.textAlong ?? 0) - (before.textAlong ?? 0);
    const out = after.offset - before.offset;
    if (Math.abs(along - 25) > 0.4 || Math.abs(out + 5) > 0.4) throw new Error(`dragging the number moved it ${along} mm along and the line ${out} mm (expected 25 and -5)`);
    const end = await textBox();
    if (Math.abs(end.x - start.x - 25 * mm) > 0.5 * mm || Math.abs(end.y - start.y - 5 * mm) > 0.5 * mm) {
      throw new Error(`the number moved ${(end.x - start.x) / mm} mm across and ${(end.y - start.y) / mm} mm down on screen (expected 25 and 5)`);
    }
    // The dimension line is drawn 1.2 mm under the number's baseline: find it on the sheet at its new height.
    const lineFound = await page.evaluate((id) => {
      const poly = document.querySelector(`.drawing-dim-text[data-dim="${id}"]`);
      const ys = poly.getAttribute("points").trim().split(/[\s,]+/).map(Number).filter((_, i) => i % 2 === 1);
      // (The grab area reaches 0.8 mm below the baseline; SVG y runs down.)
      const lineY = Math.max(...ys) - 0.8 + 1.2;
      return [...document.querySelectorAll('[data-testid="drawing-sheet"] polyline')].some((pl) => {
        const v = pl.getAttribute("points").trim().split(/[\s,]+/).map(Number);
        return v.length === 4 && Math.abs(v[1] - lineY) < 0.02 && Math.abs(v[3] - lineY) < 0.02 && Math.abs(v[0] - v[2]) > 5;
      });
    }, id);
    if (!lineFound) throw new Error("the dimension line didn't follow the number");
    await shot("dimdrag");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction(([id, offset]) => window.juracadStore.getState().history.present.drawings.flatMap((d) => d.dimensions ?? []).find((x) => x.id === id)?.offset === offset, [id, before.offset], { timeout: 5_000 });
    await page.keyboard.press("Escape");
  }
  step = "dragging an angle dimension's number (the arc follows; across an arm it measures the other angle)";
  {
    const allDims = () => page.evaluate(() => window.juracadStore.getState().history.present.drawings.flatMap((d) => d.dimensions ?? []));
    const before = await allDims();
    const view = before[0]?.view ?? "front";
    // A slanted (not square) corner made from three of the view's own corner points, so the angle is
    // found exactly where it's put whatever the part looks like: the widest one between 20° and 70°.
    const pick = await page.evaluate((view) => {
      const v = window.juracadDrawing.viewPoints(view);
      if (!v || !v.bounds) return null;
      const [x0, y0, x1, y1] = v.bounds;
      const pts = [];
      for (let i = 0; i + 1 < v.points.length; i += 2) pts.push([v.points[i], v.points[i + 1]]);
      const size = Math.hypot(x1 - x0, y1 - y0);
      let best = null;
      for (const p of pts)
        for (const q of pts)
          for (const r of pts) {
            const u = [q[0] - p[0], q[1] - p[1]];
            const w = [r[0] - p[0], r[1] - p[1]];
            const lu = Math.hypot(...u);
            const lw = Math.hypot(...w);
            if (lu < 0.25 * size || lw < 0.25 * size) continue;
            const deg = (Math.acos((u[0] * w[0] + u[1] * w[1]) / lu / lw) * 180) / Math.PI;
            if (deg < 20 || deg > 70) continue;
            const score = Math.min(lu, lw) - Math.abs(deg - 45) * 0.01 * size;
            if (!best || score > best.score) best = { p, q, r, deg, score };
          }
      if (!best) return null;
      const rel = (a) => [Math.round(((a[0] - x0) / (x1 - x0)) * 1e6) / 1e6, Math.round(((a[1] - y0) / (y1 - y0)) * 1e6) / 1e6];
      const dp = (a) => ({ at: a, rel: rel(a) });
      return { a: dp(best.p), b: dp(best.q), d: dp(best.r), deg: best.deg, u1: [best.q[0] - best.p[0], best.q[1] - best.p[1]], u2: [best.r[0] - best.p[0], best.r[1] - best.p[1]] };
    }, view);
    if (!pick) throw new Error("couldn't find a slanted corner among the view's points for the angle");
    await page.evaluate(([view, g]) => {
      window.juracadStore.getState().changeDrawing((d) => ({ ...d, dimensions: [...(d.dimensions ?? []), { id: "smoke-angle", view, type: "angle", a: g.a, b: g.b, c: g.a, d: g.d, offset: 15, rays: [1, 1] }] }));
    }, [view, pick]);
    await page.waitForSelector('.drawing-dim-text[data-dim="smoke-angle"]', { timeout: 5_000 });
    const id = "smoke-angle";
    const dimNow = async () => (await allDims()).find((x) => x.id === id);
    const made = await dimNow();
    const label = (deg) => `${Math.round(deg * 10) / 10}°`;
    const shownText = () => page.evaluate((id) => {
      const poly = document.querySelector(`.drawing-dim-text[data-dim="${id}"]`);
      const ys = poly.getAttribute("points").trim().split(/[\s,]+/).map(Number);
      const xs = ys.filter((_, i) => i % 2 === 0);
      const yy = ys.filter((_, i) => i % 2 === 1);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...yy), Math.max(...yy)];
      // The text whose anchor point lies inside the grab area round it.
      return [...document.querySelectorAll(".drawing-text")].find((t) => {
        const x = Number(t.getAttribute("x"));
        const y = Number(t.getAttribute("y"));
        return x >= x0 && x <= x1 && y >= y0 && y <= y1;
      })?.textContent;
    }, id);
    if ((await shownText()) !== label(pick.deg)) throw new Error(`the new angle reads ${await shownText()}, not ${label(pick.deg)}`);
    const textBox = async () => {
      const b = await page.locator(`.drawing-dim-text[data-dim="${id}"]`).first().boundingBox();
      if (!b) throw new Error("the angle's number has no grab area");
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    /** The centre (sheet mm, SVG coordinates) of a drawn arc whose points all lie `R` from it, or null. */
    const arcCentre = (R) =>
      page.evaluate((R) => {
        for (const pl of document.querySelectorAll('[data-testid="drawing-sheet"] polyline')) {
          const v = pl.getAttribute("points").trim().split(/[\s,]+/).map(Number);
          if (v.length < 14) continue;
          const n = v.length / 2;
          const P = (i) => [v[2 * i], v[2 * i + 1]];
          const [a, b, c] = [P(0), P(Math.floor(n / 2)), P(n - 1)];
          const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
          if (Math.abs(d) < 1e-9) continue;
          const s2 = (p) => p[0] * p[0] + p[1] * p[1];
          const ux = (s2(a) * (b[1] - c[1]) + s2(b) * (c[1] - a[1]) + s2(c) * (a[1] - b[1])) / d;
          const uy = (s2(a) * (c[0] - b[0]) + s2(b) * (a[0] - c[0]) + s2(c) * (b[0] - a[0])) / d;
          let ok = true;
          for (let i = 0; i < n && ok; i++) ok = Math.abs(Math.hypot(v[2 * i] - ux, v[2 * i + 1] - uy) - R) < 0.05;
          if (ok) return { x: ux, y: uy };
        }
        return null;
      }, R);
    const corner = await arcCentre(15);
    if (!corner) throw new Error("the new angle's arc (15 mm round its corner) isn't drawn");
    const { x: cx, y: cy } = await page.locator('[data-testid="drawing-sheet"]').evaluate((svg, c) => {
      const pt = svg.createSVGPoint();
      pt.x = c.x;
      pt.y = c.y;
      const q = pt.matrixTransform(svg.getScreenCTM());
      return { x: q.x, y: q.y };
    }, corner);
    /** Drag the number (grabbed off-centre, so it mustn't jump) by `move` screen pixels; checks it ends exactly that far away. */
    const dragBy = async (move, what) => {
      const start = await textBox();
      const grab = { x: start.x - 1.2 * mm, y: start.y + 0.4 * mm };
      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      await page.mouse.move(grab.x + move.x / 2, grab.y + move.y / 2, { steps: 2 });
      await page.mouse.move(grab.x + move.x, grab.y + move.y, { steps: 4 });
      await page.mouse.up();
      await page.waitForFunction((id) => !!window.juracadStore.getState().history.present.drawings.flatMap((d) => d.dimensions ?? []).find((x) => x.id === id)?.textAngle, id, { timeout: 5_000 }).catch(async () => {
        throw new Error(`${what}: the number wasn't slid round the arc (now ${JSON.stringify(await dimNow())})`);
      });
      const end = await textBox();
      if (Math.abs(end.x - start.x - move.x) > 0.3 * mm || Math.abs(end.y - start.y - move.y) > 0.3 * mm) {
        throw new Error(`${what}: the number moved (${(end.x - start.x) / mm}, ${(end.y - start.y) / mm}) mm on screen, not (${move.x / mm}, ${move.y / mm}) with the pointer`);
      }
      return dimNow();
    };
    const undoTo = async (offset) => {
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await page.waitForFunction(([id, offset]) => {
        const d = window.juracadStore.getState().history.present.drawings.flatMap((x) => x.dimensions ?? []).find((x) => x.id === id);
        return d && d.offset === offset && d.textAngle === undefined && JSON.stringify(d.rays) === "[1,1]";
      }, [id, offset], { timeout: 5_000 });
    };
    // 1. Out from the corner by 6 mm and 2.5 mm round the arc: the arc moves out, the same angle measured.
    {
      const start = await textBox();
      const len = Math.hypot(start.x - cx, start.y - cy);
      const out = { x: (start.x - cx) / len, y: (start.y - cy) / len };
      const after = await dragBy({ x: (6 * out.x - 2.5 * out.y) * mm, y: (6 * out.y + 2.5 * out.x) * mm }, "dragging round the arc");
      if (JSON.stringify(after.rays) !== "[1,1]") throw new Error(`dragging within the angle changed which angle is measured (${JSON.stringify(after.rays)})`);
      if (!(after.offset > made.offset)) throw new Error(`the arc didn't move out with the number (radius ${made.offset} → ${after.offset})`);
      if (!(await arcCentre(after.offset))) throw new Error(`no arc of radius ${after.offset} mm round the corner after the drag`);
      await shot("angledrag");
      await undoTo(made.offset);
    }
    // 2. Across the first arm (20° past it, away from the second): it measures the supplementary angle there.
    {
      const start = await textBox();
      const reach = Math.hypot(start.x - cx, start.y - cy);
      const a1 = Math.atan2(pick.u1[1], pick.u1[0]);
      const a2 = Math.atan2(pick.u2[1], pick.u2[0]);
      let turn = a2 - a1;
      while (turn > Math.PI) turn -= 2 * Math.PI;
      while (turn < -Math.PI) turn += 2 * Math.PI;
      const t = a1 - Math.sign(turn) * (20 * Math.PI) / 180;
      // (The view's y runs up, the screen's down.)
      const to = { x: cx + reach * Math.cos(t), y: cy - reach * Math.sin(t) };
      const after = await dragBy({ x: to.x - start.x, y: to.y - start.y }, "dragging across an arm");
      if (JSON.stringify(after.rays) !== "[1,-1]") throw new Error(`dragged across the first arm, it measures rays ${JSON.stringify(after.rays)}, not the supplementary angle [1,-1]`);
      const want = label(180 - pick.deg);
      if ((await shownText()) !== want) throw new Error(`dragged across an arm it reads ${await shownText()}, not ${want}`);
      await shot("anglecross");
      await undoTo(made.offset);
    }
    // 3. With Shift, round into the opposite angle: it measures the outside (reflex) angle, 360° less.
    {
      const start = await textBox();
      const reach = Math.hypot(start.x - cx, start.y - cy);
      const a1 = Math.atan2(pick.u1[1], pick.u1[0]);
      const a2 = Math.atan2(pick.u2[1], pick.u2[0]);
      let turn = a2 - a1;
      while (turn > Math.PI) turn -= 2 * Math.PI;
      while (turn < -Math.PI) turn += 2 * Math.PI;
      // Two thirds of the way from the middle of the opposite angle to one side (so it's slid off the middle, too).
      const t = a1 + turn / 2 + Math.PI + turn / 3;
      const to = { x: cx + reach * Math.cos(t), y: cy - reach * Math.sin(t) };
      await page.keyboard.down("Shift");
      const after = await dragBy({ x: to.x - start.x, y: to.y - start.y }, "Shift-dragging into the opposite angle");
      await page.keyboard.up("Shift");
      if (after.reflex !== true || JSON.stringify(after.rays) !== "[1,1]") throw new Error(`Shift-dragged into the opposite angle, it isn't the outside angle (reflex ${after.reflex}, rays ${JSON.stringify(after.rays)})`);
      const want = label(360 - pick.deg);
      if ((await shownText()) !== want) throw new Error(`the outside angle reads ${await shownText()}, not ${want}`);
      // The panel says so too.
      if (!(await page.getByLabel("Measure the outside angle").isChecked())) throw new Error("the panel's Measure the outside angle isn't ticked");
      await shot("anglereflex");
      await undoTo(made.offset);
      if ((await dimNow()).reflex) throw new Error("undo didn't take the outside angle away");
    }
    // And take the angle away again (it was added as one undo step), so the steps after see the drawing as it was.
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction((n) => window.juracadStore.getState().history.present.drawings.flatMap((d) => d.dimensions ?? []).length === n, before.length, { timeout: 5_000 });
    await page.keyboard.press("Escape");
  }
  step = "baseline, chain and ordinate tools";
  for (const name of ["Baseline", "Chain", "Ordinate"]) {
    await tool(name);
    await page.waitForFunction(() => document.body.textContent?.includes("Click the datum"), null, { timeout: 5_000 });
  }
  await page.keyboard.press("Escape");
  step = "adding a GD&T tolerance frame";
  {
    const box = await page.locator(".drawing-view-handle").first().boundingBox();
    await tool("Tolerance frame");
    await page.mouse.click(box.x + box.width / 2, box.y + 2);
    await page.mouse.click(box.x + box.width / 2 + 15 * mm, box.y - 12 * mm);
    await page.waitForSelector("#fcf-characteristic", { timeout: 5_000 });
    await page.locator("#fcf-characteristic").selectOption("parallelism");
    await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => t.textContent === "0.1"), null, { timeout: 5_000 });
    await shot("gdt");
    await page.keyboard.press("Escape");
  }
  step = "adding a section view";
  // Draw a cutting line across the top view (the second view), left to right through its middle.
  const topBox = await page.locator(".drawing-view-handle").nth(1).boundingBox();
  await tool("Section");
  const cutY = topBox.y + topBox.height * 0.5;
  await page.mouse.click(topBox.x + topBox.width * 0.06, cutY);
  await page.mouse.click(topBox.x + topBox.width * 0.94, cutY + 1);
  await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => t.textContent === "SECTION A-A"), null, { timeout: 60_000 });
  await shot("drawsection");
  step = "adding a detail view";
  {
    const frontNow = await page.locator(".drawing-view-handle").first().boundingBox();
    await tool("Detail");
    const cxp = frontNow.x + frontNow.width * 0.8;
    const cyp = frontNow.y + frontNow.height * 0.3;
    await page.mouse.click(cxp, cyp);
    await page.mouse.move(cxp + 15, cyp, { steps: 3 });
    await page.mouse.click(cxp + 15, cyp);
    await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => /^DETAIL [A-Z]/.test(t.textContent ?? "")), null, { timeout: 10_000 });
    await shot("detail");
  }
  step = "adding a broken-out view";
  {
    // On the front view: an area in the middle, cut away halfway through.
    const frontNow = await page.locator(".drawing-view-handle").first().boundingBox();
    await tool("Broken-out");
    await page.mouse.click(frontNow.x + frontNow.width * 0.3, frontNow.y + frontNow.height * 0.35);
    await page.mouse.move(frontNow.x + frontNow.width * 0.6, frontNow.y + frontNow.height * 0.65, { steps: 3 });
    await page.mouse.click(frontNow.x + frontNow.width * 0.6, frontNow.y + frontNow.height * 0.65);
    await page.waitForSelector('[aria-label="Broken-out cut 1 depth"]', { timeout: 10_000 });
    await page.waitForTimeout(3000);
    await shot("breakout");
  }
  step = "adding an auxiliary view";
  {
    // Look square-on to a slanted line across the front view.
    const frontNow = await page.locator(".drawing-view-handle").first().boundingBox();
    await tool("Auxiliary view");
    await page.mouse.click(frontNow.x + frontNow.width * 0.2, frontNow.y + frontNow.height * 0.8);
    await page.mouse.click(frontNow.x + frontNow.width * 0.8, frontNow.y + frontNow.height * 0.2);
    await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => /^VIEW [A-Z]$/.test(t.textContent ?? "")), null, { timeout: 60_000 });
    await shot("auxview");
  }
  step = "shortening the front view";
  {
    const frontNow = await page.locator(".drawing-view-handle").first().boundingBox();
    const before = frontNow.width;
    await tool("Shortened view");
    await page.mouse.click(frontNow.x + frontNow.width * 0.35, frontNow.y + frontNow.height * 0.5);
    await page.mouse.click(frontNow.x + frontNow.width * 0.65, frontNow.y + frontNow.height * 0.5);
    await page.waitForSelector('[aria-label="Remove break 1"]', { timeout: 10_000 });
    await page.waitForTimeout(500);
    const after = (await page.locator(".drawing-view-handle").first().boundingBox()).width;
    if (!(after < before - 5)) throw new Error(`the front view didn't get shorter (${Math.round(before)} → ${Math.round(after)} px)`);
    await shot("shortened");
  }
  step = "adding a second sheet";
  {
    await page.getByRole("button", { name: "+ Sheet", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Empty sheet/ }).click();
    await page.waitForSelector('[role="tab"][aria-selected="true"]:has-text("Sheet 2")', { timeout: 5_000 });
    await page.locator(".drawing-panel").getByLabel("Top", { exact: true }).check();
    await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => t.textContent === "2 OF 2"), null, { timeout: 60_000 });
    await page.waitForFunction(() => document.querySelectorAll(".drawing-view-handle").length === 1, null, { timeout: 60_000 });
    // Its view at its own scale, noted under it.
    await page.locator('select[id^="view-scale-"]').first().selectOption("0.1");
    await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => t.textContent === "SCALE 1:10"), null, { timeout: 10_000 });
    await shot("sheet2");
    // The PDF has both sheets, a page each.
    const pdf2Promise = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByRole("button", { name: "PDF", exact: true }).click();
    const pdf2 = readFileSync(await (await pdf2Promise).path(), "latin1");
    if (!pdf2.includes("/Count 2") || !pdf2.includes("(1 OF 2) Tj") || !pdf2.includes("(2 OF 2) Tj")) throw new Error("the PDF doesn't have both sheets");
    await page.getByRole("tab", { name: "Sheet 1", exact: true }).click();
    await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => t.textContent === "1 OF 2"), null, { timeout: 60_000 });
  }
  step = "a sheet of another part";
  {
    const sheetTexts = () => page.evaluate(() => [...document.querySelectorAll(".drawing-text")].map((t) => t.textContent));
    const sourceOf = () => page.evaluate(() => {
      const d = window.juracadStore.getState().history.present.drawings[0];
      return { first: d.source, pages: (d.pages ?? []).map((p) => p.source ?? null) };
    });
    const before = await sourceOf();
    await page.getByRole("button", { name: "+ Sheet", exact: true }).click();
    await page.getByRole("menuitem", { name: "Assembly 1", exact: true }).click();
    await page.waitForSelector('[role="tab"][aria-selected="true"]:has-text("Sheet 3")', { timeout: 5_000 });
    // It starts with the usual views of the assembly, its parts list and its own name in the title block.
    await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => t.textContent === "3 OF 3"), null, { timeout: 60_000 });
    await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => t.textContent === "QTY"), null, { timeout: 60_000 });
    await page.waitForFunction(() => document.querySelectorAll(".drawing-view-handle").length === 4, null, { timeout: 60_000 });
    if (!(await sheetTexts()).includes("Assembly 1")) throw new Error("sheet 3's title block doesn't name Assembly 1");
    if ((await page.locator("#drawing-source").inputValue()).split(":")[0] !== "assembly") throw new Error("sheet 3's panel doesn't say it draws the assembly");
    // Its own part number, which sheet 1 doesn't get.
    const partNo = page.locator(".drawing-panel").getByLabel("Part number", { exact: true });
    await partNo.fill("ASM-100");
    await partNo.press("Enter");
    await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => t.textContent === "ASM-100"), null, { timeout: 10_000 });
    const after = await sourceOf();
    if (JSON.stringify(after.first) !== JSON.stringify(before.first) || after.pages.length !== 2 || after.pages[1]?.kind !== "assembly") throw new Error(`adding a sheet of the assembly changed the others: ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
    await shot("sheetpart");
    await page.getByRole("tab", { name: "Sheet 1", exact: true }).click();
    await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => t.textContent === "1 OF 3"), null, { timeout: 60_000 });
    const first = await sheetTexts();
    if (first.includes("ASM-100") || first.includes("QTY")) throw new Error("sheet 1 shows sheet 3's part number or parts list");
  }
  step = "a view of another part";
  {
    // Sheet 1 draws the Bracket: add a front view of another part, then its top view projected from it.
    const other = await page.evaluate(() => {
      const sel = document.querySelector("#add-view-part");
      const src = window.juracadStore.getState().history.present.drawings[0].source;
      const opt = [...sel.querySelectorAll("option")].find((o) => o.value && o.value.startsWith("part:") && o.value !== `${src.kind}:${src.id}`);
      return opt ? { value: opt.value, name: opt.textContent } : null;
    });
    if (!other) throw new Error("there's no other part to add a view of");
    const handles = () => page.evaluate(() => [...document.querySelectorAll(".drawing-view-handle")].map((r) => ({ key: r.getAttribute("data-view-key"), x: Number(r.getAttribute("x")) + Number(r.getAttribute("width")) / 2 })));
    const before = await handles();
    // The sheet shows sheet 1's own views — all of them, and only them — as soon as its title block does
    // (it once showed the last sheet's views for a moment after switching back).
    const own = await page.evaluate(() =>
      window.juracadStore.getState().history.present.drawings[0].views.map((v) => (v.kind === "section" ? `section:${v.section}` : v.kind === "detail" ? `detail:${v.detail}` : v.kind)),
    );
    if (JSON.stringify(before.map((h) => h.key).sort()) !== JSON.stringify([...own].sort())) throw new Error(`sheet 1 shows the views ${before.map((h) => h.key).join(", ")} instead of its own ${own.join(", ")}`);
    await page.locator("#add-view-part").selectOption(other.value);
    await page.waitForFunction(() => [...document.querySelectorAll(".drawing-view-handle")].some((r) => /^front@/.test(r.getAttribute("data-view-key") ?? "")), null, { timeout: 60_000 });
    await page.locator(".drawing-panel").getByRole("group", { name: `Views projected from the view of ${other.name}` }).getByLabel("Top", { exact: true }).check();
    await page.waitForFunction(() => [...document.querySelectorAll(".drawing-view-handle")].some((r) => /^top@/.test(r.getAttribute("data-view-key") ?? "")), null, { timeout: 60_000 });
    const after = await handles();
    const front = after.find((h) => h.key.startsWith("front@"));
    const top = after.find((h) => h.key.startsWith("top@"));
    if (front.key.slice(6) !== top.key.slice(4)) throw new Error(`the top view isn't projected from the new view (${front.key}, ${top.key})`);
    if (Math.abs(front.x - top.x) > 0.01) throw new Error(`the projected top view isn't lined up under its front view (${front.x} vs ${top.x})`);
    if (after.length !== before.length + 2) throw new Error(`expected 2 more views, got ${before.length} → ${after.length}`);
    // The sheet's own views are all still there.
    for (const h of before) if (!after.some((x) => x.key === h.key)) throw new Error(`the sheet's ${h.key} view went`);
    const pts = await page.evaluate((k) => window.juracadDrawing.viewPoints(k), front.key);
    if (!pts?.bounds) throw new Error("the view of the other part came back empty");
    // Auto dimension measures it on its own views.
    await page.getByRole("button", { name: "Auto dimension", exact: true }).click();
    await page.waitForFunction((g) => (window.juracadStore.getState().history.present.drawings[0].dimensions ?? []).some((d) => d.view === `front@${g}` || d.view === `top@${g}`), front.key.slice(6), { timeout: 10_000 });
    await shot("viewpart");
    // Saved as part of the PDF (every sheet).
    const pdfPromise3 = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByRole("button", { name: "PDF", exact: true }).click();
    const pdf3 = readFileSync(await (await pdfPromise3).path(), "latin1");
    if (!pdf3.includes("/Count 3")) throw new Error("the PDF with a view of another part doesn't have all 3 sheets");
    // Removing it takes its views and their dimensions away.
    await page.getByRole("button", { name: `Remove the views of ${other.name}` }).click();
    await page.waitForFunction(() => ![...document.querySelectorAll(".drawing-view-handle")].some((r) => (r.getAttribute("data-view-key") ?? "").includes("@")), null, { timeout: 60_000 });
    const left = await page.evaluate(() => (window.juracadStore.getState().history.present.drawings[0].dimensions ?? []).filter((d) => d.view.includes("@")).length);
    if (left) throw new Error(`${left} dimension(s) of the removed view stayed`);
  }
  step = "drawing the assembly";
  await page.locator("#drawing-source").selectOption({ label: "Assembly 1" });
  await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => t.textContent === "QTY"), null, { timeout: 60_000 });
  await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => t.textContent === "SECTION A-A"), null, { timeout: 60_000 });
  await page.getByLabel("Exploded (parts spread apart)").check();
  await page.waitForSelector(".drawing-busy, .drawing-sheet", { timeout: 5_000 }).catch(() => {});
  await page.waitForTimeout(3000);
  await shot("asmdrawing");
  step = "zooming the drawing sheet never zooms the page";
  {
    // A wheel listener on the window runs last, so it sees whether the app stopped the browser's own zoom.
    await page.evaluate(() => {
      window.__wheels = [];
      window.addEventListener("wheel", (e) => window.__wheels.push({ prevented: e.defaultPrevented, ctrl: e.ctrlKey }), { passive: true });
    });
    const sheet = page.locator('[data-testid="drawing-sheet"]');
    const viewBox = () => sheet.getAttribute("viewBox");
    const width = async () => Number((await viewBox()).split(" ")[2]);
    const pageZoom = () => page.evaluate(() => [window.visualViewport?.scale ?? 1, window.devicePixelRatio]);
    const zoomBefore = await pageZoom();
    const w0 = await width();
    // A pinch (Chrome sends it as Ctrl + wheel), fired straight at the sheet.
    const pinch = await page.evaluate(() => {
      const svg = document.querySelector('[data-testid="drawing-sheet"]');
      const r = svg.getBoundingClientRect();
      const e = new WheelEvent("wheel", { deltaY: -20, ctrlKey: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true });
      svg.dispatchEvent(e);
      return e.defaultPrevented;
    });
    if (!pinch) throw new Error("a pinch on the drawing sheet wasn't stopped (the page would zoom)");
    await page.waitForFunction((w) => Number(document.querySelector('[data-testid="drawing-sheet"]').getAttribute("viewBox").split(" ")[2]) < w, w0, { timeout: 5_000 });
    // The real thing: Ctrl held and the mouse wheel turned over the sheet.
    const box = await sheet.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const w1 = await width();
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -200);
    await page.keyboard.up("Control");
    await page.waitForFunction((w) => Number(document.querySelector('[data-testid="drawing-sheet"]').getAttribute("viewBox").split(" ")[2]) < w, w1, { timeout: 5_000 });
    // Zoomed in as far as it goes: still stopped.
    for (let i = 0; i < 40; i++) {
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, -500);
      await page.keyboard.up("Control");
    }
    await page.waitForTimeout(300);
    if ((await width()) !== 20) throw new Error(`the sheet should stop zooming in at 20 mm across, it's at ${await width()}`);
    const wheels = await page.evaluate(() => window.__wheels);
    const ctrlWheels = wheels.filter((w) => w.ctrl);
    if (ctrlWheels.length < 10 || ctrlWheels.some((w) => !w.prevented)) throw new Error(`Ctrl + wheel over the sheet wasn't always stopped: ${JSON.stringify(wheels)}`);
    const zoomAfter = await pageZoom();
    if (zoomAfter[0] !== zoomBefore[0] || zoomAfter[1] !== zoomBefore[1]) throw new Error(`the page zoomed: ${zoomBefore} → ${zoomAfter}`);
    // Safari's pinch events are stopped on the sheet too.
    const gesture = await page.evaluate(() => {
      const svg = document.querySelector('[data-testid="drawing-sheet"]');
      const e = new Event("gesturestart", { bubbles: true, cancelable: true });
      svg.dispatchEvent(e);
      return e.defaultPrevented;
    });
    if (!gesture) throw new Error("Safari's pinch on the sheet wasn't stopped");
    // Elsewhere (the panel beside the sheet) the page can still be zoomed as usual.
    const elsewhere = await page.evaluate(() => {
      const panel = document.querySelector(".drawing-panel");
      const e = new WheelEvent("wheel", { deltaY: -20, ctrlKey: true, bubbles: true, cancelable: true });
      panel.dispatchEvent(e);
      return e.defaultPrevented;
    });
    if (elsewhere) throw new Error("Ctrl + wheel over the drawing panel was stopped too (only the sheet should be)");
  }
  step = "opening what's new";
  await page.locator(".phase-badge").click();
  await page.waitForSelector(".whats-new-list li", { timeout: 5_000 });
  await shot("whatsnew");
  await page.keyboard.press("Escape");
  step = "switching to inches";
  await page.getByRole("button", { name: "Settings" }).click();
  // The menu must really be on show (not cut off by the top bar).
  const menuShows = await page.evaluate(() => {
    const r = document.querySelector('[role="radio"][aria-checked]')?.closest(".settings-menu")?.querySelector("button")?.getBoundingClientRect();
    if (!r) return false;
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!hit?.closest(".settings-menu");
  });
  if (!menuShows) throw new Error("the Settings menu is hidden behind something");
  await page.getByRole("radio", { name: "Inches" }).click();
  await page.keyboard.press("Escape");
  // The title block now says inches.
  await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => t.textContent === "in"), null, { timeout: 10_000 });
  await page.getByRole("button", { name: "Part Studio 1" }).click();
  await tool("Box");
  const widthBox = await page.locator("#param-width").inputValue();
  if (widthBox !== "1.5") throw new Error(`a new box in inches starts ${widthBox} wide, not 1.5`);
  await shot("inches");
  await page.getByRole("button", { name: "Cancel" }).click();
  step = "dark mode";
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("radio", { name: "Dark" }).click();
  await page.keyboard.press("Escape");
  if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== "dark") throw new Error("dark mode didn't switch on");
  await shot("dark");
  await page.getByRole("button", { name: "Drawing 1" }).click();
  await page.waitForTimeout(1500);
  await shot("darkdrawing");
  await page.getByRole("button", { name: "Assembly 1" }).click();
  await page.waitForTimeout(1000);
  await shot("darkassembly");
  await page.getByRole("button", { name: "Part Studio 1" }).click();
  // The colour chooser in dark mode: its own panel colour, and still all there.
  await page.locator(".part-row .colour-swatch").first().click();
  await popoverFits(page, "dark mode");
  const popBg = await page.evaluate(() => [getComputedStyle(document.querySelector(".colour-popover")).backgroundColor, getComputedStyle(document.querySelector(".feature-panel, .panel, body")).getPropertyValue("--panel").trim()]);
  if (/rgb\(255, 255, 255\)/.test(popBg[0])) throw new Error(`the colour chooser stays white in dark mode (${popBg.join(" / ")})`);
  await shot("darkcolours");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".colour-popover", { state: "detached" });

  step = "rolling back the feature list";
  {
    const before = await page.locator(".part-row").count();
    await page.locator(".feature-row:not(.datum)").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Roll back to here" }).click();
    await page.locator(".rollback-bar").waitFor({ timeout: 5_000 });
    await page.waitForFunction((n) => document.querySelectorAll(".part-row").length < n, before, { timeout: 30_000 });
    await page.getByRole("button", { name: "Roll to end" }).click();
    await page.waitForFunction((n) => document.querySelectorAll(".part-row").length === n, before, { timeout: 30_000 });
  }

  step = "measuring between two parts";
  {
    await page.keyboard.press("Escape");
    const spots = await page.evaluate(() => {
      const v = window.juracadViewport.current;
      // A spot on each of two parts that really is that part when clicked (not hidden behind another).
      const out = [];
      for (const p of v.shownParts()) {
        for (let i = 0; i < p.faceRefs.length && out.length < 2; i++) {
          const at = v.screenPointOnFace(p.id, i);
          const hit = at && v.pickAt(at.x, at.y);
          if (hit?.kind === "part" && hit.item.partId === p.id && hit.item.kind === "face") {
            out.push({ id: p.id, at });
            break;
          }
        }
        if (out.length === 2) break;
      }
      return out;
    });
    if (spots.length < 2) throw new Error("couldn't find two parts' top faces to measure between");
    const cvs = await page.locator(".viewport canvas").first().boundingBox();
    await page.mouse.click(cvs.x + spots[0].at.x, cvs.y + spots[0].at.y);
    await page.keyboard.down("Shift");
    await page.mouse.click(cvs.x + spots[1].at.x, cvs.y + spots[1].at.y);
    await page.keyboard.up("Shift");
    await page.waitForFunction(() => document.querySelector(".measure-panel")?.textContent?.includes("Closest distance"), null, { timeout: 10_000 }).catch(async () => {
      const sel = await page.evaluate(() => JSON.stringify(window.juracadStore.getState().selection));
      const panel = await page.locator(".measure-panel").innerText().catch(() => "(no measure panel)");
      throw new Error(`measuring between ${spots[0].id} and ${spots[1].id} showed no distance. Selection ${sel}; panel: ${panel.replace(/\n/g, " | ")}`);
    });
    await shot("measureparts");
    await page.keyboard.press("Escape");
    // Whole parts picked in the Parts list are measured too.
    await page.locator(".part-row .feature-name").nth(0).click();
    await page.locator(".part-row .feature-name").nth(1).click({ modifiers: ["Control"] });
    await page.waitForFunction(() => document.querySelector(".measure-panel")?.textContent?.includes("volume"), null, { timeout: 10_000 }).catch(async () => {
      const panel = await page.locator(".measure-panel").innerText().catch(() => "(no measure panel)");
      throw new Error(`two parts picked in the Parts list showed no measurements: ${panel.replace(/\n/g, " | ")}`);
    });
    const clearParts = page.getByRole("button", { name: "Clear selection" });
    if (await clearParts.count()) await clearParts.click();
  }

  step = "selecting parts by dragging a box in the 3D view";
  {
    await page.keyboard.press("Escape");
    const vb = await page.locator(".viewport").boundingBox();
    const total = await page.locator(".part-row").count();
    // Right to left: a crossing box takes every part it touches. (Starting just above the Mass button in the corner.)
    await page.mouse.move(vb.x + vb.width - 40, vb.y + vb.height - 72);
    await page.mouse.down();
    await page.mouse.move(vb.x + vb.width / 2, vb.y + vb.height / 2, { steps: 4 });
    await page.mouse.move(vb.x + 40, vb.y + 60, { steps: 4 });
    if (!(await page.locator(".box-select.crossing").isVisible())) throw new Error("no selection box while dragging");
    await page.mouse.up();
    // Every part on show (some may be hidden) — at least two of them.
    await page.waitForFunction(() => document.querySelectorAll(".part-row.selected").length >= 2, null, { timeout: 5_000 }).catch(async () => {
      throw new Error(`the box selected ${await page.locator(".part-row.selected").count()} of ${total} parts`);
    });
    await shot("boxselect");
    const clearBox = page.getByRole("button", { name: "Clear selection" });
    if (await clearBox.count()) await clearBox.click();
  }

  step = "adding a construction plane and sketching on it";
  await tool("Plane");
  await page.locator("#param-distance").fill("30");
  await page.getByRole("button", { name: "Accept" }).click();
  await page.waitForSelector(".feature-row >> text=Plane 1");
  if ((await page.locator(".feature-row.failed").count()) > 0) {
    const why = await page.evaluate(() => {
      const s = window.juracadStore.getState();
      const names = Object.fromEntries([...s.history.present.features, ...(s.history.present.partStudios ?? []).flatMap((p) => p.features)].map((f) => [f.id, `${f.name} (${f.type} ${f.operation}${f.apart ? ", apart" : ""})`]));
      const t = s.history.present.features.find((f) => f.type === "transform");
      const list = s.history.present.features.map((f) => `${f.id}:${f.type}${f.suppressed ? "(off)" : ""}`).join(",");
      return `${Object.entries(s.featureErrors).map(([id, e]) => `${names[id] ?? id}: ${e}`).join(" | ")} — moves ${t?.transform?.partId}; parts ${s.parts.map((p) => `${p.name}=${p.id}${p.studioId ? "@" + p.studioId : ""}`).join(", ")}; features ${list}`;
    });
    throw new Error(`a feature failed after adding a plane: ${why}`);
  }
  await page.locator(".feature-row >> text=Plane 1").click();
  await page.getByRole("button", { name: "Sketch", exact: true }).click();
  await page.waitForFunction(() => document.body.textContent?.includes("On Plane 1"), null, { timeout: 5_000 });
  await shot("plane");
  await page.locator('[aria-label="Sketch"] [aria-label="Cancel"]').click();

  step = "joining two parts with Boolean";
  {
    const before = await page.locator(".part-row").count();
    await page.locator(".part-row .feature-name").nth(1).click();
    await page.locator(".part-row .feature-name").nth(2).click({ modifiers: ["Shift"] });
    await tool("Boolean");
    await page.waitForSelector('[aria-label="Parts"] li >> nth=1');
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForFunction((n) => document.querySelectorAll(".part-row").length === n - 1, before, { timeout: 30_000 });
    if ((await page.locator(".feature-row.failed").count()) > 0) throw new Error("a feature failed after the Boolean");
    await shot("boolean");
  }

  step = "grouping the feature list by part";
  {
    await page.getByLabel("Group by part").check();
    const heads = await page.locator(".feature-group-head").count();
    const partsNow = await page.locator(".part-row").count();
    if (heads < partsNow) throw new Error(`grouped list shows ${heads} groups for ${partsNow} parts`);
    await shot("grouped");
    await page.getByLabel("Group by part").uncheck();
  }

  step = "sketch extras: centre rectangle, tangent arc and a pattern";
  {
    await page.getByRole("button", { name: "Sketch", exact: true }).click();
    await page.waitForSelector(".sketch-panel");
    await page.locator(".feature-row.datum", { hasText: "Top" }).click();
    await page.waitForFunction(() => document.querySelector(".sketch-plane-row")?.textContent?.includes("Top plane"));
    await page.waitForTimeout(600);
    const box = await page.locator(".viewport").boundingBox();
    const mx = box.x + box.width / 2;
    const my = box.y + box.height / 2;
    const curves = () => page.evaluate(() => window.juracadStore.getState().editing?.draft.sketch?.data.curves.map((c) => c.type + (c.construction ? "*" : "")) ?? []);

    await tool("Centre rect");
    await page.mouse.click(mx - 150, my - 80);
    await page.mouse.click(mx - 100, my - 50);
    let now = await curves();
    if (now.filter((c) => c === "line").length !== 4 || !now.includes("line*")) {
      const why = await page.evaluate(() => {
        const st = window.juracadStore.getState();
        const id = st.editing?.draft.id;
        return JSON.stringify({ message: st.sketch?.message, tool: st.sketch?.tool, points: st.editing?.draft.sketch?.data.points, candidates: st.sketchLinks?.[id]?.candidates?.length });
      });
      throw new Error(`centre rectangle made ${now.join(",")} — ${why}`);
    }
    // Type its width as soon as it's drawn: Enter keeps it and ends the offering (the height isn't kept, no box reopens).
    const sizeBox = page.locator(".dimension-editor input");
    await sizeBox.waitFor({ timeout: 5_000 });
    await sizeBox.fill("30");
    await sizeBox.press("Enter");
    await page.locator(".dimension-editor").waitFor({ state: "detached", timeout: 5_000 });
    const kept = await page.evaluate(() => window.juracadStore.getState().editing.draft.sketch.data.constraints.filter((c) => c.value !== undefined).map((c) => c.value));
    if (kept.length !== 1 || !/^30( in)?$/.test(kept[0])) throw new Error(`typing the width straight after drawing kept ${JSON.stringify(kept)}`);

    // Pinching (Ctrl + wheel) over the sketch zooms the view, never the page — also over its dimension labels.
    {
      await page.evaluate(() => (window.__savedView = window.juracadViewport.current.saveView()));
      const zoomNow = () => page.evaluate(() => window.juracadViewport.current.saveView().zoom);
      const fire = (selector, init) =>
        page.evaluate(
          ([selector, init]) => {
            const el = document.querySelector(selector);
            const r = el.getBoundingClientRect();
            const e = init.gesture
              ? Object.assign(new Event(init.gesture, { bubbles: true, cancelable: true }), { scale: init.scale, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })
              : new WheelEvent("wheel", { deltaY: init.deltaY, ctrlKey: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true });
            el.dispatchEvent(e);
            return e.defaultPrevented;
          },
          [selector, init],
        );
      const z0 = await zoomNow();
      if (!(await fire(".viewport-canvas", { deltaY: -20 }))) throw new Error("a pinch on the 3D view wasn't stopped (the page would zoom)");
      const z1 = await zoomNow();
      if (!(z1 > z0)) throw new Error(`a pinch on the 3D view didn't zoom it (${z0} → ${z1})`);
      await page.locator(".dimension-label").first().waitFor({ timeout: 5_000 });
      if (!(await fire(".dimension-label", { deltaY: -20 }))) throw new Error("a pinch over a sketch dimension wasn't stopped (the page would zoom)");
      const z2 = await zoomNow();
      if (!(z2 > z1)) throw new Error(`a pinch over a sketch dimension didn't zoom the view (${z1} → ${z2})`);
      // Safari's pinch: its gesture events are stopped and zoom the view.
      if (!(await fire(".viewport-canvas", { gesture: "gesturestart", scale: 1 }))) throw new Error("Safari's pinch on the 3D view wasn't stopped");
      if (!(await fire(".viewport-canvas", { gesture: "gesturechange", scale: 1.5 }))) throw new Error("Safari's pinch on the 3D view wasn't stopped");
      const z3 = await zoomNow();
      if (Math.abs(z3 / z2 - 1.5) > 0.01) throw new Error(`Safari's pinch (×1.5) zoomed the view ×${z3 / z2}`);
      await fire(".viewport-canvas", { gesture: "gestureend", scale: 1.5 });
      // Zoomed in as far as it goes: still stopped.
      for (let i = 0; i < 30; i++) await fire(".viewport-canvas", { deltaY: -1000 });
      if (!(await fire(".viewport-canvas", { deltaY: -1000 }))) throw new Error("a pinch at the 3D view's zoom limit wasn't stopped");
      // The real thing: Ctrl held and the wheel turned.
      const vb = await page.locator(".viewport").boundingBox();
      await page.mouse.move(vb.x + vb.width / 2, vb.y + vb.height / 2);
      const scale0 = await page.evaluate(() => [window.visualViewport?.scale ?? 1, window.devicePixelRatio]);
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, 300);
      await page.keyboard.up("Control");
      await page.waitForTimeout(200);
      const scale1 = await page.evaluate(() => [window.visualViewport?.scale ?? 1, window.devicePixelRatio]);
      if (scale0[0] !== scale1[0] || scale0[1] !== scale1[1]) throw new Error(`the page zoomed: ${scale0} → ${scale1}`);
      // Back to how it was, for the clicks that follow.
      await page.evaluate(() => window.juracadViewport.current.restoreView(window.__savedView));
      await page.waitForTimeout(600);
      if (Math.abs((await zoomNow()) - z0) > 1e-9 * z0) throw new Error("the view didn't go back after the zoom test");
    }

    await page.keyboard.press("l");
    await page.mouse.click(mx - 150, my + 80);
    await page.mouse.click(mx - 60, my + 80);
    await page.keyboard.press("Escape");
    await tool("Tangent arc");
    await page.mouse.click(mx - 60, my + 80);
    await page.mouse.move(mx - 40, my + 120, { steps: 3 });
    await page.mouse.click(mx - 60, my + 140);
    await page.keyboard.press("Escape");
    now = await curves();
    if (!now.includes("arc")) throw new Error(`tangent arc wasn't drawn (${now.join(",")})`);

    // A conic: both ends, then the corner it bends towards.
    await tool("Conic");
    await page.mouse.click(mx + 20, my - 150);
    await page.mouse.click(mx + 120, my - 150);
    await page.mouse.move(mx + 110, my - 100, { steps: 3 });
    await page.mouse.click(mx + 110, my - 100);
    const conics = await page.evaluate(() => window.juracadStore.getState().editing.draft.sketch.data.curves.filter((c) => c.type === "spline" && c.conic === 0.5).length);
    if (conics !== 1) throw new Error(`the conic tool made ${conics} conic(s)`);
    await page.waitForSelector('[aria-label="Conic fullness"]', { timeout: 5_000 });
    await shot("conic");
    await page.keyboard.press("Escape");

    await page.keyboard.press("c");
    await page.mouse.click(mx + 120, my);
    await page.mouse.click(mx + 135, my);
    await page.keyboard.press("Escape");
    await tool("Pattern");
    await page.getByRole("button", { name: "Round a centre" }).click();
    // A shape just drawn stays selected, so the pattern tool starts with the circle; clicking it would deselect it.
    const already = await page.evaluate(() => window.juracadStore.getState().sketch.selection.length);
    if (!already) {
      // Click exactly on the circle's edge (snapping may have nudged it while drawing).
      const rim = await page.evaluate(() => {
        const d = window.juracadStore.getState().editing.draft.sketch.data;
        const c = d.curves.find((k) => k.type === "circle");
        const p = d.points.find((q) => q.id === c.center);
        return window.juracadViewport.current.projectSketchPoint(p.x + c.radius, p.y);
      });
      await page.mouse.click(box.x + rim.x, box.y + rim.y);
    }
    await page.mouse.move(mx + 60, my + 60, { steps: 3 });
    await shot("sketchpattern");
    await page.getByRole("button", { name: "Make pattern" }).click();
    now = await curves();
    if (now.filter((c) => c === "circle").length !== 3) throw new Error(`pattern made ${now.join(",")}`);

    // Copy and paste (Onshape's): the three circles copied, the copy follows the pointer and a click puts it down; undone after.
    step = "sketch copy and paste";
    await page.keyboard.press("Escape");
    await tool("Select");
    await page.evaluate(() => {
      const st = window.juracadStore.getState();
      st.setSketchSelection(st.editing.draft.sketch.data.curves.filter((c) => c.type === "circle").map((c) => c.id));
    });
    await page.mouse.move(mx + 60, my + 100);
    await page.keyboard.press("Control+c");
    await page.keyboard.press("Control+v");
    await page.mouse.move(mx + 80, my + 110, { steps: 4 });
    const pastePreview = await page.evaluate(() => window.juracadViewport.sketch?.isPasting());
    if (!pastePreview) throw new Error(`Ctrl+V didn't start placing a copy (${await page.evaluate(() => window.juracadStore.getState().sketch?.message?.text)})`);
    await page.mouse.click(mx + 80, my + 110);
    now = await curves();
    if (now.filter((c) => c === "circle").length !== 6) throw new Error(`pasting the 3 circles left ${now.join(",")}`);
    const pastedSel = await page.evaluate(() => window.juracadStore.getState().sketch.selection.length);
    if (pastedSel !== 3) throw new Error(`the pasted copy should be selected, got ${pastedSel} picked`);
    await page.keyboard.press("Control+z");
    now = await curves();
    if (now.filter((c) => c === "circle").length !== 3) throw new Error(`undoing the paste left ${now.join(",")}`);

    // A rectangle's sizes typed while drawing (Tab goes from the width to the height), then turned a quarter turn with the
    // Move / copy tool's ring handle: one undo step.
    step = "sketch: typing a rectangle's sizes with Tab";
    await page.keyboard.press("Escape");
    await tool("Select");
    await page.keyboard.press("r");
    // (Right of the middle: the sketch panel covers the left of the view.)
    await page.mouse.click(mx + 150, my + 70);
    await page.mouse.click(mx + 200, my + 95);
    const dimBox = () => page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Dimension value", null, { timeout: 5_000 });
    await dimBox();
    // The design is in inches by now: 1.2 in × 0.5 in = 30.48 × 12.7 mm.
    await page.keyboard.type("1.2");
    await page.keyboard.press("Tab");
    await page.waitForFunction(() => window.juracadStore.getState().sketch?.provisional.length === 1, null, { timeout: 5_000 });
    await dimBox();
    await page.keyboard.type("0.5");
    await page.keyboard.press("Enter");
    const rectBox = () =>
      page.evaluate(() => {
        const d = window.juracadStore.getState().editing.draft.sketch.data;
        const lines = d.curves.filter((c) => c.type === "line").slice(-4);
        const pts = lines.flatMap((l) => [l.p1, l.p2]).map((id) => d.points.find((q) => q.id === id));
        const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
        return { ids: lines.map((l) => l.id), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2 };
      });
    const typed = await rectBox();
    if (Math.abs(typed.w - 30.48) > 0.01 || Math.abs(typed.h - 12.7) > 0.01) throw new Error(`typing 1.2, Tab, 0.5 made a ${typed.w} × ${typed.h} mm rectangle`);
    // Both typed sizes kept, and Enter closed the offering (no box reopened to swallow the next key).
    await page.locator(".dimension-editor").waitFor({ state: "detached", timeout: 5_000 });
    step = "sketch: turning a rectangle with the Move / copy ring";
    await tool("Move / copy");
    await page.evaluate((ids) => window.juracadStore.getState().setSketchSelection(ids), typed.ids);
    await page.mouse.move(mx + 200, my - 150, { steps: 2 });
    // Where the ring is drawn (the biggest handle circle the tool shows), on screen.
    const ringAt = await page.evaluate(() => {
      let shapes = [];
      const off = window.juracadViewport.sketch.onChange((t) => (shapes = t.preview));
      off();
      const ring = shapes.filter((p) => p.kind === "circle" && p.handle).sort((a, b) => b.r - a.r)[0];
      if (!ring) return null;
      const c = window.juracadViewport.current.projectSketchPoint(ring.c[0], ring.c[1]);
      const e = window.juracadViewport.current.projectSketchPoint(ring.c[0] + ring.r, ring.c[1]);
      return { x: c.x, y: c.y, r: Math.hypot(e.x - c.x, e.y - c.y) };
    });
    if (!ringAt) throw new Error("Move / copy showed no handles on the picked rectangle");
    const mid2 = ringAt;
    const R = ringAt.r;
    const undoBefore = await page.evaluate(() => window.juracadStore.getState().sketch.past.length);
    // Grabbed by its knob (right of the middle, where the height's label sits on a small shape: the handles must win over
    // the labels) and taken a quarter turn round.
    const a0 = 0;
    const grab = { x: box.x + mid2.x + R * Math.cos(a0), y: box.y + mid2.y - R * Math.sin(a0) };
    const under = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return el instanceof HTMLCanvasElement ? "canvas" : `${el?.tagName.toLowerCase()}.${el?.className} "${el?.textContent?.slice(0, 20)}"`;
    }, grab);
    if (under !== "canvas") throw new Error(`the ring's knob is covered by ${under}, so pressing it wouldn't reach the handles`);
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    for (let k = 1; k <= 8; k++) {
      const a = a0 + ((k / 8) * Math.PI) / 2;
      await page.mouse.move(box.x + mid2.x + R * Math.cos(a), box.y + mid2.y - R * Math.sin(a));
    }
    await shot("sketchturn");
    await page.mouse.up();
    const turned = await rectBox();
    const turnMsg = await page.evaluate(() => window.juracadStore.getState().sketch?.message?.text ?? "");
    if (Math.abs(turned.w - 12.7) > 0.01 || Math.abs(turned.h - 30.48) > 0.01) throw new Error(`the ring turned the rectangle to ${turned.w} × ${turned.h} mm ("${turnMsg}"; ring on screen ${JSON.stringify(ringAt)})`);
    const undoAfter = await page.evaluate(() => window.juracadStore.getState().sketch.past.length);
    if (undoAfter !== undoBefore + 1) throw new Error(`turning with the ring made ${undoAfter - undoBefore} undo steps`);
    await page.keyboard.press("Control+z");
    const back = await rectBox();
    if (Math.abs(back.w - 30.48) > 0.01) throw new Error(`undoing the turn left ${back.w} × ${back.h} mm`);
    await page.keyboard.press("Escape");
    await tool("Select");
    step = "sketch extras: text";

    // Text: type the words, click where they go; the letters are closed shapes. A double-click puts the cursor back in the words box.
    await page.keyboard.press("Escape");
    await tool("Text");
    await page.locator('[aria-label="Text words"]').fill("JC");
    const shapesBefore = await page.evaluate(() => /(\d+) closed shape/.exec(document.querySelector(".sketch-status")?.textContent ?? "")?.[1] ?? "0");
    await page.mouse.click(mx - 40, my + 30);
    const texts = await page.evaluate(() => window.juracadStore.getState().editing.draft.sketch.data.texts?.map((t) => t.value) ?? []);
    if (texts.join() !== "JC") {
      const why = await page.evaluate(() => {
        const st = window.juracadStore.getState();
        return JSON.stringify({ tool: st.sketch?.tool, message: st.sketch?.message, value: st.sketch?.textValue, size: st.sketch?.textSize, points: st.editing?.draft.sketch?.data.points.length });
      });
      throw new Error(`the Text tool made ${JSON.stringify(texts)} (${why}; viewport ${JSON.stringify(box)})`);
    }
    await page.waitForFunction((n) => Number(/(\d+) closed shape/.exec(document.querySelector(".sketch-status")?.textContent ?? "")?.[1] ?? 0) > Number(n), shapesBefore, { timeout: 5_000 });
    await tool("Select");
    const mid = await page.evaluate(() => {
      const st = window.juracadStore.getState();
      const d = st.editing.draft.sketch.data;
      const t = d.texts[0];
      const p = d.points.find((q) => q.id === t.anchor);
      return window.juracadViewport.current.projectSketchPoint(p.x + t.size * 0.4, p.y + t.size * 0.35);
    });
    await page.mouse.dblclick(box.x + mid.x, box.y + mid.y);
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Text words", null, { timeout: 5_000 });
    await page.keyboard.type("AD");
    // The design is in inches by now: 0.5 in = 12.7 mm.
    await page.locator('[aria-label="Text size"]').fill("0.5");
    await page.locator('[aria-label="Text size"]').press("Enter");
    const edited = await page.evaluate(() => window.juracadStore.getState().editing.draft.sketch.data.texts.map((t) => `${t.value}@${Math.round(t.size * 1000) / 1000}`));
    if (edited.join() !== "AD@12.7" && edited.join() !== "AD@0.5") throw new Error(`editing the text gave ${JSON.stringify(edited)}`);
    await shot("sketchtext");

    // Insert DXF: a 10 × 10 square (in inches, so 254 mm across), brought in at half size.
    await tool("Insert DXF");
    await page.locator('[aria-label="DXF scale"]').fill("0.5");
    const dxfLines = [[0, 0, 10, 0], [10, 0, 10, 10], [10, 10, 0, 10], [0, 10, 0, 0]].flatMap(([a, b, c, d]) => ["0", "LINE", "8", "0", "10", a, "20", b, "11", c, "21", d]);
    const dxfText = ["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "1", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES", ...dxfLines, "0", "ENDSEC", "0", "EOF"].join("\n");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Choose a DXF file…" }).click()]);
    await chooser.setFiles({ name: "square.dxf", mimeType: "application/dxf", buffer: Buffer.from(dxfText) });
    await page.waitForFunction(() => /Brought in 4 shapes/.test(document.querySelector(".sketch-panel")?.textContent ?? ""), null, { timeout: 5_000 });
    // What came in is selected: its corners are 127 mm apart.
    const across = await page.evaluate(() => {
      const st = window.juracadStore.getState();
      const d = st.editing.draft.sketch.data;
      const ids = new Set(d.curves.filter((c) => st.sketch.selection.includes(c.id)).flatMap((c) => [c.p1, c.p2]));
      const xs = d.points.filter((p) => ids.has(p.id)).map((p) => p.x);
      return Math.max(...xs) - Math.min(...xs);
    });
    if (Math.abs(across - 127) > 1e-6) throw new Error(`the inserted DXF square is ${across} mm across, not 127`);
    await page.locator('[aria-label="Sketch"] [aria-label="Cancel"]').click();
    if (await page.locator(".sketch-panel").count()) await page.locator('[aria-label="Sketch"] [aria-label="Cancel"]').click();
    await page.waitForSelector(".sketch-panel", { state: "detached" });
  }

  step = "Extend: a spline carried on naturally up to a line";
  {
    await page.getByRole("button", { name: "Sketch", exact: true }).click();
    await page.waitForSelector(".sketch-panel");
    await page.locator(".feature-row.datum", { hasText: "Top" }).click();
    await page.waitForFunction(() => document.querySelector(".sketch-plane-row")?.textContent?.includes("Top plane"));
    await page.waitForTimeout(600);
    const box = await page.locator(".viewport").boundingBox();
    const mx = box.x + box.width / 2;
    const my = box.y + box.height / 2;
    await tool("Spline");
    await page.mouse.click(mx - 120, my);
    await page.mouse.click(mx - 40, my - 40);
    await page.mouse.click(mx + 40, my);
    await page.keyboard.press("Escape");
    const ends = await page.evaluate(() => {
      const d = window.juracadStore.getState().editing.draft.sketch.data;
      const sp = d.curves.find((c) => c.type === "spline");
      if (!sp) return null;
      const at = (id) => d.points.find((p) => p.id === id);
      return { id: sp.id, first: at(sp.points[0]), mid: at(sp.points[1]), last: at(sp.points[sp.points.length - 1]), n: sp.points.length };
    });
    if (!ends || ends.n !== 3) throw new Error(`the spline tool made ${JSON.stringify(ends)}`);
    // A line across, a quarter of the spline's width past its end.
    const wide = Math.abs(ends.last.x - ends.first.x);
    const wallX = ends.last.x + (wide / 4) * Math.sign(ends.last.x - ends.first.x);
    // On the spline, three quarters along its last piece (a quarter of a piece from its end, so the curve is clicked, not its end point).
    // The piece is the Bézier the sketch draws: handles a third of the natural tangents, (p2 − p0)/2 at the middle and p2 − p1 at the end.
    const [a0, a1, a2] = [ends.first, ends.mid, ends.last].map((p) => [p.x, p.y]);
    const t1 = [(a2[0] - a0[0]) / 2, (a2[1] - a0[1]) / 2];
    const t2 = [a2[0] - a1[0], a2[1] - a1[1]];
    const bez = [a1, [a1[0] + t1[0] / 3, a1[1] + t1[1] / 3], [a2[0] - t2[0] / 3, a2[1] - t2[1] / 3], a2];
    const t = 0.75, u = 1 - t;
    const onIt = [0, 1].map((k) => u * u * u * bez[0][k] + 3 * u * u * t * bez[1][k] + 3 * u * t * t * bez[2][k] + t * t * t * bez[3][k]);
    const [w1, w2, near] = await page.evaluate(
      ([x, y, w, ex, ey]) => [window.juracadViewport.current.projectSketchPoint(x, y - w), window.juracadViewport.current.projectSketchPoint(x, y + w), window.juracadViewport.current.projectSketchPoint(ex, ey)],
      [wallX, ends.last.y, wide / 2, onIt[0], onIt[1]],
    );
    await tool("Line");
    await page.mouse.click(box.x + w1.x, box.y + w1.y);
    await page.mouse.click(box.x + w2.x, box.y + w2.y);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await tool("Extend");
    await page.mouse.click(box.x + near.x, box.y + near.y);
    const reached = await page
      .waitForFunction(
        ([id, x]) => {
          const d = window.juracadStore.getState().editing.draft.sketch.data;
          const sp = d.curves.find((c) => c.id === id);
          const end = d.points.find((p) => p.id === sp.points[sp.points.length - 1]);
          return Math.abs(end.x - x) < 1e-6 && d.constraints.some((c) => c.type === "pointOnLine" && c.refs[0] === end.id);
        },
        [ends.id, wallX],
        { timeout: 5_000 },
      )
      .then(() => true)
      .catch(() => false);
    if (!reached) {
      const why = await page.evaluate(() => {
        const st = window.juracadStore.getState();
        return JSON.stringify({ message: st.sketch?.message, data: st.editing?.draft.sketch?.data });
      });
      throw new Error(`Extend didn't carry the spline's end to the line at x = ${wallX}: ${why}`);
    }
    await shot("extend");
    await page.locator('[aria-label="Sketch"] [aria-label="Cancel"]').click();
    if (await page.locator(".sketch-panel").count()) await page.locator('[aria-label="Sketch"] [aria-label="Cancel"]').click();
    await page.waitForSelector(".sketch-panel", { state: "detached" });
  }

  step = "sketching on a part's face: its edges show, a line snaps to a corner, Use all";
  {
    const face = await page.evaluate(() => {
      const st = window.juracadStore.getState();
      const doc = st.history.present;
      const studio = st.activeTab && (doc.partStudios ?? []).some((x) => x.id === st.activeTab) ? st.activeTab : "main";
      for (const p of st.parts) {
        if ((p.studioId ?? "main") !== studio || p.surface || p.configuration) continue;
        const ref = p.faceRefs.find((r) => r.surface === "PLANE" && r.normal[2] > 0.999);
        if (ref) return { partId: p.id, ref };
      }
      return null;
    });
    if (!face) throw new Error("no flat top face to sketch on");
    // As clicking the face would: a sketch on it that remembers the face.
    await page.evaluate((f) => window.juracadStore.getState().startSketch({ kind: "face", origin: [0, 0, f.ref.center[2]], u: [1, 0, 0], v: [0, 1, 0], label: "Face of a part", face: f }), face);
    await page.waitForSelector(".sketch-panel");
    await page.waitForFunction(() => {
      const st = window.juracadStore.getState();
      return (st.sketchLinks[st.editing?.draft.id ?? ""]?.edges.length ?? 0) >= 3;
    }, null, { timeout: 30_000 });
    await page.waitForTimeout(600);
    const box = await page.locator(".viewport").boundingBox();
    const corner = await page.evaluate(() => {
      const st = window.juracadStore.getState();
      const e = st.sketchLinks[st.editing.draft.id].edges.find((k) => k.kind === "line");
      return { at: e.a, screen: window.juracadViewport.current.projectSketchPoint(e.a[0], e.a[1]) };
    });
    // A construction line, so the outline used below stays one closed shape.
    await page.keyboard.press("q");
    await page.keyboard.press("l");
    await page.mouse.move(box.x + corner.screen.x + 3, box.y + corner.screen.y + 2, { steps: 3 });
    await page.mouse.click(box.x + corner.screen.x + 3, box.y + corner.screen.y + 2);
    await page.mouse.click(box.x + corner.screen.x + 60, box.y + corner.screen.y - 45);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.keyboard.press("q");
    const snapped = await page.evaluate((want) => {
      const d = window.juracadStore.getState().editing.draft.sketch.data;
      const line = d.curves.find((c) => c.type === "line" && !c.link);
      const ref = d.curves.find((c) => c.link && c.construction);
      const start = line && d.points.find((p) => p.id === line.p1);
      return { hasRef: !!ref, at: start ? [start.x, start.y] : null, want };
    }, corner.at);
    if (!snapped.hasRef || !snapped.at || Math.hypot(snapped.at[0] - snapped.want[0], snapped.at[1] - snapped.want[1]) > 1e-6)
      throw new Error(`the line didn't snap to the face's corner: ${JSON.stringify(snapped)}`);
    // Hovering a face edge marks its middle.
    const quarter = await page.evaluate(() => {
      const st = window.juracadStore.getState();
      const e = st.sketchLinks[st.editing.draft.id].edges.filter((k) => k.kind === "line")[1];
      return window.juracadViewport.current.projectSketchPoint(e.a[0] * 0.75 + e.b[0] * 0.25, e.a[1] * 0.75 + e.b[1] * 0.25);
    });
    await page.mouse.move(box.x + quarter.x, box.y + quarter.y, { steps: 3 });
    await shot("facehint");
    await page.getByRole("button", { name: "Use all the face's edges" }).click();
    await page.waitForFunction(() => /\d+ closed shapes? ready to extrude/.test(document.querySelector(".sketch-status")?.textContent ?? ""), null, { timeout: 10_000 });
    await shot("facesketch");
    await page.locator('[aria-label="Sketch"] [aria-label="Cancel"]').click();
    if (await page.locator(".sketch-panel").count()) await page.locator('[aria-label="Sketch"] [aria-label="Cancel"]').click();
    await page.waitForSelector(".sketch-panel", { state: "detached" });
  }

  step = "making a sheet metal part and its flat pattern";
  {
    await page.getByRole("button", { name: "Sketch", exact: true }).click();
    await page.waitForSelector(".sketch-panel");
    await page.locator(".feature-row.datum", { hasText: "Top" }).click();
    await page.waitForFunction(() => document.querySelector(".sketch-plane-row")?.textContent?.includes("Top plane"));
    await page.waitForTimeout(600);
    const box = await page.locator(".viewport").boundingBox();
    const mx = box.x + box.width / 2;
    const my = box.y + box.height / 2;
    await tool("Rectangle");
    await page.mouse.click(mx - 120, my - 60);
    await page.mouse.click(mx + 60, my + 40);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.locator('[aria-label="Sketch"] [aria-label="Accept"]').click();
    await page.waitForSelector(".sketch-panel", { state: "detached" });
    const before = await page.locator(".part-row").count();
    await tool("Sheet metal");
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForFunction((n) => document.querySelectorAll(".part-row").length === n + 1, before, { timeout: 30_000 });
    await tool("Flat pattern");
    await page.waitForSelector(".flat-pattern-view img", { timeout: 10_000 });
    await shot("flatpattern");
    const dxfDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "Save DXF" }).click();
    const dxf = readFileSync(await (await dxfDownload).path(), "utf8");
    if (!dxf.includes("ENTITIES") || !/\nLINE\n/.test(dxf)) throw new Error("the flat pattern DXF has no lines");
    await page.keyboard.press("Escape");
    // A flange on the sheet, then its flat pattern on the drawing, with the bend listed.
    step = "putting the flat pattern on a drawing";
    const sheetName = await page.locator(".part-row").last().innerText();
    await page.locator(".part-row").last().click();
    // Only the sheet on show, so its edges aren't behind the other parts.
    await page.evaluate(() => {
      const s = window.juracadStore.getState();
      s.setPartsHidden(s.parts.filter((q) => !q.flat && !q.configuration).map((q) => q.id), true);
    });
    await page.keyboard.press("f");
    await page.waitForTimeout(600);
    const edgeAt = await page.evaluate(() => {
      const s = window.juracadStore.getState();
      const part = s.parts.find((q) => q.flat);
      // A straight edge along the sheet's top face, nearest the camera (lowest on screen).
      const v = window.juracadViewport.current;
      const spots = part.edgeRefs
        .map((e, i) => ({ e, i }))
        .filter(({ e }) => e.curve === "LINE" && Math.abs(e.a[2] - e.b[2]) < 1e-6 && e.a[2] > 1)
        .map(({ i }) => v.screenPointOnEdge(part.id, i))
        .filter(Boolean);
      return spots.sort((a, b) => b.y - a.y)[0];
    });
    await tool("Flange");
    await page.mouse.click(box.x + edgeAt.x, box.y + edgeAt.y);
    await page.waitForFunction(() => (window.juracadStore.getState().editing?.draft.picks?.length ?? 0) === 1, null, { timeout: 5_000 });
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForFunction(() => !window.juracadStore.getState().editing, null, { timeout: 30_000 });
    await page.waitForTimeout(500);
    await page.waitForFunction(() => !window.juracadStore.getState().rebuildBusy, null, { timeout: 60_000 });
    const flangeProblem = await page.evaluate(() => {
      const s = window.juracadStore.getState();
      const f = s.history.present.features.find((x) => x.type === "flange");
      return f ? s.featureErrors[f.id] ?? "" : "no flange feature";
    });
    if (flangeProblem) throw new Error(`the flange didn't build: ${flangeProblem}`);
    await page.evaluate(() => {
      const s = window.juracadStore.getState();
      s.setPartsHidden(s.parts.map((q) => q.id), false);
    });
    await page.getByRole("button", { name: "Drawing 1" }).click();
    await page.locator("#drawing-source").selectOption({ label: sheetName.trim().split("\n")[0] });
    await page.getByLabel("Flat pattern (sheet metal)").check();
    await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => t.textContent === "FLAT PATTERN"), null, { timeout: 60_000 });
    await page.waitForFunction(() => [...document.querySelectorAll(".drawing-text")].some((t) => /^B1: (UP|DOWN) 90°/.test(t.textContent ?? "")), null, { timeout: 10_000 }).catch(async () => {
      const info = await page.evaluate(() => {
        const s = window.juracadStore.getState();
        const sheets = s.parts.filter((q) => q.flat).map((q) => `${q.id}${q.configuration ? "@" + q.configuration : ""}: ${q.flat.bends.length} bend(s), ${q.flat.bendLines.length} line(s)`);
        return `${sheets.join("; ")} | texts: ${[...document.querySelectorAll(".drawing-text")].map((t) => t.textContent).join(" / ")}`;
      });
      throw new Error(`no bend list on the flat pattern view (${info})`);
    });
    await shot("flatview");
    await page.getByRole("button", { name: "Part Studio 1" }).click();
  }

  step = "one sketch, two circles, each extruded on its own (Onshape style)";
  let regionsReport = "";
  {
    const why = async (what) => {
      const info = await page.evaluate(() => {
        const s = window.juracadStore.getState();
        const d = s.editing?.draft;
        return JSON.stringify({ draft: d ? { type: d.type, sketchRef: d.sketchRef, areas: d.areas?.length, op: d.operation } : null, errors: s.featureErrors, parts: s.parts.map((p) => p.name + ":" + p.id), rows: document.querySelectorAll(".part-row").length, busy: s.rebuildBusy, toast: s.toast?.text });
      });
      throw new Error(`${what}: ${info}`);
    };
        await page.getByRole("button", { name: "Add a tab" }).click();
    await page.getByRole("menuitem", { name: "Part Studio" }).click();
    await page.waitForSelector(".tab.active >> text=Part Studio 3");
    await page.evaluate(() => window.juracadStore.getState().setShowFlat(false));
    await page.getByRole("button", { name: "Sketch", exact: true }).click();
    await page.waitForSelector(".sketch-panel");
    await page.locator(".feature-row.datum", { hasText: "Top" }).click();
    await page.waitForFunction(() => document.querySelector(".sketch-plane-row")?.textContent?.includes("Top plane")).catch(() => why('() => document.querySelector(".sketch-plane-row")?.textConte'));
    await page.waitForTimeout(600);
    const box = await page.locator(".viewport").boundingBox();
    const mx = box.x + box.width / 2;
    const my = box.y + box.height / 2;
    // A small circle on the left and a big one on the right.
    await page.keyboard.press("c");
    await page.mouse.click(mx - 110, my);
    await page.mouse.click(mx - 90, my);
    await page.keyboard.press("Escape");
    await page.keyboard.press("c");
    await page.mouse.click(mx + 60, my);
    await page.mouse.click(mx + 120, my);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.querySelector(".sketch-status")?.textContent?.includes("2 closed shapes"), null, { timeout: 10_000 });
    await page.keyboard.press("Escape");
    await page.locator('[aria-label="Sketch"] [aria-label="Accept"]').click();
    await page.waitForSelector(".sketch-panel", { state: "detached" });
    // Closing the sketch turns the view back to where it was (animated): screen spots are only right once it stops.
    const settled = () => page.waitForFunction(() => !window.juracadViewport.current.cameraMoving(), null, { timeout: 10_000 });
    await settled();
    const spots = async () => {
      await settled();
      return page.evaluate(() => window.juracadViewport.current.areaScreenPoints());
    };
    const smallest = (list) => list.reduce((a, b) => (b.box < a.box ? b : a));
    const biggest = (list) => list.reduce((a, b) => (b.box > a.box ? b : a));
    const clickSpot = async (spot) => {
      await settled();
      const kind = await page.evaluate(([x, y]) => window.juracadViewport.current.pickKindAt(x, y), [spot.x, spot.y]);
      if (kind !== "sketchArea") throw new Error(`a click on the circle would pick ${kind}, not the sketch area`);
      await page.mouse.click(box.x + spot.x, box.y + spot.y);
    };

    step = "selecting the small circle first (no dialog open), then Extrude uses it";
    const before = await spots();
    if (before.length !== 2) throw new Error(`expected the sketch's 2 circles to be clickable with nothing open, got ${before.length}`);
    await clickSpot(smallest(before));
    await page.waitForFunction(() => window.juracadStore.getState().areaSelection?.areas.length === 1, null, { timeout: 5_000 }).catch(() => why('() => window.juracadStore.getState().areaSelection?.areas.le'));
    await page.getByRole("button", { name: "Extrude", exact: true }).click();
    const first = await page.evaluate(() => {
      const d = window.juracadStore.getState().editing.draft;
      return { areas: d.areas?.length ?? 0, operation: d.operation, apart: d.apart };
    });
    if (first.areas !== 1 || first.operation !== "new" || !first.apart) throw new Error(`Extrude 1 should start with the selected circle as a New part, got ${JSON.stringify(first)}`);
    await page.locator("#param-depth").fill("60");
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".part-row").length === 1, null, { timeout: 30_000 }).catch(() => why('() => document.querySelectorAll(".part-row").length === 1, n'));

    step = "Extrude 2 after the sketch hid itself: clicking the big circle in the 3D view";
    const hidden = await page.evaluate(() => {
      const f = window.juracadStore.getState();
      const doc = f.history.present;
      const studio = doc.partStudios.find((p) => p.name === "Part Studio 3");
      const sketch = studio.features.find((x) => x.type === "sketch");
      return { visible: sketch.visible, used: studio.features.some((x) => x.sketchRef === sketch.id) };
    });
    if (hidden.visible !== undefined || !hidden.used) throw new Error(`expected the used sketch to hide by itself, got ${JSON.stringify(hidden)}`);
    // Nothing open and the sketch hidden: its areas can't be clicked.
    if ((await spots()).length !== 0) throw new Error("the hidden sketch's areas can be clicked with nothing open");
    await page.getByRole("button", { name: "Extrude", exact: true }).click();
    // It starts on the circle that's left (the big one), adding to the part.
    const second = await page.evaluate(() => {
      const d = window.juracadStore.getState().editing.draft;
      return { areas: d.areas?.length ?? 0, operation: d.operation };
    });
    if (second.areas !== 1 || second.operation !== "add") throw new Error(`Extrude 2 should start with the circle that's left, adding, got ${JSON.stringify(second)}`);
    // The view fits itself round the first part (animated): let it settle, then look straight down again.
    await page.waitForTimeout(800);
    await page.evaluate(() => window.juracadViewport.current.fit(false));
    await page.waitForTimeout(300);
    const during = await spots();
    if (during.length !== 2) throw new Error(`the hidden sketch's 2 areas should be clickable while Extrude is open, got ${during.length}`);
    // The small circle (used by Extrude 1) is shaded as used elsewhere, the big one as picked.
    const shades = await page.evaluate(() => window.juracadViewport.current.pickAreas.sets[0].shades);
    if (!shades.includes("taken") || !shades.includes("picked")) throw new Error(`expected one area used elsewhere and one picked, got ${JSON.stringify(shades)}`);
    // Clicking the big circle leaves it out; clicking it again picks it.
    await clickSpot(biggest(await spots()));
    await page.waitForFunction(() => !window.juracadStore.getState().editing.draft.areas).catch(() => why('() => !window.juracadStore.getState().editing.draft.areas);'));
    // (Two quick clicks in one place over the depth arrow are a double-click, which opens the arrow's size box: wait.)
    await page.waitForTimeout(600);
    await clickSpot(biggest(await spots()));
    await page.waitForFunction(() => window.juracadStore.getState().editing.draft.areas?.length === 1).catch(() => why('() => window.juracadStore.getState().editing.draft.areas?.le'));
    await page.locator("#param-depth").fill("10");
    await page.getByRole("button", { name: "Accept" }).click();
    // Not touching Part 1, so it's a part of its own (as Onshape does).
    await page.waitForFunction(() => document.querySelectorAll(".part-row").length === 2, null, { timeout: 30_000 }).catch(() => why('() => document.querySelectorAll(".part-row").length === 2, n'));
    await page.waitForFunction(() => !window.juracadStore.getState().rebuildBusy, null, { timeout: 60_000 }).catch(() => why('() => !window.juracadStore.getState().rebuildBusy, null, { t'));
    const sizes = await page.evaluate(() => {
      const s = window.juracadStore.getState();
      const doc = s.history.present;
      const studio = doc.partStudios.find((p) => p.name === "Part Studio 3");
      const ids = new Set(studio.features.map((f) => f.id));
      return s.parts
        .filter((p) => ids.has(p.id.split("~")[0]) && !p.configuration)
        .map((p) => {
          let lo = Infinity;
          let hi = -Infinity;
          for (let i = 2; i < p.vertices.length; i += 3) {
            lo = Math.min(lo, p.vertices[i]);
            hi = Math.max(hi, p.vertices[i]);
          }
          return { name: p.name, height: Math.round((hi - lo) * 1000) / 1000 };
        });
    });
    // An earlier step switched the design to inches: the depths typed (60 and 10) are then inches.
    const unit = await page.evaluate(() => (window.juracadStore.getState().history.present.units === "in" ? 25.4 : 1));
    const heights = sizes.map((p) => Math.round((p.height / unit) * 1000) / 1000).sort((a, b) => a - b);
    if (sizes.length !== 2 || heights[0] !== 10 || heights[1] !== 60) throw new Error(`expected two parts 60 and 10 tall, got ${JSON.stringify(sizes)}`);
    if ((await page.locator(".feature-row.failed").count()) > 0) throw new Error("a feature failed in the two-circle Part Studio");
    await shot("two-circles");
    regionsReport = `one sketch with two circles extruded separately into ${sizes.map((p) => `${p.name} (${p.height} mm)`).join(" and ")}`;

    step = "one extrude using areas of two sketches (Sketch 2's circle and Sketch 1's big circle)";
    await page.getByRole("button", { name: "Sketch", exact: true }).click();
    await page.waitForSelector(".sketch-panel");
    await page.locator(".feature-row.datum", { hasText: "Top" }).click();
    await page.waitForFunction(() => document.querySelector(".sketch-plane-row")?.textContent?.includes("Top plane"));
    await settled();
    // A small circle well away from the first two (right of the view, below the view cube).
    await page.keyboard.press("c");
    await page.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.35);
    await page.mouse.click(box.x + box.width * 0.85 + 12, box.y + box.height * 0.35);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.querySelector(".sketch-status")?.textContent?.includes("1 closed shape"), null, { timeout: 10_000 });
    await page.keyboard.press("Escape");
    await page.locator('[aria-label="Sketch"] [aria-label="Accept"]').click();
    await page.waitForSelector(".sketch-panel", { state: "detached" });
    await page.getByRole("button", { name: "Extrude", exact: true }).click();
    const sketch2 = await page.evaluate(() => window.juracadStore.getState().editing.draft.sketchRef);
    const all3 = await spots();
    if (all3.length !== 3) throw new Error(`expected 3 clickable areas (2 in Sketch 1, 1 in Sketch 2), got ${all3.length}`);
    // Sketch 2's circle first (the extrude's own sketch), then Sketch 1's big circle: one extrude, two sketches.
    await clickSpot(all3.find((p) => p.sketch === sketch2));
    await page.waitForFunction(() => window.juracadStore.getState().editing.draft.areas?.length === 1).catch(() => why("picking Sketch 2's circle"));
    await clickSpot(biggest((await spots()).filter((p) => p.sketch !== sketch2)));
    await page.waitForFunction(() => window.juracadStore.getState().editing.draft.moreAreas?.length === 1).catch(() => why("adding Sketch 1's big circle"));
    await page.locator("#param-depth").fill("5");
    // The preview says what it does: the big circle joins Part 2, the new circle is a new part.
    await page.waitForFunction(() => /Adds to Part 2.*new part/.test(document.querySelector(".part-effect")?.textContent ?? ""), null, { timeout: 30_000 }).catch(async () => {
      throw new Error(`the dialog didn't say what the extrude does to the parts: "${await page.locator(".part-effect").textContent().catch(() => "(none)")}"`);
    });
    await shot("two-sketches");
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".part-row").length === 3, null, { timeout: 30_000 }).catch(() => why("extruding areas of two sketches"));
    await page.waitForFunction(() => !window.juracadStore.getState().rebuildBusy, null, { timeout: 60_000 });
    if ((await page.locator(".feature-row.failed").count()) > 0) throw new Error("a feature failed after extruding areas of two sketches");
    regionsReport += "; one extrude used areas of two sketches (Part 2 grew under it, the new circle became Part 3)";

    step = "selecting circles in two sketches with nothing open, then one Extrude uses both (Onshape style)";
    // Two more sketches on Top, a small circle each, low in the view where nothing else is.
    for (const fx of [0.2, 0.4]) {
      await page.getByRole("button", { name: "Sketch", exact: true }).click();
      await page.waitForSelector(".sketch-panel");
      await page.locator(".feature-row.datum", { hasText: "Top" }).click();
      await page.waitForFunction(() => document.querySelector(".sketch-plane-row")?.textContent?.includes("Top plane"));
      await settled();
      await page.keyboard.press("c");
      await page.mouse.click(box.x + box.width * fx, box.y + box.height * 0.8);
      await page.mouse.click(box.x + box.width * fx + 12, box.y + box.height * 0.8);
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => document.querySelector(".sketch-status")?.textContent?.includes("1 closed shape"), null, { timeout: 10_000 });
      await page.keyboard.press("Escape");
      await page.locator('[aria-label="Sketch"] [aria-label="Accept"]').click();
      await page.waitForSelector(".sketch-panel", { state: "detached" });
    }
    // Only the two new sketches are on show (the used ones hid themselves), so only their circles can be clicked.
    const pair = await spots();
    if (pair.length !== 2 || pair[0].sketch === pair[1].sketch) throw new Error(`expected one clickable circle in each of the 2 new sketches, got ${JSON.stringify(pair)}`);
    await clickSpot(pair[0]);
    await page.waitForFunction(() => window.juracadStore.getState().areaSelection?.areas.length === 1, null, { timeout: 5_000 }).catch(() => why("selecting the first sketch's circle"));
    await clickSpot((await spots()).find((p) => p.sketch === pair[1].sketch));
    const both = await page
      .waitForFunction(
        ([a, b]) => {
          const sel = window.juracadStore.getState().areaSelection;
          return sel?.sketch === a && sel.areas.length === 1 && sel.more?.length === 1 && sel.more[0].sketch === b && sel.more[0].areas.length === 1;
        },
        [pair[0].sketch, pair[1].sketch],
        { timeout: 5_000 },
      )
      .then(() => true)
      .catch(() => false);
    if (!both) throw new Error(`clicking circles in two sketches should select both, got ${JSON.stringify(await page.evaluate(() => window.juracadStore.getState().areaSelection))}`);
    // Both stay shaded as selected.
    const selShades = await page.evaluate(() => window.juracadViewport.current.pickAreas.sets.map((x) => x.shades.join(",")));
    if (selShades.length !== 2 || selShades.some((x) => x !== "picked")) throw new Error(`both selected circles should be shaded, got ${JSON.stringify(selShades)}`);
    await page.getByRole("button", { name: "Extrude", exact: true }).click();
    const fromBoth = await page.evaluate(() => {
      const d = window.juracadStore.getState().editing.draft;
      return { sketchRef: d.sketchRef, areas: d.areas?.length ?? 0, more: (d.moreAreas ?? []).map((m) => `${m.sketch}:${m.areas.length}`) };
    });
    if (fromBoth.sketchRef !== pair[0].sketch || fromBoth.areas !== 1 || fromBoth.more.join() !== `${pair[1].sketch}:1`) {
      throw new Error(`Extrude should start with the first sketch's circle and the second sketch's as an extra sketch, got ${JSON.stringify(fromBoth)}`);
    }
    await page.waitForFunction(() => /Also extrudes 1 area of /.test(document.querySelector(".feature-dialog")?.textContent ?? ""), null, { timeout: 5_000 }).catch(() => why("the dialog didn't name the extra sketch"));
    await page.locator("#param-depth").fill("5");
    await shot("preselected-two-sketches");
    await page.getByRole("button", { name: "Accept" }).click();
    // Neither circle touches a part: two new parts from one extrude.
    await page.waitForFunction(() => document.querySelectorAll(".part-row").length === 5, null, { timeout: 30_000 }).catch(() => why("extruding circles preselected in two sketches"));
    await page.waitForFunction(() => !window.juracadStore.getState().rebuildBusy, null, { timeout: 60_000 });
    if ((await page.locator(".feature-row.failed").count()) > 0) throw new Error("a feature failed after extruding circles preselected in two sketches");
    regionsReport += "; circles selected in two sketches beforehand made one extrude using both (two more parts)";
    await page.getByRole("button", { name: "Part Studio 1" }).click();
  }

  step = "Shell: typing a new wall thickness in its box (and again when editing it) changes the walls";
  {
    const settled = async () => {
      await page.waitForTimeout(300);
      await page.waitForFunction(() => !window.juracadStore.getState().rebuildBusy, null, { timeout: 60_000 });
    };
    await page.getByRole("button", { name: "Add a tab" }).click();
    await page.getByRole("menuitem", { name: "Part Studio" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".feature-row:not(.datum)").length === 0, null, { timeout: 10_000 });
    const partsBefore = await page.evaluate(() => window.juracadStore.getState().parts.map((p) => p.id));
    await tool("Box");
    // (The design is in inches by now: sizes typed with their unit.)
    await page.locator("#param-width").fill("40 mm");
    await page.locator("#param-depth").fill("30 mm");
    await page.locator("#param-height").fill("20 mm");
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".part-row").length === 1, null, { timeout: 30_000 });
    await settled();
    // This Part Studio's box (every studio's parts are in the store).
    const boxId = await page.evaluate((before) => window.juracadStore.getState().parts.find((p) => !before.includes(p.id) && !p.configuration)?.id, partsBefore);
    if (!boxId) throw new Error("the box in the new Part Studio wasn't found");
    await tool("Shell");
    await page.evaluate((id) => {
      const s = window.juracadStore.getState();
      const part = s.parts.find((p) => p.id === id);
      s.toggleDraftPick({ partId: part.id, ref: part.faceRefs[part.faceRefs.findIndex((f) => f.normal[2] > 0.99)] });
    }, boxId);
    // The box was missing from the dialog (v0.60–v0.104): it must be there and take typing.
    const wall = page.locator("#param-thickness");
    await wall.waitFor({ timeout: 5_000 }).catch(() => {
      throw new Error("the Shell dialog has no Wall thickness box");
    });
    await wall.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.type("3 mm");
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForFunction(() => !window.juracadStore.getState().editing, null, { timeout: 30_000 });
    await settled();
    // Open at the top: 40·30·20 − (40 − 2t)(30 − 2t)(20 − t).
    const shellVolume = () => page.evaluate((id) => window.juracadStore.getState().parts.find((p) => p.id === id)?.volume ?? 0, boxId);
    const expectVolume = async (t) => {
      const want = 24000 - (40 - 2 * t) * (30 - 2 * t) * (20 - t);
      await page.waitForFunction(([w, id]) => Math.abs((window.juracadStore.getState().parts.find((p) => p.id === id)?.volume ?? 0) - w) < 1, [want, boxId], { timeout: 30_000 }).catch(async () => {
        const info = await page.evaluate((id) => {
          const st = window.juracadStore.getState();
          const shell = Object.values(st.featureErrors ?? {});
          return JSON.stringify({ units: st.history.present.units, errors: shell, draft: st.editing?.draft?.params });
        }, boxId);
        throw new Error(`the shelled box should be ${want} mm³ with ${t} mm walls, but is ${await shellVolume()} mm³ (${info})`);
      });
    };
    await expectVolume(3);
    await page.locator(".feature-row", { hasText: "Shell" }).first().dblclick();
    await wall.waitFor({ timeout: 5_000 });
    const kept = await page.evaluate(() => window.juracadStore.getState().editing?.draft.params.thickness);
    if (kept !== "3 mm") throw new Error(`editing the Shell has ${kept} as its wall thickness, not 3 mm (the box shows ${await wall.inputValue()})`);
    await wall.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.type("5 mm");
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForFunction(() => !window.juracadStore.getState().editing, null, { timeout: 30_000 });
    await settled();
    await expectVolume(5);
    await page.getByRole("button", { name: "Part Studio 1" }).click();
  }

  step = "sheet metal from a part: a hollowed box, its walls clicked one at a time, rips at the corners";
  let convertReport = "";
  {
    const why = async (what) => {
      const info = await page.evaluate(() => {
        const s = window.juracadStore.getState();
        const d = s.editing?.draft;
        return JSON.stringify({ draft: d ? { type: d.type, convert: d.sheetConvert, picks: d.picks?.length } : null, errors: s.featureErrors, warnings: s.featureWarnings, parts: s.parts.map((p) => p.name + ":" + p.id), busy: s.rebuildBusy, toast: s.toast?.text });
      });
      throw new Error(`${what}: ${info}`);
    };
    const settle = async () => {
      await page.waitForTimeout(300);
      await page.waitForFunction(() => !window.juracadStore.getState().rebuildBusy, null, { timeout: 60_000 });
    };
    await page.getByRole("button", { name: "Add a tab" }).click();
    await page.getByRole("menuitem", { name: "Part Studio" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".feature-row:not(.datum)").length === 0, null, { timeout: 10_000 });
    const studioName = (await page.locator(".tab.active").innerText()).trim();
    const partsBefore = await page.evaluate(() => window.juracadStore.getState().parts.map((p) => p.id));
    await tool("Box");
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".part-row").length === 1, null, { timeout: 30_000 });
    await settle();
    // The box's id, and the faces of the one part in this Part Studio (by direction).
    const partId = await page.evaluate((before) => window.juracadStore.getState().parts.find((p) => !before.includes(p.id) && !p.configuration)?.id, partsBefore);
    if (!partId) await why("the box in the new Part Studio wasn't found");
    // Hollow it out, open at the top (picked through the store: Shell's own clicking is tested above).
    await tool("Shell");
    await page.evaluate((id) => {
      const s = window.juracadStore.getState();
      const part = s.parts.find((p) => p.id === id);
      const top = part.faceRefs.findIndex((f) => f.normal[2] > 0.99);
      s.toggleDraftPick({ partId: id, ref: part.faceRefs[top] });
    }, partId);
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForFunction(() => !window.juracadStore.getState().editing, null, { timeout: 30_000 });
    await settle();
    const faceIndex = (normal) =>
      page.evaluate(
        ([id, n]) => {
          const part = window.juracadStore.getState().parts.find((p) => p.id === id);
          // The outside face facing that way: furthest out along it.
          let best = -1;
          part.faceRefs.forEach((f, i) => {
            if (f.surface !== "PLANE" || f.normal.some((x, j) => Math.abs(x - n[j]) > 1e-6)) return;
            const out = f.center[0] * n[0] + f.center[1] * n[1] + f.center[2] * n[2];
            if (best < 0) best = i;
            const b = part.faceRefs[best].center;
            if (out > b[0] * n[0] + b[1] * n[1] + b[2] * n[2]) best = i;
          });
          return best;
        },
        [partId, normal],
      );
    // The Top plane lies in the box's bottom face: hide the planes so clicks reach the part.
    await page.evaluate(() => window.juracadStore.getState().setAllPlanesVisible(false));
    const faceCount = await page.evaluate((id) => window.juracadStore.getState().parts.find((p) => p.id === id).faceRefs.length, partId);
    const viewport = await page.locator(".viewport").boundingBox();
    await tool("Sheet metal");
    await page.getByRole("radio", { name: "From a part" }).click();
    // Each wall from a view that sees it, clicked one at a time. The part must stay the hollow box while the dialog is
    // open (not turn into the sheet), or the next wall couldn't be clicked.
    const walls = [
      ["bottom", [0, 0, -1]],
      ["front", [0, -1, 0]],
      ["right", [1, 0, 0]],
      ["back", [0, 1, 0]],
      ["left", [-1, 0, 0]],
    ];
    for (let k = 0; k < walls.length; k++) {
      const [view, n] = walls[k];
      await page.evaluate((v) => {
        window.juracadViewport.current.setView(v, false);
        window.juracadViewport.current.fit(false);
      }, view);
      await page.waitForTimeout(300);
      const i = await faceIndex(n);
      const at = await page.evaluate(([id, i]) => window.juracadViewport.current.screenPointOnFace(id, i), [partId, i]);
      const kind = await page.evaluate(([x, y]) => window.juracadViewport.current.pickKindAt(x, y), [at.x, at.y]);
      if (kind !== "face:PLANE") await why(`the ${view} wall can't be clicked (a click there picks ${kind})`);
      await page.mouse.click(viewport.x + at.x, viewport.y + at.y);
      await page.waitForFunction((n) => window.juracadStore.getState().editing?.draft.picks?.length === n, k + 1, { timeout: 5_000 }).catch(() => why(`clicking the ${view} wall`));
      await settle();
      const now = await page.evaluate((id) => window.juracadStore.getState().parts.find((p) => p.id === id)?.faceRefs.length ?? 0, partId);
      if (now !== faceCount) await why(`after clicking the ${view} wall the part on show changed (${faceCount} faces → ${now})`);
    }
    // A rip clicked on the front-right corner (seen from the corner), the other three added in the list's way.
    await page.evaluate(() => {
      window.juracadViewport.current.setView("iso", false);
      window.juracadViewport.current.fit(false);
    });
    await page.waitForTimeout(300);
    const corner = await page.evaluate((id) => {
      const s = window.juracadStore.getState();
      const part = s.parts.find((p) => p.id === id);
      const xs = part.faceRefs.flatMap((f) => [f.center[0]]);
      const ys = part.faceRefs.flatMap((f) => [f.center[1]]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const v = window.juracadViewport.current;
      const ups = part.edgeRefs
        .map((e, i) => ({ e, i }))
        .filter(({ e }) => e.curve === "LINE" && Math.abs(e.a[0] - e.b[0]) < 1e-6 && Math.abs(e.a[1] - e.b[1]) < 1e-6 && [x0, x1].some((x) => Math.abs(e.a[0] - x) < 1e-6) && [y0, y1].some((y) => Math.abs(e.a[1] - y) < 1e-6));
      // The front-right one is nearest the camera in the iso view (lowest on screen of the four).
      const placed = ups.map(({ i }) => ({ i, at: v.screenPointOnEdge(id, i) })).filter((x) => x.at);
      placed.sort((a, b) => b.at.y - a.at.y);
      return { all: ups.map((x) => x.i), first: placed[0] };
    }, partId);
    if (corner.all.length !== 4) await why(`expected the box's 4 outside corner edges, found ${corner.all.length}`);
    const ripKind = await page.evaluate(([x, y]) => window.juracadViewport.current.pickKindAt(x, y), [corner.first.at.x, corner.first.at.y]);
    if (ripKind !== "edge:LINE") await why(`the corner edge can't be clicked (a click there picks ${ripKind})`);
    await page.mouse.click(viewport.x + corner.first.at.x, viewport.y + corner.first.at.y);
    await page.waitForFunction(() => window.juracadStore.getState().editing?.draft.picks?.filter((p) => p.ref.kind === "edge").length === 1, null, { timeout: 5_000 }).catch(() => why("clicking a corner edge as a rip"));
    const sameRip = await page.evaluate(([id, i]) => {
      const s = window.juracadStore.getState();
      const want = s.parts.find((p) => p.id === id).edgeRefs[i];
      const got = s.editing.draft.picks.find((p) => p.ref.kind === "edge").ref;
      return JSON.stringify(got.a) === JSON.stringify(want.a) && JSON.stringify(got.b) === JSON.stringify(want.b);
    }, [partId, corner.first.i]);
    if (!sameRip) await why("clicking the corner picked a different edge");
    await page.evaluate(([id, all, first]) => {
      const s = window.juracadStore.getState();
      const part = s.parts.find((p) => p.id === id);
      for (const i of all) if (i !== first) s.toggleDraftPick({ partId: id, ref: part.edgeRefs[i] });
    }, [partId, corner.all, corner.first.i]);
    await settle();
    await page.waitForFunction(() => /Rip 4/.test(document.querySelector(".feature-dialog")?.textContent ?? ""), null, { timeout: 5_000 }).catch(() => why("the dialog doesn't list 4 rips"));
    const draftError = await page.evaluate(() => {
      const s = window.juracadStore.getState();
      return s.featureErrors[s.editing.draft.id] ?? "";
    });
    if (draftError) await why(`the open dialog reports a problem: ${draftError}`);
    await shot("convert-picked");
    await page.getByRole("button", { name: "Accept" }).click();
    await page.waitForFunction(() => !window.juracadStore.getState().editing, null, { timeout: 30_000 });
    await settle();
    const result = await page.evaluate((id) => {
      const s = window.juracadStore.getState();
      const part = s.parts.find((p) => p.id === id);
      const f = s.history.present.partStudios.flatMap((x) => x.features).find((x) => x.type === "sheetMetal" && x.sheetConvert);
      return { error: f ? s.featureErrors[f.id] ?? "" : "no feature", bends: part?.flat?.bends.length ?? 0 };
    }, partId);
    if (result.error || result.bends !== 4) await why(`the sheet wasn't made (${result.error || `${result.bends} bends in its flat pattern`})`);
    await shot("converted");
    convertReport = `turned a hollowed box in ${studioName} into sheet metal by clicking its 5 walls and a rip (flat pattern with ${result.bends} bends)`;
    await page.getByRole("button", { name: "Part Studio 1" }).click();
  }

  step = "Design library: inserting a finger-joint box";
  let libraryReport = "";
  {
    // The parts in the Part Studio on show: how many, and how wide all together (mm).
    const shown = () =>
      page.evaluate(() => {
        const s = window.juracadStore.getState();
        let lo = Infinity;
        let hi = -Infinity;
        const parts = s.parts.filter((p) => !p.configuration && p.studioId === s.activeTab);
        for (const p of parts) for (let i = 0; i < p.vertices.length; i += 3) (lo = Math.min(lo, p.vertices[i])), (hi = Math.max(hi, p.vertices[i]));
        const ids = (s.history.present.partStudios ?? []).find((x) => x.id === s.activeTab)?.features.map((f) => f.id) ?? [];
        return { busy: s.rebuildBusy, count: parts.length, width: hi - lo, errors: ids.filter((id) => s.featureErrors[id]).length };
      });
    const waitShown = async (count, width, what) => {
      await page
        .waitForFunction(
          ([n, w]) => {
            const s = window.juracadStore.getState();
            if (s.rebuildBusy) return false;
            const parts = s.parts.filter((p) => !p.configuration && p.studioId === s.activeTab);
            let lo = Infinity;
            let hi = -Infinity;
            for (const p of parts) for (let i = 0; i < p.vertices.length; i += 3) (lo = Math.min(lo, p.vertices[i])), (hi = Math.max(hi, p.vertices[i]));
            return parts.length === n && Math.abs(hi - lo - w) < 0.01;
          },
          [count, width],
          { timeout: 60_000 },
        )
        .catch(async () => {
          throw new Error(`${what}: ${JSON.stringify(await shown())}`);
        });
    };
    await tool("Library");
    // The library opens on 3D printing the first time; the finger box is a laser design.
    await page.getByRole("tab", { name: "Laser cutting" }).click();
    await page.getByRole("button", { name: /^Finger-joint box:/ }).click();
    await page.getByLabel("Width", { exact: true }).fill("140");
    await page.locator(".library-preview polygon").first().waitFor({ timeout: 5_000 });
    await shot("library");
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.waitForSelector(".tab.active >> text=Finger-joint box", { timeout: 10_000 });
    await waitShown(6, 140, "the finger box didn't build its 6 panels 140 mm wide");
    step = "Design library: changing the box's width in Variables";
    await tool("Variables");
    await page.getByLabel("Value of box_width").fill("170");
    await page.getByRole("button", { name: "Done" }).click();
    await waitShown(6, 170, "changing box_width to 170 didn't rebuild the box 170 mm wide");
    const after = await shown();
    if (after.errors) throw new Error(`the finger box has ${after.errors} feature problem(s)`);
    await shot("library-box");
    step = "Design library: a box with lid from the 3D printing tab";
    await tool("Library");
    await page.getByRole("tab", { name: "3D printing" }).click();
    await page.getByRole("heading", { name: "3D printing" }).waitFor({ timeout: 5_000 });
    await page.getByRole("button", { name: /^Box with lid:/ }).click();
    await page.locator(".library-preview polygon").first().waitFor({ timeout: 5_000 });
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.waitForSelector(".tab.active >> text=Box with lid", { timeout: 10_000 });
    // The box (80 mm) and its lid beside it (84.4 mm), 10 mm apart.
    await waitShown(2, 174.4, "the box with lid didn't build its box and lid side by side");
    const lidded = await shown();
    if (lidded.errors) throw new Error(`the box with lid has ${lidded.errors} feature problem(s)`);
    await shot("library-lid");
    step = "Design library: the Map puzzles tab is locked";
    await tool("Library");
    // Locked, the search doesn't show the puzzles, and the tab asks for the password (a wrong one is refused).
    await page.getByLabel("Search the library").fill("mountain");
    await page.getByRole("heading", { name: "Nothing found" }).waitFor({ timeout: 5_000 });
    await page.getByLabel("Search the library").fill("");
    await page.getByRole("tab", { name: "Map puzzles" }).click();
    await page.getByText("This section is locked. Type the password to open it.").waitFor({ timeout: 5_000 });
    if (await page.getByRole("button", { name: /^Mountain puzzle:/ }).count()) throw new Error("the locked Map puzzles tab shows its cards");
    await page.getByLabel("Password", { exact: true }).fill("not the password");
    await page.getByLabel("Password", { exact: true }).press("Enter");
    await page.getByText("That's not the password.").waitFor({ timeout: 5_000 });
    await page.keyboard.press("Escape");
    await page.getByLabel("Search the library").waitFor({ state: "detached", timeout: 5_000 });
    // Unlocked the test's way (the kept hash, never the password itself): the cards show, then it's locked again.
    await page.evaluate(() => localStorage.setItem("juracad.puzzlesUnlocked", "df24f371b7f39e083ea1257fe81741315784d2efb7f17cb91c6af9b858914fac"));
    await tool("Library");
    await page.getByRole("button", { name: /^Island puzzle:/ }).waitFor({ timeout: 5_000 });
    await page.getByLabel("Search the library").fill("munro");
    await page.getByRole("button", { name: /^Mountain puzzle:/ }).waitFor({ timeout: 5_000 });
    await page.getByLabel("Search the library").fill("");
    await page.getByRole("button", { name: "Lock this section again" }).click();
    await page.getByText("This section is locked. Type the password to open it.").waitFor({ timeout: 5_000 });
    if (await page.evaluate(() => localStorage.getItem("juracad.puzzlesUnlocked"))) throw new Error("locking again didn't forget the unlock");
    await page.getByRole("tab", { name: "3D printing" }).click();
    await page.keyboard.press("Escape");
    await page.getByLabel("Search the library").waitFor({ state: "detached", timeout: 5_000 });
    step = "Design library: a bolt, nut and washer set, found by searching";
    await tool("Library");
    await page.getByLabel("Search the library").fill("bolt");
    await page.getByRole("button", { name: /^Bolt, nut and washer set:/ }).click();
    // Without its modelled thread, so it builds quickly here: an M8 bolt, nut and washer side by side (57.02 mm).
    await page.getByLabel("Model the thread").uncheck();
    await page.locator(".library-preview polygon").first().waitFor({ timeout: 5_000 });
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.waitForSelector(".tab.active >> text=Bolt, nut and washer set", { timeout: 10_000 });
    await waitShown(3, 57.0167, "the bolt set didn't build its bolt, nut and washer side by side");
    const bolts = await shown();
    if (bolts.errors) throw new Error(`the bolt set has ${bolts.errors} feature problem(s)`);
    step = "Design library: a Gridfinity bin, found by searching";
    await tool("Library");
    await page.getByLabel("Search the library").fill("gridfinity");
    await page.getByRole("button", { name: /^Gridfinity bin:/ }).click();
    await page.locator(".library-preview polygon").first().waitFor({ timeout: 5_000 });
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.waitForSelector(".tab.active >> text=Gridfinity bin", { timeout: 10_000 });
    // 2 × 1 cells × 3 units: one part 42 × 2 − 0.5 = 83.5 mm across.
    await waitShown(1, 83.5, "the Gridfinity bin didn't build as one part 83.5 mm across");
    const gridBin = await shown();
    if (gridBin.errors) throw new Error(`the Gridfinity bin has ${gridBin.errors} feature problem(s)`);
    await shot("library-gridfinity");
    step = "Design library: an electronics enclosure for a Raspberry Pi, found by searching";
    await tool("Library");
    await page.getByLabel("Search the library").fill("raspberry");
    await page.getByRole("button", { name: /^Electronics enclosure:/ }).click();
    await page.locator(".library-preview polygon").first().waitFor({ timeout: 5_000 });
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.waitForSelector(".tab.active >> text=Electronics enclosure", { timeout: 10_000 });
    // The box and its lid in front of it, both 104 + 2 × 2 = 108 mm across.
    await waitShown(2, 108, "the enclosure didn't build its box and lid, 108 mm across");
    const enclosed = await shown();
    if (enclosed.errors) throw new Error(`the enclosure has ${enclosed.errors} feature problem(s)`);
    await shot("library-enclosure");
    step = "Design library: a Honeycomb wall tile, found by searching";
    await tool("Library");
    await page.getByLabel("Search the library").fill("honeycomb");
    await page.getByRole("button", { name: /^Honeycomb wall tile \(HSW\):/ }).click();
    await page.locator(".library-preview polygon").first().waitFor({ timeout: 5_000 });
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.waitForSelector(".tab.active >> text=Honeycomb wall tile", { timeout: 10_000 });
    // 6 columns across, 23.6 × √3/2 = 20.438 mm apart: 122.63 mm.
    await waitShown(1, 6 * 23.6 * Math.sqrt(3) / 2, "the honeycomb tile didn't build one tile, 122.63 mm across");
    const honeycomb = await shown();
    if (honeycomb.errors) throw new Error(`the honeycomb tile has ${honeycomb.errors} feature problem(s)`);
    await shot("library-honeycomb");
    step = "Design library: a pillar candle mould, found by searching";
    await tool("Library");
    await page.getByLabel("Search the library").fill("candle");
    await page.getByRole("button", { name: /^Pillar candle mould:/ }).click();
    await page.locator(".library-preview polygon").first().waitFor({ timeout: 5_000 });
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.waitForSelector(".tab.active >> text=Pillar candle mould", { timeout: 10_000 });
    // Two halves side by side: each 2 × (32 + 16) = 96 mm across.
    await waitShown(2, 96, "the pillar candle mould didn't build its two halves, 96 mm across");
    const candle = await shown();
    if (candle.errors) throw new Error(`the pillar candle mould has ${candle.errors} feature problem(s)`);
    await shot("library-candle");
    step = "Design library: a stencil of HELLO, exported for laser";
    await tool("Library");
    await page.getByRole("tab", { name: "Laser cutting" }).click();
    await page.getByRole("heading", { name: "Signs and stamps" }).waitFor({ timeout: 5_000 });
    await page.getByRole("button", { name: /^Stencil:/ }).click();
    await page.getByLabel("Words", { exact: true }).fill("HELLO");
    await page.locator(".library-preview polygon").nth(3).waitFor({ timeout: 10_000 });
    const stencilSummary = (await page.locator(".library-side p.small").first().innerText()).trim();
    if (!/1 letter middle held by 1 bridge/.test(stencilSummary)) throw new Error(`the stencil's summary says "${stencilSummary}"`);
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.waitForSelector(".tab.active >> text=Stencil", { timeout: 10_000 });
    await page
      .waitForFunction(() => {
        const s = window.juracadStore.getState();
        return !s.rebuildBusy && s.parts.filter((p) => !p.configuration && p.studioId === s.activeTab).length === 1;
      }, null, { timeout: 60_000 })
      .catch(async () => {
        throw new Error(`the stencil didn't build one sheet: ${JSON.stringify(await shown())}`);
      });
    if ((await shown()).errors) throw new Error(`the stencil has ${(await shown()).errors} feature problem(s)`);
    await tool("Laser");
    await page.waitForSelector(".laser-panel");
    // (The design is shown in inches by now: just wait for its size.)
    await page.waitForFunction(() => /\d × \d.* overall/.test(document.querySelector(".laser-size")?.textContent ?? ""), null, { timeout: 30_000 }).catch(async () => {
      throw new Error(`the laser panel didn't show the stencil: ${(await page.locator(".laser-panel").innerText()).replace(/\s+/g, " ")}`);
    });
    await shot("stencil-laser");
    const stencilSvgPromise = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByRole("button", { name: "Save SVG" }).click();
    const stencilSvg = readFileSync(await (await stencilSvgPromise).path(), "utf8");
    const reds = (stencilSvg.match(/stroke="#FF0000"/g) ?? []).length;
    const blues = (stencilSvg.match(/stroke="#0000FF"/g) ?? []).length;
    // One sheet outline; H, E, L, L and the O (its middle joined on by the bridge, so one hole round it).
    if (reds !== 6 || blues !== 0) throw new Error(`the stencil's SVG has ${reds} red and ${blues} blue outlines (expected 6 red: the sheet and 5 letter holes)`);
    await page.getByRole("button", { name: "Close export for laser" }).click();
    await page.waitForSelector(".laser-panel", { state: "detached" });
    step = "Design library: a jigsaw puzzle, exported for laser";
    await tool("Library");
    await page.getByRole("tab", { name: "Laser cutting" }).click();
    await page.getByRole("heading", { name: "Toys and gifts" }).waitFor({ timeout: 5_000 });
    await page.getByRole("button", { name: /^Jigsaw puzzle:/ }).click();
    await page.getByLabel("Rows", { exact: true }).fill("3");
    await page.getByLabel("Columns", { exact: true }).fill("4");
    await page.getByLabel("Pattern number", { exact: true }).fill("5");
    await page.locator(".library-preview polyline, .library-preview polygon").nth(5).waitFor({ timeout: 10_000 });
    const puzzleSummary = (await page.locator(".library-side p.small").first().innerText()).trim();
    if (!/^12 pieces/.test(puzzleSummary)) throw new Error(`the puzzle's summary says "${puzzleSummary}"`);
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.waitForSelector(".tab.active >> text=Jigsaw puzzle", { timeout: 10_000 });
    await waitShown(1, 200, "the jigsaw didn't build its 200 mm board");
    if ((await shown()).errors) throw new Error(`the jigsaw has ${(await shown()).errors} feature problem(s)`);
    await tool("Laser");
    await page.waitForSelector(".laser-panel");
    await page.locator("#laser-source").selectOption({ label: "Sketch: Puzzle sketch" });
    await page.waitForFunction(() => /\d × \d.* overall/.test(document.querySelector(".laser-size")?.textContent ?? ""), null, { timeout: 30_000 }).catch(async () => {
      throw new Error(`the laser panel didn't show the puzzle: ${(await page.locator(".laser-panel").innerText()).replace(/\s+/g, " ")}`);
    });
    await shot("puzzle-laser");
    const puzzleSvgPromise = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByRole("button", { name: "Save SVG" }).click();
    const puzzleSvg = readFileSync(await (await puzzleSvgPromise).path(), "utf8");
    const puzzleReds = (puzzleSvg.match(/stroke="#FF0000"/g) ?? []).length;
    const puzzleBlues = (puzzleSvg.match(/stroke="#0000FF"/g) ?? []).length;
    // The border; and 17 edges between the 12 pieces (2 × 4 across, 3 × 3 down), each one smooth cut.
    if (puzzleReds !== 18 || puzzleBlues !== 0) throw new Error(`the puzzle's SVG has ${puzzleReds} red and ${puzzleBlues} blue cuts (expected 18 red: the border and 17 cuts)`);
    if (!/width="200mm" height="150mm"/.test(puzzleSvg)) throw new Error("the puzzle's SVG isn't 200 × 150 mm");
    await page.getByRole("button", { name: "Close export for laser" }).click();
    await page.waitForSelector(".laser-panel", { state: "detached" });
    step = "Design library: a dice tower (tabs through slots), exported for laser";
    await tool("Library");
    await page.getByLabel("Search the library").fill("dice tower");
    await page.getByRole("button", { name: /^Dice tower:/ }).click();
    await page.locator(".library-preview polygon").first().waitFor({ timeout: 10_000 });
    const towerSummary = (await page.locator(".library-side p.small").first().innerText()).trim();
    if (!/^7 pieces/.test(towerSummary)) throw new Error(`the dice tower's summary says "${towerSummary}"`);
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.waitForSelector(".tab.active >> text=Dice tower", { timeout: 10_000 });
    // 2 sides, back, front, ramp and 2 baffles, 90 mm front to back.
    await waitShown(7, 90, "the dice tower didn't build its 7 pieces 90 mm deep");
    if ((await shown()).errors) throw new Error(`the dice tower has ${(await shown()).errors} feature problem(s)`);
    await tool("Laser");
    await page.waitForSelector(".laser-panel");
    await page.locator("#laser-source").selectOption({ value: "all" });
    await page.waitForFunction(() => /\d × \d.* overall/.test(document.querySelector(".laser-size")?.textContent ?? ""), null, { timeout: 30_000 }).catch(async () => {
      throw new Error(`the laser panel didn't show the dice tower: ${(await page.locator(".laser-panel").innerText()).replace(/\s+/g, " ")}`);
    });
    const towerSvgPromise = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByRole("button", { name: "Save SVG" }).click();
    const towerSvg = readFileSync(await (await towerSvgPromise).path(), "utf8");
    const towerReds = (towerSvg.match(/stroke="#FF0000"/g) ?? []).length;
    const towerBlues = (towerSvg.match(/stroke="#0000FF"/g) ?? []).length;
    // Each piece's outline; and the 10 slots in each side (4 for the back, 3 for the front, 1 each for the ramp and baffles).
    if (towerReds !== 27 || towerBlues !== 0) throw new Error(`the dice tower's SVG has ${towerReds} red and ${towerBlues} blue outlines (expected 27 red: 7 outlines and 20 slots)`);
    await page.getByRole("button", { name: "Close export for laser" }).click();
    await page.waitForSelector(".laser-panel", { state: "detached" });
    step = "Design library: a bird box (finger joints, entrance and drainage holes), exported for laser";
    await tool("Library");
    await page.getByLabel("Search the library").fill("bird box");
    await page.getByRole("button", { name: /^Bird box:/ }).click();
    await page.locator(".library-preview polygon").first().waitFor({ timeout: 10_000 });
    const birdSummary = (await page.locator(".library-side p.small").first().innerText()).trim();
    if (!/^7 pieces; a 25 mm hole/.test(birdSummary)) throw new Error(`the bird box's summary says "${birdSummary}"`);
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.waitForSelector(".tab.active >> text=Bird box", { timeout: 10_000 });
    // Floor, front, back, two sides, roof and its under-plate; the roof 10 mm past each side of the 162 mm box.
    await waitShown(7, 182, "the bird box didn't build its 7 pieces, 182 mm across the roof");
    if ((await shown()).errors) throw new Error(`the bird box has ${(await shown()).errors} feature problem(s)`);
    await tool("Laser");
    await page.waitForSelector(".laser-panel");
    await page.locator("#laser-source").selectOption({ value: "all" });
    await page.waitForFunction(() => /\d × \d.* overall/.test(document.querySelector(".laser-size")?.textContent ?? ""), null, { timeout: 30_000 }).catch(async () => {
      throw new Error(`the laser panel didn't show the bird box: ${(await page.locator(".laser-panel").innerText()).replace(/\s+/g, " ")}`);
    });
    const birdSvgPromise = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByRole("button", { name: "Save SVG" }).click();
    const birdSvg = readFileSync(await (await birdSvgPromise).path(), "utf8");
    const birdReds = (birdSvg.match(/stroke="#FF0000"/g) ?? []).length;
    const birdBlues = (birdSvg.match(/stroke="#0000FF"/g) ?? []).length;
    // Each piece's outline; the entrance hole, 2 screw holes in the back and 4 drainage holes in the floor.
    if (birdReds !== 14 || birdBlues !== 0) throw new Error(`the bird box's SVG has ${birdReds} red and ${birdBlues} blue outlines (expected 14 red: 7 outlines and 7 holes)`);
    await page.getByRole("button", { name: "Close export for laser" }).click();
    await page.waitForSelector(".laser-panel", { state: "detached" });
    libraryReport =
      "inserted a finger-joint box from the Design library (6 panels, 140 mm) and widened it to 170 mm with its box_width variable; then a box with lid from the 3D printing tab (2 parts); then a bolt, nut and washer set found by searching (3 parts); then a stencil of HELLO, saved for laser (6 red cuts: the sheet and 5 letter holes, the O's middle bridged); then a 12-piece jigsaw, its puzzle sketch saved for laser (18 red cuts: the border and 17 between pieces)";
    libraryReport += "; and a Gridfinity bin found by searching (1 part, 83.5 mm across)";
    libraryReport += "; and a dice tower found by searching (7 tabbed pieces), saved for laser (27 red cuts: 7 outlines and 20 slots)";
    libraryReport += "; and a bird box found by searching (7 pieces), saved for laser (14 red cuts: 7 outlines and 7 holes)";
    await page.getByRole("button", { name: "Part Studio 1" }).click();
  }

  // Part Studio tabs in any order: three studios, one dragged to the front, one moved with its menu, then Part Studio 1 deleted
  // (it's used in an assembly, so the question says so), and Undo brings it back. A page of its own, so the rest of the test is unchanged.
  step = "Part Studio tabs: making three studios";
  let tabsReport = "";
  {
    const tabsContext = await browser.newContext({ viewport: { width: 1180, height: 760 } });
    try {
      const tab = await tabsContext.newPage();
      tab.on("console", (m) => m.type() === "error" && consoleErrors.push(`(tabs page) ${m.text()}`));
      tab.on("pageerror", (e) => consoleErrors.push(`(tabs page) ${e.message}`));
      await tab.goto(`http://localhost:4173${basePath}?smoke`);
      await tab.waitForSelector(".topbar", { timeout: 30_000 });
      await tab.waitForSelector(".engine-status", { state: "detached", timeout: 120_000 });
      const order = () => tab.evaluate(() => [...document.querySelectorAll(".bottom-tabs [data-studio-tab]")].map((t) => t.textContent.trim()));
      const docOrder = () =>
        tab.evaluate(() => {
          const d = window.juracadStore.getState().history.present;
          return [d.studioName ?? "Part Studio 1", ...(d.partStudios ?? []).map((p) => p.name)];
        });
      const expectOrder = async (want, what) => {
        await tab.waitForFunction((w) => [...document.querySelectorAll(".bottom-tabs [data-studio-tab]")].map((t) => t.textContent.trim()).join("|") === w.join("|"), want, { timeout: 5_000 }).catch(() => {});
        const [shown, saved] = [await order(), await docOrder()];
        if (shown.join("|") !== want.join("|") || saved.join("|") !== want.join("|")) throw new Error(`${what}: the tabs are ${shown.join(", ")} (design: ${saved.join(", ")}), not ${want.join(", ")}`);
      };
      await tab.getByRole("button", { name: "Box", exact: true }).click();
      await tab.getByRole("button", { name: "Accept" }).click();
      await tab.waitForFunction(() => document.querySelectorAll(".part-row").length === 1, null, { timeout: 30_000 });
      for (const n of [2, 3]) {
        await tab.getByRole("button", { name: "Add a tab" }).click();
        await tab.getByRole("menuitem", { name: "Part Studio" }).click();
        await tab.waitForSelector(`.tab.active >> text=Part Studio ${n}`);
      }
      await expectOrder(["Part Studio 1", "Part Studio 2", "Part Studio 3"], "after adding them");
      // An assembly with a copy of Part Studio 1's part.
      await tab.evaluate(() => {
        const st = window.juracadStore.getState();
        const part = st.parts.find((p) => p.studioId === "main");
        st.addAssembly();
        window.juracadStore.getState().insertInstance({ id: part.id, name: part.name });
      });
      await tab.waitForFunction(() => window.juracadStore.getState().history.present.assemblies?.[0]?.instances.length === 1);
      await tab.getByRole("button", { name: "Part Studio 3" }).click();

      step = "Part Studio tabs: dragging Part Studio 3 to the front";
      const from = await tab.getByRole("button", { name: "Part Studio 3" }).boundingBox();
      const to = await tab.getByRole("button", { name: "Part Studio 1" }).boundingBox();
      await tab.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await tab.mouse.down();
      for (let i = 1; i <= 10; i++) await tab.mouse.move(from.x + from.width / 2 + (to.x + 4 - from.x - from.width / 2) * (i / 10), from.y + from.height / 2);
      await tab.mouse.up();
      await expectOrder(["Part Studio 3", "Part Studio 1", "Part Studio 2"], "after dragging Part Studio 3 to the front");
      if (!(await tab.locator(".tab.active >> text=Part Studio 3").count())) throw new Error("Part Studio 3 isn't on show after dragging it");
      // Esc part-way through a drag puts the tab back.
      {
        const a = await tab.getByRole("button", { name: "Part Studio 2" }).boundingBox();
        await tab.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
        await tab.mouse.down();
        for (let i = 1; i <= 6; i++) await tab.mouse.move(a.x + a.width / 2 - i * 40, a.y + a.height / 2);
        await tab.keyboard.press("Escape");
        await tab.mouse.up();
        await expectOrder(["Part Studio 3", "Part Studio 1", "Part Studio 2"], "after Esc during a drag");
      }

      step = "Part Studio tabs: Move right from the tab's menu";
      await tab.getByRole("button", { name: "Part Studio 1" }).click({ button: "right" });
      await tab.getByRole("menuitem", { name: "Move right" }).click();
      await expectOrder(["Part Studio 3", "Part Studio 2", "Part Studio 1"], "after Move right");
      await shot("studio-tabs");

      step = "Part Studio tabs: deleting Part Studio 1";
      let question = "";
      tab.once("dialog", (d) => {
        question = d.message();
        d.accept();
      });
      await tab.getByRole("button", { name: "Part Studio 1" }).click({ button: "right" });
      await tab.getByRole("menuitem", { name: "Delete" }).click();
      await expectOrder(["Part Studio 3", "Part Studio 2"], "after deleting Part Studio 1");
      if (!question.includes("Delete Part Studio 1?") || !question.includes("Assembly 1")) throw new Error(`deleting a used Part Studio asked "${question}"`);
      const left = await tab.evaluate(() => window.juracadStore.getState().history.present.assemblies?.[0]?.instances.length);
      if (left !== 0) throw new Error(`the assembly still has ${left} copies of the deleted studio's part`);
      // Undo brings it all back as one step.
      await tab.getByRole("button", { name: "Undo", exact: true }).click();
      await expectOrder(["Part Studio 3", "Part Studio 2", "Part Studio 1"], "after Undo");
      const back = await tab.evaluate(() => window.juracadStore.getState().history.present.assemblies?.[0]?.instances.length);
      if (back !== 1) throw new Error("Undo didn't bring the assembly's copy back");
      tabsReport = "Part Studio tabs: dragged Part Studio 3 to the front, moved Part Studio 1 right from its menu, deleted it (the question named Assembly 1; its copy was taken out) and undid it";
    } finally {
      await tabsContext.close();
    }
  }

  // Tablets: a page with a touch screen (an iPad's size, landscape). Fingers are sent as real touches through
  // Chromium's DevTools (Input.dispatchTouchEvent), so the app sees pointer events of type "touch".
  step = "touch screen: opening the app with fingers";
  let touchReport = "";
  {
    const touchContext = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
    try {
      const tab = await touchContext.newPage();
      tab.on("console", (m) => m.type() === "error" && consoleErrors.push(`(touch tab) ${m.text()}`));
      tab.on("pageerror", (e) => consoleErrors.push(`(touch tab) ${e.message}`));
      await tab.goto(`http://localhost:4173${basePath}?smoke`);
      await tab.waitForSelector(".topbar", { timeout: 30_000 });
      await tab.waitForSelector(".engine-status", { state: "detached", timeout: 120_000 });
      {
        // The iPad-sized page: how much of the Part Studio's toolbar is past the edge (a little scrolling is fine).
        const [need, have] = await tab.locator('.toolbar[aria-label="Tools"]').evaluate((b) => [b.scrollWidth, b.clientWidth]);
        await shot("toolbaripad", { pg: tab, clip: { x: 0, y: 0, width: 1024, height: 140 }, width: 1024 });
        touchReport += `the toolbar ${need > have ? `scrolls ${need - have} px` : "fits"} at 1024 px; `;
        // An iPad's own sizes: sideways (1180) the Part Studio's toolbar fits (icons only, rarer groups joined); upright
        // (820) the ‹ › arrows scroll the rest. Only icons, so the room left doesn't depend on CI's font.
        const room = () =>
          tab.locator('.toolbar[aria-label="Tools"]').evaluate((b) => {
            const gap = b.querySelector(".toolbar-spacer");
            return [b.scrollWidth, b.clientWidth, Math.round(gap ? gap.getBoundingClientRect().width : 0)];
          });
        await tab.setViewportSize({ width: 1180, height: 820 });
        await tab.waitForFunction(() => (document.querySelector('.toolbar[aria-label="Tools"]')?.clientWidth ?? 0) > 1100);
        const [needL, haveL, spareL] = await room();
        if (needL > haveL) throw new Error(`on a touch screen 1180 px wide the Part Studio toolbar needs ${needL} px but has ${haveL}`);
        await shot("toolbaripad1180", { pg: tab, clip: { x: 0, y: 0, width: 1180, height: 140 }, width: 1180 });
        // An iPad Pro 12.9" held sideways (1366 × 1024): still the touch toolbar (icons only), and it fits.
        await tab.setViewportSize({ width: 1366, height: 1024 });
        await tab.waitForFunction(() => (document.querySelector('.toolbar[aria-label="Tools"]')?.clientWidth ?? 0) > 1300);
        const [needXL, haveXL, spareXL] = await room();
        if (needXL > haveXL) throw new Error(`on a touch screen 1366 px wide the Part Studio toolbar needs ${needXL} px but has ${haveXL}`);
        const iconsOnly = await tab.evaluate(() => window.matchMedia("(pointer: coarse) and (max-width: 1400px)").matches);
        if (!iconsOnly) throw new Error("a touch screen 1366 px wide should get the touch toolbar");
        touchReport += `fits 1366 px (iPad Pro) with ${spareXL} px to spare; `;
        await tab.setViewportSize({ width: 820, height: 1180 });
        await tab.waitForTimeout(200);
        const [needP, haveP] = await room();
        const ipadRoom = `On an iPad's touch screen the Part Studio toolbar fits 1180 px with ${spareL} px to spare; upright (820 px) it scrolls ${Math.max(0, needP - haveP)} px`;
        annotate(spareL < 20 ? "warning" : "notice", "Toolbar room (iPad)", ipadRoom);
        touchReport += `${ipadRoom}; `;
        await tab.setViewportSize({ width: 1024, height: 768 });
        await tab.waitForTimeout(200);
      }
      const cdp = await touchContext.newCDPSession(tab);
      const touches = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], i) => ({ x, y, id: i + 1, radiusX: 4, radiusY: 4, force: 1 })) });
      const view = () => tab.evaluate(() => {
        const v = window.juracadViewport.current.saveView();
        return { zoom: v.zoom, target: [v.target.x, v.target.y, v.target.z], pageScale: window.visualViewport?.scale ?? 1 };
      });
      /** Two fingers: from a1/b1 to a2/b2 in `steps` moves. */
      const twoFingers = async (a1, b1, a2, b2, steps = 8) => {
        await touches("touchStart", [a1]);
        await touches("touchStart", [a1, b1]);
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          const at = (p, q) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
          await touches("touchMove", [at(a1, a2), at(b1, b2)]);
        }
        await touches("touchEnd", []);
      };

      step = "touch screen: adding a box";
      await tab.getByRole("button", { name: "Box", exact: true }).click();
      await tab.locator("#param-width").fill("40");
      await tab.getByRole("button", { name: "Accept" }).click();
      await tab.waitForFunction(() => document.querySelector(".part-list")?.textContent?.includes("Part 1"), null, { timeout: 30_000 });
      await tab.waitForTimeout(600);
      const canvas = await tab.locator(".viewport-canvas").boundingBox();
      const mid = [canvas.x + canvas.width / 2, canvas.y + canvas.height / 2];

      step = "touch screen: pinching to zoom the 3D view";
      const before = await view();
      await twoFingers([mid[0] - 60, mid[1]], [mid[0] + 60, mid[1]], [mid[0] - 150, mid[1]], [mid[0] + 150, mid[1]]);
      await tab.waitForTimeout(200);
      const after = await view();
      if (!(after.zoom > before.zoom * 1.8)) throw new Error(`spreading two fingers didn't zoom in (zoom ${before.zoom} → ${after.zoom})`);
      if (after.pageScale !== 1) throw new Error(`the pinch zoomed the whole page (scale ${after.pageScale})`);
      // The touch bar is there now that a finger has touched the screen.
      await tab.locator(".touch-bar").waitFor({ timeout: 5_000 });
      touchReport += `pinch zoomed the 3D view ${(after.zoom / before.zoom).toFixed(1)}× (page scale stayed 1)`;

      step = "touch screen: double-tap fits the view again";
      // (CI's software-drawn browser can take over half a second to get a tap through: not a long press here.)
      await tab.evaluate(() => (window.juracadViewport.current.touchTiming = { longPressMs: 5000, doubleTapMs: 5000 }));
      await tab.waitForTimeout(500);
      // (Top left: clear of the view cube and of the touch bar along the bottom.)
      const empty = [canvas.x + 40, canvas.y + 50];
      for (let i = 0; i < 2; i++) {
        await touches("touchStart", [empty]);
        await touches("touchEnd", []);
      }
      await tab.waitForFunction(() => window.juracadViewport.current.restingAtFit(), null, { timeout: 5_000 }).catch(async () => {
        const seen = await tab.evaluate(() => `${window.juracadViewport.current.touchDebug.join(", ")}; zoom ${window.juracadViewport.current.saveView().zoom}`);
        throw new Error(`double-tapping empty space didn't zoom to fit (gestures seen: ${seen}; before the pinch zoom ${before.zoom})`);
      });
      await tab.waitForTimeout(500);

      step = "touch screen: tapping a face selects it";
      await tab.waitForTimeout(300);
      // (Back to a usual double-tap time, so this tap isn't taken as a third one.)
      await tab.evaluate(() => (window.juracadViewport.current.touchTiming = { longPressMs: 5000, doubleTapMs: 1 }));
      const spot = await tab.evaluate(() => {
        const v = window.juracadViewport.current;
        const part = window.juracadStore.getState().parts[0];
        for (let i = 0; i < part.faceGroups.length; i++) {
          const at = v.screenPointOnFace(part.id, i);
          // Well inside the face: a finger reaches further, so an edge mustn't be near.
          const around = [[0, 0], [16, 0], [-16, 0], [0, 16], [0, -16]];
          if (at && around.every(([dx, dy]) => v.pickKindAt(at.x + dx, at.y + dy)?.startsWith("face"))) return { ...at, i, id: part.id };
        }
        return null;
      });
      if (!spot) throw new Error("couldn't find a face of the box on screen to tap");
      await tab.touchscreen.tap(canvas.x + spot.x, canvas.y + spot.y);
      await tab.waitForFunction(() => window.juracadStore.getState().selection.some((x) => x.kind === "face"), null, { timeout: 5_000 }).catch(() => {
        throw new Error("tapping a face didn't select it");
      });
      touchReport += "; a tap selected a face";

      step = "touch screen: double-tapping a Move face arrow opens a box to type in";
      {
        await tab.waitForTimeout(500); // (not a double-tap)
        await tab.evaluate(() => {
          const s = window.juracadStore.getState();
          const part = s.parts[0];
          const top = part.faceRefs.find((f) => f.kind === "face" && f.normal[2] > 0.99);
          s.startCreate("moveFace");
          window.juracadStore.getState().setDraftField({ picks: [{ partId: part.id, ref: top }] });
          window.juracadViewport.current.setView("iso", false);
          window.juracadViewport.current.fit(false);
        });
        await tab.waitForFunction(() => window.juracadViewport.current.manipulatorsShown().some((m) => m.id === "distance"), null, { timeout: 30_000 });
        await tab.waitForTimeout(500);
        const arrow = await tab.evaluate(() => {
          const on = window.juracadViewport.current.manipulatorOnScreen("distance");
          return on && { x: on.foot.x * 0.4 + on.tip.x * 0.6, y: on.foot.y * 0.4 + on.tip.y * 0.6 };
        });
        if (!arrow) throw new Error("Move face's arrow isn't on screen");
        const picksBefore = await tab.evaluate(() => JSON.stringify(window.juracadStore.getState().editing?.draft.picks));
        await tab.evaluate(() => (window.juracadViewport.current.touchTiming = { longPressMs: 5000, doubleTapMs: 5000 }));
        const at = [canvas.x + arrow.x, canvas.y + arrow.y];
        for (let i = 0; i < 2; i++) {
          await touches("touchStart", [at]);
          await touches("touchEnd", []);
        }
        const box = tab.locator(".manip-edit input");
        await box.waitFor({ timeout: 5_000 }).catch(async () => {
          const seen = await tab.evaluate(() => window.juracadViewport.current.touchDebug.join(", "));
          throw new Error(`double-tapping Move face's arrow didn't open a box by it (gestures seen: ${seen})`);
        });
        // Still open (and typed into) a moment later: the browser's made-up mouse press mustn't have closed it.
        await tab.waitForTimeout(600);
        if (!(await box.count())) throw new Error("the box a double-tap opened by the arrow closed by itself");
        if (!(await box.evaluate((el) => el === document.activeElement))) throw new Error("the box a double-tap opened by the arrow hasn't got the keyboard");
        // The taps on the arrow didn't pick or let go of the face under it.
        if ((await tab.evaluate(() => JSON.stringify(window.juracadStore.getState().editing?.draft.picks))) !== picksBefore) throw new Error("tapping Move face's arrow changed the faces picked under it");
        await box.fill("3");
        await box.press("Enter");
        await tab.waitForFunction(() => window.juracadStore.getState().editing?.draft.params.distance === "3", null, { timeout: 5_000 });
        await tab.evaluate(() => {
          window.juracadViewport.current.touchTiming = { longPressMs: 5000, doubleTapMs: 1 };
          window.juracadStore.getState().cancelDraft();
        });
        touchReport += "; a double-tap on an arrow typed its size";
      }

      step = "touch screen: two fingers in a sketch pan the view and draw nothing";
      await tab.waitForTimeout(500); // (not a double-tap)
      await tab.locator(".touch-bar").getByRole("button", { name: "Clear", exact: true }).click();
      await tab.getByRole("button", { name: "Sketch", exact: true }).click();
      await tab.waitForSelector(".sketch-panel");
      await tab.locator(".feature-row.datum", { hasText: "Top" }).click();
      await tab.waitForFunction(() => document.querySelector(".sketch-plane-row")?.textContent?.includes("Top plane"));
      await tab.waitForTimeout(600);
      await tab.keyboard.press("l");
      const drawn = () => tab.evaluate(() => {
        const d = window.juracadStore.getState().editing?.draft.sketch?.data;
        return d ? d.points.length + d.curves.length : -1;
      });
      const shapesBefore = await drawn();
      const panBefore = await view();
      await twoFingers([mid[0] - 50, mid[1]], [mid[0] + 50, mid[1]], [mid[0] + 50, mid[1] + 60], [mid[0] + 150, mid[1] + 60]);
      await tab.waitForTimeout(200);
      const panAfter = await view();
      const shapesAfter = await drawn();
      if (shapesAfter !== shapesBefore) throw new Error(`two fingers drew in the sketch (${shapesBefore} → ${shapesAfter} points and curves)`);
      const moved = Math.hypot(...panAfter.target.map((v, i) => v - panBefore.target[i]));
      if (!(moved > 1)) throw new Error(`two fingers didn't pan the sketch's view (moved ${moved} mm)`);
      // One finger dragged draws a line with the Line tool.
      await touches("touchStart", [[mid[0] - 80, mid[1] - 40]]);
      for (let i = 1; i <= 6; i++) await touches("touchMove", [[mid[0] - 80 + i * 25, mid[1] - 40]]);
      await touches("touchEnd", []);
      await tab.waitForFunction(() => (window.juracadStore.getState().editing?.draft.sketch?.data.curves.length ?? 0) >= 1, null, { timeout: 5_000 }).catch(() => {
        throw new Error("dragging one finger with the Line tool didn't draw a line");
      });
      await tab.locator(".touch-bar").getByRole("button", { name: "Back", exact: true }).click();
      touchReport += `; in a sketch two fingers panned the view ${moved.toFixed(0)} mm and drew nothing, and a one-finger drag drew a line`;
      await tab.screenshot({ path: `${shotDir}/touch-sketch.jpg`, type: "jpeg", quality: 60 });
    } finally {
      await touchContext.close();
    }
  }

  const real = consoleErrors.filter((e) => !/favicon/i.test(e) && !liveProbeRefused(e));
  if (real.length) throw new Error(`console errors:\n${real.join("\n")}`);

  annotate(
    "notice",
    "Smoke test passed",
    `Box + drilled hole built; selection: "${selected.trim()}" (measure: ${measured}; corner: ${cornerReport}; mass: ${massReport}); check: "${headline.trim()}"; STL ${bytes} bytes (${download.suggestedFilename()}); STEP ${stepText.length} bytes (${stepDownload.suggestedFilename()}); 3MF ${mfBytes.length} bytes; undo, export name and planes OK; sketch: "${sketchStatusText.replace(/\n/g, " / ")}"; extrude built Part 2; fillet rounded ${pickCount} picked face/edge(s); revolve around "${axisChoice}" built Part 3; pattern repeated "${patternSource.trim()}"; variable gap = 1/4 in worked out as 6.35 mm, and a second configuration with gap = 2; saved ${saved.suggestedFilename()} (${savedText.length} characters), started afresh and opened it again (${featureCount} features); imported the STEP file (${stepParts} part(s)) and the STL (${stlParts} part), then the STL with Simplify (${simplifySmoke}), the STEP at Scale 2 (${scaleSmoke}); assembly with ${instanceCount} instances, a parts list and a Fasten mate; dragged a part from X ${xBefore} to ${xAfter}; renamed Part 1 to Bracket everywhere; assembly check: "${asmHeadline}", exported ${asmStep.suggestedFilename()}; made a second Part Studio with its own part; drawing with ${viewCount} views and a ${dimValue} mm dimension (auto dimension added ${autoDims} more, hole callout "${holeCallout}"), saved as DXF and ${pdf.suggestedFilename()} (${pdfText.length} bytes); a GD&T tolerance frame; section view; exploded assembly, a pattern of 4 in the assembly, and an exploded assembly drawing with a parts list; switched to inches (new box ${widthBox} in wide); dark mode; selected 3 parts by dragging down the Parts list, and duplicated a part; sketched on a construction plane; joined two parts with Boolean; grouped the feature list by part; sketched a centre rectangle, a tangent arc and a circular sketch pattern, text (edited by double-clicking) and an inserted DXF; sketched on a part's face (its edges showed, a line snapped to its corner, Use all closed the outline); made a sheet metal part and saved its flat pattern as DXF; ${regionsReport}; ${convertReport}; ${libraryReport}; ${subReport}; ${pictureReport}; ${strengthReport}; ${laserReport}; touch screen: ${touchReport}; ${toolbarReport}; ${tabsReport}. ${liveReport}.`,
  );
} catch (e) {
  await shot("failure").catch(() => {});
  annotate("error", `Smoke test failed while ${step}`, `${e instanceof Error ? e.message : e}\nConsole: ${consoleErrors.filter((x) => !liveProbeRefused(x)).join(" | ") || "none"}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
