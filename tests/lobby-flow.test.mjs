import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import test from "node:test";
import vm from "node:vm";
import { createGameEntry } from "@rb/arcade/entry";
import { createPartyClient } from "../src/party.js";

test("the vendored modules are the exact immutable Magna release", () => {
  for (const [name, sum] of [
    ["play-lobby.js", "2dfe9342080a85834fda1300ccb47eaf2001f4d61193df93d1d1455e51685993"],
    ["play-core.js", "f5045c661a69cb0606190793f1b12840a342f55f740911c9892d4491780038ee"],
  ]) {
    const bytes = readFileSync(new URL(`../src/vendor/magna-play/12b2dc14c74f/${name}`, import.meta.url));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), sum);
  }
});

const source = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const handlers = ["raceUsageEnabled", "enterGame", "entryHooks", "reportArrival", "applyTable", "paintCountdown", "setRaceGate", "releaseLine"].map(name => {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, "m"));
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf("\n}", start) + 2);
}).join("\n");

function player({ headset = false, actor = "host", arrive } = {}) {
  const table = { code: "ABCD", phase: "loading", seed: 42, startsAt: null, instance: { serverRun: true, hasHost: true },
    slots: [{ index: 0, actor: "host", role: "host", displayName: "Ada" }, { index: 1, actor: "guest", role: "player", displayName: "Bo" }] };
  const seat = table.slots.find(row => row.actor === actor);
  let callbacks = null;
  const counts = { arrives: 0, watches: 0, unwatched: 0 };
  const usageEvents = [];
  const handoff = {
    identity: { actor }, table, seat,
    async arrive() {
      counts.arrives++;
      if (arrive) return arrive();
      return { ...table, slots: table.slots.map(row => ({ ...row })) };
    },
    read: async () => table,
    chat: {
      roomId: "room-ABCD", code: "ABCD",
      watch(value) { counts.watches++; callbacks = value; return () => counts.unwatched++; },
      messages: async () => [],
      say: async body => ({ id: "sent", body, createdAt: "3" }),
    },
  };
  const lobby = { hidden: false, countdown: "", setName() {}, setHillChrome() {}, setCountdown(value) { this.countdown = value; } };
  const client = { code: "", actor: "", room: null, connects: 0,
    async connect(next) { this.connects++; this.code = table.code; this.actor = actor; this.room = next.table; },
  };
  const context = vm.createContext({
    partyClient: client, magnaLobby: { client: {} }, lobby, gate: "lobby", partyMode: "", tableEntry: null,
    playMode: undefined, usage: { start(mode) { usageEvents.push(mode); }, pause() { usageEvents.push("pause"); } },
    createRideState: () => ({ speed: 2 }),
    arrivalReady: false, arrivalRequested: false, gameEntry: 0, heldCode: "", heldStartsAt: "", hills: 0,
    left: "", toldHost: false, opened: null,
    sawSnapshot: false, shownCutOff: false, latestSnapshot: null, mySlot: 0, hillNote: "", ride: {}, START_S: 36,
    remoteRides: new Map(), shownSnapshot: new Map(), enterVrSupported: headset,
    renderer: { xr: { isPresenting: false } }, deviceFacts: () => ({ headset }),
    createGameEntry,
    wearLook() {}, syncEnterVrButton() {},
    openChat() { context.opened = context.tableEntry.transport; },
    rememberSlots(slots) { context.slots = slots; },
    slotIndex: row => row.index, newHill() { context.hills++; },
    holdAtLine(ride, s) { ride.s = s; ride.speed = 0; },
    showHill() { lobby.hidden = true; }, waitingNote: () => "Waiting for riders",
    hillChrome: () => "leave",
    // As the real leaveParty does: bump the entry generation, then dispose the entry.
    leaveParty(message, { tellHost = false } = {}) {
      context.gameEntry++;
      context.left = message; context.toldHost = tellHost; context.partyMode = ""; context.setRaceGate("lobby");
      context.arrivalReady = false; context.arrivalRequested = false;
      const ended = context.tableEntry;
      context.tableEntry = null;
      ended?.dispose();
    },
    countdownLeft: (at, now) => Math.max(0, (Date.parse(at) - now) / 1000),
    Date, console: { error() {} },
  });
  vm.runInContext(handlers, context);
  return { context, client, table, handoff, lobby, counts, usageEvents, get callbacks() { return callbacks; } };
}

