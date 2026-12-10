import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { createCourse, sampleCourse } from "../src/course.js";
import { createMaterials } from "../src/materials.js";
import { createProps } from "../src/props.js";
import { nearestSceneHitDistance } from "../src/scene-ray.js";
import { createTown } from "../src/town.js";

function box(x, y, z) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.4, 0.4, 0.4),
    new THREE.MeshBasicMaterial(),
  );
  mesh.position.set(x, y, z);
  return mesh;
}

test("the nearest scenery hit wins and the HUD root is not scenery", () => {
  const scene = new THREE.Scene();
  const near = box(0, 0, -2);
  const far = box(0, 0, -6);
  const hudRoot = new THREE.Group();
  const panel = box(0, 0, -1);
  hudRoot.add(panel);
  scene.add(near, far, hudRoot);
  scene.updateMatrixWorld(true);

  const raycaster = new THREE.Raycaster();
  const origin = { x: 0, y: 0, z: 0 };
  const direction = { x: 0, y: 0, z: -1 };
  const open = nearestSceneHitDistance(raycaster, origin, direction, [near, far], null);
  assert.ok(open > 1.7 && open < 2.3, `open distance ${open}`);

  const yielded = nearestSceneHitDistance(
    raycaster,
    origin,
    direction,
    [near, far, hudRoot, panel],
    hudRoot,
  );
  assert.ok(yielded > 1.7 && yielded < 2.3, `HUD child was treated as scenery ${yielded}`);

  assert.equal(nearestSceneHitDistance(raycaster, origin, direction, [], hudRoot), null);
  assert.equal(nearestSceneHitDistance(raycaster, origin, { x: 0, y: 0, z: 0 }, [near], null), null);
});

function withCanvas(run) {
  const previous = globalThis.document;
  globalThis.document = {
    createElement() {
      const canvas = { width: 32, height: 32 };
      canvas.getContext = () => new Proxy({}, {
        get(_target, key) {
          if (key === "measureText") return () => ({ width: 12 });
          return () => {};
        },
        set() {
          return true;
        },
      });
      return canvas;
    },
  };
  try {
    return run();
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

test("a ray over the town hits the hill and ignores a closer HUD mesh", () => {
  withCanvas(() => {
    const scene = new THREE.Scene();
    const materials = createMaterials(THREE);
    const props = createProps(THREE, materials);
    const town = createTown(THREE, scene, materials, props);
    const course = createCourse(4);
    town.update(course, 40, 0.016, 1, { s: 40, offset: 0, radius: 0.5, speed: 0 });
    const targets = town.raycastTargets();
    assert.ok(targets.length > 0, "the town published no raycast targets");
    const sample = sampleCourse(course, 40);
    const hudRoot = new THREE.Group();
    hudRoot.name = "hud-root";
    const panel = box(sample.x, sample.y + 3, sample.z);
    hudRoot.add(panel);
    scene.add(hudRoot);
    scene.updateMatrixWorld(true);

    const raycaster = new THREE.Raycaster();
    const origin = { x: sample.x, y: sample.y + 6, z: sample.z };
    const direction = { x: 0, y: -1, z: 0 };
    const distance = nearestSceneHitDistance(
      raycaster,
      origin,
      direction,
      targets.concat([hudRoot]),
      hudRoot,
    );
    assert.ok(distance != null && distance > 0.5 && distance < 6.5, `hill distance ${distance}`);
    assert.ok(distance > 2, `the HUD panel at 3 m was nearer than the hill ${distance}`);
  });
});
