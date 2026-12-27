import { travelPace } from "@rb/halo/src/input/travel.js";
import { loadCast } from "./cast.js";
import { splitTimes } from "@rb/arcade/simulation";
import * as THREE from "three";
import { createSceneHudBootstrap, renderHudFrame, startAnimationLoop } from "@rb/halo";
import { createHudChatPanel } from "@rb/halo/src/ui/chat-panel.js";
import { createGameEntry } from "@rb/arcade/entry";
import { createUsageSession } from "@rb/halo/usage-session";

import { createSound } from "./audio.js";
import { createGraphicsPanel, nextSettingsPlacement } from "./graphics-panel.js";
import { createHotbarIcons } from "./hotbar-icons.js";
import { RELEASE } from "./release.js";
import { FOOT_RADIUS, START_S } from "./constants.js";
import { createGameUi } from "./game-ui.js";
import { openGameCore } from "./vendor/magna-play/6d6688ee3eb5/play-core.js";
import {
  canHostDevice,
  countdownLeft,
  createPartyClient,
  applyGuestFace,
  applyRiderEase,
  contactsOf,
  easePose,
  holdAtLine,
  hostWentSilent,
  playBase,
  playSite,
  poseContacts,
  poseOf,
  wantsSolo,
  separatePack,
  settleGuestPrediction,
  slotIndex,
  stickCommand,
  takeJump,
} from "./party.js";
import { createRemoteRiders } from "./remotes.js";
import { garbageCanRaceYaw } from "@rb/arcade/course";
import { checkCourseFrame, createCourse, districtAt, sampleCourse, wrapAngle } from "./course.js";
import { createDaylight } from "./daylight.js";
import { STRAFE_SPEED, WALK_SPEED, createRideState, stepRide, walkerForward } from "./drive.js";
import { createExtremeScraps, readExtreme } from "./extreme.js";
import { applyFrame } from "./frame.js";
import { acceptedLook, cleanName, lookKey } from "./looks.js";
import { releasedLook, tumbleLook, undoTouchYaw } from "./look.js";
import { createChaseReturn } from "@rb/halo/src/navigation/surface-navigation.js";
import { createMaterials } from "./materials.js";
import { createProps } from "./props.js";
import { createRider } from "./rider.js";
import { checkRibbonFacesUp, createTown } from "./town.js";
import { VIEWS, referencePitch, referenceYaw, viewIndexFor, vrFootAnchor, vrPresentRig, vrViewAnchor } from "./views.js";
import { createOrientationInput } from "@rb/halo/input";
import {
  createHudPathCameraMount,
  createHudPathCameraPanels,
  HUD_PATH_CAMERA_SIDE_YAW_RAD,
} from "@rb/halo/hud";
import {
  footDragStick,
  footStrafe,
  inputFromHands,
  inputFromTilt,
  inputFromKeys,
  inputFromLook,
  inputFromVrStick,
  inputFromVrTurn,
  onFootJump,
  onFootSteer,
  selectRideInput,
  stickFromSources,
  TILT_LOG,
  TILT_MESSAGES,
  vrJumpDown,
} from "./input.js";

function raceUsageEnabled(origin, topLevel) {
  return topLevel && [
    "https://dev.netciv.com", "https://gamesinbloom.com", "https://www.gamesinbloom.com",
  ].includes(origin);
}

// Only top-level Games in Bloom launches opt in. Direct and catalog launches identify
// the same app without exporting the referrer.
const usage = createUsageSession({
  app: "garbage-can-race",
  send: raceUsageEnabled(location.origin, window.top === window) ? async (record) => {
    const response = await fetch("/api/usage/events", {
      method: "POST", headers: { "Content-Type": "application/json" },
      credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", keepalive: true,
      body: JSON.stringify(record),
    });
    if (!response.ok) throw new Error("Usage event was not accepted.");
  } : undefined,
});

try {
  await loadCast();
} catch (error) {
  const splash = document.getElementById("splash");
  splash.setAttribute("role", "alert");
  splash.style.color = "white";
  splash.textContent = "Rider models could not load. Reload to try again.";
  console.error("[race:cast]", error);
  throw error;
}

const BEST_KEY = "garbage-can-race-best";
// The VR HUD layout surface, in Halo layout pixels.
const VR_LAYOUT_W = 2800;
const VR_LAYOUT_H = 1400;
const HOTBAR = {
  camera: 0,
  course: 1,
  settings: 2,
  style: 3,
  help: 4,
  leave: 5,
  lobby: 6,
  feedback: 7,
  tilt: 8,
};
function readBest() {
  try {
    const value = Number(sessionStorage.getItem(BEST_KEY));
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function writeBest(value) {
  try {
    sessionStorage.setItem(BEST_KEY, String(value));
  } catch {
    // Private mode can reject storage. The session best still shows.
  }
}

function isCoarse() {
  return navigator.maxTouchPoints > 0 || window.matchMedia?.("(any-pointer: coarse)")?.matches === true;
}

const params = new URLSearchParams(window.location.search);
const DAILY = "daily-1000m";
const dailyDay = new Date().toISOString().slice(0,10);
const dailySeed = Number(dailyDay.replaceAll("-", ""));
const core = openGameCore({
  game: "garbage-can-race", site: playSite(window.location.hostname) || undefined,
  baseUrl: `${playBase(window.location.search)}/api/play`, displayName: () => lobby.name(),
});
async function showDaily() {
  try { lobby.setDaily(await core.scores.top(DAILY, { day: dailyDay, take: 5 })); }
  catch (error) { console.warn("[race:daily]", error); }
}
async function enterDaily(seconds) {
  try {
    const entered = await core.scores.submit(DAILY, seconds, dailyDay);
    const said = entered ? " · #"+entered.rank+" today" : (await core.player())?.kind === "guest" ? " · sign in to be ranked" : "";
    if (sprintDone && said) pace += said;
    if (entered?.improved) await showDaily();
  } catch (error) { console.warn("[race:daily]", error); }
}
const seedParam = params.has("seed") ? Number(params.get("seed")) : dailySeed;
let sprint = splitTimes(250,4), runTime=0, pace="", sprintDone=false;
function sprintFrame(dt, meters) {
  if (sprintDone || gate !== "solo") return;
  runTime += dt;
  const marks=sprint(meters,runTime);
  if (!marks.length) return;
  pace = marks.length*250+" m · "+marks.at(-1).toFixed(2)+"s";
  if (marks.length===4) {
    sprintDone=true;
    pace="Finish · "+marks[3].toFixed(2)+"s";
    if (course.seed===dailySeed) {
      try {
        const key="can:daily:"+dailySeed;
        const best=Number(localStorage.getItem(key));
        if (!best || marks[3]<best) {
          localStorage.setItem(key,String(marks[3]));
          pace+=" · record!";
        } else pace+=" · +"+(marks[3]-best).toFixed(2)+"s";
      } catch (e) { console.warn("can:daily",e); }
      enterDaily(marks[3]);
    }
  }
}
const viewParam = params.get("view");

let course = createCourse(Number.isFinite(seedParam) && seedParam > 0 ? seedParam : (Math.random() * 0xffffffff) >>> 0);
let ride = createRideState(START_S);
let scraps = null;
let seenCrash = 0;
let seenBumps = 0;
let seenBump = 0;
ride.best = readBest();
let viewIndex = viewIndexFor(viewParam);
let vrSeatEye = null;
let vrChromeOn = false;
let vrDesktop = null;

const stickLocks = new WeakMap();
let head = null;
let lastHeading = null;
const chaseReturn=createChaseReturn();
let yawAtFrameEnd = null;
let dragIsTouch = false;
let pending = { steer: 0, throttle: 0, jump: false, source: "keys" };
let posed = null;
let elapsed = 0;
let hudTimer = 0;
let lastFrameAt = 0;
let frameSamples = 0;
let frameTime = 0;
let frameRate = 0;
let persistedBest = ride.best;
let hudSystem = null;
let remotes = null;
let partyMode = "";
let gate = "lobby";
let hillNote = "";
let heldStartsAt = "";
let heldCode = "";
let sawSnapshot = false;
let lastSnapshotAt = 0;
let latestSnapshot = null;
let mySlot = 0;
let jumpSeq = 0;
let jumpHeld = false;
let relaySendAt = 0;
let chatPanel = null;
let partySlots = [];
let leavingParty = false;
let arrivalRequested = false;
let arrivalReady = false;
let magnaLobby = null;
let gameEntry = 0;
// The Arcade entry over the current Magna handoff: watch, table, arrival, countdown and chat.
let tableEntry = null;
const remoteRides = new Map();
const sticksByActor = new Map();
const shownSnapshot = new Map();
const partyClient = createPartyClient();
const lobby = createGameUi({
  onAlone: () => rideAlone(),
  onLook: () => wearLook(),
});

const point = new THREE.Vector3();

const api = {
  ready: false,
  errors: [],
  frameErrors: checkCourseFrame(course),
  ribbonErrors: checkRibbonFacesUp(),
  getState() {
    return {
      s: ride.s,
      x: posed?.x ?? 0,
      y: posed?.y ?? 0,
      z: posed?.z ?? 0,
      offset: ride.offset,
      speed: ride.speed,
      view: VIEWS[viewIndex].name,
      viewId: VIEWS[viewIndex].id,
      crashes: ride.crashes,
      nearMisses: ride.nearMisses,
      bumps: ride.bumps,
      theme: posed?.theme ?? "",
      time: posed?.time ?? "",
      seed: course.seed,
      source: pending.source,
      steer: pending.steer,
      gate,
      room: partyClient.code,
      startsAt: heldStartsAt || null,
      riders: partySlots.map(row => row.displayName),
      ready: api.ready,
    };
  },
  cycleView,
  newHill,
  // The headset probe sets a positive fixedDt so one check is a known number
  // of steps. Play leaves it at 0 and uses the frame delta.
  fixedDt: 0,
  stepCount: 0,
};
globalThis.__garbageCanRace = api;
for (const error of [...api.frameErrors, ...api.ribbonErrors]) console.error(error);
window.addEventListener("error", (event) => api.errors.push(String(event.message)));
window.addEventListener("unhandledrejection", (event) => api.errors.push(String(event.reason)));

function cycleView() {
  viewIndex = (viewIndex + 1) % VIEWS.length;
}

function setView(index) {
  if (index >= 0 && index < VIEWS.length) viewIndex = index;
}

function worldY(object) {
  object.getWorldPosition(point);
  return point.y;
}

function readHands(controllers, camera) {
  let left = null;
  let right = null;
  for (const ray of [controllers.ray0, controllers.ray1]) {
    const hand = ray?.userData?.inputSource?.handedness;
    if (hand === "left") left = ray;
    else if (hand === "right") right = ray;
  }
  if (!left || !right) return null;
  return inputFromHands({
    leftY: worldY(left),
    rightY: worldY(right),
    headY: worldY(camera),
  });
}

function xrInputSources(session) {
  const sources = [];
  const seen = new Set();
  const push = (source) => {
    if (!source || seen.has(source)) return;
    seen.add(source);
    sources.push(source);
  };
  const listed = session?.inputSources;
  if (listed) {
    for (const source of listed) push(source);
  }
  for (const ray of [controllers?.ray0, controllers?.ray1]) {
    push(ray?.userData?.inputSource);
  }
  return sources;
}

function poseXFor(sources) {
  const frame = renderer?.xr?.getFrame?.();
  const space = renderer?.xr?.getReferenceSpace?.();
  if (!frame || !space) return null;
  const xs = [];
  for (const source of sources) {
    const target = source?.gripSpace || source?.targetRaySpace;
    if (!target) {
      xs.push(null);
      continue;
    }
    let pose = null;
    try {
      pose = frame.getPose(target, space);
    } catch {
      pose = null;
    }
    const x = Number(pose?.transform?.position?.x);
    xs.push(Number.isFinite(x) ? x : null);
  }
  return xs;
}

// Phone tilt through Halo's orientation adapter. Lean is relative to how the
// phone is held at the first reading of each hill; level is level for steer.
const tilt = createOrientationInput({
  win: window,
  status: { get: () => lobby.getStatus(), set: (text) => lobby.setStatus(text) },
  calibrate: { roll: true, pitch: true },
  messages: TILT_MESSAGES,
  logPrefix: TILT_LOG,
});
function tiltInput() {
  return inputFromTilt(tilt.axes);
}

window.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "touch") dragIsTouch = true;
  else if (event.pointerType === "mouse" || event.pointerType === "pen") dragIsTouch = false;
});
tilt.bindGestures(window, { when: () => isCoarse() });
if (isCoarse() && window.DeviceOrientationEvent && !window.DeviceOrientationEvent.requestPermission) {
  void tilt.enable();
}
window.screen.orientation?.addEventListener("change", () => tilt.resetNeutral());

