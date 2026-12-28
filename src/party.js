// A party on one hill. The browser never names a topic. Sticks go up,
// poses come down, and solo play does not open either channel.

import { createPackSeparation } from "@rb/arcade/racing";
import { FOOT_RADIUS } from "./constants.js";


export const GAME = "garbage-can-race";

// How everyone else sees each slot. The local can stays the default green; createRider only uses these when a look is passed.
export const SLOT_LOOKS = [
  { shirtRand: 0.02, can: 0xc23b3b },
  { shirtRand: 0.3, can: 0x2f6fbf },
  { shirtRand: 0.42, can: 0xe0a100 },
  { shirtRand: 0.55, can: 0x7a4ea3 },
  { shirtRand: 0.67, can: 0xefefef },
  { shirtRand: 0.8, can: 0x222831 },
];

const REACH = 1.15;
const PACK_RADIUS = REACH / 2;
// Start lanes are 1.2 m apart, just outside the 1.15 m contact, so a
// straight segment misses the rider beside you. The other fork is
// several meters away and must still be a legal pass.
const ORDER_LANE = REACH + 0.75;

export function playBase(search = "") {
  const text = String(search || "");
  const params = new URLSearchParams(text.startsWith("?") ? text.slice(1) : text);
  const raw = params.get("play");
  if (raw == null || raw === "") return "";
  return String(raw).replace(/\/$/, "");
}

// API Gateway never sees the visitor's Host, so a page on Games in Bloom has to name
// the tenant. A local page leaves this blank and stays on the local play site.
export function playSite(hostname = "") {
  const host = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
  if (host === "gamesinbloom.com" || host === "www.gamesinbloom.com") return "gamesinbloom";
  return "";
}

// The homepage Solo Play button opens the hill already rolling. The plain
// address, and an explicit solo=0, stay on the lobby for Multiplayer.
export function wantsSolo(search = "") {
  const text = String(search || "");
  const params = new URLSearchParams(text.startsWith("?") ? text.slice(1) : text);
  if (!params.has("solo")) return false;
  const value = String(params.get("solo") || "").trim().toLowerCase();
  return value === "" || value === "1" || value === "true" || value === "yes";
}

export function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function slotIndex(row) {
  const value = Number(row?.slot ?? row?.index);
  return Number.isFinite(value) ? value : null;
}

export function poseOf(ride) {
  const ejected = ride?.eject || null;
  return {
    s: round2(ride?.s),
    offset: round2(ride?.offset),
    speed: round2(ride?.speed),
    spin: round2(ejected ? ejected.canSpin : ride?.spin),
    hop: round2(ejected ? ejected.canHop : ride?.hop),
    ejected: !!ejected,
    canS: round2(ejected ? ejected.canS : ride?.s),
    canOffset: round2(ejected ? ejected.canOffset : ride?.offset),
    bodyS: round2(ejected ? ejected.bodyS : ride?.s),
    bodyOffset: round2(ejected ? ejected.bodyOffset : ride?.offset),
    face: round2(ejected ? ejected.face || 0 : 0),
  };
}

export function easePose(local, remote, step) {
  const ds = (Number(remote?.s) || 0) - (Number(local?.s) || 0);
  const dOffset = (Number(remote?.offset) || 0) - (Number(local?.offset) || 0);
  const gap = Math.hypot(ds, dOffset);
  if (gap > 12) {
    return { s: Number(remote?.s) || 0, offset: Number(remote?.offset) || 0, speed: Number(remote?.speed) || 0 };
  }
  // The guest already walked this step. The host pose is a round trip behind
  // that walk. A fast can still eases once the gap is more than a short lead,
  // so a real miss is not ignored.
  const speed = Math.max(Math.abs(Number(local?.speed) || 0), Math.abs(Number(remote?.speed) || 0));
  const lead = 0.8 + Math.min(speed, 8) * 0.35;
  if (gap < lead) {
    return {
      s: Number(local?.s) || 0,
      offset: Number(local?.offset) || 0,
      speed: Number(local?.speed) || 0,
    };
  }
  const blend = Math.min(1, Math.max(0, Number(step) || 0) * 4);
  const mix = (from, to) => (Number(from) || 0) + ((Number(to) || 0) - (Number(from) || 0)) * blend;
  return {
    s: mix(local?.s, remote?.s),
    offset: mix(local?.offset, remote?.offset),
    speed: mix(local?.speed, remote?.speed),
  };
}

