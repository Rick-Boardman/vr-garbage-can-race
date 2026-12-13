import { legWeights, bipedSides } from "@rb/arcade/gait";
import * as T from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

let cast;
export async function loadCast() {
  const loader = new GLTFLoader();
  const names = ["racer", "villager", "dog", "cattle", "sheep"];
  cast = Object.fromEntries(await Promise.all(names.map(async name => {
    const url = "./assets/life/" + name + ".glb";
    const { scene } = await loader.loadAsync(url);
    const source = scene.getObjectByProperty("isMesh", true);
    source.geometry.rotateY(Math.PI);
    source.geometry.userData.shared = true;
    source.material.map.anisotropy = 4;
    if (name !== "racer" && name !== "villager") {
      const g = source.geometry, p = g.attributes.position;
      const hip = { cattle: .59, sheep: .37, dog: .26 }[name];
      const feet = legWeights(g, hip);
      g.morphTargetsRelative = true;
      g.morphAttributes.position = [-1, 1].map(sign => {
        const delta = [];
        for (let i = 0; i < p.count; i++) {
          const side = feet[i] * sign;
          const step = hip * .25;
          delta.push(0, Math.max(0, side) * step * .32, side * step);
        }
        return new T.Float32BufferAttribute(delta, 3);
      });
    }
    return [name, source];
  })));
}

export function animalModel(name) {
  if (!cast) return null;
  const { geometry, material } = cast[name];
  const body = new T.Mesh(geometry, material);
  body.castShadow = true;
  body.scale.setScalar(name === "dog" ? .64 : .85);
  return body;
}

export function stride(group, swing) {
  const weights = group?.userData.body?.morphTargetInfluences;
  if (!weights) return;
  weights[0] = Math.max(0, -swing);
  weights[1] = Math.max(0, swing);
}

// The race animates groups at the joints. Bind the coat and trousers to
// those same transforms so crashes and remote poses need no second clock.
// Below the armpits a hand may be closer to the hip than to the
// sleeve. Trace connected surfaces through UV seams before blending.
function sleeveMask(g, limit) {
  const p = g.attributes.position, index = g.index.array;
  const parent = new Uint32Array(p.count), seam = new Map();
  function root(i) {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  }
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].join(",");
    parent[i] = seam.get(key) ?? i;
    seam.set(key, i);
  }
  for (let i = 0; i < index.length; i++) {
    const a = index[i], b = index[i % 3 === 2 ? i - 2 : i + 1];
    if (p.getY(a) < limit && p.getY(b) < limit) parent[root(a)] = root(b);
  }
  const arms = new Set();
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > .75 && p.getY(i) < .87 && Math.abs(p.getX(i)) > .215) arms.add(root(i));
  }
  return i => Number(arms.has(root(i)));
}

const shapes = new Map();
export function weightedShape(source, female, young) {
  const key = (female ? "villager" : "racer") + (young ? "-small" : "");
  if (shapes.has(key)) return shapes.get(key);
  const g = source.clone(), p = g.attributes.position;
  const indices = [], weights = [], smooth = T.MathUtils.smoothstep;
  const height = female ? 1.69 : 1.8;
  const legs = bipedSides(g, .74);
  const sleeve = sleeveMask(g, height * .69);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i) / height;
    const side = (legs[i] || x) < 0 ? 0 : 2;
    const width = female ? .166 : .193;
    const shoulder = smooth(Math.abs(x), width - .045, width + .042) * (1 - smooth(y, .77, .86));
    const arm = T.MathUtils.lerp(sleeve(i), shoulder, smooth(y, .63, .69));
    const elbow = 1 - smooth(y, .58, .69);
    const knee = 1 - smooth(y, .22, .34);
    const leg = (1 - arm) * (1 - smooth(y, .41, .54));
    const head = smooth(y, .824, .895);
    if (y < .55) {
      indices.push(0, 3 + side, 6 + side, 7 + side);
      weights.push(1 - arm - leg, arm, leg * (1 - knee), leg * knee);
    } else {
      indices.push(0, 2 + side, 3 + side, 1);
      weights.push((1 - arm) * (1 - head), arm * (1 - elbow), arm * elbow, (1 - arm) * head);
    }
  }
  if (young) g.scale(.78, 1.25 / height, .8);
  g.setAttribute("skinIndex", new T.Uint16BufferAttribute(indices, 4));
  g.setAttribute("skinWeight", new T.Float32BufferAttribute(weights, 4));
  g.userData.shared = true;
  shapes.set(key, g);
  return g;
}