function releaseHeldKey(event) {
  const keys = navigation?.keysDown;
  if (!keys) return;
  const raw = event?.key;
  const upper = typeof raw === "string" && raw.length === 1 ? raw.toUpperCase() : String(raw || "");
  if (upper) keys.delete(upper);
  if (event?.code === "ShiftLeft" || event?.code === "ShiftRight" || upper === "Shift") keys.delete("Shift");
  if (typeof event?.code === "string" && event.code.startsWith("Key") && event.code.length === 4) {
    keys.delete(event.code.slice(3).toUpperCase());
  }
}

// Halo ignores keyup while chat is focused, so a W released there stays down
// and you keep walking after you leave the field. Blur drops the same stuck set.
// Autowalk is a toggle, so it is left alone.
window.addEventListener("keyup", releaseHeldKey);
window.addEventListener("blur", () => {
  navigation?.keysDown?.clear();
});

window.addEventListener("keydown", (event) => {
  if (event.repeat) return;
  if (chatFocused() || typingInDom() || lobby.stylingOpen()) return;
  const key = String(event.key || "").toLowerCase();
  if (key === "v") cycleView();
  else if (key === "1") setView(0);
  else if (key === "2") setView(1);
  else if (key === "3") setView(2);
  else if (key === "n") pressNew();
});

const canvas = document.getElementById("c");
let look = null;
let town = null;
let rider = null;
let scrape;
function createScrape() {
  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ fog: false }), 26);
  mesh.frustumCulled = false;
  mesh.visible = false;
  const shard = new THREE.Object3D();
  const hot = new THREE.Color(0xfff99b), cool = new THREE.Color(0xff5808);
  const tint = new THREE.Color();
  function update(time, speed, slide, scale) {
    const force = Math.min(1, (speed - 6) * .043 + Math.abs(slide) * .085);
    mesh.visible = force > .045;
    if (!mesh.visible) return;
    mesh.count = Math.ceil(force * 26);
    for (let i = 0; i < mesh.count; i++) {
      const t = (time * (3.3 + (i % 5) * .54) + i * .618) % 1;
      const side = Math.abs(slide) > 2 ? Math.sign(slide) : i % 2 ? 1 : -1;
      const kick = .06 + (i % 7) * .027;
      shard.position.set(side * (.26 * scale + t * (.16 + .28 * Math.abs(Math.sin(i)))),
        .034 + 4 * kick * t * (1 - t), .32 * scale + t * (.52 + force * .7));
      shard.rotation.set((2 * t - 1) * kick * 3, side * .33, 0);
      shard.scale.set(.009, .012, (.046 + .098 * force) * (1 - t));
      shard.updateMatrix();
      mesh.setMatrixAt(i, shard.matrix);
      mesh.setColorAt(i, tint.copy(hot).lerp(cool, t));
    }
    mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
  }
  return { mesh, update };
}
let materials = null;
let startLine = null;
let rideProps = null;
let wornKey = "";
let daylight = null;
let player = null;
let playerYaw = null;
let navigation = null;
let renderer = null;
let enterVrSupported = false;

function syncEnterVrButton() {
  const button = document.getElementById("enter-vr");
  if (!button) return;
  button.hidden = !enterVrSupported || !!renderer?.xr?.isPresenting || gate === "lobby";
}
let controllers = null;

const sound = createSound();
let graphicsTyping = () => false;

const boot = createSceneHudBootstrap({
  THREE,
  canvas,
  rendererOptions: { powerPreference: "high-performance" },
  isTyping: () => chatFocused() || typingInDom() || graphicsTyping() || lobby.stylingOpen(),
  qualityCalibration: {
    cap: 1,
    onAudio(audio) {
      sound.setMaster(audio.volume);
    },
  },
  rigOptions: {
    fov: 72,
    near: 0.08,
    far: 650,
    pitchMode:"clamp", vrPivotCompensation: false,
    vrResetOnEnter: false,
  },
  navigationOptions: {
    baseSpeed: 0,
    vrMoveSpeed: 0,
    rollSpeed:0, policy:{roll:false}, zoomEnabled: false,
    debugFacingCrosshair: false,
  },
  hudOptions: {
    uiPreset: "minimal",
    vrLayoutW: VR_LAYOUT_W,
    vrLayoutH: VR_LAYOUT_H,
    hotbarSlotCount: isCoarse() ? 9 : 8,
    reserveSystemHotbarSlots: false,

    onHotbarSlot({ index }) {
      if (index === HOTBAR.camera) cycleView();
      else if (index === HOTBAR.course) pressNew();
      else if (index === HOTBAR.settings) toggleGraphics();
      else if (index === HOTBAR.style) lobby.toggleStyle();
      else if (index === HOTBAR.help) hudSystem?.toggleHelp();
      else if (index === HOTBAR.leave) {
        if (partyMode === "host" || partyMode === "player") beginLeave();
      } else if (index === HOTBAR.lobby) backToLobby();
      else if (index === HOTBAR.feedback) document.dispatchEvent(new Event("open-feedback"));
      else if (index === HOTBAR.tilt) {
        tilt.resetNeutral();
        void tilt.enable();
        hudSystem.setWindowCollapsed("race", false);
      }
    },
    onEnterVR() {
      vrSeatEye = null;
      const sample = sampleCourse(course, ride.s);
      if (!look) return;
      look.setYaw(garbageCanRaceYaw({ x: sample.forward.x, y: 0, z: sample.forward.z }));
      look.setPitch(0);
      look.setRoll(0);
      lastHeading = garbageCanRaceYaw({ x: sample.forward.x, y: 0, z: sample.forward.z });
    },
    onExitVR() {
      vrSeatEye = null;
      if (!look) return;
      look.setPitch(0);
      look.setRoll(0);
    },
  },
  configureRenderer(next) {
    next.toneMapping = THREE.NoToneMapping;
    next.shadowMap.enabled = !window.matchMedia("(pointer: coarse)").matches;
    next.shadowMap.type = THREE.PCFShadowMap;
    // A 2x framebuffer is four times the pixels. That alone keeps a 144 Hz
    // panel from reaching 144 once the street is cheap enough to draw.
    next.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1));
  },
  buildWorld({ scene }) {
    materials = createMaterials(THREE);
    rideProps = createProps(THREE, materials);
    daylight = createDaylight(THREE, scene);
    const firstLook = lobby.look();
    rider = createRider(THREE, materials, rideProps, firstLook);
    scrape = createScrape();
    rider.root.add(scrape.mesh);
    wornKey = lookKey(firstLook);
    scene.add(rider.root);
    scraps = createExtremeScraps(THREE);
    scene.add(scraps.group);
    remotes = createRemoteRiders(THREE, scene, materials, rideProps);
    town = createTown(THREE, scene, materials, rideProps);
    startLine = new THREE.Mesh(
      new THREE.BoxGeometry(1, 0.025, 0.35),
      new THREE.MeshBasicMaterial({ color: 0xfff3b5 }),
    );
    startLine.name = "race-start-line";
    scene.add(startLine);
  },
});

