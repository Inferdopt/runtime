import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

// `npm run screens`: for each design size it starts the dev server with its mock on a port of its own, opens the
// module screens as the platform's frame does (the embedded app with a launch token, which the mock answers),
// walks through them as a person would, draws every screen into screenshots/<width>/ and says where something
// scrolls that should fit. SHOTS=customer-record,offers-list limits what is saved (the walk stays the same),
// WIDTH=1440 the sizes.

const PORT = 5199;
const BASE = `http://localhost:${PORT}`;
const OUT = path.resolve(import.meta.dirname, "../screenshots");
const SIZES = [{ width: 1440, height: 780 }, { width: 1280, height: 720 }].filter((size) => !process.env.WIDTH || process.env.WIDTH === String(size.width));
const ONLY = process.env.SHOTS?.split(",") ?? null;
const BROWSERS = [
  process.env.CHROME,
  path.join(homedir(), "Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];
// Areas that are allowed to scroll inside the panel when their content is long.
const MAY_SCROLL = new Set(["tabpanel", "listbox"]);

const customer = (n) => `0197c001-0000-7000-8000-${String(n).padStart(12, "0")}`;
const offer = (n) => `01970ffe-0000-7000-8000-${String(n).padStart(12, "0")}`;
const button = (page, name) => page.getByRole("button", { name, exact: true });
// The mock opens the organization a launch token names.
const app = (org) => (rest) => `/o/${org}/app/mock/${rest}#launch_token=${org}`;
const sandbox = app("sandbox");
const probe = app("probe");
const team = app("team");
const site = (n) => `01975173-0000-7000-8000-${String(n).padStart(12, "0")}`;

// What scrolls although the design says it should fit: the page itself, or an area inside the panel.
function scrolling(allowed) {
  const found = [];
  if (document.documentElement.scrollHeight > window.innerHeight || document.documentElement.scrollWidth > window.innerWidth) found.push("page");
  for (const element of document.querySelectorAll("main *")) {
    const overflow = getComputedStyle(element).overflowY;
    const name = element.getAttribute("role") ?? element.tagName.toLowerCase();
    // Logs and long plans scroll in their own area by design; they say so with data-scrolls.
    if ((overflow === "auto" || overflow === "scroll") && element.scrollHeight > element.clientHeight + 1 && !allowed.includes(name) && element.dataset.scrolls === undefined) found.push(name);
  }
  return found;
}

async function walk(page, shot) {
  const see = async (name, address, prepare) => {
    // a fresh page each time: an address that differs only after "#" would not load anew
    await page.goto("about:blank");
    await page.goto(`${BASE}${address}`, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await prepare?.();
    await shot(name);
  };

  // Module screens, on the real catalog's customers and offers
  await see("customers-overview", sandbox("m/customers/overview"));
  await see("customers-list", sandbox("m/customers/customers"));
  await see("customers-list-filtered", sandbox("m/customers/customers?q=osna&f.status=customer"));
  await see("customer-record", sandbox(`m/customers/customer/${customer(1)}`));
  await see("customer-record-offers", sandbox(`m/customers/customer/${customer(1)}?tab=${encodeURIComponent("related:offers.offer.customer")}`));
  await see("customer-record-timeline", sandbox(`m/customers/customer/${customer(1)}?tab=timeline`));
  await see("customer-record-files", sandbox(`m/customers/customer/${customer(1)}?tab=files`));
  await see("customer-record-editing", sandbox(`m/customers/customer/${customer(1)}`), async () => {
    await button(page, "Status ändern").click();
    await page.getByRole("option").first().waitFor();
  });
  await see("customer-create", sandbox("m/customers/customers"), async () => {
    // creating opens a page of its own (record/CreatePage.tsx)
    await button(page, "Kunde anlegen").click();
    await page.getByLabel("E-Mail").fill("greta@sommer.example");
    await button(page, "Anlegen").click();
    await page.getByRole("alert").first().waitFor();
  });
  await see("offers-list", sandbox("m/offers/offers"));
  await see("offers-list-filter-open", sandbox("m/offers/offers?f.status=sent"), async () => {
    await page.getByRole("search").getByRole("button", { name: "Kunde" }).click();
    await page.getByRole("option").first().waitFor();
  });
  await see("offers-list-carried", sandbox(`m/offers/offers?w=${encodeURIComponent('{"total":{"gte":4000}}')}&wl=${encodeURIComponent("Große Angebote")}`));
  await see("offers-module-actions", sandbox("m/offers/offers"), async () => {
    await button(page, "Mehr").click();
    await page.getByRole("menuitem").first().waitFor();
  });
  await see("offer-record", sandbox(`m/offers/offer/${offer(16)}`));
  await see("offer-record-new-line", sandbox(`m/offers/offer/${offer(11)}`), async () => {
    await button(page, "Position hinzufügen").click();
    await page.getByRole("textbox").first().fill("Lieferung und Aufbau");
  });
  await see("offer-record-locked", sandbox(`m/offers/offer/${offer(5)}`));
  await see("offer-action-dialog", sandbox(`m/offers/offer/${offer(12)}`), async () => {
    await button(page, "Angebot senden").click();
    await page.getByRole("dialog").waitFor();
    await page.getByLabel("Nachricht").fill("Guten Tag Frau Grünwald,\nanbei unser Angebot für die Pflege der Außenanlage.");
  });
  await see("offer-create-picker", sandbox("m/offers/offers"), async () => {
    await button(page, "Angebot anlegen").click();
    await page.getByLabel("Kunde").click();
    await page.getByRole("combobox").fill("haus");
    await page.getByRole("option").first().waitFor();
    await page.waitForTimeout(400);
  });
  await see("pipeline-board", sandbox("m/offers/pipeline"));
  await see("overview-dashboard", sandbox("m/offers/overview"));

  // Nothing there yet, and what goes wrong
  await see("empty-list", probe("m/offers/offers"));
  await see("empty-board", probe("m/offers/pipeline"));
  await see("empty-dashboard", probe("m/offers/overview"));
  await see("empty-search", sandbox("m/customers/customers?q=zzz"));
  await see("list-own-where", probe("m/tours/mine"));
  await see("error-module-unavailable", probe("m/invoices/invoices"));
  await see("error-custom-screen", probe("m/tours/map"));
  await see("error-record-gone", sandbox(`m/customers/customer/${customer(999)}`));
  await see("custom-screen", probe("m/tours/plan"));

  // Groups, steps, checklists, a week of hours, a tree and a map (docs/SCREENS.md), on invented building sites
  await see("sites-list-grouped", team("m/sites/sites"));
  await see("sites-list-side", team(`m/sites/sites?open=${site(1)}`));
  await see("site-record-stages-checklist", team(`m/sites/site/${site(1)}`));
  await see("sites-week", team("m/sites/week"));
  await see("sites-tree", team("m/sites/parts"));
  await see("sites-tree-open", team("m/sites/parts"), async () => {
    await button(page, "„Dach komplett“ aufklappen").click();
    await button(page, "„Dachstuhl“ aufklappen").click();
    await page.getByRole("row", { name: /Sparren/ }).waitFor();
  });
  await see("sites-tree-search", team("m/sites/parts"), async () => {
    await page.getByRole("searchbox").fill("fenster");
    await page.getByRole("row", { name: /Dachfenster/ }).waitFor();
  });
  // the street map's tiles come from the internet and keep the network busy: the walk opens the map from the list and
  // waits until the map says it is drawn
  const map = async () => {
    await page.getByRole("link", { name: "Karte", exact: true }).click();
    await page.locator("[aria-busy=false] .maplibregl-canvas").waitFor({ timeout: 30_000 });
    await page.waitForTimeout(500);
  };
  await see("sites-map", team("m/sites/sites"), map);
  await see("sites-map-placing", team("m/sites/sites"), async () => {
    await map();
    await page.getByRole("button", { name: "„Fassade Rathausplatz“ auf der Karte setzen" }).click();
    await page.getByRole("status").filter({ hasText: "Klick auf die Stelle" }).waitFor();
  });

  // Every picture of the start page, and a module in an accent of its own (teal)
  const charts = app("charts");
  await see("charts-sales-overview", charts("m/sales/overview"));
  await see("charts-sales-months", charts("m/sales/months"));
  await see("charts-sales-shares", charts("m/sales/shares"));
  await see("charts-service-overview", charts("m/service/overview"));
  await see("charts-service-analysis", charts("m/service/analysis"));
  await see("charts-service-tickets", charts("m/service/tickets"));
}

async function waitForServer() {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      if ((await fetch(BASE)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("the dev server did not start");
}

const executablePath = BROWSERS.find((candidate) => candidate && existsSync(candidate));
if (!executablePath) throw new Error("no Chromium found; set CHROME to a browser binary");

let failed = false;
const browser = await chromium.launch({ executablePath });
for (const size of SIZES) {
  // A server of its own per size: the walk changes what the mock holds.
  const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--port", String(PORT), "--strictPort"], { cwd: path.resolve(import.meta.dirname, ".."), env: { ...process.env, PORT: String(PORT), RUNTIME_ORIGIN: "", MOCK_DELAY_MS: "0" }, stdio: "ignore" });
  const folder = path.join(OUT, String(size.width));
  if (!ONLY) rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, locale: "de-DE", timezoneId: "Europe/Berlin" });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  let last = "start";
  const shot = async (name) => {
    last = name;
    await page.waitForTimeout(350);
    if (!ONLY || ONLY.includes(name)) await page.screenshot({ path: path.join(folder, `${name}.png`) });
    const scrolls = await page.evaluate(scrolling, [...MAY_SCROLL]);
    console.log(`${size.width}  ${name}${scrolls.length ? `  SCROLLS: ${scrolls.join(", ")}` : ""}${problems.length ? `  ERRORS: ${problems.splice(0).join(" | ")}` : ""}`);
  };
  try {
    await waitForServer();
    await walk(page, shot);
  } catch (error) {
    failed = true;
    console.error(`${size.width}  FAILED after "${last}": ${error.message.split("\n").slice(0, 3).join(" ")}`);
    await page.screenshot({ path: path.join(folder, "_failed.png") }).catch(() => {});
  } finally {
    await context.close();
    server.kill();
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
await browser.close();
process.exit(failed ? 1 : 0);