// The rider owns the facing they are looking. The server uses it for the
// step instead of a face that was never turned.
export function applyGuestFace(state, command) {
  if (!state?.eject) return;
  const face = Number(command?.face);
  if (!Number.isFinite(face)) return;
  state.eject.face = face;
}

// Arcade owns the circle solve. This keeps the game's bump and the same
// course frame: s along the hill, offset across it. A frozen body stays
// put. A person and their own loose can share an owner and do not shove.
const pack = createPackSeparation({
  radius: PACK_RADIUS,
  stiffness: 1,
  maxPush: Infinity,
  timestep: 1 / 60,
  passes: 4,
  onContact(body) {
    if (Number.isFinite(body.bump)) body.bump = Math.max(body.bump, 0.5);
  },
});

export function separatePack(riders) {
  const list = riders || [];
  pack.separate(list);
  return list;
}

function radiusOf(body) {
  return Number.isFinite(body?.radius) ? Number(body.radius) : PACK_RADIUS;
}

// Circles bound to one ride. A seated rider is one can. A rider who hopped
// out is a person plus a loose can, and those two do not collide.
export function contactsOf(state, owner, movable = true) {
  if (!state) return [];
  const eject = state.eject;
  if (!eject) {
    return [{
      owner,
      movable,
      radius: PACK_RADIUS,
      get s() { return state.s; },
      set s(value) { state.s = value; },
      get offset() { return state.offset; },
      set offset(value) { state.offset = value; },
      get speed() { return state.speed; },
      set speed(value) { state.speed = value; },
      get latVel() { return state.latVel || 0; },
      set latVel(value) { state.latVel = value; },
      get bump() { return state.bump || 0; },
      set bump(value) { state.bump = value; },
    }];
  }
  return [
    {
      owner,
      movable,
      radius: FOOT_RADIUS,
      get s() { return eject.bodyS; },
      set s(value) { eject.bodyS = value; state.s = value; },
      get offset() { return eject.bodyOffset; },
      set offset(value) { eject.bodyOffset = value; state.offset = value; },
      get speed() { return eject.bodyAlong || 0; },
      set speed(value) { eject.bodyAlong = value; },
      get latVel() { return eject.bodyLat || 0; },
      set latVel(value) { eject.bodyLat = value; },
    },
    {
      owner,
      movable,
      radius: PACK_RADIUS,
      get s() { return eject.canS; },
      set s(value) { eject.canS = value; },
      get offset() { return eject.canOffset; },
      set offset(value) { eject.canOffset = value; },
      get speed() { return eject.canSpeed || 0; },
      set speed(value) { eject.canSpeed = value; },
      get latVel() { return eject.canLat || 0; },
      set latVel(value) { eject.canLat = value; },
    },
  ];
}

export function poseContacts(pose, owner) {
  if (!pose) return [];
  if (pose.ejected) {
    return [
      frozenContact(owner, pose.bodyS, pose.bodyOffset, FOOT_RADIUS, 0, 0),
      frozenContact(owner, pose.canS, pose.canOffset, PACK_RADIUS, pose.speed, 0),
    ];
  }
  return [frozenContact(owner, pose.s, pose.offset, PACK_RADIUS, pose.speed, 0)];
}

function frozenContact(owner, s, offset, radius, speed, latVel) {
  return {
    owner,
    movable: false,
    radius,
    s: Number(s) || 0,
    offset: Number(offset) || 0,
    speed: Number(speed) || 0,
    latVel: Number(latVel) || 0,
  };
}