({ renderer, look, navigation, controllers } = boot);
// Halo's onEnterVR hook precedes setSession. Three's sessionstart confirms the
// renderer has actually attached the headset, so a failed session cannot arrive.
renderer.xr.addEventListener("sessionstart", () => {
  usage.setXrSession(renderer.xr.getSession());
  void reportArrival();
});
renderer.xr.addEventListener("sessionend", () => usage.setXrSession(null));
const quality = boot.quality;
sound.attach(renderer);
api.audio = () => sound.status();
const { scene, camera } = boot;
hudSystem = boot.hudSystem;
api.renderer = renderer;
api.scene = scene;
api.camera = camera;
api.hudSystem = hudSystem;
api.quality = quality;
player = boot.rig.player;
playerYaw = boot.rig.playerYaw;
head = boot.rig.head;
let vrEyePitch = 0;
// The camera is locked to the road, so Halo's path-camera mount turns the HUD
// sphere toward the look and the panels sit in columns just past the forward cap.
const hudMount = createHudPathCameraMount({ THREE, renderer, hud: hudSystem.hud, name: "hud-mount" });
const vrPanels = createHudPathCameraPanels({
  hudSystem,
  columns: [
    { yaw: -HUD_PATH_CAMERA_SIDE_YAW_RAD, keys: ["race", "help", "hotbar"] },
    { yaw: HUD_PATH_CAMERA_SIDE_YAW_RAD, keys: ["xr", "race-chat", "settings"], showKeys: ["xr"] },
  ],
});
const enterVrButton = document.getElementById("enter-vr");
if (enterVrButton) {
  enterVrButton.addEventListener("click", () => {
    void hudSystem.enterVR?.();
  });
  const vrCheck = navigator.xr?.isSessionSupported?.("immersive-vr");
  if (vrCheck) {
    vrCheck.then((supported) => {
      enterVrSupported = !!supported;
      syncEnterVrButton();
    }).catch(() => {});
  }
}

hudSystem.setHelpOverrideLines([
  "In the can",
  "A and D steer. W tucks. S brakes. Hold Shift for full input.",
  "The road splits. Steer to one side. The two roads meet again.",
  "Space hops out. X toggles auto-tuck or auto-walk.",
  "Drag looks around. N starts a new hill.",
  "",
  "On foot",
  "A and D strafe. Q and E turn. W walks the way you face.",
  "X keeps walking. Space jumps. Drag walks and turns.",
  "Walk back to the can to get in.",
  "",
  "Camera",
  "V or 1 2 3 changes the camera.",
  "1 sits just behind the can, looking down the road and a bit to the right.",
  "2 sits farther back. 3 looks out from the can.",
  "",
  "Headset",
  "Enter VR is the button at the top right.",
  "Lower the left controller to steer left, the right to steer right.",
  "Lower both controllers to speed up. Raise them to lean back and brake.",
  "In the can you look down the road.",
  "Out of the can, the left stick walks and strafes.",
  "The right stick turns the view and the way you walk. X or A jumps.",
  "The panels sit at the edge of the view, on the sphere. The road stays clear.",
  "",
  "Phone",
  "Tilt the phone to steer. Tip the top away to go faster, toward you to brake.",
  "Tap Tilt to enable motion or center steering. Hold the phone still while centering.",
  "Tap the speech bubble to leave feedback.",
]);
hudSystem.setWindowHidden("status", true);
hudSystem.setWindowHidden("debug", true);
const hotbarIcons = createHotbarIcons(THREE);
hudSystem.setHotbarItems([
  { shortLabel: "CAM", tooltip: "Cycle camera (V)", iconTexture: hotbarIcons.camera, showNumber: false },
  { shortLabel: "NEW", tooltip: "New hill (N)", iconTexture: hotbarIcons.course, showNumber: false },
  { shortLabel: "GFX", tooltip: "Graphics and sound", iconTexture: hotbarIcons.gear, showNumber: false },
  { shortLabel: "STYLE", tooltip: "Character styling", iconTexture: hotbarIcons.style, showNumber: false },
  { shortLabel: "HELP", tooltip: "How to play", iconTexture: hotbarIcons.help, showNumber: false },
  { shortLabel: "LEAVE", tooltip: "Leave the room", iconTexture: hotbarIcons.leave, showNumber: false, interactive: false, bgOpacity: 0.34, outlineOpacity: 0.28 },
  { shortLabel: "LOBBY", tooltip: "Lobby", iconTexture: hotbarIcons.lobby, showNumber: false },
  { shortLabel: "FEEDBACK", tooltip: "Feedback and suggestions", iconTexture: hotbarIcons.feedback, showNumber: false },
  ...(isCoarse() ? [{ shortLabel: "TILT", tooltip: "Enable or center tilt steering", iconTexture: hotbarIcons.tilt, showNumber: false }] : []),
]);
// Settings boots off the screen. Opening it here is what put GRAPHICS up
// before the rider asked for it.
if (typeof hudSystem.setWindowLines === "function") {
  hudSystem.setWindowLines("settings", []);
  const setWindowLines = hudSystem.setWindowLines.bind(hudSystem);
  hudSystem.setWindowLines = (key, lines, options) => {
    if (key === "settings") return;
    setWindowLines(key, lines, options);
  };
}
const graphicsPanel = quality
  ? createGraphicsPanel({
      THREE,
      hudSystem,
      calibration: quality,
      renderer,
      notes: settingsNotes,
    })
  : null;
graphicsTyping = () => !!graphicsPanel?.isTyping();
{
  const win = settingsWindow();
  if (win) {
    if (!(win.minW >= 440)) win.minW = 440;
    if (!(win.minH >= 520)) win.minH = 520;
  }
}
let settingsMoved = false;
let settingsWanted = false;
function settingsWindow() {
  return hudSystem.hud?.ui?.windows?.settings ?? null;
}
function graphicsOpen() {
  const win = settingsWindow();
  return !!win && win.y > -1000;
}
function toggleGraphics() {
  settingsWanted = !graphicsOpen();
  hudSystem?.toggleSettings();
}
function placeSettings() {
  const win = settingsWindow();
  const layoutW = Number(hudSystem.hud?.layoutW) || 0;
  // A saved layout can put GRAPHICS back on screen. Keep that spot for the
  // next open, then leave the panel hidden until GFX is pressed.
  if (!settingsWanted && win && win.y > -1000) {
    settingsMoved = true;
    hudSystem.toggleSettings();
  }
  if (settingsWanted) {
    settingsMoved = nextSettingsPlacement(win, layoutW, settingsMoved);
  }
  const items = hudSystem.hud?.ui?.data?.hotbarItems;
  if (!Array.isArray(items)) return;
  if (items[HOTBAR.settings]) items[HOTBAR.settings].active = graphicsOpen();
  if (items[HOTBAR.style]) items[HOTBAR.style].active = lobby.styleOpen();
  if (items[HOTBAR.help]) items[HOTBAR.help].active = helpOpen();
  syncHillSlots(items);
}
function holdVrPanels() {
  vrPanels.place({ pitch: vrEyePitch, layoutW: VR_LAYOUT_W, layoutH: VR_LAYOUT_H });
}
function captureVrDesktop() {
  const windows = hudSystem?.hud?.ui?.windows;
  if (!windows) return;
  const saved = {};
  for (const key of Object.keys(windows)) {
    const win = windows[key];
    if (!win) continue;
    saved[key] = { x: win.x, y: win.y };
  }
  vrDesktop = saved;
}
function restoreVrDesktop() {
  const windows = hudSystem?.hud?.ui?.windows;
  const saved = vrDesktop;
  vrDesktop = null;
  if (!windows || !saved) return;
  for (const key of Object.keys(saved)) {
    const win = windows[key];
    const spot = saved[key];
    if (!win || !spot) continue;
    win.x = spot.x;
    win.y = spot.y;
  }
}
let helpPlaced = false;
function helpWindow() {
  return hudSystem.hud?.ui?.windows?.help ?? null;
}
function helpOpen() {
  const win = helpWindow();
  return !!win && win.y > -1000;
}
function syncHillSlots(items) {
  const canLeave = partyMode === "host" || partyMode === "player";
  const leave = items[HOTBAR.leave];
  if (leave) {
    leave.interactive = canLeave;
    leave.bgOpacity = canLeave ? 0.98 : 0.34;
    leave.outlineOpacity = canLeave ? 0.98 : 0.28;
  }
}
function placeHelp() {
  if (helpPlaced) return;
  const hud = hudSystem.hud;
  if (!hud?.ui?._layoutInitialized) return;
  const win = helpWindow();
  if (!win) return;
  helpPlaced = true;
  if (helpOpen()) hudSystem.toggleHelp();
}
function liftHotbarTooltip() {
  const hud = hudSystem.hud;
  if (!hud || renderer?.xr?.isPresenting) return;
  const tip = hud.overlay?.tooltip;
  if (!tip?.visible || !String(tip._hoverId || "").startsWith("hotbar:")) return;
  const layoutH = Number(hud.layoutH);
  if (!(layoutH > 1)) return;
  const bar = hud.ui?.windows?.hotbar;
  if (!bar || bar.y < -1000) return;
  const bg = hud.objects?.overlay?.tooltipBg;
  const text = hud.objects?.overlay?.tooltipText?.mesh;
  if (!bg?.visible || !Number.isFinite(bg.position?.y) || !Number.isFinite(bg.scale?.y)) return;
  const height = Math.abs(bg.scale.y) * layoutH;
  if (!(height > 1)) return;
  const centerY = (0.5 - bg.position.y) * layoutH;
  const currentTop = centerY - height / 2;
  const top = Math.max(8, bar.y - height - 8);
  const delta = currentTop - top;
  if (delta <= 1) return;
  const local = delta / layoutH;
  bg.position.y += local;
  if (text?.position) text.position.y += local;
}
function inputLabel() {
  if (pending.source === "vr") return "Controls: headset";
  if (pending.source === "tilt") return "Controls: phone tilt";
  return "Controls: keyboard";
}
function settingsNotes() {
  const lines = [];
  if (course?.seed != null) lines.push(`This hill was grown from ${course.seed}`);
  lines.push(inputLabel());
  if (partyClient?.code) lines.push(`Room ${partyClient.code}`);
  lines.push(`Release ${RELEASE.commit}`, RELEASE.date);
  return lines;
}
hudSystem.createWindow("race", {
  title: "STATUS",
  x: 16,
  y: 16,
  w: 308,
  h: 244,
  closeable: false,
  minimizable: true,
  scrollable: true,
});
if (window.innerWidth < 760 || window.innerHeight < 420) hudSystem.setWindowCollapsed("race", true);
let hudSkin = null;
function applyHudSkin(keys) {
  if (!hudSystem?.loadWindowSkinTextures || !hudSystem?.applyWindowSkinToWindows) return;
  if (!hudSkin) hudSkin = hudSystem.loadWindowSkinTextures("assets/hud/");
  hudSystem.applyWindowSkinToWindows(keys, hudSkin, { cornerSize: 40 });
}
applyHudSkin(["race", "settings", "help"]);