export function dress(group, style, shirt, face, hair) {
  if (!cast) return;
  const female = style ? style.body === "woman" : group.userData.pose !== "ride" && group.userData.phase > Math.PI;
  const young = style?.age === "young";
  const source = female ? cast.villager : cast.racer;
  const l = group.userData.limbs;
  const geometry = weightedShape(source.geometry, female, young);
  const material = source.material.clone();
  material.userData.owned = true;
  material.onBeforeCompile = shader => {
    shader.uniforms.freckles = { value: Number(style?.complexion === "freckled") };
    shader.uniforms.shaved = { value: Number(style?.hair === "bald") };
    shader.uniforms.jacket = { value: shirt };
    shader.uniforms.skinTint = { value: face };
    shader.uniforms.hairTint = { value: hair };
    shader.uniforms.stature = { value: young ? 1.25 : female ? 1.69 : 1.8 };
    shader.vertexShader = "varying vec3 restPoint;\n" + shader.vertexShader.replace(
      "#include <begin_vertex>", "#include <begin_vertex>\nrestPoint = position;");
    shader.fragmentShader = "varying vec3 restPoint; uniform vec3 jacket, skinTint, hairTint; uniform float stature, freckles, shaved;\n" +
      shader.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>
        float h = restPoint.y / stature;
        vec3 c = diffuseColor.rgb;
        float lum = dot(c, vec3(.3,.55,.15));
        if(h > .84) {
          if (lum < .068 || h > .972) {
            diffuseColor.rgb = hairTint * (.28 + min(.12,lum) * 11.);
            if (shaved > .5 && (h > .951 || restPoint.z > -.05)) diffuseColor.rgb = skinTint * .75;
          }
          else if (c.r > c.b * 1.18) diffuseColor.rgb = skinTint * (.12 + lum * 1.9);
          if (freckles > .5 && restPoint.z < -.05 && abs(h-.916)<.008 && abs(restPoint.x)>.014) {
            vec2 spots = restPoint.xy * 96.;
            diffuseColor.rgb *= 1.-.46*(1.-smoothstep(.1,.24,length(fract(spots)-.5)));
          }
        } else if (h > .5 && (c.b > c.r * 1.4 || c.r > c.g * 2.6)) {
          diffuseColor.rgb = jacket * (.15 + sqrt(lum) * 1.8);
        }`);
  };
  // Retain the fitting guides for the name tag and both logo placements.
  const fit = young ? (female ? .74 : .695) : 1;
  const skull = new T.Vector3((female ? 0 : .011) * fit, (female ? 1.56 : 1.66) * fit - l.head.position.y, 0);
  const glasses = l.head.getObjectByName("person-glasses");
  if (glasses) {
    glasses.scale.setScalar(.78 * fit);
    glasses.position.copy(skull);
    glasses.position.y -= .02 * fit;
    glasses.position.z += (female ? .007 : .033) * fit;
    for (const side of [-1, 1]) {
      const temple = new T.Mesh(new T.BoxGeometry(.006, .007, .16), glasses.children[0].material);
      temple.position.set(side * .078, .02, -.09);
      glasses.add(temple);
    }
  }
  const hat = l.head.getObjectByName("person-pirate-hat");
  if (hat) {
    hat.scale.setScalar(.74 * fit);
    hat.position.copy(skull);
    hat.position.y += .084 * fit;
  }
  const bun = l.head.getObjectByName("person-hair-bun");
  if (bun) {
    bun.position.copy(skull).addScaledVector(new T.Vector3(0, .048, .093), fit);
    bun.scale.setScalar(.057 * fit);
  }
  const lock = l.head.getObjectByName("person-hair-long");
  if (lock) {
    if (!lock.geometry.userData.shared) lock.geometry.dispose();
    lock.geometry = new T.LatheGeometry([[0,-.34],[.042,-.31],[.059,-.22],[.072,-.1],
      [.079,0],[.066,.065],[0,.091]].map(([x,y]) => new T.Vector2(x,y)), 20);
    lock.scale.set(fit, fit, fit * .56);
    lock.position.copy(skull);
    lock.position.z += .087 * fit;
    lock.rotation.x = -.17;
  }
  // Keep the authored hat's nested trim and face emblem as well as its shell.
  hat?.traverse(part=>{ if(part.isMesh && !part.name) part.name="person-pirate-detail"; });
  const remove = [];
  group.traverse(node => {
    if (!node.isMesh || node.parent === glasses || /^person-(pirate|skirt|hair-long|hair-bun|blouse)/.test(node.name)) return;
    if (node.name === "person-head" || node.name === "person-chest") node.visible = false;
    else remove.push(node);
  });
  for (const node of remove) {
    node.removeFromParent();
    if (!node.geometry.userData.shared) node.geometry.dispose();
  }
  const body = new T.SkinnedMesh(geometry, material);
  body.name = "race-suit";
  body.castShadow = true;
  group.add(body);
  group.updateMatrixWorld(true);
  body.bind(new T.Skeleton([group, l.head, l.armL, l.elbowL, l.armR, l.elbowR,
    l.legL, l.kneeL, l.legR, l.kneeR]));
}