// Keep this can on the server's pose without sliding through another rider.
// The course pair (s, offset) is the same frame separatePack uses. A guest
// who predicted past a nearby rider, while the host still has them behind,
// snaps back even when the straight segment misses that rider.
export function applyRiderEase(state, eased, target, blockers) {
  if (!state) return state;
  const blocks = Array.isArray(blockers) ? blockers : [];
  const targetS = Number(target?.s) || 0;
  const targetOffset = Number(target?.offset) || 0;
  const overlapping = circleHits(state.s, state.offset, PACK_RADIUS, blocks);
  const targetBlocked = circleHits(targetS, targetOffset, PACK_RADIUS, blocks);
  const pathBlocked = segmentHits(state.s, state.offset, targetS, targetOffset, PACK_RADIUS, blocks);
  const orderBlocked = !targetBlocked && (
    crossedAhead(state.s, state.offset, targetS, targetOffset, blocks)
    || crossedAhead(Number(eased?.s) || 0, Number(eased?.offset) || 0, targetS, targetOffset, blocks)
  );
  if (!targetBlocked && (overlapping || pathBlocked || orderBlocked)) {
    state.s = targetS;
    state.offset = targetOffset;
    state.speed = Number(target?.speed) || 0;
    return state;
  }
  state.s = Number(eased?.s) || 0;
  state.offset = Number(eased?.offset) || 0;
  state.speed = Number(eased?.speed) || 0;
  separatePack([...contactsOf(state, state.owner ?? "local", true), ...blocks]);
  return state;
}

// Guest slices run before the ease. Stop that prediction from crossing a
// nearby rider the host still has this can behind, then let the ease pull
// the rest of the way. Same-sign sides stay free so a real pass can finish.
export function settleGuestPrediction(state, target, blockers, owner = "local") {
  const blocks = Array.isArray(blockers) ? blockers : [];
  if (!state || !blocks.length) return state;
  separatePack([...contactsOf(state, owner, true), ...blocks]);
  holdCourseOrder(state, target, blocks);
  separatePack([...contactsOf(state, owner, true), ...blocks]);
  return state;
}

function holdCourseOrder(state, target, blocks) {
  if (!state || !target) return;
  if (state.eject) {
    if (!target.ejected) return;
    clampAhead(state.eject, "bodyS", "bodyOffset", "bodyAlong", Number(target.bodyS) || 0, Number(target.bodyOffset) || 0, blocks);
    clampAhead(state.eject, "canS", "canOffset", "canSpeed", Number(target.canS) || 0, Number(target.canOffset) || 0, blocks);
    state.s = state.eject.bodyS;
    state.offset = state.eject.bodyOffset;
    return;
  }
  clampAhead(state, "s", "offset", "speed", Number(target.s) || 0, Number(target.offset) || 0, blocks);
}

function clampAhead(body, sKey, offsetKey, speedKey, targetS, targetOffset, blocks) {
  const fromS = Number(body[sKey]) || 0;
  const offset = Number(body[offsetKey]) || 0;
  let cap = Infinity;
  let matchSpeed = 0;
  for (const block of blocks) {
    const blockS = Number(block.s) || 0;
    const blockOffset = Number(block.offset) || 0;
    if (!(targetS < blockS && fromS > blockS)) continue;
    const gap = Math.min(Math.abs(offset - blockOffset), Math.abs(targetOffset - blockOffset));
    if (gap > ORDER_LANE) continue;
    const next = blockS - 1e-3;
    if (next < cap) {
      cap = next;
      matchSpeed = Number(block.speed) || 0;
    }
  }
  if (cap === Infinity) return;
  body[sKey] = cap;
  if ((Number(body[speedKey]) || 0) > matchSpeed) body[speedKey] = matchSpeed;
}

// True when `from` is downhill of a nearby rider and the host pose is still
// uphill of that rider. Looking back up the hill is what makes course-relative
// A/D feel reversed on the guest's screen.
function crossedAhead(fromS, fromOffset, targetS, targetOffset, blocks) {
  const from = Number(fromS) || 0;
  const target = Number(targetS) || 0;
  for (const block of blocks) {
    const blockS = Number(block.s) || 0;
    if (!(target < blockS && from > blockS)) continue;
    const blockOffset = Number(block.offset) || 0;
    const gap = Math.min(
      Math.abs((Number(fromOffset) || 0) - blockOffset),
      Math.abs((Number(targetOffset) || 0) - blockOffset),
    );
    if (gap <= ORDER_LANE) return true;
  }
  return false;
}

