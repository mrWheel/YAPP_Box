// fileVersion: [3] - 12-12-2026 - 22:01
// Simplified 3D geometry builder for the YAPP_Box preview.
// The box is built as an assembly of opaque slabs (floor, four walls, lid)
// so faces and contours are clearly visible against the light background.

import * as THREE from "three";
import { computeShell, getPCB, yappConstants } from "./yappState.js?v=6";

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

// BoxGeometry material index order: [+x, -x, +y, -y, +z, -z].
// Each helper returns the per-face material array for one wall/slab,
// with the inside-facing surface in the inner colour.
function wallFaces(outer, inner, insideIndex) {
  const arr = [outer, outer, outer, outer, outer, outer];
  arr[insideIndex] = inner;
  return arr;
}

// Build the base as an assembly: floor slab + four wall slabs.
// Opaque materials so every face is clearly visible.
function buildBase(p, shell, materials) {
  const group = new THREE.Group();

  // Floor: inside face is +z (index 4)
  const floorGeo = new THREE.BoxGeometry(shell.shellLength, shell.shellWidth, p.basePlaneThickness);
  const floor = new THREE.Mesh(floorGeo, wallFaces(materials.wallOuter, materials.wallInner, 4));
  floor.position.set(shell.shellLength / 2, shell.shellWidth / 2, p.basePlaneThickness / 2);
  group.add(floor);

  // Walls: front (X = shellLength), back (X = 0), left (Y = 0), right (Y = shellWidth)
  const wallH = p.baseWallHeight;
  const wallZ = p.basePlaneThickness + wallH / 2;

  const frontBackGeo = new THREE.BoxGeometry(p.wallThickness, shell.shellWidth, wallH);
  // Front wall: inside face is -x (index 1); back wall: inside face is +x (index 0)
  const front = new THREE.Mesh(frontBackGeo, wallFaces(materials.wallOuter, materials.wallInner, 1));
  front.position.set(shell.shellLength - p.wallThickness / 2, shell.shellWidth / 2, wallZ);
  group.add(front);

  const back = new THREE.Mesh(frontBackGeo, wallFaces(materials.wallOuter, materials.wallInner, 0));
  back.position.set(p.wallThickness / 2, shell.shellWidth / 2, wallZ);
  group.add(back);

  const leftRightGeo = new THREE.BoxGeometry(shell.shellLength - 2 * p.wallThickness, p.wallThickness, wallH);
  // Left wall: inside face is +y (index 2); right wall: inside face is -y (index 3)
  const left = new THREE.Mesh(leftRightGeo, wallFaces(materials.wallOuter, materials.wallInner, 2));
  left.position.set(shell.shellLength / 2, p.wallThickness / 2, wallZ);
  group.add(left);

  const right = new THREE.Mesh(leftRightGeo, wallFaces(materials.wallOuter, materials.wallInner, 3));
  right.position.set(shell.shellLength / 2, shell.shellWidth - p.wallThickness / 2, wallZ);
  group.add(right);

  return group;
}

// Build the lid: a top slab plus four wall slabs hanging down to the seam,
// mirroring the base so the closed box looks complete.
function buildLid(p, shell, materials) {
  const group = new THREE.Group();

  // Top slab: outside face is +z (index 4), inside face is -z (index 5)
  const lidGeo = new THREE.BoxGeometry(shell.shellLength, shell.shellWidth, p.lidPlaneThickness);
  const lid = new THREE.Mesh(lidGeo, wallFaces(materials.lidOuter, materials.lidInner, 5));
  lid.position.set(shell.shellLength / 2, shell.shellWidth / 2, shell.shellHeight - p.lidPlaneThickness / 2);
  group.add(lid);

  // Lid walls: from the seam up to the underside of the top slab
  const wallH = p.lidWallHeight;
  const wallZ = p.basePlaneThickness + p.baseWallHeight + wallH / 2;

  const frontBackGeo = new THREE.BoxGeometry(p.wallThickness, shell.shellWidth, wallH);
  const front = new THREE.Mesh(frontBackGeo, wallFaces(materials.lidOuter, materials.lidInner, 1));
  front.position.set(shell.shellLength - p.wallThickness / 2, shell.shellWidth / 2, wallZ);
  group.add(front);

  const back = new THREE.Mesh(frontBackGeo, wallFaces(materials.lidOuter, materials.lidInner, 0));
  back.position.set(p.wallThickness / 2, shell.shellWidth / 2, wallZ);
  group.add(back);

  const leftRightGeo = new THREE.BoxGeometry(shell.shellLength - 2 * p.wallThickness, p.wallThickness, wallH);
  const left = new THREE.Mesh(leftRightGeo, wallFaces(materials.lidOuter, materials.lidInner, 2));
  left.position.set(shell.shellLength / 2, p.wallThickness / 2, wallZ);
  group.add(left);

  const right = new THREE.Mesh(leftRightGeo, wallFaces(materials.lidOuter, materials.lidInner, 3));
  right.position.set(shell.shellLength / 2, shell.shellWidth - p.wallThickness / 2, wallZ);
  group.add(right);

  return group;
}

