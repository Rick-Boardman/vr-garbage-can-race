// Emulated headset: Enter VR through Halo's HUD. The HUD stays on its own sphere:
// materials do not depth-test and write none, and the CAM slot still takes the
// trigger when a nearer world hit is reported. Lowering one controller still
// steers. A narrow viewer keeps the hotbar centred. Not a physical headset.
//
//   npm i --no-save playwright@1.65.1 iwer@2.8.0
//   npx playwright install chromium
//   npm run look:headset

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const runtime = "globalThis.__garbageCanRace";

function fail(label, detail) {
  throw new Error(`${label}: ${detail}`);
}

const server = spawn(process.execPath, ["scripts/serve.mjs"], {
  cwd: root,
  env: { ...process.env, PORT: "0" },
  stdio: ["ignore", "pipe", "pipe"],
});

const port = await new Promise((resolve, reject) => {
  let buffer = "";
  const timer = setTimeout(() => reject(new Error("server did not print a port")), 8000);
  server.stdout.on("data", (chunk) => {
    buffer += chunk.toString();
    const match = buffer.match(/127\.0\.0\.1:(\d+)/);
    if (match) {
      clearTimeout(timer);
      resolve(Number(match[1]));
    }
  });
  server.stderr.on("data", (chunk) => {
    buffer += chunk.toString();
  });
  server.on("exit", (code) => reject(new Error(`server exited ${code}: ${buffer}`)));
});

