// fileVersion: [1] - 12-12-2026 - 15:30
// Simplified 3D geometry builder for the YAPP_Box preview.
// Builds a rounded box shell with cutouts, and decorative approximations
// of boxMounts, lightTubes, pushButtons, connectors and pcbStands.

import * as THREE from "three";
import { computeShell, getPCB, yappConstants } from "./yappState.js";

const C = yappConstants;

// Build a rounded rectangle shape (2D) used for box outline and cutouts.
function roundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  r = Math.min(r, w / 2, h / 2);
  s.moveTo(r, 0);
  s.lineTo(w - r, 0);
  s.quadraticCurveTo(w, 0, w, r);
  s.lineTo(w, h - r);
  s.quadraticCurveTo(w, h, w - r, h);
  s.lineTo(r, h);
  s.quadraticCurveTo(0, h, 0, h - r);
  s.lineTo(0, r);
  s.quadraticCurveTo(0, 0, r, 0);
  return s;
}

// 2D shape for a cutout given its YAPP parameters.
// item: [posX, posY, width, length, radius, shape, depth, angle]
function cutoutShape(item) {
  const [, , width, length, radius, shape] = item;
  const w = Math.max(width, 0.1);
  const l = Math.max(length, 0.1);
  const r = Math.max(radius || 0, 0);

  if (shape === C.yappCircle) {
    const cr = Math.max(r, 0.1);
    const s = new THREE.Shape();
    s.absarc(0, 0, cr, 0, Math.PI * 2, false);
    return s;
  }
  if (shape === C.yappRoundedRect || shape === C.yappCircleWithFlats || shape === C.yappCircleWithKey) {
    return roundedRectShape(w, l, Math.min(r, Math.min(w, l) / 2));
  }
  // yappRectangle and fallback
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(w, 0);
  s.lineTo(w, l);
  s.lineTo(0, l);
  s.closePath();
  return s;
}

// Center a cutout shape geometry at its own centroid so rotation/positioning is predictable.
function centerShapeGeometry(shape) {
  const geo = new THREE.ShapeGeometry(shape, 24);
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const cx = (bb.min.x + bb.max.x) / 2;
  const cy = (bb.min.y + bb.max.y) / 2;
  geo.translate(-cx, -cy, 0);
  return geo;
}

// Build the outer shell mesh (box with rounded vertical edges via ExtrudeGeometry).
function buildShellMesh(p, shell, material) {
  const shape = roundedRectShape(shell.shellLength, shell.shellWidth, p.roundRadius);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: shell.shellHeight,
    bevelEnabled: false,
    curveSegments: 12,
  });
  // ExtrudeGeometry extrudes along +Z; rotate so height is along Z already (it is).
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(0, 0, 0);
  return mesh;
}