let lastNear = 0, nearUntil = 0;
function updateHud() {
  if (ride.nearMisses > lastNear) nearUntil = performance.now() + 1600;
  if (ride.nearMisses < lastNear) nearUntil = 0;
  lastNear = ride.nearMisses;
  const district = districtAt(course, ride.s);
  const traveled = Math.max(0, ride.s - START_S);
  const best = Math.max(0, ride.best - START_S);
  if (frameTime > 0) {
    frameRate = frameSamples / frameTime;
    frameSamples = 0;
    frameTime = 0;
  }
  const lines = [
    `${district.name} · ${district.time}`,
    `${Math.round(ride.speed * 3.6)} km/h    ${traveled.toFixed(0)} m    best ${best.toFixed(0)} m`,
  ];
  if (partyMode) {
    lines.push(`Riders: ${partySlots.map(row => row.displayName).filter(Boolean).join(", ")}`);
    if (gate === "countdown") lines.push(`Start in ${Math.ceil(countdownLeft(heldStartsAt, Date.now()))}`);
  }
  if (performance.now() < nearUntil) lines.push("Near miss  +15");
  else if (traveled < 30) lines.push("← → steer · ? help");
  if (gate==="solo") lines.push((course.seed===dailySeed?"Daily":"Sprint")+" · "+(pace||"1 km + endless"));
  lines.push(
    `Crashes ${ride.crashes}    bumps ${ride.bumps}`,
    `Near misses ${ride.nearMisses}    bonus ${Math.floor(ride.bonus || 0)}`,
  );
  if (isCoarse()) lines.unshift(tiltInput() ? "Tilt active · Tap Tilt to center" : "Hold level and tap Tilt");
  for (const line of tilt.note.split("\n")) {
    if (line) lines.unshift(line);
  }
  if (hillNote) {
    for (const line of hillNote.split("\n")) {
      if (line) lines.push(line);
    }
  }
  hudSystem.setWindowLines("race", lines);
}

function correctTouchDragYaw() {
  if (!dragIsTouch || yawAtFrameEnd == null || !look) return;
  const corrected = undoTouchYaw(yawAtFrameEnd, look.getYaw());
  if (Math.abs(wrapAngle(corrected - look.getYaw())) > 1e-6) look.setYaw(corrected);
}

function placeWorld(presenting,dt=0) {
  if (startLine) {
    const line = sampleCourse(course, START_S + 1.3);
    startLine.visible = gate !== "lobby";
    startLine.position.set(line.x, line.y + 0.04, line.z);
    startLine.scale.x = line.halfWidth * 2;
    applyFrame(startLine, line);
  }
  // A finger drag has to be turned around before face and steer read it.
  correctTouchDragYaw();
  const ejected = ride.eject;
  const followS = ejected ? ejected.bodyS : ride.s;
  const followOffset = ejected ? ejected.bodyOffset : ride.offset;
  posed = sampleCourse(course, followS);
  const dragging = !presenting && !!navigation?.isLookDragging;
  const thrown = !!(ejected && !ejected.bail && (
    Math.hypot(ejected.bodyAlong || 0, ejected.bodyLat || 0) > 1.4
    || Math.abs(ejected.bodySpin || 0) > 0.12
    || Math.abs(ejected.bodyRoll || 0) > 0.12
  ));
  // Positive yaw looks left. Face grows toward sample.right, so a leftward
  // drag decreases face and the next heading follows the body.
  // While the rider is tumbling, the lens follows that spin instead of the drag.
  if (ejected && !presenting && dragging && !thrown && lastHeading != null) {
    const yawDelta = wrapAngle(look.getYaw() - lastHeading);
    ejected.face = wrapAngle((ejected.face || 0) - yawDelta);
  }
  const facing = ejected
    ? walkerForward(posed.forward, posed.right, ejected.face || 0)
    : null;
  const courseHeading = garbageCanRaceYaw({ x: posed.forward.x, y: 0, z: posed.forward.z });
  // On foot, eject.face is the view and the walk. The right stick owns it.
  // In the can, heading stays on the course. The headset yaw is cancelled
  // below so a rider turned around in the room still looks along heading.
  const heading = facing
    ? garbageCanRaceYaw({ x: facing.x, y: 0, z: facing.z })
    : courseHeading;
  // A touch drag holds its pitch for the whole press. Zeroing it here
  // threw the walk stick away before sampleInput could read it.
  const fingerDown = ejected && !presenting && dragging && dragIsTouch;
  if (ejected && !presenting) {
    look.setYaw(heading);
    if (!fingerDown) look.setPitch(0);
    look.setRoll(0);
  } else if (lastHeading == null || presenting) {
    look.setYaw(heading);
    look.setPitch(0);
    look.setRoll(0);
  } else {
    const next = releasedLook({
      dragging,
      blend:chaseReturn(dt,dragging || ["Q","E","R","F"].some(key=>navigation?.keysDown.has(key)),ride.speed),
      heading,
      yaw: look.getYaw()+wrapAngle(heading-lastHeading),
      pitch: look.getPitch(),
      roll: look.getRoll(),
    });
    if (next.released) {
      look.setYaw(next.yaw);
      look.setPitch(next.pitch);
      look.setRoll(next.roll);
    } else {
      look.rotateYaw(wrapAngle(heading - lastHeading));
    }
  }
  lastHeading = heading;

  const view = VIEWS[viewIndex];
  const shoulder = Math.abs(followOffset) > posed.halfWidth ? 0.14 : 0;
  const bumpHop = Math.sin(Math.min(1, ride.bump) * Math.PI) * 0.22;
  const air = ejected ? 0 : (ride.hop || 0);
  const bodyAir = ejected ? (ejected.bodyHop || 0) : 0;
  const meshHop = (ejected ? 0 : bumpHop) + air;
  const viewHop = ejected ? bodyAir : bumpHop * 0.25 + Math.min(0.08, air * 0.15);
  const followX = posed.x + posed.right.x * followOffset;
  const followZ = posed.z + posed.right.z * followOffset;
  rider.setName(lobby.name());
  rider.setTuck?.(ejected ? 0 : Math.max(0, pending.throttle || 0));
  if (ejected) {
    const canSample = sampleCourse(course, ejected.canS);
    rider.placeApart({
      canSample,
      canOffset: ejected.canOffset,
      canSpin: ejected.canSpin,
      canTilt: ejected.canTilt,
      canHop: ejected.canHop,
      bodySample: posed,
      bodyOffset: followOffset,
      bodyHop: ejected.bodyHop || 0,
      bodySpin: ejected.bodySpin || 0,
      bodyRoll: ejected.bodyRoll || 0,
      facing,
      showPerson: presenting ? false : view.showPerson,
      moving: Math.hypot(pending.throttle || 0, pending.strafe || 0) > 0.08
        || Math.hypot(ejected.bodyAlong || 0, ejected.bodyLat || 0) > 0.35,
    });
  } else {
    const bank = Math.max(-0.35, Math.min(0.35, -ride.latVel * 0.05));
    rider.place(
      { ...posed, y: posed.y + shoulder },
      ride.offset,
      ride.spin,
      bank,
      meshHop,
      view.showPerson,
    );
  }
  rider.animate(elapsed);
  if (!ejected && meshHop < .025 && view.showPerson && rider.scrapeScale) {
    scrape.update(elapsed, ride.speed, ride.latVel, rider.scrapeScale);
  } else scrape.mesh.visible = false;

  if (presenting) {
    const sensed = Number(renderer?.xr?.getCamera?.()?.position?.y);
    if (Number.isFinite(sensed)) {
      if (vrSeatEye == null) vrSeatEye = sensed;
      else if (vrSeatEye === 0 && Math.abs(sensed) > 0.2) vrSeatEye = sensed;
    }
    const onFoot = !!ejected;
    const pitch = onFoot ? 0 : view.pitch;
    const eye = onFoot
      ? vrFootAnchor(
        { x: followX, y: posed.y + shoulder + viewHop, z: followZ },
        posed.right,
        posed.forward,
        vrSeatEye ?? 0,
      )
      : vrViewAnchor(
        { x: followX, y: posed.y + shoulder + view.pivot + viewHop, z: followZ },
        posed.right,
        posed.forward,
        view.cam,
        view.pitch,
        vrSeatEye ?? 0,
      );
    // look yaw stays the road (or the walk face). The node yaw cancels the
    // headset so the picture matches that heading. Set this after setYaw,
    // which writes the logical heading onto the node.
    const xrCam = renderer?.xr?.getCamera?.();
    const poseQ = xrCam?.quaternion;
    const poseP = xrCam?.position;
    const poseYaw = poseQ ? referenceYaw(poseQ.x, poseQ.y, poseQ.z, poseQ.w) : 0;
    const posePitch = poseQ ? referencePitch(poseQ.x, poseQ.y, poseQ.z, poseQ.w) : 0;
    const placed = vrPresentRig(eye, heading, poseYaw, pitch, poseP);
    if (playerYaw) playerYaw.rotation.set(0, placed.rigYaw, 0);
    // Aim the sphere at the locked look. The panels are 50° off that aim,
    // so the road stays in the middle. Root rotation stays 0 for the click.
    vrEyePitch = pitch + posePitch;
    hudMount.update({ yaw: poseYaw, pitch: vrEyePitch });
    holdVrPanels();
    player.position.set(placed.x, placed.y, placed.z);
    if (head) head.quaternion.set(placed.headX, placed.headY, placed.headZ, placed.headW);
    camera.position.set(0, 0, 0);
    camera.rotation.set(0, 0, 0);
  } else {
    hudMount.update();
    if (hudSystem?.hud?.root) hudSystem.hud.root.rotation.set(0, 0, 0);
    if (head) head.rotation.set(0, 0, 0);
    player.position.set(followX, posed.y + shoulder + view.pivot + viewHop, followZ);
    const kickScale = readExtreme() ? 0.35 : 0.012;
    const kick = ride.shake > 0.02 ? ride.shake * kickScale : 0;
    camera.position.set(
      view.cam[0] + (kick ? (Math.random() - 0.5) * kick : 0),
      view.cam[1] + (kick ? (Math.random() - 0.5) * kick : 0),
      view.cam[2],
    );
    const lens = tumbleLook({
      bodySpin: ejected ? ejected.bodySpin || 0 : 0,
      bodyRoll: ejected ? ejected.bodyRoll || 0 : 0,
      settled: !thrown,
      viewPitch: view.pitch,
    });
    camera.rotation.set(lens.pitch, 0, lens.roll);
    const fov = 70 + ride.speed * 0.35;
    if (Math.abs(camera.fov - fov) > 0.05) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    // Halo sizes this quad once, from the field of view at boot. A toss
    // drops speed to 0 and the view narrows, so the same quad sticks out
    // past the top-left and the title bar leaves the screen.
    fitHudToCamera();
  }

  daylight.sun.castShadow = renderer.shadowMap.enabled && !presenting;
  const lighting = daylight.apply(course, ride.s, player.position);
  materials.syncNight(lighting.night);
}

