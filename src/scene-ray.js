// Nearest scenery hit along a headset pointer ray. The caller passes the road
// and town meshes. The HUD root is not scenery: a panel in front of the hill
// still takes the trigger, and a nearer hill mesh yields it.

import * as THREE from "three";

const originScratch = new THREE.Vector3();
const directionScratch = new THREE.Vector3();

function underRoot(object, root) {
  let node = object;
  while (node) {
    if (node === root) return true;
    node = node.parent;
  }
  return false;
}

export function nearestSceneHitDistance(raycaster, origin, direction, targets, hudRoot = null) {
  if (!raycaster || origin == null || direction == null) return null;
  const list = [];
  for (const object of targets || []) {
    if (!object || object === hudRoot || underRoot(object, hudRoot)) continue;
    list.push(object);
  }
  if (!list.length) return null;
  directionScratch.set(Number(direction.x), Number(direction.y), Number(direction.z));
  if (!(directionScratch.lengthSq() > 1e-12)) return null;
  directionScratch.normalize();
  originScratch.set(Number(origin.x), Number(origin.y), Number(origin.z));
  raycaster.set(originScratch, directionScratch);
  const hits = raycaster.intersectObjects(list, true);
  for (const hit of hits) {
    if (hudRoot && underRoot(hit.object, hudRoot)) continue;
    const distance = Number(hit.distance);
    if (Number.isFinite(distance) && distance >= 0) return distance;
  }
  return null;
}