let browser;
try {
  const { chromium } = await import("playwright");
  const { installEmulatedHeadset, enterVr, exitVr, aimController, pullTrigger } = await import("@rb/halo/testing/emulated-headset.mjs");
  const { frames, hotbarSlotPoint, shownHudWindows } = await import("@rb/halo/testing/hud-pointing.mjs");

  browser = await chromium.launch({
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  // Headless Chromium can inherit touch points from a touchscreen host.
  // Model a desktop with XR controllers, so phone tilt stays inactive.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "maxTouchPoints", { value: 0 });
  });
  await installEmulatedHeadset(context, { from: root });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    const text = message.text();
    // A HUD texture can be drawn once before its image exists. SwiftShader also
    // logs its own GL notes. Neither is the session under test.
    if ((message.type() === "error" || message.type() === "warning") && !/GL Driver Message|favicon|Texture marked for update but no image data found/i.test(text)) {
      const where = message.location();
      // This solo ride has no Magna site behind it, so its lobby and daily board cannot answer.
      if (where.url.includes("/api/") || text.startsWith("[race:daily]")) return;
      errors.push(`${message.type()}: ${text} (${where.url}:${where.lineNumber})`);
    }
  });

  await page.goto(`http://127.0.0.1:${port}/?seed=7&view=close&solo=1`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => globalThis.__garbageCanRace?.ready === true && globalThis.__garbageCanRace?.hudSystem, null, { timeout: 45000 });
  await frames(page, 8);

  await page.setViewportSize({ width: 420, height: 800 });
  await frames(page, 6);
  const narrow = await shownHudWindows(page, runtime);
  for (const win of narrow.windows) {
    if (win.x < -1 || win.y < -1 || win.x + win.w > narrow.layout[0] + 1) {
      fail("narrow viewer", `${win.key} outside ${JSON.stringify(win)} of ${narrow.layout}`);
    }
  }
  const docked = narrow.windows.find((win) => win.key === "hotbar");
  if (!docked) fail("narrow viewer", `no hotbar among ${narrow.windows.map((win) => win.key).join(",")}`);
  const centre = docked.x + docked.w / 2;
  if (Math.abs(centre - narrow.layout[0] / 2) > 8) {
    fail("narrow hotbar", `centre ${centre.toFixed(1)} layout ${narrow.layout[0]}`);
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await frames(page, 6);
  // The DOM Enter VR button sits above the canvas. The helper clicks the HUD window.
  await page.evaluate(() => {
    const button = document.getElementById("enter-vr");
    if (button) button.hidden = true;
  });

  await enterVr(page, runtime);
  await frames(page, 8);
  const presenting = await page.evaluate(() => {
    const { renderer, hudSystem } = globalThis.__garbageCanRace;
    return { three: renderer.xr.isPresenting, hud: hudSystem.hud.xr.presenting };
  });
  if (!(presenting.three && presenting.hud)) fail("session", JSON.stringify(presenting));

  const phaseAtEnter = await page.evaluate(() => globalThis.__garbageCanRace.quality?.phase ?? null);
  const depth = await page.evaluate(() => {
    let count = 0;
    let writes = 0;
    let tests = 0;
    globalThis.__garbageCanRace.hudSystem.hud.root.traverse((object) => {
      const materials = Array.isArray(object.material) ? object.material : (object.material ? [object.material] : []);
      for (const material of materials) {
        count += 1;
        if (material.depthWrite) writes += 1;
        if (material.depthTest) tests += 1;
      }
    });
    return { count, writes, tests };
  });
  if (!(depth.count > 0 && depth.writes === 0 && depth.tests === 0)) {
    fail("HUD depth", JSON.stringify(depth));
  }
  const hudShown = await page.evaluate(() => {
    const hud = globalThis.__garbageCanRace.hudSystem.hud;
    const bar = hud.ui.windows.hotbar;
    const slot = hud.objects.hotbarSlots?.[0]?.bg;
    return {
      shown: !!bar && !bar.hidden && Number(bar.y) > -1000,
      slotVisible: slot?.visible === true,
    };
  });
  if (!hudShown.shown || !hudShown.slotVisible) fail("HUD visible", JSON.stringify(hudShown));

  async function slotPoint() {
    const slot = await hotbarSlotPoint(page, runtime, /cycle camera/i);
    if (!slot?.world) fail("CAM slot", "not found");
    return slot.world;
  }

  async function aimNearSlot(gap) {
    const slotWorld = await slotPoint();
    const from = await page.evaluate(async ({ slotWorld, gap }) => {
      const THREE = await import("three");
      const { renderer, camera } = globalThis.__garbageCanRace;
      const ray = renderer.xr.getController(1);
      const parent = ray.parent ?? ray;
      parent.updateWorldMatrix(true, false);
      const slot = new THREE.Vector3(slotWorld.x, slotWorld.y, slotWorld.z);
      const towardHead = camera.getWorldPosition(new THREE.Vector3()).sub(slot);
      if (towardHead.lengthSq() < 1e-6) towardHead.set(0, 0, 1);
      towardHead.normalize().multiplyScalar(gap);
      const local = slot.add(towardHead).applyMatrix4(parent.matrixWorld.clone().invert());
      return { x: local.x, y: local.y, z: local.z };
    }, { slotWorld, gap });
    await aimController(page, runtime, slotWorld, { from });
    return slotWorld;
  }

  // Both hands above the head lean back and brake. A stopped can stays stopped
  // until a tuck, so the hotbar stays where the controller was aimed.
  await page.evaluate(async () => {
    const THREE = await import("three");
    const { camera, renderer } = globalThis.__garbageCanRace;
    const device = globalThis.__haloEmulatedHeadset;
    const head = camera.getWorldPosition(new THREE.Vector3());
    const parent = renderer.xr.getController(1).parent ?? renderer.xr.getController(1);
    parent.updateWorldMatrix(true, false);
    const inv = parent.matrixWorld.clone().invert();
    const place = (x) => head.clone().add(new THREE.Vector3(x, 0.55, -0.3)).applyMatrix4(inv);
    const left = place(-0.22);
    const right = place(0.22);
    device.controllers.left.position.set(left.x, left.y, left.z);
    device.controllers.right.position.set(right.x, right.y, right.z);
  });
  try {
    await page.waitForFunction(() => globalThis.__garbageCanRace.getState().speed < 0.45, null, { timeout: 12000 });
  } catch (error) {
    const state = await page.evaluate(() => globalThis.__garbageCanRace.getState());
    fail("brake", `${error.message} state ${JSON.stringify(state)}`);
  }

  await aimNearSlot(0.35);
  await frames(page, 4);
  const hover = await page.evaluate(async () => {
    const THREE = await import("three");
    const { renderer } = globalThis.__garbageCanRace;
    const pointerState = globalThis.__garbageCanRace.hudSystem.hud.vrPointer;
    const ray = renderer.xr.getController(1);
    ray.updateWorldMatrix(true, false);
    const from = ray.getWorldPosition(new THREE.Vector3());
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(ray.getWorldQuaternion(new THREE.Quaternion()));
    const slot = globalThis.__garbageCanRace.hudSystem.hud.objects.hotbarSlots?.[0]?.bg;
    let dot = null;
    if (slot) {
      slot.updateWorldMatrix(true, false);
      const toward = slot.getWorldPosition(new THREE.Vector3()).sub(from);
      if (toward.lengthSq() > 1e-8) dot = dir.dot(toward.normalize());
    }
    return {
      windowKey: pointerState?.windowKey ?? null,
      ray0: pointerState?.controllerRay0WindowKey ?? null,
      ray1: pointerState?.controllerRay1WindowKey ?? null,
      dot,
    };
  });
  if (hover.windowKey !== "hotbar" && hover.ray0 !== "hotbar" && hover.ray1 !== "hotbar") {
    fail("aim", `controller is not on the hotbar ${JSON.stringify(hover)}`);
  }

  // An opaque box sits between the controller and the panel, and the scene ray
  // reports that hit. The panel stays the trigger's target.
  await page.evaluate(async () => {
    const THREE = await import("three");
    const { scene, camera, hudSystem } = globalThis.__garbageCanRace;
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(1.2, 1.2, 0.08),
      new THREE.MeshBasicMaterial({ color: 0xff00aa }),
    );
    box.name = "hud-occluder";
    const origin = camera.getWorldPosition(new THREE.Vector3());
    const forward = camera.getWorldDirection(new THREE.Vector3());
    box.position.copy(origin).addScaledVector(forward, 0.45);
    box.lookAt(origin.clone().add(forward));
    scene.add(box);
    hudSystem.setXrSceneRayTest(() => 0.05);
  });
  await frames(page, 3);
  const before = await page.evaluate(() => globalThis.__garbageCanRace.getState().viewId);
  await pullTrigger(page);
  await frames(page, 4);
  const after = await page.evaluate(() => globalThis.__garbageCanRace.getState().viewId);
  if (after === before) fail("hotbar trigger", `view stayed ${before} with a nearer world hit reported`);
  const stillShown = await page.evaluate(() => {
    const bar = globalThis.__garbageCanRace.hudSystem.hud.ui.windows.hotbar;
    return !!bar && !bar.hidden && Number(bar.y) > -1000;
  });
  if (!stillShown) fail("HUD visible", "hotbar left the view after the world hit");

  // Aiming at the hotbar moves a controller, and that height is ride input, so
  // the can is already among cars. A wall-clock sleep would then count a
  // varying number of steps, because the frame delta is capped at 50ms, and a
  // contact in that window shoves the offset. Restart on the open start and
  // steer for a fixed run of 1/60s steps.
  const steerMark = await page.evaluate(async () => {
    const THREE = await import("three");
    const game = globalThis.__garbageCanRace;
    game.newHill(7);
    const { camera, renderer } = game;
    const device = globalThis.__haloEmulatedHeadset;
    const head = camera.getWorldPosition(new THREE.Vector3());
    const place = (index, x, y) => {
      const ray = renderer.xr.getController(index);
      const parent = ray.parent ?? ray;
      parent.updateWorldMatrix(true, false);
      return head.clone().add(new THREE.Vector3(x, y, -0.25)).applyMatrix4(parent.matrixWorld.clone().invert());
    };
    // Left hand below the head, right hand level: that is steer left.
    const left = place(0, -0.25, -0.75);
    const right = place(1, 0.25, 0.05);
    device.controllers.left.position.set(left.x, left.y, left.z);
    device.controllers.right.position.set(right.x, right.y, right.z);
    game.fixedDt = 1 / 60;
    return game.stepCount;
  });
  const steerSteps = 36;
  await page.waitForFunction((mark) => globalThis.__garbageCanRace.stepCount >= mark, steerMark + 8, { timeout: 20000 });
  const hands = await page.evaluate(async () => {
    const THREE = await import("three");
    const { renderer, camera } = globalThis.__garbageCanRace;
    const y = (index) => renderer.xr.getController(index).getWorldPosition(new THREE.Vector3()).y;
    return { left: y(0), right: y(1), head: camera.getWorldPosition(new THREE.Vector3()).y };
  });
  if (!(hands.left < hands.right - 0.2)) fail("hand height", JSON.stringify(hands));
  await page.waitForFunction((mark) => globalThis.__garbageCanRace.stepCount >= mark, steerMark + steerSteps, { timeout: 20000 });
  const steered = await page.evaluate(() => {
    const game = globalThis.__garbageCanRace;
    const state = game.getState();
    game.fixedDt = 0;
    return state;
  });
  if (steered.source !== "vr") fail("hand steering", `source ${steered.source}`);
  if (!(steered.offset < -0.3)) {
    fail("hand steering", `offset 0 -> ${steered.offset} s ${steered.s} crashes ${steered.crashes} hands ${JSON.stringify(hands)}`);
  }

  const phaseAtExit = await page.evaluate(() => globalThis.__garbageCanRace.quality?.phase ?? null);
  if (phaseAtExit !== phaseAtEnter) fail("calibration", `${phaseAtEnter} -> ${phaseAtExit} while presenting`);

  await exitVr(page, runtime);
  const left = await page.evaluate(() => globalThis.__garbageCanRace.renderer.xr.isPresenting);
  if (left) fail("exit", "still presenting");
  if (errors.length) fail("page errors", errors.join("\n"));
  console.log(`look:headset ok HUD on top, CAM takes the trigger, hands steer offset ${steered.offset.toFixed(2)}`);
} finally {
  if (browser) await browser.close();
  server.kill();
}
