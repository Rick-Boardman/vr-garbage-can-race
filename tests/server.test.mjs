import assert from "node:assert/strict";
import test from "node:test";
import { buildServer } from "../scripts/build-server.mjs";
import { START_S } from "../src/constants.js";
import { SERVER_VERSION } from "../src/server-version.js";
import { open, stepsPerSecond } from "../src/server.js";

const slots = [
  { index: 0, actor: "a", displayName: "Ann" },
  { index: 1, actor: "b", displayName: "Bo" },
];
const stick = (extra = {}) => ({ kind: "stick", steer: 0, throttle: 1, strafe: 0, face: 0, jumpSeq: 0, ...extra });

function race(saved = null) {
  const room = open({ seed: 7, saved });
  let now = 0;
  return {
    room,
    run(seconds, sticks = {}) {
      for (let step = 0; step < seconds * stepsPerSecond; step += 1) {
        if (step % 2 === 0) for (const [actor, body] of Object.entries(sticks)) room.input(actor, body);
        now += 1000 / stepsPerSecond;
        room.step(1 / stepsPerSecond, now);
      }
      return room.snapshot();
    },
    at: (slot) => room.snapshot().riders.find((row) => row.slot === slot),
  };
}

test("the server holds everyone at the line, starts them together and drives each by their own stick", () => {
  const { room, run, at } = race();
  room.table({ startsAt: 2000, slots });
  room.join("a");
  room.join("b");
  const held = run(1.9, { a: stick(), b: stick() });
  assert.deepEqual(held.riders.map((row) => [row.slot, row.s, row.speed, row.displayName]), [[0, START_S, 0, "Ann"], [1, START_S, 0, "Bo"]]);
  assert.notEqual(held.riders[0].offset, held.riders[1].offset);
  assert.equal(held.cars.length, 5);
  run(4, { a: stick({ steer: 0.4, displayName: "Anna", can: "red" }), b: stick({ steer: -0.4 }) });
  assert.ok(at(0).s > START_S + 10 && at(1).s > START_S + 10);
  assert.equal(at(0).displayName, "Anna");
  assert.ok(Math.sign(at(0).offset - held.riders[0].offset) !== Math.sign(at(1).offset - held.riders[1].offset));
});

test("the race goes on when a rider leaves, and one who comes back is where they were", () => {
  const { room, run, at } = race();
  room.table({ startsAt: 0, slots });
  room.join("a");
  room.join("b");
  run(3, { a: stick(), b: stick() });
  const left = at(0).s, stayed = at(1).s;
  room.leave("a");
  const snapshot = run(3, { b: stick() });
  assert.deepEqual(snapshot.riders.map((row) => row.slot), [1]);
  assert.ok(at(1).s > stayed + 10);
  room.join("a");
  assert.equal(at(0).s, left);
  // Dropped from the table, they are gone from the hill.
  room.table({ startsAt: 0, slots: [slots[1]] });
  assert.equal(at(0), undefined);
});

test("a rider whose tab sleeps waits where they are instead of rolling on", () => {
  const { room, run, at } = race();
  room.table({ startsAt: 0, slots });
  room.join("a");
  room.join("b");
  run(2, { a: stick(), b: stick() });
  run(8, { b: stick() });
  assert.equal(at(0), undefined);
  room.input("a", stick());
  const back = at(0).s;
  run(1, { a: stick(), b: stick() });
  assert.ok(at(0).s > back && at(0).s < back + 40);
});

test("a restarted server goes on with the race it kept", () => {
  const before = race();
  before.room.table({ startsAt: 0, slots });
  before.room.join("a");
  before.room.join("b");
  before.run(5, { a: stick(), b: stick({ steer: 0.2 }) });
  const kept = JSON.parse(JSON.stringify(before.room.save()));
  const after = race(kept);
  after.room.table({ startsAt: 0, slots });
  after.room.join("a");
  after.room.join("b");
  assert.deepEqual(after.room.snapshot().riders, before.room.snapshot().riders);
  const cars = before.room.snapshot().cars;
  const going = after.run(0.1, { a: stick(), b: stick() });
  going.cars.forEach((car, index) => assert.ok(Math.abs(car.s - cars[index].s) < 4, `${car.id} moved ${car.s - cars[index].s} m`));
  assert.ok(going.riders[0].s >= before.at(0).s);
});

test("nonsense from a browser does not stop the race", () => {
  const { room, run, at } = race();
  room.table({ startsAt: 0, slots });
  room.join("a");
  run(1, { a: { kind: "stick", steer: "left", throttle: 1e9, strafe: null, face: {}, jumpSeq: "x", displayName: { a: 1 }, look: [] } });
  room.input("nobody", stick());
  assert.ok(Number.isFinite(at(0).s) && Number.isFinite(at(0).offset));
});

test("the page asks for exactly the server it was built with", async () => {
  assert.equal((await buildServer()).version, SERVER_VERSION, "Run node scripts/build-server.mjs <Core checkout> and release Core first.");
});