function fitHudToCamera() {
  const root = hudSystem?.hud?.root;
  if (!root || !camera) return;
  const distance = Math.abs(root.position.z);
  if (!(distance > 0.05)) return;
  const fovRad = THREE.MathUtils.degToRad(camera.fov);
  const viewH = 2 * distance * Math.tan(fovRad / 2);
  const aspect = camera.aspect > 0 ? camera.aspect : 1;
  root.scale.set(viewH * aspect, viewH, 1);
}

let wasOnFoot = false;
function sampleInput(presenting) {
  if (wasOnFoot !== !!ride.eject || held() || lobby.stylingOpen() || chatFocused() || typingInDom()) {
    navigation.autoWalk = false;
  }
  wasOnFoot = !!ride.eject;
  // An open dresser holds the can. Throttle 0 only coasts, so a moving shell
  // brakes until the panel closes. On foot, 0 plants the feet.
  if (lobby.stylingOpen()) {
    return {
      steer: 0,
      throttle: held() || ride.eject ? 0 : -1,
      jump: false,
      strafe: 0,
      source: pending.source,
    };
  }
  if (held() || chatFocused() || typingInDom()) {
    return { steer: 0, throttle: 0, jump: false, strafe: 0, source: pending.source };
  }
  const yawOffset = wrapAngle(look.getYaw() - (lastHeading ?? 0));
  const dragging = !!navigation?.isLookDragging;
  const finger = footDragStick({
    ejected: !!ride.eject,
    dragging,
    touch: dragIsTouch,
    pitch: look.getPitch(),
  });
  const lookSteer = dragging && !finger && isCoarse() && !tiltInput() && !presenting
    ? inputFromLook(yawOffset, look.getPitch())
    : null;
  const keys = inputFromKeys({
    keys: navigation.keysDown,
    autoWalk: navigation.autoWalk,
    lookSteer,
  });
  if (ride.eject) {
    keys.strafe = keys.steer;
    keys.steer = dragging ? 0 : onFootSteer(0, navigation.keysDown);
  } else {
    keys.strafe = 0;
  }
  if (finger && keys.throttle === 0) keys.throttle = finger.throttle;
  const sources = presenting && ride.eject ? xrInputSources(renderer.xr.getSession?.()) : null;
  const poseX = sources ? poseXFor(sources) : null;
  const leftStick = sources ? stickFromSources(sources, "left", poseX, stickLocks) : null;
  const rightStick = sources ? stickFromSources(sources, "right", poseX, stickLocks) : null;
  const vrStick = leftStick ? inputFromVrStick(leftStick.x, leftStick.y) : null;
  const selected = selectRideInput({
    presenting,
    ejected: !!ride.eject,
    hands: presenting ? readHands(controllers, camera) : null,
    vrStick,
    vrTurn: rightStick ? rightStick.x : 0,
    tilt: finger ? null : tiltInput(),
    keys,
    preferTilt: !finger && isCoarse() && !!tiltInput(),
  });
  selected.jump = onFootJump(navigation.keysDown);
  if (presenting && ride.eject && vrJumpDown(sources)) {
    selected.jump = true;
  }
  selected.strafe = footStrafe(selected.source, !!ride.eject, keys.strafe, selected.strafe);
  if (selected.source === "keys" && travelPace(navigation.keysDown) === 1) {
    const held = key => navigation.keysDown.has(key);
    if (held("W") || navigation.autoWalk || (ride.eject && held("S"))) selected.throttle *= .7;
    if (held("A") || held("D")) {
      if (ride.eject) selected.strafe *= .7;
      else selected.steer *= .7;
    }
  }
  if (presenting && ride.eject && selected.source !== "vr-walk") {
    selected.steer = inputFromVrTurn(rightStick ? rightStick.x : 0);
  }
  return selected;
}

let playMode;
function setRaceGate(next) {
  if (gate === next) return;
  gate = next;
  if (next === "solo" || next === "racing") {
    // One visit may include both modes. Never relabel prior elapsed seconds as
    // the latest mode; mark this visit mixed once it has used both.
    const mode = next === "solo" ? "solo" : "multiplayer";
    playMode = !playMode || playMode === mode ? mode : "mixed";
    usage.start(playMode);
  } else usage.pause();
}

function held() {
  return gate === "lobby" || gate === "waiting" || gate === "countdown";
}

function pressNew() {
  const onHill = gate === "waiting" || gate === "countdown" || gate === "racing" || gate === "solo";
  if (partyMode) leaveParty("Left the room.", { tellHost: true });
  if (onHill) {
    newHill();
    setRaceGate("solo");
    showHill("back");
    return;
  }
  rideAlone();
}

