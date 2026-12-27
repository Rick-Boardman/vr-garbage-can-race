// The race as Magna's room server plays it, so no rider's browser holds it and
// it goes on when any of them leaves. The driving, traffic and collisions are
// the game's own; nothing here is drawn. Built by scripts/build-server.mjs for
// Core's tools/estate-rooms/games, whose runner.mjs describes this interface.
import * as THREE from "three";
import { FOOT_RADIUS, START_S } from "./constants.js";
import { createCourse, sampleCourse } from "./course.js";
import { createRideState, stepRide } from "./drive.js";
import { acceptedLook, cleanName } from "./looks.js";
import { createMaterials } from "./materials.js";
import { applyGuestFace, contactsOf, holdAtLine, lineOffset, poseOf, separatePack, stickCommand, takeJump } from "./party.js";
import { createProps } from "./props.js";
import { createTown } from "./town.js";

export const stepsPerSecond = 40;
export const snapshotsPerSecond = 20;

// Signs and paint are drawn on canvases nobody will see here.
globalThis.document ??= {
  createElement() {
    const canvas = { width: 32, height: 32 };
    const context = new Proxy({}, {
      get: (_target, key) => (key === "measureText" ? () => ({ width: 12 }) : () => context),
      set: () => true,
    });
    canvas.getContext = () => context;
    return canvas;
  },
};
const materials = createMaterials(THREE);
const props = createProps(THREE, materials);

function circle(state) {
  const out = state.eject;
  if (!out) return { s: state.s, offset: state.offset, radius: 0.5, speed: state.speed };
  return {
    s: out.bodyS,
    offset: out.bodyOffset,
    radius: FOOT_RADIUS,
    speed: Math.hypot(out.bodyAlong || 0, out.bodyLat || 0),
    onFoot: true,
    also: [{
      s: out.canS,
      offset: out.canOffset,
      radius: 0.55,
      speed: Math.hypot(out.canSpeed || 0, out.canLat || 0),
    }],
  };
}

export function open({ seed, saved }) {
  const course = createCourse(Number(seed) >>> 0 || 1);
  const town = createTown(THREE, new THREE.Scene(), materials, props);
  const riders = new Map();
  let startsAt = null;
  let slots = [];
  let clock = saved?.clock || 0;
  let released = !!saved?.released;
  let cars = saved?.cars || null;
  for (const row of saved?.riders || []) {
    riders.set(row.actor, { ...row, state: { ...createRideState(START_S), ...row.state, events: [] }, at: clock, here: false });
  }

  const seatOf = (actor) => slots.find((row) => row.actor === actor);

  // Who is on the hill now. One whose tab sleeps sends nothing: after 8 seconds
  // their can waits where it is, out of everybody's way, until they are back.
  function onHill() {
    const found = [];
    for (const [actor, rider] of riders) {
      const slot = seatOf(actor)?.index;
      if (!rider.here || !Number.isInteger(slot)) continue;
      const command = stickCommand(rider.stick, clock - rider.at);
      if (command || !released) found.push({ rider, slot, command });
    }
    return found;
  }

  return {
    table(next) {
      startsAt = next.startsAt;
      slots = next.slots;
      for (const actor of riders.keys()) if (slots.length && !seatOf(actor)) riders.delete(actor);
    },
    join(actor) {
      const rider = riders.get(actor) || { actor, state: { ...createRideState(START_S), speed: 0 }, stick: null, look: null, name: "" };
      rider.here = true;
      rider.at = clock;
      riders.set(actor, rider);
    },
    leave(actor) {
      const rider = riders.get(actor);
      if (rider) rider.here = false;
    },
    input(actor, body) {
      const rider = riders.get(actor);
      if (!rider) return;
      const number = (value) => (Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0);
      rider.stick = {
        steer: number(body.steer),
        throttle: number(body.throttle),
        strafe: number(body.strafe),
        face: Number.isFinite(body.face) ? body.face : 0,
        jumpSeq: Number.isSafeInteger(body.jumpSeq) ? body.jumpSeq : 0,
      };
      rider.at = clock;
      rider.look = acceptedLook(body) || rider.look;
      rider.name = cleanName(body.displayName) || rider.name;
    },
    step(dt, now) {
      clock += dt;
      if (!released && startsAt != null && now >= startsAt) {
        released = true;
        for (const rider of riders.values()) if (!rider.state.eject) rider.state.speed = createRideState(START_S).speed;
      }
      const live = onHill();
      if (!live.length) return;
      if (!released) {
        for (const { rider, slot } of live) {
          holdAtLine(rider.state, START_S);
          rider.state.offset = lineOffset(slot);
        }
      }
      // Traffic keeps to the middle of the pack; the street is built around everybody.
      const order = live.map((row) => row.rider.state).sort((a, b) => a.s - b.s);
      const middle = order[(order.length - 1) >> 1];
      const body = circle(middle);
      body.feet = order.filter((state) => state !== middle && state.eject).map(circle);
      body.near = order.map((state) => (state.eject ? Math.max(state.eject.bodyS, state.eject.canS) : state.s));
      if (!released) body.line = live.map(({ slot }) => ({ s: START_S, offset: lineOffset(slot), radius: 0.6 }));
      if (cars) body.cars = cars;
      cars = null;
      const hazards = town.update(course, middle.s, dt, clock, body);
      if (!released) return;
      const planned = live.map((row) => ({ ...row, jump: takeJump(row.rider.state, row.command) }));
      for (const { rider } of planned) rider.state.events.length = 0;
      const slices = Math.max(1, Math.ceil(dt / 0.02));
      for (let index = 0; index < slices; index += 1) {
        for (const { rider: { state, look }, command, jump } of planned) {
          applyGuestFace(state, command);
          stepRide(state, {
            dt: dt / slices,
            steer: command.steer,
            throttle: command.throttle,
            strafe: command.strafe,
            jump,
            feature: look?.feature || "none",
            sample: sampleCourse(course, state.s),
            canSample: state.eject ? sampleCourse(course, state.eject.canS) : null,
            hazards,
          });
        }
        if (planned.length > 1) separatePack(planned.flatMap(({ rider, slot }) => contactsOf(rider.state, slot, true)));
      }
      for (const { rider } of planned) town.noteHits(rider.state.events);
    },
    snapshot() {
      return {
        riders: onHill().map(({ rider, slot }) => ({
          slot,
          ...poseOf(rider.state),
          ...rider.look,
          displayName: rider.name || cleanName(seatOf(rider.actor)?.displayName),
        })),
        cars: town.fleet(),
      };
    },
    save() {
      return {
        clock,
        released,
        cars: town.fleet(),
        riders: [...riders.values()].map(({ actor, state, stick, look, name }) => ({ actor, state: { ...state, events: [] }, stick, look, name })),
      };
    },
    close() {
      town.clear();
    },
  };
}
