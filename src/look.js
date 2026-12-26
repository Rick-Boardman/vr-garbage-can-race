import { turnToward } from "@rb/halo/src/navigation/surface-navigation.js";

import { wrapAngle } from "./course.js";

// Halo yaws a touch drag opposite a mouse drag, so the scene follows the
// finger. A left drag then looks right, and this ride steers with that yaw,
// so the can goes right. Undo the touch delta: a left drag looks left.
// Check: previous 0, halo yaw -0.4 (finger moved left) returns +0.4.
export function undoTouchYaw(previousYaw, haloYaw) {
  const delta = wrapAngle((haloYaw || 0) - (previousYaw || 0));
  return wrapAngle((previousYaw || 0) - delta);
}

export function releasedLook({ dragging, heading, yaw, pitch, roll, blend }) {
  if (dragging) return { yaw, pitch, roll, released: false };
  return { yaw: turnToward(yaw,heading,blend), pitch:pitch*(1-blend), roll:roll*(1-blend), released:true };
}

// The chase rig stays upright so the camera does not drop through the road.
// The lens takes the tumble: positive pitch looks up, which is the rider's
// back-down face (local -z rotated toward +y). Settled walking uses viewPitch.
export function tumbleLook({ bodySpin = 0, bodyRoll = 0, settled = false, viewPitch = 0 } = {}) {
  if (settled) return { pitch: viewPitch, roll: 0 };
  return { pitch: bodySpin || 0, roll: bodyRoll || 0 };
}