function newHill(nextSeed) {
  if (navigation) navigation.autoWalk = false;
  // Lean is relative to how the phone is held at the start of each hill.
  tilt.resetNeutral();
  const explicit = arguments.length > 0 && Number.isFinite(Number(nextSeed));
  if (!explicit && partyMode) leaveParty("Left the room.", { tellHost: true });
  const numeric = Number.isFinite(Number(nextSeed))
    ? (Number(nextSeed) >>> 0)
    : (Math.random() * 0xffffffff) >>> 0;
  course = createCourse(numeric || 1);
  town?.clear();
  const best = Math.max(ride.best, readBest());
  sprint=splitTimes(250,4);runTime=0;pace="";sprintDone=false;
  ride = createRideState(START_S);
  ride.best = best;
  seenCrash = 0;
  seenBumps = 0;
  seenBump = 0;
  scraps?.clear();
  persistedBest = best;
  lastHeading = null;
  pending = { steer: 0, throttle: 0, jump: false, strafe: 0, source: "keys" };
  api.frameErrors = checkCourseFrame(course);
  if (look && town) placeWorld(!!renderer?.xr?.isPresenting);
  updateHud();
}

function deviceFacts() {
  const width = window.screen?.width || window.innerWidth || 1000;
  const height = window.screen?.height || window.innerHeight || 1000;
  const userAgent = navigator.userAgent || "";
  return {
    userAgent,
    screenMin: Math.min(width, height),
    touchPoints: navigator.maxTouchPoints || 0,
    headset: /OculusBrowser|\bQuest\b/i.test(userAgent),
  };
}

function chatFocused() {
  return !!chatPanel?.isTyping?.();
}

function typingInDom() {
  const tag = document.activeElement?.tagName;
  return tag === "INPUT" || tag === "TEXTAREA";
}

function rememberSlots(rows) {
  partySlots = (rows || []).map((row) => ({
    slot: slotIndex(row),
    actor: row.actor || "",
    displayName: row.displayName || "",
    role: row.role || "",
  })).filter((row) => row.slot != null);
  partyClient.noteSlots(partySlots);
  if (partyMode !== "host") return;
  for (const row of partySlots) {
    if (row.slot === mySlot) continue;
    const waiting = sticksByActor.get(row.actor);
    if (!waiting) continue;
    const entry = ensureRemote(row.slot);
    entry.stick = waiting;
    noteLook(entry, waiting);
    sticksByActor.delete(row.actor);
    if (held()) continue;
    wakeRemote(entry);
    entry.lastStickAt = performance.now();
  }
}

function slotFromActor(actor) {
  const found = partySlots.find((row) => row.actor === actor);
  return found ? found.slot : null;
}

function wakeRemote(entry) {
  // Held at rest so an empty slot does not coast. The first stick starts it
  // at the same speed a new hill gives the local can.
  if (entry.lastStickAt !== 0) return;
  entry.state.speed = createRideState(entry.state.s).speed;
}

function noteLook(entry, event) {
  const look = acceptedLook(event);
  if (look) entry.look = look;
}

function lookFields(raw) {
  const look = acceptedLook(raw);
  if (!look) return {};
  return { ...look };
}

function nameForSlot(slot, entry) {
  if (slot === mySlot) return cleanName(lobby.name());
  return cleanName(entry?.name) || cleanName(partySlots.find((row) => row.slot === slot)?.displayName);
}

function wearLook() {
  if (!rideProps || !materials || !rider) return;
  const next = lobby.look();
  const key = lookKey(next);
  if (key === wornKey) return;
  const parent = rider.root.parent;
  const old = rider.root;
  const position = old.position.clone();
  const quaternion = old.quaternion.clone();
  const scale = old.scale.clone();
  rider.dispose?.();
  old.removeFromParent();
  rider = createRider(THREE, materials, rideProps, next);
  rider.root.add(scrape.mesh);
  rider.root.position.copy(position);
  rider.root.quaternion.copy(quaternion);
  rider.root.scale.copy(scale);
  wornKey = key;
  if (parent) parent.add(rider.root);
}

function ensureRemote(slot) {
  let entry = remoteRides.get(slot);
  if (!entry) {
    const state = createRideState(START_S);
    state.speed = 0;
    state.seenJump = 0;
    entry = { state, stick: null, lastStickAt: 0 };
    remoteRides.set(slot, entry);
  }
  return entry;
}

function dropSlot(slot) {
  if (slot == null) return;
  remoteRides.delete(slot);
  partySlots = partySlots.filter((row) => row.slot !== slot);
  partyClient.noteSlots(partySlots);
}

function openChat() {
  if (chatPanel || !hudSystem) return;
  chatPanel = createHudChatPanel({
    hudSystem,
    renderer,
    transport: tableEntry.transport,
    key: "race-chat",
    title: "RIDERS",
    x: 448,
    y: 16,
    w: 360,
    h: 260,
    composerHeight: 72,
    open: true,
  });
  applyHudSkin(["race-chat"]);
  hudSystem.bringToFront("race");
}

function leaveParty(message, { tellHost = false } = {}) {
  if (leavingParty) return;
  leavingParty = true;
  gameEntry++;
  partyMode = "";
  setRaceGate("lobby");
  heldStartsAt = "";
  heldCode = "";
  sawSnapshot = false;
  latestSnapshot = null;
  lastSnapshotAt = 0;
  partySlots = [];
  sticksByActor.clear();
  remoteRides.clear();
  shownSnapshot.clear();
  try {
    if (tellHost) void partyClient.leave().catch(error => {
      console.error("[gcr:leave]", error);
      lobby.setStatus(error.message);
    });
    arrivalReady = false;
    arrivalRequested = false;
    const ended = tableEntry;
    tableEntry = null;
    ended?.dispose();
    partyClient.stop();
    chatPanel?.dispose();
    chatPanel = null;
    remotes?.clear();
    lobby.setCountdown("");
    lobby.show();
    void renderer?.xr?.getSession?.()?.end();
    hillNote = "";
    lobby.setHillChrome("none");
    if (message) lobby.setStatus(message);
  } finally {
    leavingParty = false;
  }
}

function showHill(chrome, note = "") {
  lobby.hide();
  hillNote = typeof note === "string" ? note : "";
  lobby.setHillChrome(chrome);
  syncEnterVrButton();
}

function waitingNote() {
  if (gate !== "waiting") return "";
  return (deviceFacts().headset || enterVrSupported) && !renderer?.xr?.isPresenting
    ? "Press Enter VR to report in. Waiting for all riders."
    : "Waiting for all riders to arrive on the hill.";
}

function hillChrome() { return gate === "solo" ? "back" : "leave"; }

function rideAlone() {
  if (partyMode) leaveParty("", { tellHost: true });
  setRaceGate("solo");
  wearLook();
  if (!ride.eject) ride.speed = createRideState(START_S).speed;
  lobby.setCountdown("");
  showHill("back");
}

function backToLobby() {
  mountLobby();
  if (partyMode) leaveParty("", { tellHost: true });
  setRaceGate("lobby");
  holdAtLine(ride, START_S);
  hillNote = "";
  lobby.setCountdown("");
  lobby.show();
  void renderer?.xr?.getSession?.()?.end();
  syncEnterVrButton();
  lobby.setHillChrome("none");
}

function lineOffset(slot) {
  return (Number(slot) - 2.5) * 1.2;
}

function paintCountdown() {
  if (gate !== "countdown") {
    lobby.setCountdown("");
    return;
  }
  const left = countdownLeft(heldStartsAt, Date.now());
  if (left <= 0) {
    releaseLine();
    return;
  }
  lobby.setCountdown(String(Math.ceil(left)));
}

function releaseLine() {
  if (gate !== "countdown") return;
  setRaceGate("racing");
  hillNote = "";
  lobby.setCountdown("");
  lobby.setHillChrome("leave");
  if (!ride.eject) ride.speed = createRideState(START_S).speed;
  for (const entry of remoteRides.values()) {
    if (entry.stick && entry.lastStickAt === 0) {
      wakeRemote(entry);
      entry.lastStickAt = performance.now();
    }
  }
}

// The lobby keeps every seat until Magna starts the table. Only this handoff
// loads the hill; the server withholds startsAt until all players report in.
async function enterGame(handoff) {
  if (!handoff.table.instance) throw new Error("This game needs Magna's instance policy before it can start.");
  if (partyClient.code === handoff.table.code && partyMode) return;
  const entry = ++gameEntry;
  arrivalRequested = false;
  arrivalReady = false;
  partyMode = handoff.seat.role === "host" ? "host" : "player";
  mySlot = slotIndex(handoff.seat) ?? 0;
  lobby.setName(handoff.seat.displayName);
  try {
    applyTable(handoff.table);
    await partyClient.connect(handoff, magnaLobby.client);
    if (entry !== gameEntry || !partyMode || partyClient.code !== handoff.table.code) return;
    tableEntry = createGameEntry(handoff, { hooks: entryHooks(entry) });
    wearLook();
    openChat();
    // The scene is loaded and relay subscribed before reporting arrival.
    // Enter VR remains an explicit click; a headset cannot arrive in 2D.
    arrivalReady = true;
    await reportArrival();
  } catch (error) {
    if (entry !== gameEntry) return;
    leaveParty(error.message);
    throw error;
  }
}

// Arcade's entry owns the table from arrival on. A hook from an entry that
// has since been left is ignored.
function entryHooks(entry) {
  const current = () => entry === gameEntry && !!partyMode;
  const notes = {
    closed: "The room closed.",
    unseated: "Your table ended or your seat was removed.",
    left: "Left the room.",
    dropped: "You were dropped.",
    refused: "Access to this game room ended.",
  };
  return {
    entered(view) {
      if (current()) applyTable(view.table);
    },
    countdown({ startsAt, cancelled }) {
      if (!current()) return;
      if (cancelled) {
        leaveParty("The table returned to the lobby.");
        return;
      }
      applyTable({ ...partyClient.room, phase: "counting", startsAt });
    },
    start() {
      if (current()) releaseLine();
    },
    leave({ reason }) {
      if (!current() || reason === "leave" || reason === "disposed") return;
      leaveParty(notes[reason] || "The room closed.");
    },
    failure(error) {
      console.error("[gcr:entry]", error);
    },
  };
}

