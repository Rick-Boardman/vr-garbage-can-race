import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [origin, permission, ...extra] = process.argv.slice(2);
const production = ["https://gamesinbloom.com", "https://www.gamesinbloom.com"].includes(origin);
assert.ok(!extra.length && (origin === "https://dev.netciv.com" && !permission || production && permission === "--prod"),
  "Use one exact Games in Bloom HTTPS origin; add --prod only for an authorized production smoke.");
const playwrightModule = process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href
  : "playwright";
const { chromium } = await import(playwrightModule);
const browser = await chromium.launch({ headless: true });
const accepted = [];
let fixtureId;

try {
  const page = await browser.newPage();
  page.on("request", (request) => {
    const target = new URL(request.url());
    if (target.pathname === "/api/usage/events" && request.method() === "POST") {
      const body = request.postDataJSON();
      if (body?.app === "garbage-can-race" && typeof body.sessionId === "string") fixtureId ??= body.sessionId;
    }
  });
  page.on("response", (response) => {
    const target = new URL(response.url());
    if (target.pathname !== "/api/usage/events" || response.request().method() !== "POST") return;
    accepted.push({ origin: target.origin, search: target.search, status: response.status(),
      body: response.request().postDataJSON() });
  });

  async function until(predicate, label) {
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      if (accepted.some(predicate)) return;
      if (accepted.some(x => x.status !== 204)) break;
      await new Promise(ok => setTimeout(ok, 100));
    }
    assert.fail(label + " (collector statuses: " + (accepted.map(row => row.status).join(", ") || "none") + ")");
  }

  const loaded = await page.goto(origin + "/garbage-can-race/?seed=7&solo=1", { waitUntil: "domcontentloaded" });
  assert.equal(loaded?.status(), 200, "the hosted game must return 200");
  const actualOrigin = new URL(page.url()).origin;
  assert.ok(actualOrigin === origin || production && actualOrigin === "https://www.gamesinbloom.com",
    "only the expected bare-to-www origin redirect is permitted");
  await page.waitForFunction(() => globalThis.__garbageCanRace?.ready && globalThis.__garbageCanRace.getState().gate === "solo",
    null, { timeout: 45_000 });
  await until(row => row.status === 204 && row.body?.started === false, "anonymous open was not accepted");
  await until(row => row.status === 204 && row.body?.mode === "solo" && row.body?.started === true, "solo start was not accepted");
  await page.waitForTimeout(650);
  // Exercise the normal page-exit clock flush without navigating to a second session.
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await until(row => row.status === 204 && row.body?.activeMs > 0, "active duration was not accepted");

  assert.ok(accepted.every(row => row.origin === actualOrigin && !row.search &&
    row.status === 204 && row.body?.sessionId === fixtureId && row.body?.app === "garbage-can-race"));
  console.log("Hosted Garbage Can Race on " + actualOrigin + ": collector accepted one anonymous open, solo start and positive active time.");
} finally {
  await browser.close();
  if (fixtureId) {
    await mkdir(".scratchpad", { recursive: true });
    await writeFile(".scratchpad/usage-fixture-" + Date.now() + ".json", JSON.stringify({
      origin, app: "garbage-can-race", sessionId: fixtureId,
    }) + "\n", { flag: "wx" });
  }
}