function circleHits(s, offset, radius, blocks) {
  for (const block of blocks) {
    const reach = radius + radiusOf(block);
    const ds = (Number(block.s) || 0) - (Number(s) || 0);
    const dOffset = (Number(block.offset) || 0) - (Number(offset) || 0);
    if (ds * ds + dOffset * dOffset < reach * reach) return true;
  }
  return false;
}

function segmentHits(s0, offset0, s1, offset1, radius, blocks) {
  const abS = (Number(s1) || 0) - (Number(s0) || 0);
  const abOffset = (Number(offset1) || 0) - (Number(offset0) || 0);
  const len2 = abS * abS + abOffset * abOffset;
  for (const block of blocks) {
    const reach = radius + radiusOf(block);
    let t = 0;
    if (len2 > 1e-8) {
      t = (((Number(block.s) || 0) - (Number(s0) || 0)) * abS
        + ((Number(block.offset) || 0) - (Number(offset0) || 0)) * abOffset) / len2;
      t = Math.max(0, Math.min(1, t));
    }
    const ds = (Number(s0) || 0) + abS * t - (Number(block.s) || 0);
    const dOffset = (Number(offset0) || 0) + abOffset * t - (Number(block.offset) || 0);
    if (ds * ds + dOffset * dOffset < reach * reach) return true;
  }
  return false;
}

// This page guesses a crash, a hop out and a climb back in before the server
// has said so. Its answer takes a round trip, so a guess stands this long.
export const FOOTING_MS = 700;

// Are the rider here and on the server both in the can, or both out of it?
// While a guess may still prove right, false: do not pull one towards the
// other. After that the server's word is taken, whole.
export function matchFooting(ride, mine, now) {
  if (!ride || !mine) return false;
  if (!!ride.eject === !!mine.ejected) {
    ride.footingSince = null;
    return true;
  }
  ride.footingSince ??= now;
  if (now - ride.footingSince < FOOTING_MS) return false;
  ride.footingSince = null;
  const of = (key) => Number(mine[key]) || 0;
  ride.latVel = 0;
  if (mine.ejected) {
    ride.eject = {
      canS: of("canS"), canOffset: of("canOffset"), canSpeed: 0, canLat: 0, canHop: of("hop"), canVy: 0, canSpin: of("spin"), canTilt: 0,
      bodyS: of("bodyS"), bodyOffset: of("bodyOffset"), bodyAlong: 0, bodyLat: 0, bodyHop: 0, bodyVy: 0, bodySpin: 0, bodyRoll: 0,
      face: of("face"),
    };
    ride.s = ride.eject.bodyS;
    ride.offset = ride.eject.bodyOffset;
    ride.speed = 0;
  } else {
    ride.eject = null;
    ride.s = of("s");
    ride.offset = of("offset");
    ride.speed = of("speed");
    ride.spin = of("spin");
    // What this page saw them hit may still be there.
    ride.invuln = Math.max(ride.invuln || 0, 1);
  }
  return true;
}

export function takeJump(state, stick) {
  const next = Number(stick?.jumpSeq) || 0;
  const seen = Number(state?.seenJump) || 0;
  const jump = next !== 0 && next !== seen;
  if (next !== 0 && state) state.seenJump = next;
  return jump;
}

export function stickCommand(stick, ageSeconds) {
  if (!stick) return { steer: 0, throttle: 0, strafe: 0, jumpSeq: 0, hold: true };
  const age = Number(ageSeconds) || 0;
  if (age >= 8) return null;
  if (age >= 1.5) return { ...stick, steer: 0, throttle: 0, strafe: 0 };
  return stick;
}