// Arrival is reported once. A failed arrival is terminal under
// @rb/arcade/entry: the rider returns to the lobby and gives up the seat.
async function reportArrival() {
  if (!arrivalReady || arrivalRequested || !tableEntry || gate === "lobby") return;
  if ((deviceFacts().headset || enterVrSupported) && !renderer?.xr?.isPresenting) {
    hillNote = waitingNote();
    syncEnterVrButton();
    return;
  }
  arrivalRequested = true;
  const entry = gameEntry;
  try {
    await tableEntry.enter();
  } catch (error) {
    if (entry !== gameEntry) return;
    console.error("[gcr:arrival]", error);
    leaveParty(error.message || "Could not report arrival.", { tellHost: true });
  }
}

function applyTable(next) {
  if (!next?.code || !partyMode) return;
  if (next.closed || !next.slots.some(row => row.actor === partyClient.actor) && partyClient.actor) {
    leaveParty("Your table ended or your seat was removed.");
    return;
  }
  if (next.phase === "waiting") {
    leaveParty("The table returned to the lobby.");
    return;
  }
  const first = heldCode !== next.code;
  if (first) {
    heldCode = next.code;
    heldStartsAt = "";
    sawSnapshot = false;
    latestSnapshot = null;
    remoteRides.clear();
    shownSnapshot.clear();
    newHill(Number(next.seed) >>> 0 || 1);
  }
  rememberSlots(next.slots);
  // startsAt is authoritative. Loading has no countdown and cannot release.
  if (next.startsAt) {
    heldStartsAt = next.startsAt;
    if (gate !== "racing") setRaceGate("countdown");
  } else {
    setRaceGate("waiting");
    holdAtLine(ride, START_S);
  }
  showHill(hillChrome(), waitingNote());
  if (partyClient.code) paintCountdown();
}

function beginLeave() {
  leaveParty("Left the room.", { tellHost: !!partyMode });
}

function onPartyEvent(event) {
  if (!event || event.kind === "probe" || event.type === "probe") return;
  if (event.kind === "transport-error") {
    leaveParty(event.message);
    return;
  }
  if (event.kind === "snapshot" && partyMode === "player") {
    latestSnapshot = event;
    lastSnapshotAt = performance.now();
    sawSnapshot = true;
    return;
  }
  if (event.kind === "joined") {
    rememberSlots(event.slots);
    const slot = slotIndex(event);
    if (partyMode === "host" && slot != null && slot !== mySlot) ensureRemote(slot);
    return;
  }
  if (event.kind === "stick" && partyMode === "host") {
    if (!event.actor || slotFromActor(event.actor) === mySlot) return;
    const slot = slotFromActor(event.actor);
    if (slot == null) {
      sticksByActor.set(event.actor, event);
      return;
    }
    sticksByActor.delete(event.actor);
    const entry = ensureRemote(slot);
    entry.stick = event;
    noteLook(entry, event);
    const named = cleanName(event.displayName);
    if (named) entry.name = named;
    if (held()) return;
    wakeRemote(entry);
    entry.lastStickAt = performance.now();
    return;
  }
  if (event.kind === "closed") {
    leaveParty(event.reason === "host-left" ? "The host left." : "The room closed.");
    return;
  }
  if (event.kind === "left") {
    const slot = slotFromActor(event.actor);
    if (slot === mySlot) leaveParty("Left the room.");
    else dropSlot(slot);
    return;
  }
  if (event.kind === "dropped") {
    const slot = slotIndex(event);
    if (slot === mySlot) leaveParty("You were dropped.");
    else dropSlot(slot);
    return;
  }
}

function noteHostSilence() {
  if (gate === "racing" && partyMode === "player" && sawSnapshot && hostWentSilent(lastSnapshotAt, performance.now())) {
    leaveParty("The host left.");
  }
}

function planRemoteFrame() {
  const now = performance.now();
  const planned = [];
  for (const [slot, entry] of [...remoteRides]) {
    if (entry.lastStickAt === 0) continue;
    const age = (now - entry.lastStickAt) / 1000;
    const command = stickCommand(entry.stick, age);
    if (!command) {
      remoteRides.delete(slot);
      continue;
    }
    planned.push({
      slot,
      entry,
      command,
      jump: takeJump(entry.state, command),
    });
  }
  return planned;
}

function stepPlannedRemote(planned, slice, hazards) {
  for (const row of planned) {
    if (!remoteRides.has(row.slot)) continue;
    const command = row.command;
    applyGuestFace(row.entry.state, command);
    stepRide(row.entry.state, {
      dt: slice,
      steer: command.steer || 0,
      throttle: command.throttle || 0,
      jump: row.jump,
      strafe: command.strafe || 0,
      feature: row.entry.look?.feature || "none",
      sample: sampleCourse(course, row.entry.state.s),
      canSample: row.entry.state.eject ? sampleCourse(course, row.entry.state.eject.canS) : null,
      hazards,
    });
    row.entry.state.events.length = 0;
  }
}

function resolvePlayers() {
  const bodies = contactsOf(ride, mySlot, true);
  for (const [slot, entry] of remoteRides) {
    bodies.push(...contactsOf(entry.state, slot, true));
  }
  if (bodies.length > 1) separatePack(bodies);
}

function guestSnapshotBodies() {
  const blockers = [];
  let mine = null;
  for (const pose of latestSnapshot?.riders || []) {
    const slot = slotIndex(pose);
    if (slot == null) continue;
    if (slot === mySlot) mine = pose;
    else blockers.push(...poseContacts(pose, slot));
  }
  return { mine, blockers };
}

function remoteBlockers(now) {
  const drawn = remotes?.poses?.(now) || [];
  const blockers = [];
  for (const pose of drawn) {
    const slot = slotIndex(pose);
    if (slot == null || slot === mySlot) continue;
    blockers.push(...poseContacts(pose, slot));
  }
  return blockers;
}

function easeLocalRider(step, now) {
  if (!latestSnapshot || held()) return;
  const mine = (latestSnapshot.riders || []).find((row) => slotIndex(row) === mySlot);
  if (!mine) return;
  const blockers = remoteBlockers(now);
  if (ride.eject && mine.ejected) {
    const canEased = easePose(
      { s: ride.eject.canS, offset: ride.eject.canOffset, speed: ride.eject.canSpeed || 0 },
      { s: mine.canS, offset: mine.canOffset, speed: mine.speed },
      step,
    );
    ride.eject.canS = canEased.s;
    ride.eject.canOffset = canEased.offset;
    // Walking writes bodyS directly, so bodyAlong stays near 0. The lead has
    // to see the stick the guest is holding or the host pose drags them back.
    const walk = Math.hypot((pending.throttle || 0) * WALK_SPEED, (pending.strafe || 0) * STRAFE_SPEED);
    const thrown = Math.hypot(ride.eject.bodyAlong || 0, ride.eject.bodyLat || 0);
    const bodyEased = easePose(
      { s: ride.eject.bodyS, offset: ride.eject.bodyOffset, speed: Math.max(walk, thrown) },
      { s: mine.bodyS, offset: mine.bodyOffset, speed: Math.max(walk, thrown) },
      step,
    );
    ride.eject.bodyS = bodyEased.s;
    ride.eject.bodyOffset = bodyEased.offset;
    ride.s = bodyEased.s;
    ride.offset = bodyEased.offset;
    settleGuestPrediction(ride, mine, blockers, mySlot);
    return;
  }
  const eased = easePose(ride, mine, step);
  applyRiderEase(ride, eased, mine, blockers);
}

function publishRemotePoses(now) {
  const live = new Set();
  if (partyMode === "host") {
    for (const [slot, entry] of remoteRides) {
      live.add(slot);
      remotes.show(slot, {
        ...poseOf(entry.state),
        ...lookFields(entry.look),
        displayName: nameForSlot(slot, entry),
      }, now, true);
    }
    remotes.retain(live);
    return;
  }
  if (partyMode !== "player" || !latestSnapshot) {
    remotes.retain(live);
    return;
  }
  for (const pose of latestSnapshot.riders || []) {
    const slot = slotIndex(pose);
    if (slot == null || slot === mySlot) continue;
    live.add(slot);
    if (pose !== shownSnapshot.get(slot)) {
      remotes.show(slot, {
        ...pose,
        displayName: cleanName(pose.displayName) || nameForSlot(slot),
      }, now);
      shownSnapshot.set(slot, pose);
    }
  }
  for (const slot of [...shownSnapshot.keys()]) {
    if (!live.has(slot)) shownSnapshot.delete(slot);
  }
  remotes.retain(live);
}