// Hollow the shell: subtract inner cavity. We approximate by drawing the shell
// as outer shell + inner cavity shell (BackSide) so interior is visible.
function buildCavityMesh(p, shell, material) {
  const inner = roundedRectShape(
    shell.shellInsideLength,
    shell.shellInsideWidth,
    Math.max(p.roundRadius - p.wallThickness, 0.5)
  );
  const geo = new THREE.ExtrudeGeometry(inner, {
    depth: shell.shellInsideHeight,
    bevelEnabled: false,
    curveSegments: 12,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(p.wallThickness, p.wallThickness, p.basePlaneThickness);
  return mesh;
}

// Place a cutout on a face. Faces: front/back/left/right use wall faces; base/lid use planes.
// We position using PCB coordinates for wall faces and box coordinates for base/lid,
// matching the default yappCoordPCB behaviour approximately.
function addCutoutToFace(group, face, item, p, shell, cutMaterial) {
  const shape = cutoutShape(item);
  const geo = centerShapeGeometry(shape);
  const depth = item[6] > 0 ? item[6] : (face === "base" || face === "lid" ? p.lidPlaneThickness : p.wallThickness);
  const angle = (item[7] || 0) * Math.PI / 180;
  const pcb = getPCB(p, shell);

  // Determine wall thickness for extrusion
  const wall = (face === "base" || face === "lid") ?
    (face === "base" ? p.basePlaneThickness : p.lidPlaneThickness) : p.wallThickness;

  const extrudeGeo = new THREE.ExtrudeGeometry(shape, { depth: depth + 0.1, bevelEnabled: false, curveSegments: 16 });
  extrudeGeo.translate(0, 0, -0.05);

  const mesh = new THREE.Mesh(extrudeGeo, cutMaterial);

  // Position per face. posX/posY are interpreted in PCB coords for wall faces,
  // and box-inside coords for base/lid (simplified).
  let pos = new THREE.Vector3();
  let rot = new THREE.Euler();

  const cx = item[0];
  const cy = item[1];

  switch (face) {
    case "front": // X = shellLength plane
      pos.set(shell.shellLength - wall / 2, pcb.y + cy, pcb.z + cx);
      rot.set(0, Math.PI / 2, 0);
      break;
    case "back": // X = 0 plane
      pos.set(wall / 2, pcb.y + cy, pcb.z + cx);
      rot.set(0, -Math.PI / 2, 0);
      break;
    case "left": // Y = 0 plane
      pos.set(pcb.x + cx, wall / 2, pcb.z + cy);
      rot.set(Math.PI / 2, 0, 0);
      break;
    case "right": // Y = shellWidth plane
      pos.set(pcb.x + cx, shell.shellWidth - wall / 2, pcb.z + cy);
      rot.set(-Math.PI / 2, 0, 0);
      break;
    case "base": // Z = 0 plane
      pos.set(pcb.x + cx, pcb.y + cy, -wall / 2);
      rot.set(-Math.PI / 2, 0, 0);
      break;
    case "lid": // Z = shellHeight plane; cutout shapes lie in the XY plane, no rotation
      pos.set(pcb.x + cx, pcb.y + cy, shell.shellHeight - wall / 2);
      rot.set(0, 0, 0);
      break;
  }

  mesh.position.copy(pos);
  mesh.rotation.copy(rot);
  mesh.rotateZ(angle);
  group.add(mesh);
}

// Decorative boxMounts: small tabs on outside of walls.
function addBoxMounts(group, p, shell) {
  for (const m of stateBoxMounts) {
    // m: [pos, screwDiameter, widthExtra, height, fillet]
    // Simplified: a small cylinder + tab approximation on each named face.
    // We only render one representative mount per entry for simplicity.
    const faces = m.find(v => typeof v === "number" && v <= C.yappLeft && v >= C.yappBack) ?
      extractFaces(m) : ["yappBack"];
    for (const face of faces) {
      const tab = new THREE.Mesh(
        new THREE.BoxGeometry(p.wallThickness * 2, p.wallThickness * 2, m[3] || 5),
        new THREE.MeshStandardMaterial({ color: 0x888888 })
      );
      positionMount(tab, face, m[0], p, shell);
      group.add(tab);
    }
  }
}

function extractFaces(item) {
  return item.filter(v =>
    v === C.yappLeft || v === C.yappRight || v === C.yappFront || v === C.yappBack
  ).map(v => {
    if (v === C.yappLeft) return "left";
    if (v === C.yappRight) return "right";
    if (v === C.yappFront) return "front";
    return "back";
  });
}

function positionMount(mesh, face, pos, p, shell) {
  const seamZ = p.basePlaneThickness + p.baseWallHeight;
  switch (face) {
    case "front": mesh.position.set(shell.shellLength, shell.shellWidth / 2, seamZ - (mesh.geometry.parameters.height / 2)); break;
    case "back":  mesh.position.set(0, shell.shellWidth / 2, seamZ - (mesh.geometry.parameters.height / 2)); break;
    case "left":  mesh.position.set(shell.shellLength / 2, 0, seamZ - (mesh.geometry.parameters.height / 2)); break;
    case "right": mesh.position.set(shell.shellLength / 2, shell.shellWidth, seamZ - (mesh.geometry.parameters.height / 2)); break;
  }
}

// Light tubes: cylinders through the lid.
function addLightTubes(group, p, shell) {
  for (const t of stateLightTubes) {
    // t: [posx, posy, tubeLength, tubeWidth, tubeWall, gapAbovePcb, type]
    const type = t[6];
    const d = Math.max(t[2], t[3]) + 2 * t[4];
    const geo = type === C.yappCircle ?
      new THREE.CylinderGeometry(d / 2, d / 2, p.lidPlaneThickness + 2, 24) :
      new THREE.BoxGeometry(t[2] + 2 * t[4], t[3] + 2 * t[4], p.lidPlaneThickness + 2);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xffffaa, transparent: true, opacity: 0.6 }));
    const pcb = getPCB(p, shell);
    mesh.position.set(pcb.x + t[0], pcb.y + t[1], shell.shellHeight);
    if (type !== C.yappCircle) mesh.rotation.x = Math.PI / 2;
    group.add(mesh);
  }
}

// Push buttons: cap cylinder/box sticking above lid.
function addPushButtons(group, p, shell) {
  for (const b of statePushButtons) {
    // b: [posx, posy, capLength, capWidth, capRadius, ...]
    const shape = b[10] || C.yappRectangle;
    let geo;
    if (shape === C.yappCircle) {
      geo = new THREE.CylinderGeometry(b[4], b[4], b[5] || 2, 24);
    } else {
      geo = new THREE.BoxGeometry(b[2], b[3], b[5] || 2);
    }
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x44aa44 }));
    const pcb = getPCB(p, shell);
    mesh.position.set(pcb.x + b[0], pcb.y + b[1], shell.shellHeight + (b[5] || 2) / 2);
    group.add(mesh);
  }
}

