import { solveStride } from "@rb/arcade/gait";
import { animalModel, dress, stride } from "./cast.js";
import { branchGeometry, sprayTexture } from "@rb/arcade/grove";
import { HAIR_DRAW, OLD_HAIR, SKIN_DRAW, faceHex, freckleHex, mixHex } from "./looks.js";
import { PROP_MESHES } from "./prop-geometry.js";

const propGeometry = new Map();

function propGeo(THREE, name) {
  let geometry = propGeometry.get(name);
  if (geometry) return geometry;
  const data = PROP_MESHES[name];
  geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(data.normals, 3));
  geometry.userData.shared = true;
  propGeometry.set(name, geometry);
  return geometry;
}

function formed(THREE, name, w, h, d, material) {
  const mesh = new THREE.Mesh(propGeo(THREE, name), material);
  mesh.scale.set(w, h, d);
  return mesh;
}

const SIDING = [0x72b9dc, 0xffda94, 0x87c9bd, 0xffedd1, 0x809dce, 0xf6ac80];
const ROOFS = [0xc54c32, 0xd86b43, 0x953a34, 0x536394, 0xe3834c];
const FACADES = [0xf48158, 0xffe7bd, 0x87c0dc, 0xf6ad79, 0x70b6b7, 0xffcb77, 0xacaad0, 0xde6051];
const SHIRTS = [0xe25b2a, 0x3d7edb, 0xf2d15c, 0x2f9d6a, 0xd4527a, 0x6b4c9a, 0xefefef, 0x222831];
const PANTS = [0x2c3a55, 0x3e342c, 0x243028, 0x4a4038];

// Street end of an awning is local -z. Negative pitch drops that end.
export const AWNING_PITCH = -0.28;
// Bench back sits at +z. The sitter's origin is in front of it, hip on the seat.
export const BENCH = { seatY: 0.46, backZ: 0.18 };
export const SITTER = { y: -0.38, z: -0.12 };
// Sign face is local -z. The pole stays on +z, behind the board.
export const SIGN_POLE_Z = 0.14;
export const SIGN_BOARD_Z = 0;

function pick(list, rand) {
  return list[Math.floor(rand() * list.length)];
}

function flopJoint(rest, kick) {
  return { a: rest * 0.2, v: kick, rest };
}

// Each limb keeps its own swing. seed picks the signs so two people don't flap in unison.
export function createFlop(seed = 1, force = 1) {
  const scale = Math.max(0.2, Math.min(force, 1.35));
  const kick = (amount, slot) => amount * scale * (((seed + slot) % 2) ? 1 : -1);
  return {
    legL: flopJoint(0.5, kick(3.6, 1)),
    legR: flopJoint(-0.65, kick(2.8, 2)),
    armL: flopJoint(-1.1, kick(5.2, 3)),
    armR: flopJoint(0.7, kick(4.1, 4)),
    armLz: flopJoint(0.8, kick(2.5, 5)),
    armRz: flopJoint(-0.95, kick(2.2, 6)),
    head: flopJoint(0.4, kick(2.6, 7)),
  };
}

export function stepFlop(flop, dt, settled = false) {
  if (!flop) return flop;
  const step = Math.max(0, Math.min(dt || 0, 0.05));
  const damp = Math.exp(-(settled ? 5.5 : 1.15) * step);
  const spring = settled ? 9 : 1.5;
  for (const joint of Object.values(flop)) {
    joint.v += (joint.rest - joint.a) * spring * step;
    joint.v *= damp;
    joint.a += joint.v * step;
    joint.a = Math.max(-2.2, Math.min(2.2, joint.a));
  }
  return flop;
}

// Knee bend is a negative rotation.x: the shin folds toward +z, behind the face.
// Positive rotation.x still swings a hip or shoulder toward -z, the face.
function setKnee(knee, bend) {
  if (!knee) return;
  knee.rotation.x = -Math.max(0, bend);
}

function setElbow(elbow, bend) {
  if (!elbow) return;
  elbow.rotation.x = Math.max(0, bend);
}

const WALK_SPEED_MIN = 0.12;

// Legs swing only while the body is actually moving. A blocked walker or a
// crosser waiting for a gap stands. Talk, phone, and sit keep their own pose.
// Check: speed 0 → "stand". speed 0.8 → "walk". "talk" stays "talk".
export function poseForTravel(behavior, speed) {
  if (behavior !== "walk" && behavior !== "cross") return behavior;
  return isStepping(speed) ? "walk" : "stand";
}

export function isStepping(speed) {
  return (Number(speed) || 0) > WALK_SPEED_MIN;
}

// On foot, a settled body stands. A step or a slide walks. A throw tumbles.
export function onFootPose({ tumbling = false, moving = false } = {}) {
  if (tumbling) return "tumble";
  return poseForTravel("walk", moving ? 1 : 0);
}

export function animatePerson(group, time) {
  const pose = group.userData.pose || "walk";
  // The flared hem is for standing and walking. In the can it is scaled in
  // so the cloth stays inside the shell. Standing restores the full hem.
  const skirt = group.getObjectByName("person-skirt");
  if (skirt) {
    const tuck = pose === "ride" && group.userData.skirtTuck > 0 ? group.userData.skirtTuck : 1;
    skirt.scale.set(tuck, 1, tuck);
  }
  const limbs = group.userData.limbs;
  if (!limbs) return;
  for(const hip of [limbs.legL,limbs.legR]){
    hip.userData.restHeight??=hip.position.y;
    hip.position.y=hip.userData.restHeight;
  }
  const nod = group.userData.headPitch || 0;
  const phase = group.userData.phase || 0;
  const flop = group.userData.flop;
  if (pose === "ragdoll" && flop) {
    limbs.legL.rotation.x = flop.legL.a;
    limbs.legR.rotation.x = flop.legR.a;
    limbs.armL.rotation.set(flop.armL.a, 0, flop.armLz.a);
    limbs.armR.rotation.set(flop.armR.a, 0, flop.armRz.a);
    limbs.head.rotation.x = flop.head.a + nod;
    setKnee(limbs.kneeL, 0.55 + Math.abs(flop.legL.a) * 0.45);
    setKnee(limbs.kneeR, 0.55 + Math.abs(flop.legR.a) * 0.45);
    setElbow(limbs.elbowL, 0.35);
    setElbow(limbs.elbowR, 0.35);
    return;
  }
  if (pose === "sit") {
    limbs.legL.rotation.x = 1.25;
    limbs.legR.rotation.x = 1.25;
    setKnee(limbs.kneeL, 1.4);
    setKnee(limbs.kneeR, 1.4);
    limbs.armL.rotation.set(0.2, -0.15, 0.18);
    limbs.armR.rotation.set(0.2, 0.15, -0.18);
    setElbow(limbs.elbowL, 0.85);
    setElbow(limbs.elbowR, 0.85);
    limbs.head.rotation.x = 0.08 + nod;
    return;
  }
  if (pose === "talk") {
    // Positive shoulder x lifts the hand toward -z. A negative angle leaves it behind the ribs.
    const beat = Math.max(0, Math.sin(time * 3.1 + phase));
    limbs.legL.rotation.x = 0.04;
    limbs.legR.rotation.x = 0.04;
    setKnee(limbs.kneeL, 0.08);
    setKnee(limbs.kneeR, 0.08);
    limbs.armL.rotation.set(0.12, 0, 0.12);
    limbs.armR.rotation.set(0.9 + beat * 0.35, 0, -0.3);
    setElbow(limbs.elbowL, 0.2);
    setElbow(limbs.elbowR, 1.05 + beat * 0.4);
    limbs.head.rotation.x = nod;
    return;
  }
  if (pose === "phone") {
    limbs.legL.rotation.x = 0.04;
    limbs.legR.rotation.x = 0.04;
    setKnee(limbs.kneeL, 0.08);
    setKnee(limbs.kneeR, 0.08);
    limbs.armL.rotation.set(-0.1, 0, 0.1);
    limbs.armR.rotation.set(-1.05, 0, -0.2);
    setElbow(limbs.elbowL, 0.2);
    setElbow(limbs.elbowR, 1.15);
    limbs.head.rotation.x = 0.28 + nod;
    return;
  }
  if (pose === "ride") {
    // Standing. Hands reach toward -z, the face, and rest on the rim.
    limbs.legL.rotation.x = 0.06;
    limbs.legR.rotation.x = 0.06;
    setKnee(limbs.kneeL, 0.12);
    setKnee(limbs.kneeR, 0.12);
    limbs.armL.rotation.set(0.72, 0, 0.18);
    limbs.armR.rotation.set(0.72, 0, -0.18);
    setElbow(limbs.elbowL, 0);
    setElbow(limbs.elbowR, 0);
    limbs.head.rotation.x = 0.06 + nod;
    return;
  }
  if (pose === "tumble") {
    limbs.legL.rotation.x = 0.45;
    limbs.legR.rotation.x = -0.2;
    setKnee(limbs.kneeL, 0.95);
    setKnee(limbs.kneeR, 0.7);
    limbs.armL.rotation.set(-0.7, 0, 0.4);
    limbs.armR.rotation.set(-0.4, 0, -0.55);
    setElbow(limbs.elbowL, 0.6);
    setElbow(limbs.elbowR, 0.45);
    limbs.head.rotation.x = -0.15 + nod;
    return;
  }
  if (pose === "stand") {
    limbs.legL.rotation.x = 0.02;
    limbs.legR.rotation.x = 0.02;
    setKnee(limbs.kneeL, 0.04);
    setKnee(limbs.kneeR, 0.04);
    limbs.armL.rotation.set(0.08, 0, 0.05);
    limbs.armR.rotation.set(0.08, 0, -0.05);
    setElbow(limbs.elbowL, 0.08);
    setElbow(limbs.elbowR, 0.08);
    limbs.head.rotation.x = nod;
    if (group.userData.dog) group.userData.dog.position.y = 0;
    return;
  }
  if (pose === "fallen") {
    limbs.legL.rotation.x = 0.35;
    limbs.legR.rotation.x = -0.15;
    setKnee(limbs.kneeL, 1.15);
    setKnee(limbs.kneeR, 0.8);
    limbs.armL.rotation.set(0.25, 0, 0.55);
    limbs.armR.rotation.set(-0.1, 0, -0.7);
    setElbow(limbs.elbowL, 0.7);
    setElbow(limbs.elbowR, 0.55);
    limbs.head.rotation.x = 0.3 + nod;
    return;
  }
  const angle=time*7.4+phase, wave=Math.sin(angle);
  const swing=wave*(1.5-.5*wave*wave);
  const upper=-limbs.kneeL.position.y,lower=upper<.3?.22:.38;
  for(const side of [1,-1]){
    const {hip,knee}=solveStride(side*swing,side*Math.cos(angle)**3,upper*.68,upper,lower,upper*.31);
    const left=side===1;
    const joint=left?limbs.legL:limbs.legR;
    joint.rotation.x=hip;
    joint.position.y-=upper+lower-Math.sqrt((upper+lower)**2-(upper*.68)**2)+.003;
    setKnee(left?limbs.kneeL:limbs.kneeR,knee);
  }
  limbs.armL.rotation.set(-swing * 0.48, 0, 0.08);
  limbs.armR.rotation.set(swing * 0.48, 0, -0.08);
  setElbow(limbs.elbowL, 0.32 + Math.max(0, -swing) * 0.28);
  setElbow(limbs.elbowR, 0.32 + Math.max(0, swing) * 0.28);
  limbs.head.rotation.x = swing * 0.04 + nod;
  // The weighted legs already raise the swinging foot. Keep the support foot planted.
  stride(group.userData.dog, swing);
  if (group.userData.dog) group.userData.dog.position.y = Math.abs(swing) * 0.05;
}