// Place a cutout marker on a face. Cutouts are drawn as thin dark slabs
// slightly proud of the wall surface so they are clearly visible.
function addCutoutToFace(group, face, item, p, shell, materials) {
  const shape = cutoutShape(item);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.3, bevelEnabled: false, curveSegments: 16 });
  // Center the shape on its own centroid for predictable placement.
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  geo.translate(-(bb.min.x + bb.max.x) / 2, -(bb.min.y + bb.max.y) / 2, 0);

  const mesh = new THREE.Mesh(geo, materials.cut);

  const cx = item[0];
  const cy = item[1];
  const pcb = getPCB(p, shell);
  let pos = new THREE.Vector3();
  let rot = new THREE.Euler();

  switch (face) {
    case "front": // X = shellLength plane; cx along Y, cy along Z
      pos.set(shell.shellLength + 0.15, pcb.y + cy, pcb.z + cx);
      rot.set(0, Math.PI / 2, 0);
      break;
    case "back": // X = 0 plane
      pos.set(-0.15, pcb.y + cy, pcb.z + cx);
      rot.set(0, -Math.PI / 2, 0);
      break;
    case "left": // Y = 0 plane; cx along X, cy along Z
      pos.set(pcb.x + cx, -0.15, pcb.z + cy);
      rot.set(Math.PI / 2, 0, 0);
      break;
    case "right": // Y = shellWidth plane
      pos.set(pcb.x + cx, shell.shellWidth + 0.15, pcb.z + cy);
      rot.set(-Math.PI / 2, 0, 0);
      break;
    case "base": // Z = 0 plane; cx along X, cy along Y
      pos.set(pcb.x + cx, pcb.y + cy, -0.15);
      rot.set(-Math.PI / 2, 0, 0);
      break;
    case "lid": // Z = shellHeight plane; shape lies flat, no rotation
      pos.set(pcb.x + cx, pcb.y + cy, shell.shellHeight + 0.15);
      rot.set(0, 0, 0);
      break;
  }

  mesh.position.copy(pos);
  mesh.rotation.copy(rot);
  mesh.rotateZ((item[7] || 0) * Math.PI / 180);
  group.add(mesh);
}

// Decorative boxMounts: small tabs on outside of walls.
function addBoxMounts(group, p, shell) {
  for (const m of stateBoxMounts) {
    const faces = extractFaces(m);
    for (const face of faces) {
      const tab = new THREE.Mesh(
        new THREE.BoxGeometry(p.wallThickness * 2, p.wallThickness * 2, m[3] || 5),
        new THREE.MeshStandardMaterial({ color: 0x888888 })
      );
      positionMount(tab, face, p, shell);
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

function positionMount(mesh, face, p, shell) {
  const seamZ = p.basePlaneThickness + p.baseWallHeight;
  const h = mesh.geometry.parameters.height / 2;
  switch (face) {
    case "front": mesh.position.set(shell.shellLength, shell.shellWidth / 2, seamZ - h); break;
    case "back":  mesh.position.set(0, shell.shellWidth / 2, seamZ - h); break;
    case "left":  mesh.position.set(shell.shellLength / 2, 0, seamZ - h); break;
    case "right": mesh.position.set(shell.shellLength / 2, shell.shellWidth, seamZ - h); break;
  }
}

// Light tubes: cylinders through the lid.
function addLightTubes(group, p, shell) {
  for (const t of stateLightTubes) {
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

// Small text sprite used for axis tick and axis letter labels.
function makeTextSprite(text) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  ctx.font = "bold 44px sans-serif";
  ctx.fillStyle = "#333333";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 64, 32);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: new THREE.CanvasTexture(canvas),
    depthTest: false,
  }));
  sprite.scale.set(10, 5, 1);
  return sprite;
}

