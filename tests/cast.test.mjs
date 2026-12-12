import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { weightedShape } from "../src/cast.js";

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
