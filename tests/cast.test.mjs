import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as THREE from "three";
import { createProps, animatePerson } from "../src/props.js";
import { createMaterials } from "../src/materials.js";
import { loadCast, weightedShape } from "../src/cast.js";

test("race suit fingers follow the elbow without dragging the hips", async () => {
  for (const name of ["villager", "racer"]) {
    const data = await readFile(new URL("../assets/life/" + name + ".glb", import.meta.url));
    const loader = new GLTFLoader();
    // Node has no image decoder. Retain the actual indexed GLB geometry.
    loader.register(parser => ({
      name: "geometry-only",
      beforeRoot() { for (const mesh of parser.json.meshes) delete mesh.primitives[0].material; },
    }));
    const { scene } = await loader.parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.length), "");
    const geometry = scene.getObjectByProperty("isMesh", true).geometry.rotateY(Math.PI);
    for (const young of [true, false]) {
      const g = weightedShape(geometry, name === "villager", young);
      const { skinIndex: joints, skinWeight: weights } = g.attributes;
      const pos = geometry.attributes.position;
      let fingers = 0;
      for (let i = 0; i < pos.count; i++) {
        let total = 0, hand = 0;
        for (let k = 0; k < 4; k++) {
          const w = weights.getComponent(i, k);
          total += w;
          if ([3, 5].includes(joints.getComponent(i, k))) hand += w;
        }
        assert.ok(Math.abs(total - 1) < 1e-6);
        if (pos.getY(i) < .7) assert.equal(hand, 0);
        if (pos.getY(i) > .75 && pos.getY(i) < .84 && Math.abs(pos.getX(i)) > .218) {
          assert.equal(hand, 1);
          fingers++;
        }
      }
      assert.ok(fingers > 10);
    }
  }
});

test("street compilation keeps every skeleton joint attached far from the origin", async t => {
  const loader = new GLTFLoader();
  loader.register(parser => ({
    name: "geometry-only",
    beforeRoot() { for (const mesh of parser.json.meshes) delete mesh.primitives[0].material; },
  }));
  t.mock.method(GLTFLoader.prototype, "loadAsync", async path => {
    const file = await readFile(new URL("../" + path, import.meta.url));
    const model = await loader.parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.length), "");
    model.scene.getObjectByProperty("isMesh", true).material.map = new THREE.Texture();
    return model;
  });
  await loadCast();
  const props = createProps(THREE, createMaterials(THREE));
  const chunk = new THREE.Group();
  for (const roll of [.25, .75]) {
    const actor = props.createPerson(() => roll, "walk");
    actor.userData.actor = true;
    actor.position.set(34, 8, -365 * roll);
    chunk.add(actor);
  }
  props.compile(chunk);
  for (const actor of chunk.children) {
    const suit = actor.getObjectByName("race-suit");
    for (const joint of suit.skeleton.bones) assert.ok(actor.getObjectById(joint.id), "detached joint");
    for (const pose of ["walk", "wave", "sit", "fallen"]) {
      actor.userData.pose = pose;
      animatePerson(actor, 1.6);
      actor.position.x += 4;
      actor.updateMatrixWorld(true);
      suit.computeBoundingBox();
      assert.ok(suit.boundingBox.getSize(new THREE.Vector3()).length() < 3, pose);
    }
  }
});