// Axis rulers anchored at the box origin corner (0, 0, 0): a coloured line
// per axis with tick marks every 10 mm and numeric labels every 50 mm.
function buildAxisRulers(shell) {
  const group = new THREE.Group();
  const axes = [
    { dir: new THREE.Vector3(1, 0, 0), len: shell.shellLength, color: 0xcc3333, letter: "X", tickDir: new THREE.Vector3(0, 1, 0) },
    { dir: new THREE.Vector3(0, 1, 0), len: shell.shellWidth, color: 0x2f8f3f, letter: "Y", tickDir: new THREE.Vector3(1, 0, 0) },
    { dir: new THREE.Vector3(0, 0, 1), len: shell.shellHeight, color: 0x3355cc, letter: "Z", tickDir: new THREE.Vector3(-1, 0, 0) },
  ];

  for (const axis of axes) {
    const lineMat = new THREE.LineBasicMaterial({ color: axis.color });

    // Main axis line, extended slightly past the box dimension.
    group.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        axis.dir.clone().multiplyScalar(axis.len + 6),
      ]),
      lineMat
    ));

    // Tick marks every 10 mm; numeric labels every 50 mm.
    const tickPts = [];
    for (let v = 0; v <= axis.len; v += 10) {
      const half = v % 50 === 0 ? 3 : 1.5;
      const p = axis.dir.clone().multiplyScalar(v);
      tickPts.push(
        p.clone().addScaledVector(axis.tickDir, -half),
        p.clone().addScaledVector(axis.tickDir, half)
      );
      if (v > 0 && v % 50 === 0) {
        const label = makeTextSprite(String(v));
        label.position.copy(p).addScaledVector(axis.tickDir, -8);
        group.add(label);
      }
    }
    group.add(new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(tickPts),
      lineMat
    ));

    // Axis letter at the end of the line.
    const letter = makeTextSprite(axis.letter);
    letter.position.copy(axis.dir.clone().multiplyScalar(axis.len + 12));
    group.add(letter);
  }

  return group;
}

// Main build function: returns a THREE.Group with the whole box preview.
export function buildBoxPreview(state, options = {}) {
  const p = state.box;
  const shell = computeShell(p);
  const group = new THREE.Group();

  // Outside and inside colours come from the state (Control page);
  // the inside-facing surfaces of walls, base and lid get the inner colour.
  const wireColor = options.wireframe ? 0x3d7bfd : null;
  const outerColor = p.outerColor || "#c8cdd4";
  const innerColor = p.innerColor || "#4f81c7";
  const mkMat = (color) => new THREE.MeshStandardMaterial({
    color: wireColor || color,
    wireframe: options.wireframe || false,
  });

  const materials = {
    wallOuter: mkMat(outerColor),
    wallInner: mkMat(innerColor),
    lidOuter: mkMat(outerColor),
    lidInner: mkMat(innerColor),
    cut: new THREE.MeshStandardMaterial({
      color: 0x44506a,
      wireframe: options.wireframe || false,
    }),
  };

  if (options.showBase !== false) {
    const baseGroup = buildBase(p, shell, materials);
    for (const face of ["front", "back", "left", "right", "base"]) {
      for (const item of state["cutouts" + face.charAt(0).toUpperCase() + face.slice(1)] || []) {
        if (item[8] === false) continue; // disabled cutout: hide in preview
        addCutoutToFace(baseGroup, face, item, p, shell, materials);
      }
    }
    addPcbStands(baseGroup, p, shell);
    addConnectors(baseGroup, p, shell);
    addBoxMounts(baseGroup, p, shell);
    group.add(baseGroup);
  }

  if (options.showLid !== false) {
    const lidGroup = buildLid(p, shell, materials);
    for (const item of state.cutoutsLid || []) {
      if (item[8] === false) continue; // disabled cutout: hide in preview
      addCutoutToFace(lidGroup, "lid", item, p, shell, materials);
    }
    addLightTubes(lidGroup, p, shell);
    addPushButtons(lidGroup, p, shell);

    // Layout: side by side (flipped next to the base, outside-up like the
    // base sits on the ground) or lid on top with onLidGap.
    if (p.showSideBySide) {
      // Rotate 180 degrees about X, then place the flipped lid beside the
      // base so its outer top surface lies in the same plane (z = 0) as the
      // base bottom. The rotation mirrors Y, so the position must offset by
      // two widths plus the gap for the lid to sit next to (not over) the
      // base: it then spans y = shellWidth + 20 .. 2 * shellWidth + 20.
      lidGroup.rotation.x = Math.PI;
      lidGroup.position.set(0, 2 * shell.shellWidth + 20, shell.shellHeight);
    } else {
      lidGroup.position.z = p.onLidGap;
    }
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

  // Axis rulers at the origin corner, independent of the part checkboxes.
  group.add(buildAxisRulers(shell));

  return group;
}