test("usage opts in only on exact top-level Games in Bloom HTTPS origins", () => {
  const { context } = player();
  const { raceUsageEnabled } = context;
  for (const allowed of ["https://dev.netciv.com", "https://gamesinbloom.com", "https://www.gamesinbloom.com"]) {
    assert.equal(raceUsageEnabled(allowed, true), true);
    assert.equal(raceUsageEnabled(allowed, false), false);
  }
  for (const blocked of ["https://gamesinbloom.com.evil.test", "https://www.gamesinbloom.com:8443", "http://gamesinbloom.com",
    "http://127.0.0.1:8090", "https://dev.magnacms.com", "https://other.netciv.com"]) {
    assert.equal(raceUsageEnabled(blocked, true), false);
  }
});

test("lobby, waiting and countdown do not start play; a mixed visit remains mixed", () => {
  const { context, usageEvents } = player();
  context.setRaceGate("waiting");
  context.setRaceGate("countdown");
  assert.deepEqual(usageEvents, ["pause", "pause"]);
  context.releaseLine();
  context.releaseLine();
  context.setRaceGate("lobby");
  context.setRaceGate("solo");
  context.setRaceGate("lobby");
  context.setRaceGate("countdown");
  context.releaseLine();
  assert.deepEqual(usageEvents, ["pause", "pause", "multiplayer", "pause", "mixed", "pause", "pause", "mixed"]);
});