// Connectors: small cylinders between base and lid.
function addConnectors(group, p, shell) {
  for (const c of stateConnectors) {
    // c: [posx, posy, standHeight, screwD, screwHeadD, insertD, outsideD, ...]
    const outD = Math.max(c[6] || 4, (c[5] || 3) * 1.5 + 0.2);
    const geo = new THREE.CylinderGeometry(outD / 2, outD / 2, c[2] || 5, 20);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xcc8833 }));
    const pcb = getPCB(p, shell);
    mesh.position.set(pcb.x + c[0], pcb.y + c[1], p.basePlaneThickness + (c[2] || 5) / 2);
    group.add(mesh);
  }
}

// PCB stands: small cylinders at PCB corners.
function addPcbStands(group, p, shell) {
  const pcb = getPCB(p, shell);
  const positions = [
    [0, 0], [p.pcbLength, 0], [0, p.pcbWidth], [p.pcbLength, p.pcbWidth]
  ];
  for (const [x, y] of positions) {
    const geo = new THREE.CylinderGeometry(p.standoffDiameter / 2, p.standoffDiameter / 2, p.standoffHeight, 16);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x666666 }));
    mesh.position.set(pcb.x + x, pcb.y + y, p.basePlaneThickness + p.standoffHeight / 2);
    group.add(mesh);
  }
}

// Placeholder arrays; real data will come from state via main.js.
let stateBoxMounts = [];
let stateLightTubes = [];
let statePushButtons = [];
let stateConnectors = [];

export function setFeatureState(boxMounts, lightTubes, pushButtons, connectors) {
  stateBoxMounts = boxMounts;
  stateLightTubes = lightTubes;
  statePushButtons = pushButtons;
  stateConnectors = connectors;
}

// Main build function: returns a THREE.Group with the whole box preview.
export function buildBoxPreview(state, options = {}) {
  const p = state.box;
  const shell = computeShell(p);
  const group = new THREE.Group();

  const shellMat = new THREE.MeshStandardMaterial({
    color: options.wireframe ? 0x3d7bfd : 0xdde3ea,
    wireframe: options.wireframe || false,
    transparent: true,
    opacity: options.wireframe ? 1 : 0.55,
    side: THREE.DoubleSide,
  });
  const cavityMat = new THREE.MeshStandardMaterial({
    color: 0xc4ccd6,
    wireframe: options.wireframe || false,
    transparent: true,
    opacity: options.wireframe ? 0.5 : 0.3,
    side: THREE.BackSide,
  });
  const cutMat = new THREE.MeshStandardMaterial({
    color: 0x556070,
    wireframe: options.wireframe || false,
    transparent: true,
    opacity: options.wireframe ? 1 : 0.9,
  });

  if (options.showBase !== false) {
    const baseGroup = new THREE.Group();
    baseGroup.add(buildShellMesh(p, shell, shellMat));
    baseGroup.add(buildCavityMesh(p, shell, cavityMat));
    for (const face of ["front", "back", "left", "right", "base"]) {
      for (const item of state["cutouts" + face.charAt(0).toUpperCase() + face.slice(1)] || []) {
        addCutoutToFace(baseGroup, face, item, p, shell, cutMat);
      }
    }
    addPcbStands(baseGroup, p, shell);
    addConnectors(baseGroup, p, shell);
    addBoxMounts(baseGroup, p, shell);
    group.add(baseGroup);
  }

  if (options.showLid !== false) {
    const lidGroup = new THREE.Group();
    // Lid is the top portion; for simplicity draw a thin slab at the top.
    const lidGeo = new THREE.BoxGeometry(shell.shellLength, shell.shellWidth, p.lidPlaneThickness);
    const lidMesh = new THREE.Mesh(lidGeo, shellMat.clone());
    lidMesh.material.opacity = options.wireframe ? 1 : 0.65;
    lidMesh.position.set(0, 0, shell.shellHeight - p.lidPlaneThickness);
    lidGroup.add(lidMesh);
    for (const item of state.cutoutsLid || []) {
      addCutoutToFace(lidGroup, "lid", item, p, shell, cutMat);
    }
    addLightTubes(lidGroup, p, shell);
    addPushButtons(lidGroup, p, shell);
    group.add(lidGroup);
  }

  if (options.showPcb !== false) {
    const pcbMat = new THREE.MeshStandardMaterial({ color: 0x1f7a33, wireframe: options.wireframe || false });
    const pcbGeo = new THREE.BoxGeometry(p.pcbLength, p.pcbWidth, p.pcbThickness);
    const pcbMesh = new THREE.Mesh(pcbGeo, pcbMat);
    const pcb = getPCB(p, shell);
    pcbMesh.position.set(pcb.x + p.pcbLength / 2, pcb.y + p.pcbWidth / 2, pcb.z - p.pcbThickness / 2);
    group.add(pcbMesh);
  }

  return group;
}