function sendParty(step) {
  if (gate !== "waiting" && gate !== "countdown" && gate !== "racing") return;
  if (partyMode === "player") {
    if (pending.jump && !jumpHeld) jumpSeq += 1;
    jumpHeld = !!pending.jump;
  } else {
    jumpHeld = false;
  }
  if (!partyMode) return;
  relaySendAt += step;
  if (relaySendAt < 0.05) return;
  relaySendAt = 0;
  if (partyMode === "player") {
    const resting = held();
    partyClient.sendStick({
      steer: resting ? 0 : pending.steer || 0,
      throttle: resting ? 0 : pending.throttle || 0,
      strafe: resting ? 0 : pending.strafe || 0,
      face: ride.eject ? Math.round((ride.eject.face || 0) * 100) / 100 : 0,
      jumpSeq,
      displayName: cleanName(lobby.name()),
      ...lookFields(lobby.look()),
    });
    return;
  }
  const riders = [{
    slot: mySlot,
    ...poseOf(ride),
    ...lookFields(lobby.look()),
    displayName: nameForSlot(mySlot),
  }];
  for (const [slot, entry] of remoteRides) {
    riders.push({
      slot,
      ...poseOf(entry.state),
      ...lookFields(entry.look),
      displayName: nameForSlot(slot, entry),
    });
  }
  partyClient.sendSnapshot({ riders, cars: town.fleet() });
}

function noteFrame() {
  const now = performance.now();
  if (lastFrameAt > 0) {
    const dt = (now - lastFrameAt) / 1000;
    if (dt > 0 && dt < 2) {
      frameSamples += 1;
      frameTime += dt;
    }
  }
  lastFrameAt = now;
}

function tick({ dt }) {
  noteFrame();
  api.stepCount += 1;
  const fixed = Number(api.fixedDt);
  tickBody(fixed > 0 ? fixed : dt);
}

function noteExtremeHit() {
  if (!scraps) return;
  if (!readExtreme()) {
    scraps.clear();
    seenCrash = ride.crashes;
    seenBumps = ride.bumps;
    seenBump = ride.bump;
    return;
  }
  const hit = ride.crashes > seenCrash
    || ride.bumps > seenBumps
    || (ride.bump >= 0.5 && seenBump < 0.5);
  seenCrash = ride.crashes;
  seenBumps = ride.bumps;
  seenBump = ride.bump;
  if (!hit) return;
  const sample = sampleCourse(course, ride.eject ? ride.eject.canS : ride.s);
  const offset = ride.eject ? ride.eject.canOffset : ride.offset;
  const side = Math.sign(offset) || Math.sign(ride.latVel) || 1;
  scraps.burst(sample, offset, side);
}

function tickBody(dt) {
  syncEnterVrButton();
  const presentingEarly = !!renderer.xr?.isPresenting;
  if (presentingEarly && !vrChromeOn) {
    captureVrDesktop();
    vrChromeOn = true;
  } else if (!presentingEarly && vrChromeOn) {
    restoreVrDesktop();
    vrChromeOn = false;
  }
  if (presentingEarly) holdVrPanels();
  const step = Math.min(Math.max(dt || 0, 0), 0.05);
  elapsed += step;
  sprintFrame(step,Math.max(0,ride.s-START_S));
  noteHostSilence();
  const presenting = !!renderer.xr?.isPresenting;
  const ejectedNow = ride.eject;
  const body = ejectedNow
    ? {
        s: ejectedNow.bodyS,
        offset: ejectedNow.bodyOffset,
        radius: FOOT_RADIUS,
        speed: Math.hypot(ejectedNow.bodyAlong || 0, ejectedNow.bodyLat || 0),
        onFoot: true,
      }
    : { s: ride.s, offset: ride.offset, radius: 0.5, speed: ride.speed };
  if (ejectedNow) {
    body.also = [{
      s: ejectedNow.canS,
      offset: ejectedNow.canOffset,
      radius: 0.55,
      speed: Math.hypot(ejectedNow.canSpeed || 0, ejectedNow.canLat || 0),
    }];
  }
  if (partyMode === "host") {
    const feet = [];
    for (const entry of remoteRides.values()) {
      const remote = entry.state.eject;
      if (!remote) continue;
      feet.push({
        s: remote.bodyS,
        offset: remote.bodyOffset,
        radius: FOOT_RADIUS,
        speed: Math.hypot(remote.bodyAlong || 0, remote.bodyLat || 0),
        onFoot: true,
      });
    }
    if (feet.length) body.feet = feet;
  }
  const focusS = ride.eject ? Math.max(ride.eject.bodyS, ride.eject.canS) : ride.s;
  let rideS = focusS;
  if (partyMode === "host") {
    for (const entry of remoteRides.values()) rideS = Math.min(rideS, entry.state.s);
  }
  if (held()) {
    const stagger = !!partyMode;
    const line = [{
      s: START_S,
      offset: stagger ? lineOffset(mySlot) : (ride.offset || 0),
      radius: 0.6,
    }];
    if (partyMode === "host") {
      for (const [slot, entry] of remoteRides) {
        line.push({
          s: START_S,
          offset: stagger ? lineOffset(slot) : (entry.state.offset || 0),
          radius: 0.6,
        });
      }
    }
    body.line = line;
  }
  if (partyMode === "player" && Array.isArray(latestSnapshot?.cars)) body.cars = latestSnapshot.cars;
  const hazards = town.update(course, rideS, step, elapsed, body);
  ride.events.length = 0;
  const slices = Math.max(1, Math.ceil(step / 0.02));
  const slice = step / slices;
  const planned = partyMode === "host" && !held() ? planRemoteFrame() : null;
  if (held()) {
    holdAtLine(ride, START_S);
    const stagger = !!partyMode;
    ride.offset = stagger ? lineOffset(mySlot) : 0;
    for (const [slot, entry] of remoteRides) {
      holdAtLine(entry.state, START_S);
      entry.state.offset = stagger ? lineOffset(slot) : 0;
    }
  } else {
    for (let index = 0; index < slices; index += 1) {
      stepRide(ride, {
        dt: slice,
        steer: pending.steer,
        throttle: pending.throttle,
        jump: pending.jump,
        strafe: pending.strafe || 0,
        feature: lobby.look()?.feature || "none",
        sample: sampleCourse(course, ride.s),
        canSample: ride.eject ? sampleCourse(course, ride.eject.canS) : null,
        hazards,
      });
      if (partyMode === "player" && latestSnapshot) {
        const { mine, blockers } = guestSnapshotBodies();
        if (remotes) blockers.push(...remoteBlockers(performance.now()));
        if (blockers.length) settleGuestPrediction(ride, mine, blockers, mySlot);
      }
      if (planned) {
        stepPlannedRemote(planned, slice, hazards);
        resolvePlayers();
      }
    }
  }
  town.noteHits(ride.events);
  noteExtremeHit();
  scraps?.step(step, course);
  let guestPoseAt = 0;
  if (partyMode === "player" && !held()) {
    guestPoseAt = performance.now();
    if (remotes) publishRemotePoses(guestPoseAt);
    easeLocalRider(step, guestPoseAt);
  }
  sound.update({
    dt: step,
    ride,
    hazards,
    throttle: pending.throttle || 0,
    seed: course.seed,
  });
  if (ride.best > persistedBest) {
    persistedBest = ride.best;
    writeBest(persistedBest);
  }
  placeWorld(presenting,step);
  if (partyMode && remotes) {
    const now = guestPoseAt || performance.now();
    if (!guestPoseAt) publishRemotePoses(now);
    remotes.place(course, now, elapsed);
  }
  hudTimer += step;
  if (hudTimer >= 0.2) {
    hudTimer = 0;
    updateHud();
  }
  graphicsPanel?.prepare();
  renderHudFrame({ renderer, scene, camera, dt: step, hudSystem, navigation });
  hudSystem.syncHotbarWindowSize?.();
  liftHotbarTooltip();
  placeHelp();
  graphicsPanel?.afterHud();
  placeSettings();
  if (presenting) holdVrPanels();
  paintCountdown();
  pending = sampleInput(presenting);
  sendParty(step);
  yawAtFrameEnd = look.getYaw();
  api.ready = api.frameErrors.length === 0 && api.ribbonErrors.length === 0;
  hideSplash();
}

function hideSplash() {
  const splash = document.getElementById("splash");
  if (!splash || splash.classList.contains("is-gone")) return;
  splash.classList.add("is-gone");
  const remove = () => splash.remove();
  splash.addEventListener("transitionend", remove, { once: true });
  window.setTimeout(remove, 700);
}

window.addEventListener("resize", () => {
  // Three ignores a size change while a headset is presenting and warns.
  // The headset owns the framebuffer until the session ends.
  if (renderer?.xr?.isPresenting) return;
  camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  hudSystem.handleResize?.();
});

placeWorld(false);
yawAtFrameEnd = look.getYaw();
updateHud();
town.update(course, ride.s, 0, 0, { s: ride.s, offset: ride.offset, radius: 0.5 });

partyClient.onRelay(onPartyEvent);
function mountLobby() {
  if (magnaLobby) return;
  magnaLobby = lobby.mount({
    game: "garbage-can-race",
    name: "Garbage Can Race",
    art: "./docs/hero.png",
    baseUrl: `${playBase(window.location.search)}/api/play`,
    site: playSite(window.location.hostname) || undefined,
    canHost: () => canHostDevice(deviceFacts()),
    hostDisabledReason: "A phone cannot host. Join a table from here.",
    onStart: enterGame,
  });
}
if (wantsSolo(window.location.search)) rideAlone();
else mountLobby();
showDaily();
window.addEventListener("pagehide", () => {
  partyClient.stop();
  magnaLobby?.destroy();
});

startAnimationLoop({
  renderer,
  THREE,
  maxDelta: 0.05,
  onFrame(payload) {
    try {
      tick(payload);
    } catch (error) {
      api.errors.push(error?.stack || String(error));
      console.error(error);
    }
  },
});