test("the READY retry slot is gone and arrival goes only through @rb/arcade/entry", () => {
  assert.doesNotMatch(source, /READY|Retry reporting arrival|HOTBAR\.start/);
  assert.match(source, /import \{ createGameEntry \} from "@rb\/arcade\/entry";/);
  const party = readFileSync(new URL("../src/party.js", import.meta.url), "utf8");
  assert.doesNotMatch(party, /\.watch\(|\.read\(|\.arrive\(|chatTransport|\.say\(|\.messages\(/);
});

test("desktop arrives through the entry; headset waits for successful Enter VR", async () => {
  const desktop = player(), quest = player({ headset: true, actor: "guest" });
  for (const person of [desktop, quest]) {
    await person.context.enterGame(person.handoff);
    assert.equal(person.context.gate, "waiting");
    assert.equal(person.lobby.hidden, true);
    assert.equal(person.lobby.countdown, "");
    assert.equal(person.context.hills, 1);
    assert.equal(person.client.connects, 1, "the relay stays the game's");
    assert.equal(person.context.opened, person.context.tableEntry.transport, "RIDERS chat uses Arcade's transport");
  }
  assert.equal(desktop.counts.arrives, 1);
  assert.equal(desktop.counts.watches, 1);
  assert.equal(quest.counts.arrives, 0);
  await quest.context.reportArrival();
  assert.equal(quest.counts.arrives, 0, "2D cannot report headset arrival");
  quest.context.renderer.xr.isPresenting = true;
  await quest.context.reportArrival();
  assert.equal(quest.counts.arrives, 1);
  await quest.context.reportArrival();
  assert.equal(quest.counts.arrives, 1, "duplicate VR hooks do not re-arrive");

  const startsAt = new Date(Date.now() + 15000).toISOString();
  for (const person of [desktop, quest]) {
    assert.equal(person.context.tableEntry.state.phase, "entered");
    person.callbacks.event({ kind: "countdown", code: "ABCD", startsAt });
    assert.equal(person.context.gate, "countdown");
    assert.equal(person.context.heldStartsAt, startsAt);
    assert.equal(person.context.hills, 1, "a countdown preserves the loaded hill");
    assert.ok(Number(person.lobby.countdown) > 0);
    person.callbacks.event({ kind: "countdown", code: "ABCD", startsAt });
    assert.equal(person.context.hills, 1);
    person.callbacks.event({ kind: "message", message: { id: "m1", authorUserId: "host", body: "go", createdAt: "1" } });
    const views = [];
    person.context.opened.subscribe(view => views.push(view));
    assert.deepEqual(views.at(-1).messages.map(row => row.body), ["go"]);
    assert.equal(person.context.opened.nameFor("guest"), "Bo");
    person.context.tableEntry.dispose();
  }
});

test("a late countdown releases the line at once", async () => {
  const person = player();
  await person.context.enterGame(person.handoff);
  person.callbacks.event({ kind: "countdown", code: "ABCD", startsAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal(person.context.gate, "racing");
  person.context.tableEntry.dispose();
});

test("a failed arrival is terminal: no retry, the seat is given up, back to the lobby", async () => {
  const person = player({ arrive: async () => { throw new Error("Arrival refused"); } });
  const { context, counts } = person;
  await context.enterGame(person.handoff);
  assert.equal(counts.arrives, 1);
  assert.equal(context.left, "Arrival refused");
  assert.equal(context.toldHost, true);
  assert.equal(context.gate, "lobby");
  assert.equal(counts.unwatched, 1, "the entry released its watch");
  await context.reportArrival();
  assert.equal(counts.arrives, 1, "nothing reports arrival again");
});

test("entry leave reasons return to the lobby with the reason", async () => {
  const seatless = player();
  await seatless.context.enterGame(seatless.handoff);
  seatless.callbacks.event({ kind: "instance", code: "ABCD", room: { ...seatless.table, slots: [seatless.table.slots[1]] } });
  assert.match(seatless.context.left, /seat was removed/);

  const cancelled = player();
  await cancelled.context.enterGame(cancelled.handoff);
  cancelled.callbacks.event({ kind: "countdown", code: "ABCD", startsAt: new Date(Date.now() + 15000).toISOString() });
  cancelled.callbacks.event({ kind: "countdown-cancelled", code: "ABCD" });
  assert.equal(cancelled.context.left, "The table returned to the lobby.");

  const closed = player();
  await closed.context.enterGame(closed.handoff);
  closed.callbacks.event({ kind: "closed", code: "ABCD" });
  assert.equal(closed.context.left, "The room closed.");
  assert.equal(closed.counts.unwatched, 1);
});

class Socket {
  static made = [];
  constructor() { this.readyState = 1; this.sent = []; this.events = {}; Socket.made.push(this); }
  addEventListener(type, fn) { (this.events[type] ||= []).push(fn); }
  send(value) { this.sent.push(JSON.parse(value)); }
  close() { this.readyState = 3; this.fire("close"); }
  fire(type, value) { for (const fn of this.events[type] || []) fn(value); }
}
function connection() {
  const table = { code: "ABCD", slots: [{ actor: "a", displayName: "Ada" }], phase: "loading" };
  const requests = [];
  const refuse = () => { throw new Error("the relay must not use the handoff's entry capabilities"); };
  const handoff = {
    identity: { actor: "a" }, seat: { index: 0, role: "host" }, table,
    read: refuse, arrive: refuse, chat: { watch: refuse, messages: refuse, say: refuse },
  };
  const play = {
    async request(path, body) { assert.deepEqual(body, { version: "v1" }); requests.push(path); return { url: "ws://relay", ticket: "test" }; },
    async action(code, action) { requests.push([code, action]); },
  };
  const client = createPartyClient({ version: "v1", WebSocket: Socket });
  return { client, handoff, play, requests };
}

test("the relay is game-owned and uses nothing of the handoff but its table and identity", async () => {
  const c = connection();
  try {
    const events = [];
    c.client.onRelay(event => events.push(event));
    await c.client.connect(c.handoff, c.play);
    const socket = Socket.made.at(-1);
    assert.equal(c.client.code, "ABCD");
    assert.equal(c.client.actor, "a");
    assert.equal(c.client.sendStick({ steer: 0.5 }), true);
    assert.equal(socket.sent.at(-1).body.kind, "stick");
    socket.fire("message", { data: JSON.stringify({ type: "event", event: { kind: "stick", actor: "other" } }) });
    assert.equal(events.at(-1).kind, "stick");
    await c.client.leave();
    assert.deepEqual(c.requests, ["/rooms/ABCD/relay-ticket", ["ABCD", "leave"]]);
    c.client.stop();
    assert.equal(c.client.room, null);
    assert.equal(socket.readyState, 3);
    assert.equal(c.client.sendStick({}), false);
  } finally { c.client.stop(); }
});

const settle = () => new Promise(resolve => setTimeout(resolve, 5));
function reconnecting(options) {
  const c = connection();
  c.client = createPartyClient({ version: "v1", WebSocket: Socket, retryMs: 1, watchMs: 20, ...options });
  c.events = [];
  c.client.onRelay(event => c.events.push(event));
  return c;
}

test("a dropped relay reconnects with a new ticket and the rider stays in the race", async () => {
  const c = reconnecting({ reconnectMs: 1000 });
  try {
    await c.client.connect(c.handoff, c.play);
    const first = Socket.made.at(-1);
    let refusals = 2;
    const request = c.play.request;
    c.play.request = async (path, body) => { if (refusals-- > 0) throw new Error("offline"); return request(path, body); };
    first.close();
    assert.equal(c.client.sendStick({ steer: 1 }), false);
    await new Promise(resolve => setTimeout(resolve, 60));
    const second = Socket.made.at(-1);
    assert.notEqual(second, first);
    assert.deepEqual(second.sent[0], { action: "subscribe" });
    assert.equal(c.client.sendStick({ steer: 1 }), true);
    second.fire("message", { data: JSON.stringify({ type: "event", event: { kind: "snapshot" } }) });
    first.fire("message", { data: JSON.stringify({ type: "event", event: { kind: "stale" } }) });
    assert.deepEqual(c.events.map(event => event.kind), ["snapshot"]);
  } finally { c.client.stop(); }
});

test("a rider the table refuses, or who is away too long, is told once", async () => {
  for (const [options, error] of [[{ reconnectMs: 1000 }, Object.assign(new Error("closed"), { status: 409 })], [{ reconnectMs: 10 }, new Error("offline")]]) {
    const c = reconnecting(options);
    try {
      await c.client.connect(c.handoff, c.play);
      c.play.request = async () => { throw error; };
      Socket.made.at(-1).close();
      await new Promise(resolve => setTimeout(resolve, 60));
      assert.deepEqual(c.events.map(event => event.kind), ["transport-error"]);
    } finally { c.client.stop(); }
  }
});

const snapshot = { data: JSON.stringify({ type: "event", event: { kind: "snapshot" } }) };
const after = ms => new Promise(resolve => setTimeout(resolve, ms));

test("a relay that goes dead without closing is opened again, and a quiet one before the race is not", async () => {
  const c = reconnecting({ reconnectMs: 5000, silenceMs: 40 });
  try {
    await c.client.connect(c.handoff, c.play);
    const first = Socket.made.at(-1);
    await after(120);
    assert.equal(Socket.made.at(-1), first);
    first.fire("message", snapshot);
    await after(120);
    const second = Socket.made.at(-1);
    assert.notEqual(second, first);
    assert.equal(first.readyState, 3);
    second.fire("message", snapshot);
    assert.deepEqual(c.events.map(event => event.kind), ["snapshot", "snapshot"]);
  } finally { c.client.stop(); }
});

test("a race that stays silent is given up, once", async () => {
  const c = reconnecting({ reconnectMs: 60, silenceMs: 10 });
  try {
    await c.client.connect(c.handoff, c.play);
    Socket.made.at(-1).fire("message", snapshot);
    await after(400);
    assert.deepEqual(c.events.map(event => event.kind), ["snapshot", "transport-error"]);
    const made = Socket.made.length;
    await after(60);
    assert.equal(Socket.made.length, made);
  } finally { c.client.stop(); }
});

test("a try that hangs does not stop the next one", async () => {
  const c = reconnecting({ reconnectMs: 5000, tryMs: 20 });
  try {
    await c.client.connect(c.handoff, c.play);
    const first = Socket.made.at(-1), request = c.play.request;
    let hang = true;
    c.play.request = (path, body) => { if (hang) { hang = false; return new Promise(() => {}); } return request(path, body); };
    first.close();
    await after(150);
    assert.notEqual(Socket.made.at(-1), first);
    assert.equal(c.client.sendStick({ steer: 1 }), true);
  } finally { c.client.stop(); }
});

test("leaving on purpose does not reconnect", async () => {
  const c = reconnecting({ reconnectMs: 1000 });
  await c.client.connect(c.handoff, c.play);
  const made = Socket.made.length;
  c.client.stop();
  await settle();
  assert.equal(Socket.made.length, made);
  assert.deepEqual(c.events, []);
});

test("a failed relay connection leaves no room", async () => {
  const c = connection();
  c.play.request = async () => { throw new Error("Relay refused"); };
  await assert.rejects(() => c.client.connect(c.handoff, c.play), /Relay refused/);
  assert.equal(c.client.room, null);
});