// Seconds until the server's start instant. Zero once that clock has passed.
export function countdownLeft(startsAt, nowMs) {
  const at = Date.parse(String(startsAt || ""));
  if (!Number.isFinite(at)) return 0;
  return Math.max(0, (at - Number(nowMs)) / 1000);
}

// Where a slot waits on the start line, across the street.
export function lineOffset(slot) {
  return (Number(slot) - 2.5) * 1.2;
}

// Keep a can on the start line. This only writes s and speed. It does not
// pick a heading, a yaw, or a new frame.
export function holdAtLine(ride, startS) {
  if (!ride) return ride;
  const line = Number(startS) || 0;
  ride.s = line;
  ride.speed = 0;
  const ejected = ride.eject;
  if (ejected) {
    ejected.canS = line;
    ejected.bodyS = line;
    ejected.canSpeed = 0;
    ejected.canLat = 0;
    ejected.bodyAlong = 0;
    ejected.bodyLat = 0;
  }
  return ride;
}

export function lerpPose(from, to, t) {
  if (!from || !to || !!from.ejected !== !!to.ejected) return { ...to };
  const blend = Math.min(1, Math.max(0, Number(t) || 0));
  const mix = (a, b) => (Number(a) || 0) + ((Number(b) || 0) - (Number(a) || 0)) * blend;
  return {
    ...to,
    s: mix(from.s, to.s),
    offset: mix(from.offset, to.offset),
    speed: mix(from.speed, to.speed),
    spin: mix(from.spin, to.spin),
    hop: mix(from.hop, to.hop),
    canS: mix(from.canS, to.canS),
    canOffset: mix(from.canOffset, to.canOffset),
    bodyS: mix(from.bodyS, to.bodyS),
    bodyOffset: mix(from.bodyOffset, to.bodyOffset),
    face: mixAngle(from.face, to.face, blend),
    ejected: !!to.ejected,
  };
}

function mixAngle(from, to, blend) {
  const start = Number(from) || 0;
  const end = Number(to) || 0;
  const turn = Math.atan2(Math.sin(end - start), Math.cos(end - start));
  return start + turn * blend;
}

// The stick/pose relay for one table. Entry, table state, arrival and the
// RIDERS chat come from @rb/arcade/entry over the same handoff; this socket
// only carries the game's own sticks and poses (and the room events Magna
// fans out on it).
//
// A connection that drops during a race is opened again with a new ticket.
// One can also die without closing, as when a phone changes networks: then
// nothing arrives, and after SILENCE_MS it is opened again all the same. The
// server keeps a rider's place, so they may be away for RECONNECT_MS. Only
// time this page was awake counts: a phone that slept for a minute tries again.
export const RECONNECT_MS = 45000;
export const SILENCE_MS = 3000;
const RETRY_MS = 500;
// A dead network can leave a try hanging for minutes.
const TRY_MS = 5000;
const WATCH_MS = 500;