export function createProps(THREE, materials) {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const foliage = new THREE.IcosahedronGeometry(1, 0);
  const headGeo = new THREE.IcosahedronGeometry(1, 1);
  const chunky = new THREE.SphereGeometry(1, 5, 4);
  const trunk = new THREE.CylinderGeometry(0.16, 0.26, 1, 6);
  const wheel = new THREE.CylinderGeometry(0.32, 0.32, 0.24, 16);
  const sphere = new THREE.SphereGeometry(1, 8, 6);
  const cone = new THREE.ConeGeometry(1, 1, 7);
  const shadowGeo = new THREE.CircleGeometry(1, 12);
  const hatBrimGeo = new THREE.CylinderGeometry(0.16, 0.17, 0.018, 48);
  const hatCrownGeo = new THREE.CylinderGeometry(0.1, 0.12, 0.14, 40);
  const hatBandGeo = new THREE.CylinderGeometry(0.125, 0.125, 0.028, 40);
  const hatSkullGeo = new THREE.SphereGeometry(0.028, 16, 12);
  for (const geometry of [box, foliage, headGeo, chunky, trunk, wheel, sphere, cone, shadowGeo, hatBrimGeo, hatCrownGeo, hatBandGeo, hatSkullGeo]) {
    geometry.userData.shared = true;
  }

  const wood = () => materials.lambert(0x8a5a3a, { flat: true });
  const metal = () => materials.lambert(0xb7bcc1, { flat: true });
  const glass = () => materials.lambert(0xb7d7e8, { flat: true });

  function scaledBox(w, h, d, material) {
    const mesh = new THREE.Mesh(box, material);
    mesh.scale.set(w, h, d);
    return mesh;
  }

  // Tricorn on the skull. Built in adult-man units, then scaled to this head.
  // The face looks down local -z, so the skull and the cocked front sit on -z.
  // Character's left is -x. The feather leans that way and sweeps toward +z.
  function addPirateHat(headPivot, headScale) {
    const hat = new THREE.Group();
    hat.name = "person-pirate-hat";
    hat.userData.keep = true;
    const halfX = 1.046 * headScale[0];
    const top = 0.9 * headScale[1];
    hat.position.y = top - 0.012;
    hat.scale.setScalar(halfX / 0.17);
    const cloth = materials.lambert(0x1a120e, { flat: false });
    const gold = materials.lambert(0xc9a227, { flat: false });
    const bone = materials.lambert(0xf3efe6, { flat: true });
    const featherMat = materials.lambert(0x8e1d2a, { flat: false });
    const ink = materials.lambert(0x14110e, { flat: true });

    const brim = new THREE.Mesh(hatBrimGeo, cloth);
    brim.name = "person-pirate-brim";
    brim.position.y = 0.012;
    const crown = new THREE.Mesh(hatCrownGeo, cloth);
    crown.name = "person-pirate-crown";
    crown.position.y = 0.09;
    const band = new THREE.Mesh(hatBandGeo, gold);
    band.name = "person-pirate-band";
    band.position.y = 0.05;

    // The round brim only covers the skull. The three cocked flaps are the
    // tricorn points and they stick out past the head.
    // Positive rotation.x lifts the -z edge. Check: local z=-0.5 ends above the brim.
    // Tailored felt with a rolled gilt edge. Local axes preserve the fit
    // and bend of each panel as the head turns.
    function cockade(width,depth,side){
      const g=new THREE.SphereGeometry(.5,36,16);
      const p=g.attributes.position;
      for(let i=0;i<p.count;i++){
        const x=p.getX(i),z=p.getZ(i),u=side?z:x;
        p.setY(i,p.getY(i)+u*u*3.6);
      }
      g.computeVertexNormals();
      const panel=new THREE.Mesh(g,cloth);
      panel.scale.set(width,.022,depth);
      const trim=new THREE.Mesh(g,gold);
      trim.scale.set(1.04,.85,1.04);
      trim.name="person-pirate-braid";
      panel.add(trim);
      return panel;
    }
    const front = cockade(.36,.34,false);
    front.name = "person-pirate-front";
    front.position.set(0, 0.1, -0.24);
    front.rotation.x = 0.95;
    // Negative rotation.z lifts the -x edge. Positive lifts the +x edge.
    const left = cockade(.32,.38,true);
    left.name = "person-pirate-left";
    left.position.set(-0.22, 0.08, 0.02);
    left.rotation.z = -0.95;
    const right = cockade(.32,.38,true);
    right.name = "person-pirate-right";
    right.position.set(0.22, 0.08, 0.02);
    right.rotation.z = 0.95;

    const skull = new THREE.Group();
    skull.name = "person-pirate-skull";
    skull.position.set(0, .126, -.266);
    const cranium = new THREE.Mesh(hatSkullGeo, bone);
    cranium.scale.set(1, 1.15, 0.55);
    const eyeL = scaledBox(0.012, 0.014, 0.01, ink);
    eyeL.position.set(-0.012, 0.004, -0.02);
    const eyeR = scaledBox(0.012, 0.014, 0.01, ink);
    eyeR.position.set(0.012, 0.004, -0.02);
    cranium.name="person-pirate-medallion";
    eyeL.name=eyeR.name="person-pirate-inlay";
    skull.add(cranium, eyeL, eyeR);

    const feather = new THREE.Mesh(new THREE.SphereGeometry(.5,16,22),featherMat);
    feather.scale.set(.024,.32,.078);
    const plume=feather.geometry.attributes.position;
    for(let i=0;i<plume.count;i++){
      const y=plume.getY(i);
      plume.setZ(i,plume.getZ(i)+y*y*1.55);
    }
    feather.geometry.computeVertexNormals();
    feather.name = "person-pirate-feather";
    feather.position.set(-0.16, 0.24, 0.04);
    feather.rotation.x = 0.4;
    feather.rotation.z = 0.5;

    hat.add(brim, crown, band, front, left, right, skull, feather);
    headPivot.add(hat);
  }

  // face -1 puts the lens on the nose (local -z). face +1 puts it on the tail.
  function addLamp(group, x, y, z, w, h, lens, bezel, face) {
    const housing = scaledBox(w, h, 0.07, bezel);
    housing.position.set(x, y, z);
    const bulb = scaledBox(w*.85, h*.72, .04, lens);
    bulb.position.set(x, y, z + face * 0.045);
    group.add(housing, bulb);
  }

  // The detail pass made dozens of meshes per building and car. Same-material
  // parts become one mesh so the town does not turn into tens of thousands of draw calls.
  function heldBack(mesh) {
    if (mesh.name || mesh.userData.keep) return true;
    const material = mesh.material;
    if (!material || Array.isArray(material)) return true;
    if (material.map) return true;
    if (material.transparent && material.opacity < 1) return true;
    if (material.emissive && material.emissive.getHex() !== 0) return true;
    return false;
  }

  function bakeStatic(group) {
    group.updateMatrixWorld(true);
    const inverse = new THREE.Matrix4().copy(group.matrixWorld).invert();
    const buckets = new Map();
    const walk = (object) => {
      if (object !== group && object.userData.keep) return;
      if (object.isMesh && !heldBack(object)) {
        const list = buckets.get(object.material);
        if (list) list.push(object);
        else buckets.set(object.material, [object]);
      }
      for (const child of object.children) walk(child);
    };
    walk(group);
    const vertex = new THREE.Vector3();
    const facing = new THREE.Vector3();
    for (const [material, meshes] of buckets) {
      if (meshes.length < 2) continue;
      const positions = [];
      const normals = [];
      for (const mesh of meshes) {
        const geometry = mesh.geometry;
        const position = geometry.attributes.position;
        const normal = geometry.attributes.normal;
        const index = geometry.index;
        const matrix = new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld);
        const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
        const count = index ? index.count : position.count;
        for (let i = 0; i < count; i += 1) {
          const slot = index ? index.getX(i) : i;
          vertex.fromBufferAttribute(position, slot).applyMatrix4(matrix);
          positions.push(vertex.x, vertex.y, vertex.z);
          if (normal) facing.fromBufferAttribute(normal, slot).applyMatrix3(normalMatrix).normalize();
          else facing.set(0, 1, 0);
          normals.push(facing.x, facing.y, facing.z);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
      const merged = new THREE.Mesh(geometry, material);
      merged.matrixAutoUpdate = false;
      merged.updateMatrix();
      group.add(merged);
      for (const mesh of meshes) {
        mesh.parent.remove(mesh);
        if (!mesh.geometry.userData.shared) mesh.geometry.dispose();
      }
    }
  }

  // A flared cloth skirt. The waist is narrow, the hem swings wider, and
  // pleats keep it from reading as a tube. Local y = 0 is the hem.
  // Two shells, outer and inner, so the cloth has thickness. A single sheet
  // left the skin legs visible through the back when a step folded the shin.
  // Check: adult hem radius stays past 0.72, which clears a back-step calf.
  function addSkirt(group, THREE, material, { young, hipW }) {
    const height = young ? .52 : .67;
    const waistR = hipW * .60;
    const hemR = Math.max(hipW * 1.02, young ? .51 : .72);
    const thick = 0.018;
    const rings = 36;
    const segs = 84;
    const folds = 14;
    const stride = segs + 1;
    const ringCount = rings + 1;
    const thread = [];
    const positions = [];
    const indices = [];
    for (let layer = 0; layer < 2; layer += 1) {
      const inset = layer === 0 ? 0 : thick;
      for (let ring = 0; ring <= rings; ring += 1) {
        const t = ring / rings;
        const flare = .27 * Math.sin(Math.min(1,t*3)*Math.PI/2) + .73*t*t;
        const base = waistR + (hemR - waistR) * flare;
        const y = height * (1 - t);
        for (let i = 0; i <= segs; i += 1) {
          const angle = (i / segs) * Math.PI * 2;
          const light=.87+.12*Math.cos(angle*folds+.46*t)+.025*Math.sin(i*7+ring*3);
          const piping=ring===rings-2 || ring===rings-4 || ring===2;
          thread.push(...(piping?[1.54,1.42,1.19]:[light,light,light]));
          const pleat = 1 + 0.06 * Math.cos(angle * folds + .46*t) * (0.2 + 0.8 * t);
          const radius = Math.max(0.06, ring === 0 && layer === 1 ? waistR * .46 : base * pleat - inset);
          positions.push(Math.cos(angle) * radius, y + (ring === 0 && layer === 1 ? .018 : -.009*t*Math.cos(angle*6)), Math.sin(angle) * radius*(.78+.16*t));
        }
      }
    }
    const vid = (layer, ring, i) => (layer * ringCount + ring) * stride + i;
    for (let ring = 0; ring < rings; ring += 1) {
      for (let i = 0; i < segs; i += 1) {
        const a = vid(0, ring, i);
        const b = vid(0, ring + 1, i);
        // Outward faces. The opposite winding points the cloth at the legs.
        indices.push(a, a + 1, b, a + 1, b + 1, b);
        const innerA = vid(1, ring, i);
        const innerB = vid(1, ring + 1, i);
        indices.push(innerA, innerB, innerA + 1, innerA + 1, innerB, innerB + 1);
      }
    }
    for (let i = 0; i < segs; i += 1) {
      const outerHem = vid(0, rings, i);
      const innerHem = vid(1, rings, i);
      indices.push(outerHem, outerHem + 1, innerHem, outerHem + 1, innerHem + 1, innerHem);
      const outerWaist = vid(0, 0, i);
      const innerWaist = vid(1, 0, i);
      indices.push(outerWaist, innerWaist, outerWaist + 1, outerWaist + 1, innerWaist, innerWaist + 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    geometry.setAttribute("color",new THREE.Float32BufferAttribute(thread,3));
    const cloth = material.clone();
    cloth.vertexColors=true;
    cloth.flatShading = false;
    cloth.side = THREE.DoubleSide;
    cloth.transparent = false;
    cloth.opacity = 1;
    cloth.depthWrite = true;
    cloth.userData.owned = true;
    const mesh = new THREE.Mesh(geometry, cloth);
    mesh.name = "person-skirt";
    const waistY = young ? 0.84 : 1.04;
    mesh.position.y = waistY - height;
    group.add(mesh);
  }

  function gable(width, height, depth, material) {
    const hw = width / 2;
    const hd = depth / 2;
    const positions = new Float32Array([
      -hw, 0, -hd, hw, 0, -hd, 0, height, -hd,
      -hw, 0, hd, hw, 0, hd, 0, height, hd,
    ]);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setIndex([
      0, 2, 1, 3, 4, 5,
      0, 3, 2, 2, 3, 5,
      1, 2, 4, 2, 5, 4,
    ]);
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, material);
  }

  function createPerson(rand, pose, style = null) {
    // No style keeps the town people and the original rider: one build, pants, a tee.
    const woman = style?.body === "woman";
    const man = style?.body === "man";
    const young = style?.age === "young";
    const old = style?.age === "old";
    const blouse = style?.top === "blouse";
    const skirt = style?.bottom === "skirt";
    const hairStyle = style?.hair === "long" || style?.hair === "bun" || style?.hair === "bald" ? style.hair : "short";
    // Town people pass no style and keep the original build. A chosen man is
    // broader in the shoulders and jaw. A chosen woman is narrower there,
    // wider at the hip, and rounder in the face.
    const chestW = (woman ? 0.28 : man ? 0.4 : 0.36) * (young ? 0.82 : 1);
    const chestD = woman ? 0.18 : man ? 0.25 : 0.22;
    const hipW = (woman ? 0.46 : man ? 0.34 : 0.36) * (young ? 0.85 : 1);
    const chestH = young ? 0.26 : 0.36;
    const chestY = young ? 0.88 : 1.24;
    const hipH = young ? 0.16 : 0.24;
    const hipMeshY = young ? 0.68 : 0.98;
    const shirt = materials.lambert(pick(SHIRTS, rand), { flat: false });
    // A styled rider can pin skin and hair. Town people pass no style and keep the draw.
    // A chosen hair color wins, including on an old rider. Old with no choice stays gray.
    // Complexion tints only the face, through a new hex, so the shared skin is not mutated.
    const skinHex = Number.isFinite(style?.skin) ? style.skin : pick(SKIN_DRAW, rand);
    const skin = materials.lambert(skinHex, { flat: false });
    const face = materials.lambert(faceHex(skinHex, style?.complexion), { flat: false });
    const pants = materials.lambert(pick(PANTS, rand), { flat: false });
    const hairHex = Number.isFinite(style?.hairColor) ? style.hairColor : (old ? OLD_HAIR : pick(HAIR_DRAW, rand));
    const hairMat = materials.lambert(hairHex, { flat: false });
    const shoes = materials.lambert(0x241c18, { flat: true });
    const eyeMat = materials.lambert(0x1c140f, { flat: true });
    // A skirt used to leave the thighs and shins in skin, so the cloth read
    // as a veil over bare legs. Under a skirt the legs wear the cloth color.
    const legMat = pants;
    const group = new THREE.Group();
    const chest = formed(THREE, "soft", chestW, chestH, chestD, shirt);
    chest.name = "person-chest";
    chest.position.y = chestY;
    const collarW = blouse ? 0.26 : woman ? 0.15 : man ? 0.22 : 0.18;
    const collar = formed(THREE, "soft", collarW, 0.08, 0.14, shirt);
    collar.position.set(0, young ? 1.04 : 1.48, -0.02);
    if (!skirt) {
      const hips = formed(THREE, "soft", hipW, hipH, woman ? 0.22 : 0.2, pants);
      hips.position.y = hipMeshY;
      group.add(hips);
    }
    group.add(chest, collar);
    if (woman) {
      // Two forms on the chest, local -z, so the silhouette is not a second box.
      const bustY = chestY - chestH * 0.08;
      for (const side of [-1, 1]) {
        const bust = formed(THREE, "soft", chestW * 0.42, chestH * 0.38, 0.1, shirt);
        bust.name = "person-bust";
        bust.position.set(side * chestW * 0.22, bustY, -chestD * 0.42);
        group.add(bust);
      }
    }
    if (blouse) {
      const hem = new THREE.Mesh(new THREE.CylinderGeometry(chestW*.43, hipW*.62, .115, 40, 3), shirt);
      hem.scale.z = .79;
      hem.name = "person-blouse";
      hem.position.y = young ? 0.78 : 1.04;
      group.add(hem);
    }
    if (skirt) addSkirt(group, THREE, pants, { young, hipW });

    const headPivot = new THREE.Group();
    headPivot.position.y = young ? 1.12 : woman ? 1.52 : man ? 1.66 : 1.58;
    const head = new THREE.Mesh(propGeo(THREE, "head"), face);
    head.name = "person-head";
    // Woman: smaller and rounder. Man: wider jaw and a deeper skull.
    // Town (no style) keeps the original cranium. Check: woman scale.x is
    // below man scale.x for the same age.
    const headScale = young
      ? (woman ? [0.18, 0.2, 0.18] : man ? [0.22, 0.22, 0.2] : [0.2, 0.22, 0.19])
      : (woman ? [0.136, 0.158, 0.14] : man ? [0.172, 0.178, 0.16] : [0.15, 0.17, 0.145]);
    head.scale.set(headScale[0], headScale[1], headScale[2]);
    headPivot.add(head);
    if (hairStyle !== "bald") {
      const hairCap = new THREE.Mesh(propGeo(THREE, "hair"), hairMat);
      // The cap is a shell just outside the cranium, so it wears the head's scale.
      hairCap.scale.set(headScale[0], headScale[1], headScale[2]);
      hairCap.position.set(0, 0, 0);
      hairCap.userData.keep = true;
      if (style) hairCap.name = "person-hair-short";
      headPivot.add(hairCap);
      if (hairStyle === "long") {
        // The face looks down local -z (the nose). Long hair hangs on +z, the back.
        const lock = formed(THREE, "soft", 0.18, 0.42, 0.08, hairMat);
        lock.name = "person-hair-long";
        lock.userData.keep = true;
        lock.position.set(0, -0.16, 0.12);
        headPivot.add(lock);
      }
      if (hairStyle === "bun") {
        const bun = new THREE.Mesh(propGeo(THREE, "ellipsoid"), hairMat);
        bun.name = "person-hair-bun";
        bun.userData.keep = true;
        bun.scale.set(0.09, 0.09, 0.09);
        bun.position.set(0, 0.22, 0.02);
        headPivot.add(bun);
      }
    }
    const lip = woman
      ? materials.lambert(mixHex(skinHex, 0xb84a62, 0.42), { flat: true })
      : eyeMat;
    const mouth = scaledBox(woman ? 0.046 : man ? 0.078 : 0.06, woman ? 0.02 : 0.014, 0.02, lip);
    if (style) mouth.name = "person-mouth";
    mouth.position.set(0, woman ? -0.042 : -0.055, style ? -headScale[2] - 0.012 : -0.13);
    headPivot.add(mouth);
    if (old) {
      const glasses = new THREE.Group();
      glasses.name = "person-glasses";
      glasses.userData.keep = true;
      const frame = materials.lambert(0x1c140f, { flat: true });
      const bridge = scaledBox(0.12, 0.012, 0.012, frame);
      bridge.position.set(0, 0.025, -0.17);
      glasses.add(bridge);
      for (const x of [-0.046, 0.046]) {
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.006, 4, 8), frame);
        rim.position.set(x, 0.02, -0.17);
        glasses.add(rim);
      }
      headPivot.add(glasses);
    }
    const faceZ = -headScale[2] - 0.012;
    if (woman) {
      // Larger eyes, a higher thinner brow, and lashes. The face is local -z.
      const lashes = new THREE.Group();
      lashes.name = "person-lashes";
      lashes.userData.keep = true;
      for (const side of [-1, 1]) {
        const eye = scaledBox(0.052, 0.044, 0.02, eyeMat);
        eye.position.set(side * 0.05, 0.032, faceZ);
        const brow = scaledBox(0.04, 0.008, 0.014, hairMat);
        brow.position.set(side * 0.046, 0.082, faceZ + 0.004);
        brow.rotation.z = side * -0.45;
        const lash = scaledBox(0.056, 0.012, 0.012, eyeMat);
        lash.position.set(side * 0.05, 0.056, faceZ - 0.01);
        lashes.add(lash);
        headPivot.add(eye, brow);
      }
      const nose = scaledBox(0.016, 0.028, 0.026, face);
      nose.position.set(0, -0.008, faceZ - 0.006);
      headPivot.add(lashes, nose);
    } else if (man) {
      // Heavier brow and a wider jaw. Eyes sit smaller and lower.
      const ridge = scaledBox(0.14, 0.028, 0.04, face);
      ridge.name = "person-brow-ridge";
      ridge.userData.keep = true;
      ridge.position.set(0, 0.05, faceZ - 0.008);
      const jaw = scaledBox(0.13, 0.05, 0.06, face);
      jaw.name = "person-jaw";
      jaw.userData.keep = true;
      jaw.position.set(0, -0.1, -0.015);
      headPivot.add(ridge, jaw);
      for (const side of [-1, 1]) {
        const eye = scaledBox(0.03, 0.016, 0.016, eyeMat);
        eye.position.set(side * 0.052, 0.006, faceZ + 0.006);
        const brow = scaledBox(0.056, 0.016, 0.018, hairMat);
        brow.position.set(side * 0.05, 0.036, faceZ - 0.004);
        headPivot.add(eye, brow);
      }
      const nose = scaledBox(0.028, 0.044, 0.04, face);
      nose.position.set(0, -0.01, faceZ - 0.01);
      headPivot.add(nose);
    } else {
      for (const x of [-0.05, 0.05]) {
        const eye = scaledBox(0.03, 0.028, 0.02, eyeMat);
        eye.position.set(x, 0.02, -0.125);
        const brow = scaledBox(0.04, 0.012, 0.02, hairMat);
        brow.position.set(x, 0.055, -0.12);
        headPivot.add(eye, brow);
      }
    }
    if (style?.hat === "pirate") {
      const bun = headPivot.getObjectByName("person-hair-bun");
      // The bun would sit through the crown. Park it on the back of the skull.
      if (bun) bun.position.set(0, headScale[1] * 0.35, headScale[2] * 1.05);
      addPirateHat(headPivot, headScale);
    }
    bakeStatic(headPivot);
    if (style?.complexion === "freckled") {
      const freckleMat = materials.lambert(freckleHex(skinHex), { flat: true });
      // Spots live in head-geometry space, then take the head's scale, so a
      // young face and an adult face both wear them on the cheeks. The face
      // is local -z. These sit just proud of the cheek, beside the nose.
      const spots = [
        [-0.32, -0.1, -0.96],
        [-0.44, -0.22, -0.86],
        [-0.22, -0.28, -0.92],
        [0.34, -0.08, -0.96],
        [0.46, -0.2, -0.86],
        [0.24, -0.26, -0.92],
      ];
      for (const [x, y, z] of spots) {
        const dot = new THREE.Mesh(propGeo(THREE, "ellipsoid"), freckleMat);
        dot.name = "person-freckle";
        dot.scale.setScalar(0.011 * (headScale[0] / 0.15));
        dot.position.set(x * headScale[0], y * headScale[1], z * headScale[2]);
        headPivot.add(dot);
      }
    }
    group.add(headPivot);

    const hipY = young ? 0.6 : 0.9;
    const thighLen = young ? 0.26 : 0.4;
    const shinLen = young ? 0.22 : 0.38;
    const upperH = young ? 0.18 : 0.24;
    const foreH = young ? 0.16 : 0.22;
    function leg(x) {
      const hip = new THREE.Group();
      hip.position.set(x, hipY, 0);
      const thigh = formed(THREE, "soft", skirt ? 0.1 : 0.13, thighLen, 0.13, legMat);
      thigh.position.y = -thighLen / 2;
      const knee = new THREE.Group();
      knee.position.y = -thighLen;
      const shin = formed(THREE, "soft", 0.1, shinLen, 0.11, legMat);
      shin.position.y = -shinLen / 2;
      const foot = formed(THREE, "soft", 0.13, 0.07, 0.24, shoes);
      foot.position.set(0, -shinLen + 0.02, -0.05);
      knee.add(shin, foot);
      hip.add(thigh, knee);
      return { hip, knee, foot };
    }

    function arm(x) {
      const shoulder = new THREE.Group();
      shoulder.position.set(x, young ? 0.96 : 1.36, 0);
      const upper = formed(THREE, "soft", upperW, upperH, upperW, shirt);
      upper.position.y = -upperH / 2;
      const elbow = new THREE.Group();
      elbow.position.y = -upperH;
      const forearm = formed(THREE, "soft", foreW, foreH, foreW, skin);
      forearm.position.y = -foreH / 2;
      const hand = new THREE.Group();
      hand.position.y = young ? -foreH : -0.24;
      const palm = formed(THREE, "soft", 0.09, 0.1, 0.045, skin);
      const thumb = formed(THREE, "soft", 0.035, 0.055, 0.035, skin);
      thumb.position.set(x > 0 ? -0.05 : 0.05, 0.02, -0.02);
      thumb.rotation.z = x > 0 ? 0.7 : -0.7;
      hand.add(palm, thumb);
      bakeStatic(hand);
      elbow.add(forearm, hand);
      shoulder.add(upper, elbow);
      return { shoulder, elbow, hand };
    }

    const hipX = woman ? 0.13 : man ? 0.1 : 0.1;
    const shoulderX = woman ? 0.17 : man ? 0.28 : 0.24;
    const upperW = young ? 0.08 : woman ? 0.07 : man ? 0.12 : 0.1;
    const foreW = young ? 0.07 : woman ? 0.06 : man ? 0.09 : 0.08;
    const leftLeg = leg(-hipX);
    const rightLeg = leg(hipX);
    const leftArm = arm(-shoulderX);
    const rightArm = arm(shoulderX);
    group.add(leftLeg.hip, rightLeg.hip, leftArm.shoulder, rightArm.shoulder);
    group.userData.limbs = {
      legL: leftLeg.hip,
      legR: rightLeg.hip,
      kneeL: leftLeg.knee,
      kneeR: rightLeg.knee,
      footL: leftLeg.foot,
      footR: rightLeg.foot,
      armL: leftArm.shoulder,
      armR: rightArm.shoulder,
      elbowL: leftArm.elbow,
      elbowR: rightArm.elbow,
      handL: leftArm.hand,
      handR: rightArm.hand,
      head: headPivot,
    };
    group.userData.pose = pose;
    group.userData.phase = rand() * Math.PI * 2;
    dress(group, style, shirt.color, face.color, hairMat.color);
    if (old) {
      group.userData.headPitch = 0.42;
      headPivot.rotation.x = 0.42;
    }
    return group;
  }

  const trees = new Map();
  const trunkPaint = new THREE.MeshLambertMaterial({ vertexColors: true });
  const foliagePaint = [false, true].map(needles => new THREE.MeshLambertMaterial({
    vertexColors: true, alphaTest: .32, side: THREE.DoubleSide, map: sprayTexture(THREE, needles),
  }));
  function createTree(rand) {
    // Preserve the seven draws per tree so existing seeds keep the same obstacles.
    const height = 3.6 + rand() * 2.8;
    const species = ["oak", "elm", "fir"][Math.min(2, Math.floor(rand() * 3))];
    const width = 3.4 + rand() * 1.1;
    const rotation = rand() * 2 * Math.PI;
    const scaleX = .91 + .18 * rand(), scaleZ = .91 + .18 * rand();
    const lean = (rand() - .5) * .07;
    if (!trees.has(species)) trees.set(species, branchGeometry(THREE, species, 714 + trees.size));
    const tree = trees.get(species);
    const group = new THREE.Group();
    group.add(new THREE.Mesh(tree.bark, trunkPaint), new THREE.Mesh(tree.foliage, foliagePaint[Number(species === "fir")]));
    for (const mesh of group.children) {
      mesh.scale.set(width * scaleX, height, width * scaleZ);
      mesh.rotation.set(0, rotation, lean);
      mesh.userData.grove = true;
    }
    return group;
  }

  function createLamp() {
    const group = new THREE.Group();
    const pole = scaledBox(0.12, 4.3, 0.12, metal());
    pole.position.y = 2.15;
    const base = scaledBox(.24, .46, .24, metal());
    base.position.y = .23;
    const arm = scaledBox(1.22, .095, .105, metal());
    arm.position.set(.56, 4.34, 0);
    arm.rotation.z = .21;
    const hood = scaledBox(.58, .14, .42, metal());
    hood.position.set(1.24, 4.46, 0);
    const cap = scaledBox(.42, .06, .31, metal());
    cap.position.set(1.24, 4.55, 0);
    const bulb = scaledBox(.48, .075, .33, materials.bulb);
    bulb.position.set(1.24, 4.36, 0);
    group.add(pole, base, arm, hood, cap, bulb);
    bakeStatic(group);
    return group;
  }

  function addWheels(group, points, scale = 1) {
    const wheels = [];
    const tire = materials.lambert(0x1b1b1b, { flat: false });
    const radius = 0.344 * scale;
    const tireGeo = propGeo(THREE, "wheel");
    for (const [x, z] of points) {
      const pivot = new THREE.Group();
      pivot.position.set(x, radius, z);
      const mesh = new THREE.Mesh(tireGeo, tire);
      mesh.rotation.z = Math.PI / 2;
      mesh.scale.set(scale, scale, scale);
      const hub = new THREE.Mesh(wheel, materials.standard(0xd5dbe2, { flat: true, roughness: 0.3, metalness: 0.72 }));
      hub.userData.hub = true;
      hub.rotation.z = Math.PI / 2;
      hub.scale.set(scale * 0.59, scale * 0.22, scale * 0.59);
      hub.position.x = Math.sign(x || 1) * 0.13 * scale;
      pivot.add(mesh, hub);
      for (let i=0;i<5;i++) {
        const spoke=scaledBox(.022*scale,.076*scale,.044*scale,tire);
        const angle=i*Math.PI*.4;
        spoke.position.set(Math.sign(x)*.158*scale,.114*Math.cos(angle)*scale,.114*Math.sin(angle)*scale);
        spoke.rotation.x=angle;
        pivot.add(spoke);
      }
      pivot.userData.keep = true;
      group.add(pivot);
      wheels.push(pivot);
    }
    group.userData.wheels = wheels;
    group.userData.roll = 0;
    return wheels;
  }

  function addShadow(group, width, length) {
    const blob = new THREE.Mesh(shadowGeo, materials.shadow);
    blob.rotation.x = -Math.PI / 2;
    blob.scale.set(width, length, 1);
    blob.position.y = 0.045;
    group.add(blob);
  }

  // Join the beltline to the roof with raked glazing. All four panes and
  // their pillars share the same corners, including after traffic batching.
  function cabin(group, paint, trim, truck) {
    const [base, top, bottomW, roofW, nose, tail, front, rear] = truck
      ? [1.155, 1.76, 1.03, .98, -2.23, -.2, -2.02, -.26]
      : [.828, 1.307, .817, .682, -1.05, 1.36, -.49, .88];
    const lower = [[-bottomW,base,nose],[bottomW,base,nose],[bottomW,base,tail],[-bottomW,base,tail]];
    const upper = [[-roofW,top,front],[roofW,top,front],[roofW,top,rear],[-roofW,top,rear]];
    const roof = formed(THREE, "crisp", roofW*2+.08, .104, rear-front+.095, paint);
    roof.position.set(0,top+.01,(front+rear)/2);
    group.add(roof);
    function pillar(a,b,width,material) {
      const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b);
      const post = scaledBox(width,from.distanceTo(to),width,material);
      post.position.copy(from).lerp(to,.5);
      post.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),to.sub(from).normalize());
      group.add(post);
    }
    for (let i=0;i<4;i++) {
      const j=(i+1)%4;
      const a=lower[i], b=lower[j], c=upper[j], d=upper[i];
      pillar(a,d,.085,paint);
      pillar(a,b,.048,trim);
      if (truck && i===0) continue;
      // A broken skyline reflected across the rake. Adjacent panes use
      // the same seam and fold into the painted traffic batch.
      const sky = materials.lambert(i%2 ? 0x486080 : 0x708eaf, {flat:true});
      const shade = materials.lambert(i%2 ? 0x1c2c47 : 0x344a68, {flat:true});
      const horizon = (low, high, t) => low.map((v,k) => v+(high[k]-v)*t);
      const left = horizon(a,d,.49), right = horizon(b,c,.66);
      for (const [p,q,r,t,mat] of [[a,b,right,left,shade],[left,right,c,d,sky]]) {
        const g=new THREE.BufferGeometry();
        g.setAttribute("position",new THREE.Float32BufferAttribute([...p,...t,...q,...t,...r,...q],3));
        g.computeVertexNormals();
        group.add(new THREE.Mesh(g,mat));
      }
    }
    for (const side of [-1,1]) {
      if (!truck) pillar([side*bottomW,base,.14],[side*roofW,top,.14],.08,trim);
      const mirror=scaledBox(.19,.105,.15,trim);
      mirror.position.set(side*(bottomW+.064),base+.11,nose+.33);
      group.add(mirror);
      const handle=scaledBox(.05,.04,.163,trim);
      handle.position.set(side*(truck?1.095:.927),base-.12,truck?-.55:-.04);
      group.add(handle);
    }
  }

  function createSedan(rand, style) {
    const cop = style === "cop";
    const paint = cop
      ? 0x152238
      : style === "taxi"
        ? 0xffbd09
        : pick([0x2f6adf, 0xd23b3b, 0xf4f4f4, 0x2aabb0, 0xf08a2a, 0x3a3a3a, 0x6a4ad4], rand);
    const group = new THREE.Group();
    const bodyMat = materials.standard(paint, { flat: false, roughness: 0.42, metalness: 0.18 });
    const body = new THREE.Mesh(propGeo(THREE, "sedan"), bodyMat);
    group.add(body);
    const seam = materials.lambert(0x1a1e22, { flat: true });
    const chrome = materials.standard(0xc5ccd1, { flat: true, roughness: 0.35, metalness: 0.55 });
    cabin(group, bodyMat, seam, false);
    for (const side of [-1,1]) {
      const sill = scaledBox(.05,.085,1.75,seam);
      sill.position.set(side*.915,.33,0);
      const joint = scaledBox(.02,.43,.018,seam);
      joint.position.set(side*.931,.56,.14);
      group.add(sill,joint);
    }
    const grille = scaledBox(0.78, 0.16, 0.05, seam);
    grille.position.set(0, 0.48, -2.12);
    const bumper = scaledBox(1.45, 0.12, 0.1, chrome);
    bumper.position.set(0, 0.34, -2.14);
    const rearBumper = scaledBox(1.35, 0.12, 0.1, chrome);
    rearBumper.position.set(0, 0.34, 2.12);
    const plate = scaledBox(.47,.14,.03,materials.lambert(0xffe2a5));
    plate.position.set(0,.515,2.1);
    const trunkTrim = scaledBox(1.55,.037,.03,chrome);
    trunkTrim.position.set(0,.687,2.09);
    const airDam = scaledBox(.99,.095,.05,seam);
    airDam.position.set(0,.284,-2.082);
    group.add(grille, bumper, rearBumper, plate, trunkTrim, airDam);
    for (const y of [0.43, 0.48, 0.53]) {
      const slat = scaledBox(0.62, 0.022, 0.02, chrome);
      slat.position.set(0, y, -2.16);
      group.add(slat);
    }
    if (style === "stripe" || cop) {
      for (const side of [-1,1]) {
        const stripe = scaledBox(.025,cop ? .3 : .09,1.68,materials.lambert(0xf7f7f7));
        stripe.position.set(side*.935,.567,0);
        group.add(stripe);
      }
    }
    if (style === "taxi") {
      for (const side of [-1, 1]) {
        for (let i = 0; i < 13; i++) {
          const check = scaledBox(.035, .083, .114, seam);
          check.position.set(.937 * side, .61 + .081 * (i % 2), (i - 6) * .114);
          group.add(check);
        }
      }
      const sign = scaledBox(0.72, 0.22, 0.41, materials.lambert(0x1b1b1b, { flat: true }));
      sign.position.set(0, 1.45, 0.25);
      const badge = scaledBox(.65, .155, .435, materials.lambert(0xffc31a, { emissive: 0x693500 }));
      badge.position.copy(sign.position);
      group.add(badge);
      const lamp = scaledBox(0.5, 0.05, 0.74, materials.lambert(0xffd36a, { flat: true, emissive: 0xc48a20 }));
      lamp.position.set(0, 1.36, 0.25);
      group.add(sign, lamp);
    }
    if (cop) {
      // The base overlaps the roof edge.
      const bar = scaledBox(0.92, 0.1, 0.36, materials.lambert(0x141414, { flat: true }));
      bar.position.set(0, 1.402, 0.15);
      const redMat = new THREE.MeshLambertMaterial({ color: 0xff2a2a, emissive: 0xff1a1a, emissiveIntensity: 0.35 });
      const blueMat = new THREE.MeshLambertMaterial({ color: 0x3a6dff, emissive: 0x2244ff, emissiveIntensity: 0.35 });
      const red = scaledBox(0.36, 0.16, 0.28, redMat);
      red.position.set(-0.22, 1.498, 0.15);
      const blue = scaledBox(0.36, 0.16, 0.28, blueMat);
      blue.position.set(0.22, 1.498, 0.15);
      group.add(bar, red, blue);
      group.userData.lights = { red, blue, on: rand() > 0.35 };
    }
    for (const x of [-0.595, 0.595]) {
      addLamp(group, x, 0.57, -2.12, 0.39, 0.18, materials.headlight, chrome, -1);
      addLamp(group, x, 0.56, 2.10, 0.39, 0.17, materials.taillight, seam, 1);
    }
    addMuffler(group, { x: -0.38, y: 0.3, z: 1.55, length: 0.5, smoke: rand() < 0.15 });
    addWheels(group, [[-0.8, -1.28], [0.8, -1.28], [-0.8, 1.28], [0.8, 1.28]]);
    addShadow(group, 1.35, 2.3);
    group.userData.kind = cop ? "cop" : "car";
    group.userData.paint = paint;
    group.userData.halfL = 2.15;
    group.userData.halfW = 0.95;
    group.userData.roof = cop ? 1.42 : 1.45;
    bakeStatic(group);
    return group;
  }

  function addMuffler(group, { x, y, z, length, smoke }) {
    const soot = materials.lambert(0x2a2e32, { flat: true });
    const pipe = materials.standard(0xb7bcc1, { flat: true, roughness: 0.34, metalness: 0.62 });
    const body = scaledBox(0.16, 0.13, length, soot);
    body.name = "muffler";
    body.position.set(x, y, z);
    const tip = scaledBox(0.08, 0.08, 0.14, pipe);
    tip.position.set(x, y, z + length / 2 + 0.05);
    group.add(body, tip);
    group.userData.exhaust = {
      x,
      y: y + 0.1,
      z: z + length / 2 + 0.12,
      smoke: !!smoke,
      heavy: false,
    };
  }

  // Local -z is the cab front. The stack stands on the cab roof and smokes.
  function addOverCabStack(group, chrome, soot) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 1.7, 8), chrome);
    pipe.name = "truck-stack";
    pipe.position.set(0.72, 2.58, -1.15);
    const lip = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.11, 0.14, 8), soot);
    lip.position.set(0.72, 3.46, -1.15);
    const boot = scaledBox(0.32, 0.08, 0.32, soot);
    boot.position.set(0.72, 1.76, -1.15);
    group.add(pipe, lip, boot);
    group.userData.exhaust = { x: 0.72, y: 3.56, z: -1.15, smoke: true, heavy: true };
  }

  function createTruck(rand) {
    const bigStack = rand() < 0.42;
    const paint = pick([0xc0392b, 0x2c3e50, 0xf4f4f4, 0x1e6b3a, 0xd4d7dc], rand);
    const group = new THREE.Group();
    const bodyMat = materials.standard(paint, { flat: false, roughness: 0.45, metalness: 0.16 });
    const dark = materials.lambert(0x1c2126, { flat: true });
    const chrome = materials.standard(0xc5ccd1, { flat: true, roughness: 0.32, metalness: 0.62 });
    const chassis = scaledBox(1.2, 0.16, 6.15, dark);
    chassis.position.set(0, 0.46, 0.05);
    const hood = new THREE.Mesh(propGeo(THREE, "truck"), bodyMat);
    const bed = new THREE.Mesh(propGeo(THREE, "truckBed"), bodyMat);
    const grille = scaledBox(1.35, 0.55, 0.06, dark);
    grille.name = "truck-grille";
    grille.position.set(0, 0.72, -3.22);
    const bumper = scaledBox(2.05, 0.18, 0.12, chrome);
    bumper.position.set(0, 0.42, -3.24);
    group.add(chassis, hood, bed, grille, bumper);
    cabin(group, bodyMat, dark, true);
    const shield = materials.lambert(0x365978, { flat: true });
    for (const x of [-.49,.49]) {
      const wind=scaledBox(.966,.63,.04,shield);
      wind.userData.keep=true;
      wind.position.set(x,1.455,-2.128);
      wind.rotation.x=.334;
      group.add(wind);
    }
    const divider=scaledBox(.064,.64,.065,dark);
    divider.position.set(0,1.455,-2.135);
    divider.rotation.x=.334;
    group.add(divider);
    const gate = scaledBox(2,.51,.065,bodyMat);
    gate.position.set(0,.925,2.933);
    const latch = scaledBox(.38,.089,.055,dark);
    latch.position.set(0,1.05,2.982);
    const bumperBack = scaledBox(2.13,.16,.18,chrome);
    bumperBack.position.set(0,.585,2.98);
    group.add(gate,latch,bumperBack);
    const liner = scaledBox(1.48, 0.05, 2.35, dark);
    liner.position.set(0, 0.74, 1.25);
    group.add(liner);
    for (const x of [-1, 1]) {
      const rail = scaledBox(0.08, 0.06, 2.55, chrome);
      rail.name = "truck-rail";
      rail.position.set(x * 1.08, 1.22, 1.3);
      group.add(rail);
    }
    for (const x of [-1.04, 1.04]) {
      const door = scaledBox(0.06, 0.58, 0.68, dark);
      door.position.set(x, 0.98, -1.22);
      const handle = scaledBox(0.06, 0.05, 0.12, chrome);
      handle.position.set(Math.sign(x) * 1.1, 1.02, -1.48);
      const step = scaledBox(0.18, 0.06, 0.34, dark);
      step.position.set(Math.sign(x) * 1.08, 0.52, -1.32);
      group.add(door, handle, step);
    }
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.85, 8), chrome);
    tank.rotation.x = Math.PI / 2;
    tank.position.set(0.78, 0.5, 0.35);
    group.add(tank);
    for (const x of [-1.02, 1.02]) {
      const flap = scaledBox(0.08, 0.32, 0.26, dark);
      flap.position.set(x, 0.28, 2.12);
      group.add(flap);
    }
    for (const x of [-0.7, 0, 0.7]) {
      const marker = scaledBox(0.12, 0.08, 0.08, materials.lambert(0xffb03a, { flat: true, emissive: 0xff8a1a }));
      marker.position.set(x, 1.76, -1.82);
      group.add(marker);
    }
    for (const y of [0.55, 0.68, 0.81, 0.94]) {
      const bar = scaledBox(1.15, 0.03, 0.025, chrome);
      bar.position.set(0, y, -3.26);
      group.add(bar);
    }
    if (bigStack) addOverCabStack(group, chrome, dark);
    else addMuffler(group, { x: -0.62, y: 0.4, z: 2.05, length: 0.62, smoke: rand() < 0.15 });
    for (const x of [-0.55, 0.55]) {
      addLamp(group, x, 0.58, -3.2, 0.32, 0.16, materials.headlight, chrome, -1);
    }
    for (const x of [-0.48, 0.48]) {
      addLamp(group, x * 1.8, 0.91, 2.99, 0.18, 0.28, materials.taillight, dark, 1);
    }
    addWheels(group, [[-1.02, -2.15], [1.02, -2.15], [-1.02, 0.55], [1.02, 0.55], [-1.02, 1.7], [1.02, 1.7]], 1.12);
    addShadow(group, 1.6, 3.4);
    group.userData.kind = "truck";
    group.userData.paint = paint;
    group.userData.halfL = 3.35;
    group.userData.halfW = 1.15;
    group.userData.roof = 1.95;
    bakeStatic(group);
    return group;
  }

  function createBus(rand) {
    const paint = pick([0xf0c431, 0x2f6adf, 0xd23b3b, 0x1f8a4c], rand);
    const group = new THREE.Group();
    const bodyMat = materials.standard(paint, { flat: false, roughness: 0.5, metalness: 0.08 });
    const body = new THREE.Mesh(propGeo(THREE, "bus"), bodyMat);
    const frameMat = materials.lambert(0x1a1e22, { flat: true });
    const door = scaledBox(0.08, 1.4, 1.05, materials.lambert(0xdfe6ee, { flat: true }));
    door.position.set(-1.2, 1.15, -3.35);
    const doorFrame = scaledBox(0.05, 1.55, 1.2, frameMat);
    doorFrame.position.set(-1.26, 1.15, -3.35);
    const doorGlass = scaledBox(0.04, 0.48, 0.38, materials.lambert(0xb7d7e8, { flat: true }));
    doorGlass.position.set(-1.28, 1.42, -3.35);
    const sign = scaledBox(1.4, 0.28, 0.08, materials.lambert(0x1b1b1b, { flat: true }));
    sign.position.set(0, 2.18, -4.74);
    const dest = scaledBox(1.12, 0.12, 0.03, materials.lambert(0xf3e2a0, { flat: true, emissive: 0x6a5a30 }));
    dest.position.set(0, 2.18, -4.78);
    group.add(body, door, doorFrame, doorGlass, sign, dest);
    const pane = materials.lambert(0x1a4560, { flat: true });
    for (const x of [-1.2, 1.2]) {
      for (const z of [-1.55, 0.15, 1.75, 3.2]) {
        const bezel = scaledBox(0.035, 0.7, 1.28, frameMat);
        bezel.position.set(Math.sign(x) * 1.17, 1.7, z);
        const win = scaledBox(0.045, 0.58, 1.12, pane);
        win.userData.keep = true;
        win.position.set(x, 1.7, z);
        group.add(bezel, win);
      }
    }
    // Body nose sits near z=-4.68. The glass stays in front of -4.6.
    const bezel = scaledBox(2.05, 0.78, 0.05, frameMat);
    bezel.position.set(0, 1.7, -4.74);
    group.add(bezel);
    const stripe = scaledBox(2.46, 0.14, 8.4, materials.lambert(0xf4f1ea, { flat: true }));
    stripe.position.set(0, 1.2, 0.2);
    const bumper = scaledBox(2.2, 0.16, 0.12, materials.standard(0xc5ccd1, { flat: true, roughness: 0.35, metalness: 0.5 }));
    bumper.position.set(0, 0.42, -4.78);
    const roofRidge = scaledBox(1.55, 0.12, 6.4, materials.lambert(0x2a3138, { flat: true }));
    roofRidge.position.set(0, 2.48, 0.25);
    group.add(stripe, bumper, roofRidge);
    for (const y of [.58,.67,.76,.85,.94]) {
      const vent = scaledBox(1.01,.047,.055,frameMat);
      vent.position.set(0,y,-4.69);
      group.add(vent);
    }
    for (const side of [-1,1]) {
      const rail = scaledBox(.09,.085,.55,frameMat);
      rail.position.set(side*1.13,2.02,-4.74);
      const mirror = scaledBox(.21,.39,.112,frameMat);
      mirror.position.set(side*1.18,1.86,-4.97);
      group.add(rail,mirror);
    }
    for (const z of [-2.6, -0.8, 1.0, 2.8]) {
      const lamp = scaledBox(0.1, 0.08, 0.1, materials.lambert(0xffb03a, { flat: true, emissive: 0xff8a1a }));
      lamp.position.set(0, 2.62, z);
      group.add(lamp);
    }
    for (const y of [0.9, 1.2, 1.5]) {
      const vent = scaledBox(1.35, 0.08, 0.05, frameMat);
      vent.position.set(0, y, 4.63);
      group.add(vent);
    }
    const rear = scaledBox(1.95,.59,.068,pane);
    rear.position.set(0,1.84,4.63);
    group.add(rear);
    const shield = materials.lambert(0x7ec8e8, { flat: true, opacity: 0.94, emissive: 0x163848 });
    for (const x of [-0.5, 0.5]) {
      const windshield = scaledBox(0.88, 0.7, 0.05, shield);
      windshield.userData.keep = true;
      windshield.position.set(x, 1.7, -4.78);
      group.add(windshield);
    }
    const pillar = scaledBox(0.08, 0.72, 0.06, frameMat);
    pillar.position.set(0, 1.7, -4.8);
    group.add(pillar);
    for (const x of [-0.62, 0.62]) {
      addLamp(group, x, 0.7, -4.72, 0.36, 0.18, materials.headlight, frameMat, -1);
      addLamp(group, x, 0.78, 4.66, 0.32, 0.16, materials.taillight, frameMat, 1);
    }
    addMuffler(group, { x: -0.55, y: 0.42, z: 4.15, length: 0.62, smoke: rand() < 0.15 });
    addWheels(group, [[-1.15, -3.15], [1.15, -3.15], [-1.15, 3.15], [1.15, 3.15]], 1.2);
    addShadow(group, 1.7, 5.1);
    group.userData.kind = "bus";
    group.userData.paint = paint;
    group.userData.halfL = 4.9;
    group.userData.halfW = 1.28;
    group.userData.roof = 2.72;
    bakeStatic(group);
    return group;
  }

  function createCar(rand, style) {
    if (style === "truck") return createTruck(rand);
    if (style === "bus") return createBus(rand);
    return createSedan(rand, style);
  }

  function createHouse(rand) {
    const group = new THREE.Group();
    const width = 6.4 + rand() * 2.4;
    const depth = 7.2 + rand() * 2.2;
    const height = 2.7 + rand() * 0.9;
    const siding = materials.lambert(pick(SIDING, rand), { flat: false });
    const trim = materials.lambert(0xffeacc, { flat: true });
    const body = formed(THREE, "crisp", width, height, depth, siding);
    body.position.y = height / 2;
    const foundation = formed(THREE, "crisp", width + 0.12, 0.32, depth + 0.12, materials.lambert(0x6a6358, { flat: false }));
    foundation.position.y = 0.16;
    const roofH = 1.55 + rand() * 0.45;
    const roofMat = materials.lambert(pick(ROOFS, rand), { flat: true, side: THREE.DoubleSide });
    const roof = gable(width + 0.7, roofH, depth + 0.55, roofMat);
    roof.position.y = height;
    const doorX = (rand() - 0.5) * 0.8;
    group.userData.doorX = doorX;
    const doorMat = materials.lambert(0x4a3428, { flat: true });
    const door = scaledBox(0.86, 1.7, 0.08, doorMat);
    door.position.set(doorX, 0.9, -depth / 2 - 0.08);
    const doorFrame = scaledBox(1.08, 1.92, 0.06, trim);
    doorFrame.position.set(doorX, 0.98, -depth / 2 - 0.04);
    const stoop = scaledBox(1.25, 0.12, 0.5, trim);
    stoop.position.set(doorX, 0.08, -depth / 2 - 0.32);
    const front = -depth / 2;
    const porchY = Math.min(height - 0.2, 2.28);
    const porch = scaledBox(2.35, 0.08, 0.55, trim);
    porch.position.set(doorX, porchY, front - 0.14);
    const fascia = scaledBox(width + 0.85, 0.12, 0.16, trim);
    fascia.position.set(0, height - 0.04, front - 0.3);
    const ridge = scaledBox(0.16, 0.1, depth + 0.65, materials.lambert(0x2c3036, { flat: true }));
    ridge.position.y = height + roofH - 0.04;
    group.add(body, foundation, roof, doorFrame, door, stoop, porch, fascia, ridge);
    for (const x of [-0.95, 0.95]) {
      const post = scaledBox(0.1, porchY, 0.1, trim);
      post.position.set(doorX + x, porchY / 2, front - 0.34);
      group.add(post);
    }
    for (const y of [0.58, 1.18]) {
      const panel = scaledBox(0.56, 0.46, 0.03, materials.lambert(0x3a2a22, { flat: true }));
      panel.position.set(doorX, y, front - 0.15);
      group.add(panel);
    }
    for (const x of [-width * 0.28, width * 0.28]) {
      const y = height * 0.62;
      const z = front - 0.02;
      const frame = scaledBox(0.96, 1.08, 0.06, trim);
      frame.position.set(x, y, z);
      const windowMesh = scaledBox(0.68, 0.78, 0.05, glass());
      windowMesh.position.set(x, y, z - 0.03);
      const sill = scaledBox(1.02, 0.08, 0.16, trim);
      sill.position.set(x, y - 0.52, z - 0.06);
      const muntinV = scaledBox(0.045, 0.74, 0.03, trim);
      muntinV.position.set(x, y, z - 0.06);
      const muntinH = scaledBox(0.64, 0.045, 0.03, trim);
      muntinH.position.set(x, y, z - 0.06);
      group.add(frame, windowMesh, sill, muntinV, muntinH);
      for (const side of [-0.58, 0.58]) {
        const shutter = scaledBox(0.14, 0.9, 0.04, trim);
        shutter.position.set(x + side, y, z - 0.02);
        group.add(shutter);
      }
    }
    for (const outward of [-1, 1]) {
      for (const z of [-depth * 0.22, depth * 0.2]) {
        const x = outward * (width / 2 + 0.03);
        const y = height * 0.58;
        const frame = scaledBox(0.05, 0.86, 0.7, trim);
        frame.position.set(x, y, z);
        const windowMesh = scaledBox(0.04, 0.62, 0.48, glass());
        windowMesh.position.set(x + outward * 0.03, y, z);
        const muntinV = scaledBox(0.03, 0.58, 0.04, trim);
        muntinV.position.set(x + outward * 0.05, y, z);
        const muntinH = scaledBox(0.03, 0.04, 0.46, trim);
        muntinH.position.set(x + outward * 0.05, y, z);
        group.add(frame, windowMesh, muntinV, muntinH);
      }
    }
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        const board = scaledBox(0.12, height, 0.12, trim);
        board.position.set(x * width / 2, height / 2, z * depth / 2);
        group.add(board);
      }
    }
    if (rand() > 0.45) {
      const chimney = scaledBox(0.42, 1.05, 0.42, materials.lambert(0x6d4038, { flat: true }));
      chimney.position.set(width * 0.22, height + roofH * 0.55, depth * 0.12);
      const cap = scaledBox(0.52, 0.08, 0.52, trim);
      cap.position.set(width * 0.22, height + roofH * 0.55 + 0.56, depth * 0.12);
      group.add(chimney, cap);
    }
    group.userData.depth = depth;
    group.userData.width = width;
    bakeStatic(group);
    return group;
  }

  function createTower(rand, litChance, street = true) {
    const group = new THREE.Group();
    const width = 8 + rand() * 6;
    const depth = 8 + rand() * 4;
    const height = 7 + rand() * (street ? 12 : 5);
    const body = scaledBox(width, height, depth, materials.facade(pick(FACADES, rand), litChance, Math.floor(rand() * 20)));
    body.position.y = height / 2;
    const skirtMat = materials.lambert(0x3e4650, { flat: true });
    const trim = materials.lambert(0xffe2b4, { flat: true });
    const skirt = scaledBox(width + 0.1, 1.2, depth + 0.1, skirtMat);
    skirt.position.y = 0.6;
    const cap = scaledBox(width + 0.55, 0.28, depth + 0.55, materials.lambert(0x667078, { flat: true }));
    cap.position.y = height + 0.16;
    const pent = scaledBox(width * 0.4, 1.15, depth * 0.4, materials.lambert(0x4a545c, { flat: true }));
    pent.position.y = height + 0.95;
    group.add(body, skirt, cap, pent);
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        const pier = scaledBox(0.32, height + 0.15, 0.32, trim);
        pier.position.set(x * width / 2, height / 2, z * depth / 2);
        group.add(pier);
      }
    }
    const bands = Math.max(2, Math.min(6, Math.floor(height / 3.4)));
    for (let index = 1; index < bands; index += 1) {
      const band = scaledBox(width + 0.18, 0.1, depth + 0.18, trim);
      band.position.y = (height / bands) * index;
      group.add(band);
    }
    const front = -depth / 2;
    if (street) {
      const lobby = scaledBox(width * 0.48, 1.55, 0.06, glass());
      lobby.position.set(-width * 0.1, 1.15, front - 0.06);
      const lobbyFrame = scaledBox(width * 0.54, 1.75, 0.05, trim);
      lobbyFrame.position.set(-width * 0.1, 1.15, front - 0.02);
      const lobbyDoor = scaledBox(0.9, 1.85, 0.08, materials.lambert(0x241c18, { flat: true }));
      lobbyDoor.position.set(width * 0.26, 0.98, front - 0.08);
      group.add(lobbyFrame, lobby, lobbyDoor);
    }
    const balconyCount = Math.max(1, Math.min(4, Math.floor((height - 4) / 3.2)));
    for (let index = 0; index < balconyCount; index += 1) {
      const y = 3.5 + index * 3.15;
      if (y > height - 1.4) break;
      const slabW = Math.min(3.4, width * 0.34);
      const x = width * 0.16;
      const slab = scaledBox(slabW, 0.1, 0.55, skirtMat);
      slab.position.set(x, y, front - 0.22);
      const rail = scaledBox(slabW, 0.08, 0.06, trim);
      rail.position.set(x, y + 0.42, front - 0.46);
      group.add(slab, rail);
      for (const end of [-1, 1]) {
        const post = scaledBox(0.06, 0.42, 0.06, trim);
        post.position.set(x + end * (slabW * 0.5 - 0.04), y + 0.24, front - 0.46);
        const sideRail = scaledBox(0.05, 0.08, 0.5, trim);
        sideRail.position.set(x + end * (slabW * 0.5 - 0.04), y + 0.42, front - 0.22);
        group.add(post, sideRail);
      }
    }
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.55, 1.05, 8), skirtMat);
    tank.position.set(width * 0.28, height + 1.75, depth * 0.28);
    const antenna = scaledBox(0.06, 1.7, 0.06, trim);
    antenna.position.set(-width * 0.28, height + 1.6, -depth * 0.22);
    group.add(tank, antenna);
    group.userData.depth = depth;
    group.userData.width = width;
    bakeStatic(group);
    return group;
  }

  function createShop(rand, litChance) {
    const group = createTower(rand, litChance, false);
    const width = group.userData.width;
    const depth = group.userData.depth;
    const awningColor = pick([0xd23b3b, 0x2f6adf, 0xf0c431, 0x2f9d6a], rand);
    const awningMesh = scaledBox(width * 0.86, 0.1, 1.5, materials.awning(awningColor));
    awningMesh.position.set(0, 2.7, -depth / 2 - 0.55);
    awningMesh.rotation.x = AWNING_PITCH;
    const front = -depth / 2 - 0.06;
    const trim = materials.lambert(0x2a3138, { flat: true });
    const storeFrame = scaledBox(width * 0.62, 1.6, 0.05, trim);
    storeFrame.position.set(-width * 0.12, 1.15, front + 0.04);
    const store = scaledBox(width * 0.55, 1.35, 0.08, glass());
    store.position.set(-width * 0.12, 1.15, front);
    const sill = scaledBox(width * 0.64, 0.1, 0.16, trim);
    sill.position.set(-width * 0.12, 0.4, front - 0.06);
    const shopDoor = scaledBox(0.8, 1.7, 0.08, materials.lambert(0x3a2a24, { flat: true }));
    shopDoor.position.set(width * 0.28, 0.9, front);
    const doorFrame = scaledBox(1.0, 1.9, 0.05, trim);
    doorFrame.position.set(width * 0.28, 0.98, front + 0.04);
    const board = scaledBox(width * 0.32, 0.4, 0.08, materials.lambert(0x1b1b1b, { flat: true }));
    board.position.set(width * 0.28, 2.15, front - 0.08);
    const letter = scaledBox(width * 0.24, 0.16, 0.03, materials.lambert(awningColor, { flat: true }));
    letter.position.set(width * 0.28, 2.15, front - 0.14);
    const valance = scaledBox(width * .86, .29, .085, materials.awning(awningColor));
    valance.position.set(0, 2.38, front - 1.21);
    group.add(valance);
    for (const x of [-.33, -.18, -.03, .12]) {
      const muntin = scaledBox(.055, 1.43, .09, materials.lambert(0xffedc7));
      muntin.position.set(width * x, 1.15, front - .07);
      group.add(muntin);
    }
    group.add(awningMesh, storeFrame, store, sill, doorFrame, shopDoor, board, letter);
    bakeStatic(group);
    return group;
  }

  function createBench() {
    const group = new THREE.Group();
    const seat = scaledBox(1.6, 0.08, 0.46, wood());
    seat.position.y = BENCH.seatY;
    const back = scaledBox(1.6, 0.42, 0.08, wood());
    back.position.set(0, 0.78, BENCH.backZ);
    group.add(seat, back);
    // Seat underside is seatY - 0.04. Legs run from the sidewalk (y 0) up to it.
    const legMat = metal();
    const legH = BENCH.seatY - 0.04;
    for (const x of [-0.62, 0.62]) {
      for (const z of [-0.14, 0.14]) {
        const leg = scaledBox(0.07, legH, 0.07, legMat);
        leg.position.set(x, legH / 2, z);
        group.add(leg);
      }
    }
    bakeStatic(group);
    return group;
  }

  function createFence(length) {
    const group = new THREE.Group();
    const material = wood();
    const top = scaledBox(length, 0.08, 0.08, material);
    top.position.y = 0.9;
    const mid = scaledBox(length, 0.08, 0.08, material);
    mid.position.y = 0.48;
    group.add(top, mid);
    const posts = Math.max(2, Math.round(length / 1.5));
    for (let index = 0; index < posts; index += 1) {
      const post = scaledBox(0.08, 1.05, 0.08, material);
      post.position.set(-length / 2 + (posts === 1 ? 0 : (index / (posts - 1)) * length), 0.52, 0);
      group.add(post);
    }
    bakeStatic(group);
    return group;
  }

  // House-local yard. Origin matches the house. Local -z is the street.
  // The front rail sits yardDepth in front of the facade, with a gate on the door.
  // Side rails run back toward the wall and stop short of it.
  // Check: doorX 0, yardDepth 4 → front rail z = -depth/2 - 4, and no picket
  // has |x| < 0.45 on that rail.
  function createYardFence({ width, depth, doorX = 0, yardDepth }) {
    const group = new THREE.Group();
    const material = materials.lambert(0xe6dcc8, { flat: true });
    const pathMat = materials.lambert(0xc8bea8, { flat: true });
    const faceZ = -depth / 2;
    const frontZ = faceZ - yardDepth;
    const wallZ = faceZ - 0.32;
    const half = width / 2;
    const gate = 1.2;
    const gateL = doorX - gate / 2;
    const gateR = doorX + gate / 2;
    const runs = [];

    const placeOn = (mesh, axis, along, y, fixed) => {
      if (axis === "x") mesh.position.set(along, y, fixed);
      else mesh.position.set(fixed, y, along);
      group.add(mesh);
    };

    const addSpan = (axis, from, to, fixed, pickets) => {
      const length = to - from;
      if (length < 0.3) return;
      const mid = (from + to) / 2;
      if (axis === "x") runs.push({ axis, x0: from, x1: to, z: fixed });
      else runs.push({ axis, x: fixed, z0: from, z1: to });
      for (const y of [0.4, 0.78]) {
        const rail = scaledBox(axis === "x" ? length : 0.055, 0.055, axis === "x" ? 0.055 : length, material);
        placeOn(rail, axis, mid, y, fixed);
      }
      const posts = Math.max(2, Math.round(length / 1.45));
      for (let index = 0; index < posts; index += 1) {
        const t = posts === 1 ? 0.5 : index / (posts - 1);
        const post = scaledBox(0.08, 1.0, 0.08, material);
        placeOn(post, axis, from + t * length, 0.5, fixed);
      }
      if (!pickets) return;
      const count = Math.max(2, Math.floor(length / 0.22));
      const inset = 0.06;
      const span = Math.max(0.05, length - inset * 2);
      for (let index = 0; index < count; index += 1) {
        const t = count === 1 ? 0.5 : index / (count - 1);
        const picket = scaledBox(0.04, 0.88, 0.025, material);
        // Street side of the front rail is -z, so the pickets face the road.
        placeOn(picket, axis, from + inset + t * span, 0.44, fixed - 0.04);
      }
    };

    addSpan("x", -half, gateL, frontZ, true);
    addSpan("x", gateR, half, frontZ, true);
    addSpan("z", frontZ, wallZ, -half, false);
    addSpan("z", frontZ, wallZ, half, false);
    for (const x of [gateL, gateR]) {
      const post = scaledBox(0.09, 1.05, 0.09, material);
      post.position.set(x, 0.52, frontZ);
      group.add(post);
    }

    const pathFar = faceZ - 0.62;
    const pathLen = pathFar - frontZ;
    if (pathLen > 0.35) {
      const path = scaledBox(0.92, 0.04, pathLen, pathMat);
      path.position.set(doorX, 0.025, frontZ + pathLen / 2);
      group.add(path);
    }

    group.userData.yard = { faceZ, frontZ, wallZ, gateL, gateR, half, runs };
    bakeStatic(group);
    return group;
  }

  function createHydrant() {
    const group = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.55, 6), materials.lambert(0xc0392b, { flat: true }));
    body.position.y = 0.32;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.16, 6), materials.lambert(0xdedede, { flat: true }));
    cap.position.y = 0.66;
    group.add(body, cap);
    bakeStatic(group);
    return group;
  }

  function createConeProp() {
    const group = new THREE.Group();
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.28, 0.07, 8),
      materials.lambert(0x1c1c1c, { flat: true }),
    );
    base.position.y = 0.035;
    const body = new THREE.Mesh(cone, materials.lambert(0xf26b1d, { flat: true }));
    body.scale.set(0.24, 0.78, 0.24);
    body.position.y = 0.46;
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.15, 0.09, 8),
      materials.lambert(0xf7f7f7, { flat: true }),
    );
    band.position.y = 0.42;
    group.add(base, body, band);
    return group;
  }

  function createCrate(rand) {
    const mesh = scaledBox(0.5 + rand() * 0.3, 0.4, 0.48, materials.lambert(0xb08968, { flat: true }));
    mesh.position.y = 0.2;
    mesh.rotation.y = rand();
    return mesh;
  }

  function createSign(text) {
    const group = new THREE.Group();
    const pole = scaledBox(0.08, 2.3, 0.08, metal());
    pole.position.set(0, 1.15, SIGN_POLE_Z);
    const boardMat = materials.sign(text);
    boardMat.side = THREE.DoubleSide;
    const board = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.46), boardMat);
    board.position.set(0, 2.25, SIGN_BOARD_Z);
    board.rotation.y = Math.PI;
    group.add(pole, board);
    return group;
  }

  function createBusStop() {
    const group = new THREE.Group();
    const frame = metal();
    for (const x of [-1.3, 1.3]) {
      const pole = scaledBox(0.08, 2.4, 0.08, frame);
      pole.position.set(x, 1.2, 0);
      group.add(pole);
    }
    const roof = scaledBox(3.1, 0.1, 1.5, materials.lambert(0x5f6a72, { flat: true }));
    roof.position.y = 2.45;
    const panel = scaledBox(2.6, 1.3, 0.06, materials.lambert(0xc5dbe6, { flat: true, opacity: 0.85 }));
    panel.position.set(0, 1.4, 0.55);
    group.add(roof, panel);
    const sign = createSign("BUS");
    sign.position.set(1.9, 0, 0.2);
    group.add(sign);
    bakeStatic(group);
    return group;
  }

  function shapePoint(angle, radius) {
    return { x: Math.cos(angle) * radius, z: -Math.sin(angle) * radius };
  }

  function flatShape(radii, material, y) {
    const shape = new THREE.Shape();
    radii.forEach((radius, index) => {
      const angle = (index / radii.length) * Math.PI * 2;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      if (index === 0) shape.moveTo(x, z);
      else shape.lineTo(x, z);
    });
    const geometry = new THREE.ShapeGeometry(shape);
    geometry.rotateX(-Math.PI / 2);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.y = y;
    return mesh;
  }

  // Raised broken lip around a dark mouth. Vertices stick up; the mesh
  // origin stays on the road so the hole does not read as a mound.
  function craterRim(outer, opening, material, raw) {
    const positions = [];
    const push = (point, y) => positions.push(point.x, y, point.z);
    for (let index = 0; index < outer.length; index += 1) {
      const next = (index + 1) % outer.length;
      const a0 = (index / outer.length) * Math.PI * 2;
      const a1 = (next / outer.length) * Math.PI * 2;
      const lip0 = 0.05 + (raw[index] - 0.58) * 0.16;
      const lip1 = 0.05 + (raw[next] - 0.58) * 0.16;
      const o0 = shapePoint(a0, outer[index]);
      const o1 = shapePoint(a1, outer[next]);
      const n0 = shapePoint(a0, opening[index]);
      const n1 = shapePoint(a1, opening[next]);
      push(o0, lip0); push(n0, 0.028); push(o1, lip1);
      push(n0, 0.028); push(n1, 0.028); push(o1, lip1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, material);
  }

  function createPothole(rand) {
    const group = new THREE.Group();
    const asphalt = materials.lambert(0x4a5058, { flat: true });
    const chip = materials.lambert(0x6a645c, { flat: true });
    const rimMat = materials.lambert(0x5e656c, { flat: true, side: THREE.DoubleSide });
    const voidMat = materials.lambert(0x070809, { flat: true });
    const dirt = materials.lambert(0x2a1c14, { flat: true });
    const jagged = (count, min, span) => {
      const radii = [];
      for (let index = 0; index < count; index += 1) radii.push(min + rand() * span);
      return radii;
    };
    // Same rand count as before, so the rest of the chunk stays put.
    // The raw span is a star. Compress it into a lumpy oval about a meter and a half across.
    const raw = jagged(10, 0.58, 0.6);
    const inner = jagged(9, 0.28, 0.2);
    const floor = jagged(7, 0.14, 0.12);
    const lip = raw.map((radius) => 0.74 + (radius - 0.58) * 0.38);
    const opening = lip.map((radius, index) => {
      const tuck = (inner[index % inner.length] - 0.28) / 0.2;
      return radius * (0.84 + tuck * 0.08);
    });
    const mouth = flatShape(opening.map((radius) => radius * 1.04), voidMat, 0.02);
    group.add(mouth);
    const soil = flatShape(floor.map((radius) => radius * 0.85), dirt, 0.026);
    group.add(soil);
    group.add(craterRim(lip, opening, rimMat, raw));
    const chunks = 6 + Math.floor(rand() * 3);
    for (let index = 0; index < chunks; index += 1) {
      const angle = rand() * Math.PI * 2;
      const reach = rand();
      const width = 0.16 + rand() * 0.16;
      const depth = 0.12 + rand() * 0.1;
      const slab = scaledBox(width, 0.05, depth, rand() > 0.45 ? chip : asphalt);
      const spoke = Math.floor((angle / (Math.PI * 2)) * lip.length) % lip.length;
      const point = shapePoint(angle, lip[spoke] * (0.9 + reach * 0.14));
      slab.position.set(point.x, 0.04, point.z);
      // Local +Z is radial after the yaw, and a negative pitch lifts that outer edge.
      const tilt = 0.5 + rand() * 0.45;
      slab.rotation.set(-tilt, angle + Math.PI / 2, (rand() - 0.5) * 0.35);
      group.add(slab);
    }
    return group;
  }

  function createSlick(rand) {
    const group = new THREE.Group();
    const radii = [];
    let outer = 0;
    for (let index = 0; index < 12; index += 1) {
      const radius = 1.05 + rand() * 1.05;
      radii.push(radius);
      if (radius > outer) outer = radius;
    }
    const mesh = flatShape(radii, materials.slick(), 0.03);
    mesh.rotation.y = rand() * Math.PI;
    group.add(mesh);
    group.userData.radius = outer;
    return group;
  }

  function createCow(rand) {
    const group = new THREE.Group();
    const hide = materials.lambert(0xf4f1ea, { flat: false });
    const dark = materials.lambert(0x241c18, { flat: true });
    const hoofMat = materials.lambert(0x1a1614, { flat: true });
    const pink = materials.lambert(0xf0b0b8, { flat: true });
    const nose = materials.lambert(0xe7a090, { flat: true });
    // One barrel, not a pile of gems. Local −z is the face.
    const body = new THREE.Mesh(propGeo(THREE, "ellipsoid"), hide);
    body.scale.set(0.34, 0.26, 0.5);
    body.position.set(0, 0.74, 0.04);
    group.add(body);
    // Six rand() calls, same as the old spots, so the herd after this cow stays put.
    for (let index = 0; index < 3; index += 1) {
      const jitter = (rand() - 0.5) * 0.06;
      const along = (rand() - 0.35) * 0.5;
      const side = index === 0 ? 1 : -1;
      const spot = scaledBox(0.07, 0.16 + index * 0.05, 0.2 + (index === 2 ? 0.08 : 0), dark);
      spot.position.set(side * 0.3, 0.8 + (index === 1 ? 0.06 : 0), along + jitter);
      group.add(spot);
    }
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.32, 6), hide);
    neck.position.set(0, 0.92, -0.42);
    neck.rotation.x = -0.85;
    const dewlap = scaledBox(0.06, 0.1, 0.05, pink);
    dewlap.position.set(0, 0.78, -0.52);
    dewlap.rotation.x = -0.35;
    const head = new THREE.Mesh(propGeo(THREE, "ellipsoid"), hide);
    head.scale.set(0.16, 0.13, 0.18);
    head.position.set(0, 1.05, -0.7);
    const snout = scaledBox(0.15, 0.1, 0.16, nose);
    snout.position.set(0, 0.96, -0.88);
    const nostrilL = scaledBox(0.035, 0.03, 0.02, dark);
    nostrilL.position.set(-0.04, 0.94, -0.97);
    const nostrilR = scaledBox(0.035, 0.03, 0.02, dark);
    nostrilR.position.set(0.04, 0.94, -0.97);
    group.add(neck, dewlap, head, snout, nostrilL, nostrilR);
    for (const x of [-1, 1]) {
      const ear = scaledBox(0.14, 0.05, 0.07, pink);
      ear.position.set(x * 0.18, 1.02, -0.64);
      ear.rotation.z = x * 0.9;
      const horn = new THREE.Mesh(cone, dark);
      horn.scale.set(0.04, 0.18, 0.04);
      horn.position.set(x * 0.09, 1.22, -0.62);
      horn.rotation.z = -x * 0.7;
      const eye = scaledBox(0.05, 0.05, 0.03, dark);
      eye.position.set(x * 0.1, 1.08, -0.82);
      const shine = scaledBox(0.018, 0.018, 0.012, hide);
      shine.position.set(x * 0.11, 1.095, -0.84);
      group.add(ear, horn, eye, shine);
    }
    const udder = scaledBox(0.16, 0.12, 0.16, pink);
    udder.position.set(0, 0.4, 0.22);
    group.add(udder);
    for (const x of [-0.04, 0.04]) {
      const teat = scaledBox(0.028, 0.07, 0.028, pink);
      teat.position.set(x, 0.28, 0.24);
      group.add(teat);
    }
    const tail = scaledBox(0.04, 0.32, 0.04, dark);
    tail.position.set(0, 0.62, 0.52);
    tail.rotation.x = 0.7;
    const tuft = new THREE.Mesh(foliage, dark);
    tuft.scale.set(0.07, 0.07, 0.07);
    tuft.position.set(0, 0.42, 0.64);
    group.add(tail, tuft);
    const addLeg = (x, z, front) => {
      const hipPivot = new THREE.Group();
      hipPivot.position.set(x, 0.56, z);
      hipPivot.rotation.x = front ? 0.22 : -0.16;
      const thigh = formed(THREE, "soft", 0.12, 0.28, 0.13, hide);
      thigh.position.y = -0.14;
      const knee = new THREE.Group();
      knee.position.y = -0.28;
      knee.rotation.x = front ? -0.55 : 0.4;
      const shin = formed(THREE, "soft", 0.08, 0.22, 0.08, hide);
      shin.position.y = -0.11;
      const hoof = scaledBox(0.09, 0.06, 0.11, hoofMat);
      hoof.position.set(0, -0.24, front ? -0.03 : 0.02);
      knee.add(shin, hoof);
      hipPivot.add(thigh, knee);
      group.add(hipPivot);
    };
    addLeg(-0.16, -0.18, true);
    addLeg(0.16, -0.18, true);
    addLeg(-0.17, 0.28, false);
    addLeg(0.17, 0.28, false);
    return group;
  }

  function createSheep() {
    const group = new THREE.Group();
    const woolMat = materials.lambert(0xf7f4ee, { flat: false });
    const black = materials.lambert(0x1a1a1a, { flat: true });
    const woolShade = materials.lambert(0xe4ddd2, { flat: true });
    const pale = materials.lambert(0xf4f1ea, { flat: true });
    // A long fleece with a black face in front of it. Puffs keep the wool read.
    const body = new THREE.Mesh(propGeo(THREE, "ellipsoid"), woolMat);
    body.scale.set(0.28, 0.22, 0.36);
    body.position.set(0, 0.5, 0.02);
    group.add(body);
    const puffs = [
      [0, 0.68, 0.04, 0.24, 0.1, 0.28, woolMat],
      [0, 0.5, 0.26, 0.18, 0.16, 0.14, woolShade],
      [-0.2, 0.52, 0.02, 0.12, 0.14, 0.18, woolShade],
      [0.2, 0.5, 0.0, 0.12, 0.14, 0.18, woolMat],
    ];
    for (const [x, y, z, sx, sy, sz, material] of puffs) {
      const puff = new THREE.Mesh(propGeo(THREE, "crown"), material);
      puff.scale.set(sx, sy, sz);
      puff.position.set(x, y, z);
      group.add(puff);
    }
    const neck = scaledBox(0.14, 0.14, 0.24, black);
    neck.position.set(0, 0.5, -0.28);
    const head = new THREE.Mesh(propGeo(THREE, "ellipsoid"), black);
    head.scale.set(0.14, 0.12, 0.15);
    head.position.set(0, 0.54, -0.44);
    const muzzle = scaledBox(0.11, 0.075, 0.1, black);
    muzzle.position.set(0, 0.48, -0.56);
    group.add(neck, head, muzzle);
    for (const x of [-1, 1]) {
      const ear = scaledBox(0.18, 0.05, 0.04, black);
      ear.position.set(x * 0.2, 0.58, -0.4);
      ear.rotation.z = x * 0.45;
      const eye = scaledBox(0.042, 0.04, 0.02, pale);
      eye.position.set(x * 0.06, 0.57, -0.54);
      const pupil = scaledBox(0.02, 0.022, 0.012, black);
      pupil.position.set(x * 0.064, 0.568, -0.552);
      group.add(ear, eye, pupil);
    }
    const tail = new THREE.Mesh(foliage, woolShade);
    tail.scale.set(0.07, 0.07, 0.05);
    tail.position.set(0, 0.54, 0.36);
    group.add(tail);
    for (const [x, z] of [[-0.12, -0.06], [0.12, -0.06], [-0.13, 0.2], [0.13, 0.2]]) {
      const leg = formed(THREE, "soft", 0.06, 0.3, 0.06, black);
      leg.position.set(x, 0.15, z);
      group.add(leg);
    }
    return group;
  }

  function createAnimal(rand, kind) {
    const body = animalModel(kind === "sheep" ? "sheep" : "cattle");
    if (body) {
      // Keep the six coat draws in the course seed.
      if (kind !== "sheep") for (let n = 0; n < 6; n++) rand();
      const group = new THREE.Group();
      group.userData.body = body;
      group.add(body);
      return group;
    }
    return kind === "sheep" ? createSheep() : createCow(rand);
  }

  function createDog(rand) {
    const group = new THREE.Group();
    const fur = materials.lambert(pick([0xc4a574, 0x3a2a22, 0xf2efe8, 0x2a2a2a, 0x8a5a32], rand), { flat: false });
    const dog = animalModel("dog");
    if (dog) {
      group.add(dog);
      group.userData.body = dog;
    } else {
      const body = new THREE.Mesh(propGeo(THREE, "ellipsoid"), fur);
      body.scale.set(0.14, 0.11, 0.22);
      body.position.y = 0.2;
      const head = new THREE.Mesh(propGeo(THREE, "ellipsoid"), fur);
      head.scale.set(0.09, 0.09, 0.1);
      head.position.set(0, 0.3, -0.18);
      const snout = new THREE.Mesh(propGeo(THREE, "ellipsoid"), fur);
      snout.scale.set(0.05, 0.045, 0.07);
      snout.position.set(0, 0.26, -0.26);
      const tail = scaledBox(0.03, 0.12, 0.03, fur);
      tail.position.set(0, 0.3, 0.16);
      tail.rotation.x = -0.8;
      group.add(body, head, snout, tail);
      for (const [x, z] of [[-0.06, -0.08], [0.06, -0.08], [-0.06, 0.08], [0.06, 0.08]]) {
        const leg = formed(THREE, "soft", 0.035, 0.12, 0.035, fur);
        leg.position.set(x, 0.06, z);
        group.add(leg);
      }
    }
    // Collar sits ahead of the walker. The leash runs back up to the right hand.
    const collar = dog ? new THREE.Vector3(0, .37, -.16) : new THREE.Vector3(0, 0.32, -0.04);
    const hand = new THREE.Vector3(-0.18, 0.86, 0.58);
    const span = hand.clone().sub(collar);
    const length = span.length();
    const leash = scaledBox(0.012, 0.012, length, materials.lambert(0x222222, { flat: true }));
    leash.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), span.multiplyScalar(1 / length));
    leash.position.copy(collar).addScaledVector(span, length * 0.5);
    group.add(leash);
    group.position.set(0.42, 0, -0.58);
    return group;
  }

  function createCafe(rand) {
    const group = new THREE.Group();
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.08, 8), materials.lambert(0xf4f1ea, { flat: true }));
    top.position.y = 0.75;
    const leg = scaledBox(0.08, 0.75, 0.08, metal());
    leg.position.y = 0.38;
    const umbrella = new THREE.Mesh(cone, materials.awning(pick([0xd23b3b, 0xf0c431], rand)));
    umbrella.scale.set(1.3, 0.55, 1.3);
    umbrella.position.y = 1.85;
    const pole = scaledBox(0.06, 1.15, 0.06, metal());
    pole.position.y = 1.35;
    group.add(top, leg, umbrella, pole);
    bakeStatic(group);
    return group;
  }

  // Town figures and chunks share these. Vertex color carries the old material
  // color, so a whole person or a whole block is one draw.
  // Tile in metres across chunk seams. Use a local grain seed so that
  // changing the paving never moves a traffic spawn or a building.
  function surface(sod) {
    const n = 512, pixels = new Uint8Array(n * n * 4);
    let seed = 7429;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const u = x * Math.PI * 2 / n, v = y * Math.PI * 2 / n;
        const patch = Math.sin(2 * u + Math.cos(3 * v)) + Math.sin(5 * v - u + Math.sin(6 * u))
          + .5 * Math.cos(8 * u + 9 * v) + .3 * Math.sin(17 * v - 21 * u);
        const value = 164 + patch * (sod ? 27 : 9) + (random() - .5) * (sod ? 72 : 108);
        const k = 4 * (y * n + x);
        pixels[k] = Math.min(255, value + (sod ? patch * 14 : 0));
        pixels[k + 1] = Math.min(255, value);
        pixels[k + 2] = Math.min(255, sod ? value * .8 : value);
        pixels[k + 3] = 255;
      }
    }
    if (sod) for (let i = 0; i < 55000; i++) {
      const x = Math.floor(random() * n), y = Math.floor(random() * n);
      const rise = 2 + random() * 5, lean = random() - .5;
      const value = 90 + random() * 155;
      for (let j = 0; j < rise; j++) {
        const k = 4 * (((y + j) % n) * n + ((n + x + Math.round(lean * j)) % n));
        pixels[k] = value;
        pixels[k + 1] = value;
        pixels[k + 2] = value * .67;
      }
    }
    const map = new THREE.DataTexture(pixels, n, n);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.generateMipmaps = true;
    map.anisotropy = 4;
    map.needsUpdate = true;
    return new THREE.MeshLambertMaterial({ vertexColors: true, map });
  }
  let sodPaint, gritPaint;
  const paintedFront = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
  const paintedDouble = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const paintedGlass = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const paintedShadow = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });

  function canPaint(mesh) {
    const material = mesh.material;
    if (!mesh.isMesh || !material || Array.isArray(material) || material.map) return false;
    if (material.transparent && material.opacity < 1) return false;
    if (material.emissive && material.emissive.getHex() !== 0) return false;
    return !!material.color;
  }

  function isGlass(mesh) {
    const material = mesh.material;
    if (!mesh.isMesh || !material || Array.isArray(material) || material.map) return false;
    return material !== materials.shadow && material.transparent && material.opacity < 1;
  }

  function dropMesh(mesh) {
    const geometry = mesh.geometry;
    mesh.removeFromParent();
    if (geometry && !geometry.userData.shared) geometry.dispose();
  }

  function isEmissive(mesh) {
    const material = mesh.material;
    if (!mesh.isMesh || !material || Array.isArray(material) || material.map) return false;
    if (material.transparent && material.opacity < 1) return false;
    return !!(material.emissive && material.emissive.getHex() !== 0);
  }

  function buildPainted(meshes, material, parent, keepMaterialColor = false) {
    const inverse = new THREE.Matrix4().copy(parent.matrixWorld).invert();
    const positions = [];
    const normals = [];
    const colors = [];
    const uv = [];
    const color = new THREE.Color();
    const vertex = new THREE.Vector3();
    const facing = new THREE.Vector3();
    const normalMatrix = new THREE.Matrix3();
    const matrix = new THREE.Matrix4();
    for (const mesh of meshes) {
      const geometry = mesh.geometry;
      const position = geometry?.getAttribute?.("position");
      if (!position) continue;
      const normal = geometry.getAttribute("normal");
      const index = geometry.getIndex();
      matrix.multiplyMatrices(inverse, mesh.matrixWorld);
      normalMatrix.getNormalMatrix(matrix);
      if (!keepMaterialColor) color.copy(mesh.material.color);
      const count = index ? index.count : position.count;
      for (let i = 0; i < count; i += 1) {
        const slot = index ? index.getX(i) : i;
        vertex.fromBufferAttribute(position, slot).applyMatrix4(matrix);
        positions.push(vertex.x, vertex.y, vertex.z);
        if (normal) facing.fromBufferAttribute(normal, slot).applyMatrix3(normalMatrix).normalize();
        else facing.set(0, 1, 0);
        normals.push(facing.x, facing.y, facing.z);
        if (material.map) uv.push(vertex.x / 7, vertex.z / 7);
        if (!keepMaterialColor) colors.push(color.r, color.g, color.b);
      }
    }
    if (!positions.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    if (uv.length) geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    if (!keepMaterialColor) geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geometry.computeBoundingSphere();
    const painted = new THREE.Mesh(geometry, material);
    painted.matrixAutoUpdate = false;
    painted.updateMatrix();
    parent.add(painted);
    return painted;
  }

  function pruneEmpty(object, root) {
    // Joint groups have no drawable children once the skin is bound.
    // As in fold(), leave the entire moving hierarchy intact.
    if (object.userData?.actor) return;
    for (const child of [...object.children]) pruneEmpty(child, root);
    if (object === root || object.isMesh) return;
    if (object.userData?.exhaust || object.userData?.lights) return;
    if (object.children.length === 0) object.removeFromParent();
  }

  // Fold paintable meshes into a few vertex-colored draws. `skip` stops a
  // subtree (a moving person, or a wheel that still has to spin).
  function fold(root, skip) {
    root.updateMatrixWorld(true);
    const sod = [], grit = [];
    const front = [];
    const double = [];
    const glass = [];
    const shadow = [];
    const emissive = new Map();
    const hubs = new Map();
    const walk = (object) => {
      if (object !== root && skip?.(object)) return;
      if (object.isMesh && !object.isBatchedMesh) {
        if (object.userData.surface === "sod") sod.push(object);
        else if (object.userData.surface === "grit") grit.push(object);
        else if (object.userData?.hub) {
          const list = hubs.get(object.material);
          if (list) list.push(object);
          else hubs.set(object.material, [object]);
        } else if (object.material === materials.shadow) shadow.push(object);
        else if (isGlass(object)) glass.push(object);
        else if (canPaint(object)) {
          const side = object.material.side;
          (side === THREE.DoubleSide || side === THREE.BackSide ? double : front).push(object);
        } else if (isEmissive(object)) {
          const list = emissive.get(object.material);
          if (list) list.push(object);
          else emissive.set(object.material, [object]);
        }
      }
      for (const child of object.children) walk(child);
    };
    walk(root);
    if (sod.length) buildPainted(sod, sodPaint ??= surface(true), root);
    if (grit.length) buildPainted(grit, gritPaint ??= surface(false), root);
    buildPainted(front, paintedFront, root);
    buildPainted(double, paintedDouble, root);
    buildPainted(glass, paintedGlass, root);
    buildPainted(shadow, paintedShadow, root);
    const dropped = [...sod, ...grit, ...front, ...double, ...glass, ...shadow];
    // A single cop lamp stays itself so the flasher still holds that mesh.
    // Two headlights that share a material become one draw.
    for (const [material, meshes] of emissive) {
      if (meshes.length < 2) continue;
      buildPainted(meshes, material, root, true);
      dropped.push(...meshes);
    }
    // One hub stays on its wheel so traffic can roll it. A parked row shares
    // one metal mesh. Lambert would drop the metalness and the facets crawl.
    for (const [material, meshes] of hubs) {
      if (meshes.length < 2) continue;
      buildPainted(meshes, material, root, true);
      dropped.push(...meshes);
    }
    for (const mesh of dropped) dropMesh(mesh);
    pruneEmpty(root, root);
  }

  function freezeStatic(object) {
    for (const child of object.children) {
      if (child.userData?.actor) continue;
      if (child.isMesh && !child.material.transparent) {
        child.receiveShadow = true;
        child.castShadow = child.material !== gritPaint && child.material !== sodPaint;
      }
      if (child.matrixAutoUpdate) {
        child.updateMatrix();
        child.matrixAutoUpdate = false;
      }
      freezeStatic(child);
    }
  }

  // A traffic car or a town animal. People are not sealed: they keep limbs.
  // Each wheel pivot keeps its metal hub. The tire folds into the pivot.
  function seal(group) {
    if (!group) return group;
    const wheels = new Set(group.userData.wheels || []);
    for (const pivot of wheels) fold(pivot);
    fold(group, (object) => wheels.has(object));
    delete group.userData.limbs;
    return group;
  }

  // Everything in a chunk that is not a moving actor.
  function compile(root) {
    const groves = new Map();
    root.updateMatrixWorld(true);
    const inverse = root.matrixWorld.clone().invert();
    root.traverse(node => {
      if (!node.userData.grove) return;
      if (!groves.has(node.geometry)) groves.set(node.geometry, []);
      groves.get(node.geometry).push(node);
    });
    for (const [geometry, nodes] of groves) {
      const row = new THREE.InstancedMesh(geometry, nodes[0].material, nodes.length);
      nodes.forEach((node, i) => {
        row.setMatrixAt(i, new THREE.Matrix4().multiplyMatrices(inverse, node.matrixWorld));
        node.removeFromParent();
      });
      root.add(row);
    }
    fold(root, (object) => object.isInstancedMesh || !!object.userData?.actor);
    freezeStatic(root);
    return root;
  }

  const paintedMaterials = new Set([paintedFront, paintedDouble, paintedGlass, paintedShadow]);
  const batchInverse = new THREE.Matrix4();
  const batchWorld = new THREE.Matrix4();

  // Moving town meshes that already share a material. One BatchedMesh per
  // material, rebuilt with the chunk, so a disposed block frees its buffer.
  // r160 does not pack deleted instances. perObjectFrustumCulled and sorting
  // stay off so the renderer submits one multi-draw instead of walking every
  // person. The batch sits at the origin in shader space, so instance matrices
  // are world matrices. Frustum culling the batch would hide everyone: the
  // stored vertices are still in each person's local space.
  function createDrawSet(parent) {
    const sets = new Map();
    const pending = [];
    let closed = false;

    function adopt(group) {
      if (!group || closed) return;
      const taken = [];
      group.traverse((node) => {
        if (node.isMesh && paintedMaterials.has(node.material)) taken.push(node);
      });
      for (const node of taken) {
        const anchor = node.parent;
        const geometry = node.geometry;
        if (!anchor || !geometry?.getAttribute?.("position")) continue;
        node.removeFromParent();
        pending.push({ material: node.material, geometry, anchor });
      }
    }

    // The buffer is sized to these meshes. r160 cannot grow or pack it later.
    function finish() {
      if (closed) return;
      closed = true;
      const byMaterial = new Map();
      for (const item of pending) {
        const list = byMaterial.get(item.material);
        if (list) list.push(item);
        else byMaterial.set(item.material, [item]);
      }
      pending.length = 0;
      for (const [material, items] of byMaterial) {
        let verts = 0;
        for (const item of items) verts += item.geometry.getAttribute("position").count;
        const mesh = new THREE.BatchedMesh(items.length, Math.max(1, verts), 1, material);
        mesh.castShadow = !material.transparent;
        mesh.perObjectFrustumCulled = false;
        mesh.sortObjects = false;
        mesh.frustumCulled = false;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        parent.add(mesh);
        const bucket = { mesh, items: [] };
        sets.set(material, bucket);
        for (const item of items) {
          // Three.js 0.185: addGeometry returns a geometry id; the instance that
          // setMatrixAt addresses comes from addInstance.
          const id = mesh.addInstance(mesh.addGeometry(item.geometry));
          bucket.items.push({ id, anchor: item.anchor });
          if (!item.geometry.userData.shared) item.geometry.dispose();
        }
      }
    }

    function sync() {
      for (const bucket of sets.values()) {
        bucket.mesh.updateWorldMatrix(true, false);
        batchInverse.copy(bucket.mesh.matrixWorld).invert();
        for (const item of bucket.items) {
          item.anchor.updateWorldMatrix(true, false);
          batchWorld.multiplyMatrices(batchInverse, item.anchor.matrixWorld);
          bucket.mesh.setMatrixAt(item.id, batchWorld);
        }
      }
    }

    function dispose() {
      for (const bucket of sets.values()) {
        bucket.mesh.geometry?.dispose();
        bucket.mesh._matricesTexture?.dispose();
        bucket.mesh.removeFromParent();
      }
      sets.clear();
    }

    // finish() closes the set. A new hill has to open it again or the next
    // fleet is never drawn.
    function reset() {
      dispose();
      closed = false;
      pending.length = 0;
    }

    return { adopt, finish, sync, dispose, reset };
  }

  return {
    createPerson,
    createTree,
    createLamp,
    createCar,
    createHouse,
    createTower,
    createShop,
    createBench,
    createFence,
    createYardFence,
    createHydrant,
    createCone: createConeProp,
    createCrate,
    createSign,
    createBusStop,
    createCafe,
    createPothole,
    bake: bakeStatic,
    createSlick,
    createAnimal,
    createDog,
    seal,
    compile,
    createDrawSet,
  };
}