export function createPartyClient({
  version = "", WebSocket: Socket = globalThis.WebSocket,
  reconnectMs = RECONNECT_MS, silenceMs = SILENCE_MS, retryMs = RETRY_MS, tryMs = TRY_MS, watchMs = WATCH_MS,
} = {}) {
  let handoff = null, client = null, room = null, socket = null;
  let beat = null, retry = null, watch = null, generation = 0, tries = 0, seq = 0;
  // lost: the connection closed. heard: the race has spoken, so silence means something.
  let lost = false, heard = false, awayMs = 0, quietMs = 0;
  const relayListeners = new Set();
  const emit = event => { for (const listener of relayListeners) listener(event); };
  function letGo() {
    clearInterval(beat); beat = null;
    const previous = socket; socket = null;
    previous?.close();
  }
  function halt() {
    generation++;
    clearInterval(watch); watch = null;
    clearTimeout(retry); retry = null;
    letGo();
  }
  function stop() {
    halt();
    handoff = null; client = null; room = null;
  }
  // Resolves when the relay is open. A newer try, or stop(), makes this one void.
  async function open(current, mine) {
    const isVoid = () => current !== generation || mine !== tries;
    const ticket = await client.request(`/rooms/${encodeURIComponent(room.code)}/relay-ticket`, { version });
    if (isVoid()) return;
    const relay = new Socket(ticket.url, ["magna-realtime", `magna-ticket.${ticket.ticket}`]);
    socket = relay;
    relay.addEventListener("message", message => {
      if (current !== generation || socket !== relay) return;
      let payload;
      try { payload = JSON.parse(String(message.data)); } catch { return; }
      if (payload.type !== "event" || payload.event?.kind === "probe") return;
      if (payload.event?.kind === "snapshot") { heard = true; awayMs = quietMs = 0; }
      emit(payload.event);
    });
    if (relay.readyState !== 1) await new Promise((resolve, reject) => {
      relay.addEventListener("open", resolve, { once: true });
      relay.addEventListener("error", () => reject(new Error("The race relay could not connect.")), { once: true });
      relay.addEventListener("close", () => reject(new Error("The race relay closed.")), { once: true });
    });
    if (isVoid()) return;
    relay.send(JSON.stringify({ action: "subscribe" }));
    relay.addEventListener("close", () => {
      if (current !== generation || socket !== relay) return;
      lost = true;
      reopen(current, "dropped");
    });
    lost = false;
    quietMs = 0;
    if (!heard) awayMs = 0;
    clearInterval(beat);
    beat = setInterval(() => {
      if (relay.readyState === 1) relay.send(JSON.stringify({ action: "heartbeat" }));
    }, 60000);
  }
  function giveUp(error) {
    halt();
    console.error("[gcr:party]", error);
    emit({ kind: "transport-error", message: "The race relay disconnected. Return to the lobby to rejoin." });
  }
  function reopen(current, why) {
    console.warn(`[gcr:party] the race relay ${why}; reconnecting`);
    quietMs = 0;
    const attempt = async () => {
      if (current !== generation) return;
      const mine = ++tries;
      letGo();
      clearTimeout(retry);
      retry = setTimeout(attempt, tryMs);
      try {
        await open(current, mine);
        if (current === generation && mine === tries) { clearTimeout(retry); retry = null; }
      } catch (error) {
        if (current !== generation || mine !== tries) return;
        // The table refused this rider. Too many tries at once is no refusal.
        if (error?.status >= 400 && error.status < 500 && error.status !== 429) { giveUp(error); return; }
        clearTimeout(retry);
        retry = setTimeout(attempt, retryMs);
      }
    };
    void attempt();
  }
  function watchOver(current) {
    let last = Date.now();
    clearInterval(watch);
    watch = setInterval(() => {
      const now = Date.now(), awake = Math.min(Math.max(0, now - last), watchMs * 2);
      last = now;
      if (!lost && !heard) return;
      awayMs += awake;
      quietMs += awake;
      if (awayMs >= reconnectMs) giveUp(new Error("The race could not be reached again."));
      else if (!lost && !retry && quietMs >= silenceMs) reopen(current, "went silent");
    }, watchMs);
  }
  async function connect(next, playClient) {
    stop();
    const current = generation;
    handoff = next; client = playClient; room = next.table;
    lost = heard = false;
    awayMs = quietMs = 0;
    try {
      await open(current, ++tries);
      if (current === generation) watchOver(current);
    }
    catch (error) {
      if (current === generation) stop();
      throw error;
    }
  }
  function sendRelay(body) {
    if (!socket || socket.readyState !== 1 || !handoff) return false;
    socket.send(JSON.stringify({ action: "relay", body }));
    return true;
  }
  return {
    connect, stop,
    get room() { return room; },
    get code() { return room?.code || ""; },
    get actor() { return handoff?.identity.actor || ""; },
    get you() { return handoff?.seat || null; },
    noteSlots(slots) { if (room) room = { ...room, slots }; },
    async leave() { if (room) await client.action(room.code, "leave"); },
    sendStick(stick) { return sendRelay({ kind: "stick", seq: ++seq, ...stick }); },
    onRelay(listener) { relayListeners.add(listener); return () => relayListeners.delete(listener); },
  };
}
