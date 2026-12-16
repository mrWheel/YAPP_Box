// fileVersion: [22] - 16-12-2026 11:39
// Simplified 3D geometry builder for the YAPP_Box preview.
// The box is built as an assembly of opaque slabs (floor, four walls, lid)
// so faces and contours are clearly visible against the light background.
// Cutouts are cut as real holes with three-bvh-csg (issue #194).

import * as THREE from "three";
import { Brush, Evaluator, SUBTRACTION, INTERSECTION, ADDITION } from "three-bvh-csg";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { computeShell, getPCB, resolveStandoffHeight, yappConstants, boxStyles, boxMountFaces,
  pcbStandHeight, pcbStandGap, pcbStandPart, pcbStandType, pcbStandCorner, pcbStandCoord } from "./yappState.js?v=27";

const C = yappConstants;

// Colour of the PCB cross section shown when the section planes cut the
// board (issue #214): copper, clearly distinct from the green board faces.
export const PCB_SECTION_COLOR = 0xb87333;

// Predefined mask patterns, translated from the generator's mask table
// (YAPPgenerator_v3.scad:416-492). pattern "square"/"hex" maps to
// yappPatternSquareGrid / yappPatternHexGrid; ow/ol = 0 means "span the whole
// cutout"; the opening polygon is the generator's shapeHexagon.
const HEXAGON_POINTS = [
  [-0.5, 0], [-0.25, 0.433012], [0.25, 0.433012],
  [0.5, 0], [0.25, -0.433012], [-0.25, -0.433012],
];
const predefinedMasks = {
  maskHoneycomb:  { pattern: "hex", hRepeat: 5, vRepeat: 5, rotation: 0,
                    openingShape: "polygon", ow: 4, ol: 4, oradius: 0, oRotation: 30,
                    polygon: HEXAGON_POINTS },
  maskHexCircles: { pattern: "hex", hRepeat: 5, vRepeat: 5, rotation: 30,
                    openingShape: "circle", ow: 0, ol: 0, oradius: 2, oRotation: 0 },
  maskCircles:    { pattern: "square", hRepeat: 5, vRepeat: 5, rotation: 0,
                    openingShape: "circle", ow: 0, ol: 0, oradius: 2, oRotation: 0 },
  maskSquares:    { pattern: "square", hRepeat: 4, vRepeat: 4, rotation: 0,
                    openingShape: "rectangle", ow: 2, ol: 2, oradius: 0, oRotation: 0 },
  maskBars:       { pattern: "square", hRepeat: 0, vRepeat: 4, rotation: 0,
                    openingShape: "rectangle", ow: 0, ol: 2, oradius: 2.5, oRotation: 0 },
  maskOffsetBars: { pattern: "hex", hRepeat: 7, vRepeat: 2 * Math.sqrt(3), rotation: -30,
                    openingShape: "roundedRect", ow: 10, ol: 2, oradius: 1, oRotation: 30 },
};
const MAX_MASK_CELLS = 256;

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

// Append a rounded-rectangle outline centred on the origin to a Path or
// Shape (issue #180). Used for the shell slabs and wall rings, which follow
// the generator's rounded box outline when roundRadius > 0.
function roundedRectPath(path, w, h, r) {
  r = Math.max(Math.min(r, w / 2, h / 2), 0);
  const x0 = -w / 2, y0 = -h / 2;
  path.moveTo(x0 + r, y0);
  path.lineTo(x0 + w - r, y0);
  path.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
  path.lineTo(x0 + w, y0 + h - r);
  path.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
  path.lineTo(x0 + r, y0 + h);
  path.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r);
  path.lineTo(x0, y0 + r);
  path.quadraticCurveTo(x0, y0, x0 + r, y0);
  return path;
}

// Append a chamfered-rectangle outline (45° corner cuts) centred on the
// origin to a Path or Shape (issue #181). clip = corner-cut leg length, as
// in the generator's chamferedRectangle2D.
function chamferRectPath(path, w, h, clip) {
  clip = Math.max(Math.min(clip, w / 2 - 0.1, h / 2 - 0.1), 0);
  const x0 = -w / 2, y0 = -h / 2;
  path.moveTo(x0 + clip, y0);
  path.lineTo(x0 + w - clip, y0);
  path.lineTo(x0 + w, y0 + clip);
  path.lineTo(x0 + w, y0 + h - clip);
  path.lineTo(x0 + w - clip, y0 + h);
  path.lineTo(x0 + clip, y0 + h);
  path.lineTo(x0, y0 + h - clip);
  path.lineTo(x0, y0 + clip);
  path.closePath();
  return path;
}

// Shell outline for a vertical edge style (issue #181): "rounded" uses
// roundRadius, "square" sharp corners, "chamfered" 45° corner cuts.
function outlinePath(path, w, h, vertStyle, r) {
  if (vertStyle === "chamfered") return chamferRectPath(path, w, h, r);
  return roundedRectPath(path, w, h, vertStyle === "square" ? 0 : r);
}

// Solid slab: extruded shell outline, extruding from z = 0 upwards.
// tbStyle ("rounded"/"chamfered"/"square") controls the bevel on the top and
// bottom cap edges (issue #181); vertStyle controls the corner outline.
// Material groups: [0] = caps, [1] = sides.
function slabGeometry(w, h, depth, vertStyle, r, tbStyle) {
  const opts = { curveSegments: 12 };
  // Bevel size follows roundRadius; zero radius means no rounding at all.
  const bt = tbStyle === "square" ? 0 : Math.min(r, depth / 2 - 0.05);
  let ow = w, oh = h, orr = r;
  if (bt > 0.05) {
    opts.depth = depth - 2 * bt;
    opts.bevelEnabled = true;
    opts.bevelThickness = bt;
    opts.bevelSize = bt;
    opts.bevelSegments = tbStyle === "rounded" ? 4 : 1;
    // three.js bevels expand the body outline by bevelSize and keep the caps
    // at the given outline, so inset the outline by bt: the caps then end up
    // bt smaller (the rounded/chamfered edge) and the beveled body matches
    // the full shell outline again.
    ow = w - 2 * bt;
    oh = h - 2 * bt;
    orr = Math.max(r - bt, 0.05);
  } else {
    opts.depth = depth;
    opts.bevelEnabled = false;
  }
  const geo = new THREE.ExtrudeGeometry(outlinePath(new THREE.Shape(), ow, oh, vertStyle, orr), opts);
  if (bt > 0.05) geo.translate(0, 0, bt); // slab spans z = 0 .. depth
  return geo;
}

// Split the cap group of an ExtrudeGeometry into separate groups for the
// bottom (z = 0) and top (z = depth) caps so each cap can carry its own
// material (issue #193): the exterior bottom cap of the base floor and the
// interior bottom cap of the lid slab must not share the caps group with the
// opposite-facing cap. The side group is kept as the last group.
// ExtrudeGeometry is non-indexed, so the attribute buffers are rewritten in
// place in the new triangle order; the geometry type is preserved.
// Resulting groups: [0] = bottom cap, [1] = top cap, [2] = sides.
function splitSlabCaps(geo, depth) {
  const pos = geo.attributes.position;
  const bottom = [];
  const top = [];
  const sides = [];
  for (const g of geo.groups) {
    const isCap = g.materialIndex === 0;
    for (let i = g.start; i < g.start + g.count; i += 3) {
      const zAvg = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
      const bucket = !isCap ? sides : (zAvg <= depth / 2 ? bottom : top);
      bucket.push(i, i + 1, i + 2);
    }
  }
  const order = bottom.concat(top, sides);
  // Rewrite every attribute (position, normal, uv, ...) in the new order.
  for (const name of Object.keys(geo.attributes)) {
    const attr = geo.attributes[name];
    const itemSize = attr.itemSize;
    const src = attr.array;
    const dst = new src.constructor(src.length);
    for (let k = 0; k < order.length; k++) {
      for (let j = 0; j < itemSize; j++) dst[k * itemSize + j] = src[order[k] * itemSize + j];
    }
    attr.array = dst;
    attr.needsUpdate = true;
  }
  geo.clearGroups();
  geo.addGroup(0, bottom.length, 0);
  geo.addGroup(bottom.length, top.length, 1);
  geo.addGroup(bottom.length + top.length, sides.length, 2);
  return geo;
}

// Ring: extruded shell outline with a matching inner outline as hole.
// Material groups: [0] = caps, [1] = sides.
function ringGeometry(w, h, r, iw, ih, ir, depth, vertStyle) {
  const shape = outlinePath(new THREE.Shape(), w, h, vertStyle, r);
  shape.holes.push(outlinePath(new THREE.Path(), iw, ih, vertStyle, ir));
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 12 });
}

// Parse a yappPolygonDef point list from the editor's text field (issue #165).
// Accepts JSON like "[[-0.5,-0.5],[0,0.5],[0.5,-0.5]]" and a bare point list
// like "[0,0.5],[0.5,-0.5]" (wrapped automatically). Returns an array of
// [x, y] pairs, or null when the input is missing or invalid.
function parsePolygonDef(text) {
  if (!text) return null;
  const candidate = String(text).trim();
  for (const attempt of [candidate, "[" + candidate + "]"]) {
    let value;
    try {
      value = JSON.parse(attempt);
    } catch (e) {
      continue;
    }
    if (!Array.isArray(value) || value.length < 3) continue;
    if (!value.every(pt => Array.isArray(pt) && pt.length === 2 && pt.every(n => typeof n === "number" && isFinite(n)))) continue;
    return value;
  }
  return null;
}

// Circle clipped by two parallel flats spaced `width` apart (double-D).
// Generator yappCircleWithFlats: circle(r=Radius) intersect
// square([Width, Radius*2], center=true) (YAPPgenerator_v3.scad:4665-4675);
// Length is ignored by the generator, the flats are spaced Width apart.
// Corner-anchored: the circle centre sits at (r, r).
function circleWithFlatsShape(r, width) {
  const a = Math.min(width / 2, r); // half-spacing; >= r means no clipping
  const s = new THREE.Shape();
  if (a >= r - 0.001) {
    s.absarc(r, r, r, 0, Math.PI * 2, false);
    return s;
  }
  const h = Math.sqrt(r * r - a * a);
  const phi = Math.acos(a / r);
  s.moveTo(r + a, r - h);
  s.lineTo(r + a, r + h);                              // right flat
  s.absarc(r, r, r, phi, Math.PI - phi, false);        // top arc
  s.lineTo(r - a, r - h);                              // left flat
  s.absarc(r, r, r, Math.PI + phi, Math.PI * 2 - phi, false); // bottom arc
  s.closePath();
  return s;
}

// Keyed circle: Width = key slot width, Length = key depth. Generator
// yappCircleWithKey (YAPPgenerator_v3.scad:4676-4708): a chord flat sits
// "intersect" (= sag) inside the circle edge; a negative depth adds the
// slot outside the circle, a positive depth cuts the flat deeper into the
// circle. Extreme Width/depth combinations are clamped so the outline stays
// one connected shape. Corner-anchored: the circle centre sits at (r, r).
function circleWithKeyShape(r, width, depth) {
  const a = Math.min(width / 2, r * 0.86); // slot half-width
  const sag = r - Math.sqrt(r * r - a * a); // generator "intersect"
  const maxD = Math.max(r - 2 * sag - 0.05, 0.05);
  const s = new THREE.Shape();
  if (depth > 0) {
    // Circle minus the slot region: a notch from the right side with its
    // left wall at x = r - sag - depth.
    const d = Math.min(depth, maxD);
    const c = r - sag - d;
    const th1 = Math.atan2(a, r - sag);
    s.moveTo(c, r + a);
    s.lineTo(2 * r - sag, r + a);           // notch top edge to the circle
    s.absarc(r, r, r, th1, Math.PI * 2 - th1, false); // major arc
    s.lineTo(c, r - a);
    s.closePath();
    return s;
  }
  // depth <= 0: the circle keeps its chord flat and the slot rectangle is
  // added across it, extending d outside the circle.
  const d = Math.min(-depth, maxD);
  const hc = Math.sqrt(r * r - sag * sag);
  const beta = Math.atan2(hc, sag);
  s.moveTo(r - sag + d, r - a);
  s.lineTo(r - sag + d, r + a);             // slot right edge
  s.lineTo(r - sag, r + a);                 // slot top edge
  s.lineTo(r - sag, r + hc);                // chord above the slot
  s.absarc(r, r, r, Math.PI - beta, Math.PI + beta, false); // left arc
  s.lineTo(r - sag, r - a);                 // chord below the slot
  s.closePath();
  return s;
}

// 2D shape for a cutout given its YAPP parameters.
// item: [posX, posY, width, length, radius, shape, depth, angle]
// All shapes are corner-anchored (issue #178): the geometry origin sits at
// the shape's corner, matching the generator's yappOrigin default
// (useCenter=false in generateShape, YAPPgenerator_v3.scad).
function cutoutShape(item) {
  const [, , width, length, radius, shape] = item;
  const w = Math.max(width, 0.1);
  const l = Math.max(length, 0.1);
  const r = Math.max(radius || 0, 0);

  if (shape === C.yappCircle) {
    // Generator: circle translated by (Radius, Radius), spanning [0, 2R].
    const cr = Math.max(r, 0.1);
    const s = new THREE.Shape();
    s.absarc(cr, cr, cr, 0, Math.PI * 2, false);
    return s;
  }
  if (shape === C.yappRing) {
    // Annulus: radius = outer radius, length = inner radius (issue #165).
    // Corner-anchored: the outer circle is centred at (outer, outer).
    const outer = Math.max(r, 0.2);
    const inner = Math.min(Math.max(l, 0.1), outer - 0.05);
    const s = new THREE.Shape();
    s.absarc(outer, outer, outer, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(outer, outer, inner, 0, Math.PI * 2, true);
    s.holes.push(hole);
    return s;
  }
  if (shape === C.yappPolygon) {
    // Points are normalized to about -0.5..0.5 by convention and scaled by
    // width/length, then shifted by (width/2, length/2) so the shape is
    // corner-anchored, as the generator does (scale + translate W/2, L/2).
    // Falls back to the rectangle marker when the definition is invalid.
    const pts = parsePolygonDef(item[9]);
    if (pts) {
      const s = new THREE.Shape();
      s.moveTo(pts[0][0] * w + w / 2, pts[0][1] * l + l / 2);
      for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0] * w + w / 2, pts[i][1] * l + l / 2);
      s.closePath();
      return s;
    }
  }
  if (shape === C.yappCircleWithFlats) {
    // Flats spaced Width apart on a circle of Radius (issue #183).
    return circleWithFlatsShape(Math.max(r, 0.1), w);
  }
  if (shape === C.yappCircleWithKey) {
    // Keyed circle: Width = slot width, Length = slot depth (issue #183).
    return circleWithKeyShape(Math.max(r, 0.1), w, l);
  }
  if (shape === C.yappRoundedRect) {
    return roundedRectShape(w, l, Math.min(r, Math.min(w, l) / 2));
  }
  // yappRectangle and fallback: already corner-anchored at (0, 0).
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(w, 0);
  s.lineTo(w, l);
  s.lineTo(0, l);
  s.closePath();
  return s;
}

// Shell contour helpers (issues #180/#181): contour radii or chamfer legs per
// vertical edge style. For "rounded" the inner radius follows the generator's
// getMinRad; the mid contour splits the wall into outer/inner skins so the
// inside-facing surfaces keep the inner colour.
function shellContours(p, vertStyle) {
  const wall = p.wallThickness;
  const R = Math.max(p.roundRadius || 0, 0);
  if (vertStyle === "square") return { outer: 0, mid: 0, inner: 0 };
  if (vertStyle === "chamfered") {
    return { outer: R, mid: Math.max(R - wall / 2, 0.05), inner: Math.max(R - wall, 0.1) };
  }
  const Rin = R <= wall ? 1 : R - wall; // generator getMinRad
  return { outer: R, mid: Math.max(R - wall / 2, 0), inner: Rin };
}

// Build the base as an assembly: floor slab + walls.
// The shell edges follow boxType via boxStyles[boxType] (issue #181): the
// vertical corner style shapes the outline, the top/bottom style bevels the
// floor edges. The base wall carries the ridge groove at the seam:
// ridgeHeight deep, groove boundary (wall - ridgeSlack) / 2 from the inner
// face (generator subtrbaseRidge, YAPPgenerator_v3.scad).
function buildBase(p, shell, materials, brushes, evaluator) {
  const group = new THREE.Group();
  const wall = p.wallThickness;
  const [tbStyle, vertStyle] = boxStyles[p.boxType] || boxStyles[0];
  const { outer: R, mid: Rmid, inner: Rin } = shellContours(p, vertStyle);

  // Floor: the bottom cap is an exterior face (outer colour) and the top cap
  // the inside face (inner colour); the sides are exterior (issue #193).
  const floorGeo = splitSlabCaps(slabGeometry(shell.shellLength, shell.shellWidth, p.basePlaneThickness, vertStyle, R, tbStyle), p.basePlaneThickness);
  const floor = new THREE.Mesh(floorGeo, [materials.wallOuter, materials.wallInner, materials.wallOuter]);
  floor.position.set(shell.shellLength / 2, shell.shellWidth / 2, 0);
  group.add(floor);

  const wallBottom = p.basePlaneThickness;
  const seamZ = wallBottom + p.baseWallHeight;
  // The groove occupies the top ridgeHeight of the wall (clamped).
  const grooveH = Math.min(Math.max(p.ridgeHeight || 0, 0), p.baseWallHeight);
  const lowerH = p.baseWallHeight - grooveH;

  const addRing = (w, h, r, iw, ih, ir, z0, z1, mat) => {
    if (z1 - z0 <= 0.01 || iw <= 0.01 || ih <= 0.01) return;
    const mesh = new THREE.Mesh(ringGeometry(w, h, r, iw, ih, ir, z1 - z0, vertStyle), mat);
    mesh.position.set(shell.shellLength / 2, shell.shellWidth / 2, z0);
    group.add(mesh);
  };

  const innerW = Math.max(shell.shellLength - 2 * wall, 0.5);
  const innerH = Math.max(shell.shellWidth - 2 * wall, 0.5);
  const midW = Math.max(shell.shellLength - wall, 0.5);
  const midH = Math.max(shell.shellWidth - wall, 0.5);

  if (lowerH > 0.01) {
    // Wall below the groove: outer skin then inner skin, full wall thickness.
    addRing(shell.shellLength, shell.shellWidth, R, midW, midH, Rmid,
            wallBottom, seamZ - grooveH, [materials.wallOuter, materials.wallOuter]);
    addRing(midW, midH, Rmid, innerW, innerH, Rin,
            wallBottom, seamZ - grooveH, [materials.wallOuter, materials.wallInner]);
  }
  if (grooveH > 0.01) {
    // Groove remainder: from the inner contour to the groove boundary. The
    // groove boundary sits (wall - ridgeSlack) / 2 from the inner face.
    const giW = Math.max(shell.shellLength - wall + p.ridgeSlack, 0.5);
    const giH = Math.max(shell.shellWidth - wall + p.ridgeSlack, 0.5);
    addRing(giW, giH, Math.max(R - (wall - p.ridgeSlack) / 2, 0), innerW, innerH, Rin,
            seamZ - grooveH, seamZ, [materials.wallOuter, materials.wallInner]);
  }

  // Cut the cutout holes (issue #194) before any feature meshes are added.
  applyCutouts(group, brushes, evaluator);
  return group;
}

// Build the lid: a top slab plus walls hanging down to the seam, mirroring
// the base. The lid carries the ridge lip that plugs into the base groove:
// lip height = newRidge(ridgeHeight) (ridgeGap clearance), lip boundary
// (wall + ridgeSlack) / 2 from the inner face (generator removeLidRidge).
function buildLid(p, shell, materials, brushes, evaluator) {
  const group = new THREE.Group();
  const wall = p.wallThickness;
  const [tbStyle, vertStyle] = boxStyles[p.boxType] || boxStyles[0];
  const { outer: R, mid: Rmid, inner: Rin } = shellContours(p, vertStyle);

  // Top slab: the top cap and sides are exterior (lid outer colour); the
  // bottom cap faces the inside of the box and gets the inner colour
  // (issue #193).
  const lidGeo = splitSlabCaps(slabGeometry(shell.shellLength, shell.shellWidth, p.lidPlaneThickness, vertStyle, R, tbStyle), p.lidPlaneThickness);
  const lid = new THREE.Mesh(lidGeo, [materials.lidInner, materials.lidOuter, materials.lidOuter]);
  lid.position.set(shell.shellLength / 2, shell.shellWidth / 2, shell.shellHeight - p.lidPlaneThickness);
  group.add(lid);

  const seamZ = p.basePlaneThickness + p.baseWallHeight;
  const wallBottom = seamZ;

  const addRing = (w, h, r, iw, ih, ir, z0, z1, mat) => {
    if (z1 - z0 <= 0.01 || iw <= 0.01 || ih <= 0.01) return;
    const mesh = new THREE.Mesh(ringGeometry(w, h, r, iw, ih, ir, z1 - z0, vertStyle), mat);
    mesh.position.set(shell.shellLength / 2, shell.shellWidth / 2, z0);
    group.add(mesh);
  };

  const innerW = Math.max(shell.shellLength - 2 * wall, 0.5);
  const innerH = Math.max(shell.shellWidth - 2 * wall, 0.5);
  const midW = Math.max(shell.shellLength - wall, 0.5);
  const midH = Math.max(shell.shellWidth - wall, 0.5);

  // Lid walls: outer skin then inner skin, full lid wall height.
  addRing(shell.shellLength, shell.shellWidth, R, midW, midH, Rmid,
          wallBottom, wallBottom + p.lidWallHeight, [materials.lidOuter, materials.lidOuter]);
  addRing(midW, midH, Rmid, innerW, innerH, Rin,
          wallBottom, wallBottom + p.lidWallHeight, [materials.lidOuter, materials.lidInner]);

  // Ridge lip: hangs below the seam into the base groove.
  const lipH = (p.ridgeHeight || 0) > (p.ridgeGap || 0)
    ? (p.ridgeHeight || 0) - (p.ridgeGap || 0)
    : (p.ridgeHeight || 0);
  if (lipH > 0.01) {
    // Lip outer face is flush with the wall; inner boundary is
    // (wall - ridgeSlack) / 2 in from the outer face.
    const liW = Math.max(shell.shellLength - wall + p.ridgeSlack, 0.5);
    const liH = Math.max(shell.shellWidth - wall + p.ridgeSlack, 0.5);
    addRing(shell.shellLength, shell.shellWidth, R, liW, liH, Math.max(R - (wall - p.ridgeSlack) / 2, 0),
            seamZ - lipH, seamZ, [materials.lidOuter, materials.lidOuter]);
  }

  // Cut the cutout holes (issue #194); side-face brushes are shared with the
  // base so a seam-crossing cutout continues into the lid.
  applyCutouts(group, brushes, evaluator);
  return group;
}

// Coordinate-system resolution for cutout positions (issue #165). Named
// argument n(e) selects the source system stored at item[11] as a string
// ("yappCoordPCB" default, "yappCoordBox", "yappCoordBoxInside"); n(f) =
// yappAltOrigin mirrors the position on Lid/Back/Right faces. The offsets
// mirror translate2Box_X/Y/Z and getCoordSystem in
// YAPPgenerator_v3.scad:5830-5899.
function coordSystem(item) {
  const coord = item[11] || "yappCoordPCB";
  const altOrigin = item[12] === C.yappAltOrigin;
  return { coord, altOrigin };
}

// translate2Box_X for the cutout anchor. Only X differs per coordinate
// system; the vertical axes map item[1] to Z on side faces (translate2Box_Z).
function coordX(item, face, p, shell, pcb) {
  const { coord, altOrigin } = coordSystem(item);
  const v = item[0];
  if (coord === "yappCoordBox") {
    const mirrorFace = face === "lid" || face === "right" || face === "back";
    return (altOrigin && mirrorFace)
      ? (face === "back" ? shell.shellWidth - v : shell.shellLength - v)
      : v;
  }
  if (coord === "yappCoordBoxInside") {
    if (face === "base" || face === "left" || face === "front") return v + p.wallThickness;
    if (altOrigin && (face === "lid" || face === "right")) return shell.shellInsideLength - v + p.wallThickness;
    if (altOrigin && face === "back") return shell.shellWidth - v - p.wallThickness;
    return v + p.wallThickness;
  }
  // yappCoordPCB (default): side faces anchor relative to the PCB corner.
  if (altOrigin && (face === "base" || face === "right")) {
    return shell.shellLength - (v + pcb.x) - p.wallThickness - p.paddingFront;
  }
  if (altOrigin && face === "back") {
    return shell.shellWidth - (v + pcb.y) - p.wallThickness - p.paddingRight;
  }
  return pcb.x + v;
}

// translate2Box_Y: only used on flat faces (base/lid), where both PCB and
// box-inside systems offset from the wall/box inner corner.
function coordY(item, face, p, shell, pcb) {
  const { coord, altOrigin } = coordSystem(item);
  const v = item[1];
  if (coord === "yappCoordBox") return v;
  if (coord === "yappCoordBoxInside") return v + p.wallThickness;
  return pcb.y + v;
}

// translate2Box_Z for the vertical anchor on side faces: PCB coordinates
// map to the face's in-plane vertical axis (Z), box coordinates are absolute.
function coordZ(item, p, shell, pcb) {
  const { coord } = coordSystem(item);
  if (coord === "yappCoordBox") return item[1];
  if (coord === "yappCoordBoxInside") return item[1] + p.wallThickness;
  return pcb.z + item[1];
}

// Per-face placement frame, derived from the generator's face rotations and
// coordinate mapping: the wall surface point ("plane"), the outward "normal",
// and the in-plane basis vectors (width -> basisX, length -> basisY). Shared
// by the hidden marker meshes and the CSG cutout brushes (issue #194).
function faceFrame(face, item, p, shell, pcb) {
  const plane = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const basisX = new THREE.Vector3();
  const basisY = new THREE.Vector3();
  switch (face) {
    case "front": // plane X = shellLength; item[0] -> Y, item[1] -> Z
      plane.set(shell.shellLength, coordX(item, "front", p, shell, pcb), coordZ(item, p, shell, pcb));
      normal.set(1, 0, 0);
      basisX.set(0, 1, 0); // width  -> +Y (horizontal)
      basisY.set(0, 0, 1); // length -> +Z (vertical)
      break;
    case "back": // plane X = 0; item[0] -> Y, item[1] -> Z
      plane.set(0, coordX(item, "back", p, shell, pcb), coordZ(item, p, shell, pcb));
      normal.set(-1, 0, 0);
      basisX.set(0, 1, 0);
      basisY.set(0, 0, 1);
      break;
    case "left": // plane Y = 0; item[0] -> X, item[1] -> Z
      plane.set(coordX(item, "left", p, shell, pcb), 0, coordZ(item, p, shell, pcb));
      normal.set(0, -1, 0);
      basisX.set(1, 0, 0); // width  -> +X (horizontal)
      basisY.set(0, 0, 1); // length -> +Z (vertical)
      break;
    case "right": // plane Y = shellWidth; item[0] -> X, item[1] -> Z
      plane.set(coordX(item, "right", p, shell, pcb), shell.shellWidth, coordZ(item, p, shell, pcb));
      normal.set(0, 1, 0);
      basisX.set(1, 0, 0);
      basisY.set(0, 0, 1);
      break;
    case "base": // plane Z = 0; item[0] -> X, item[1] -> Y, flat in XY
      plane.set(coordX(item, "base", p, shell, pcb), coordY(item, "base", p, shell, pcb), 0);
      normal.set(0, 0, -1);
      basisX.set(1, 0, 0);
      basisY.set(0, 1, 0);
      break;
    case "lid": // plane Z = shellHeight; shape lies flat
      plane.set(coordX(item, "lid", p, shell, pcb), coordY(item, "lid", p, shell, pcb), shell.shellHeight);
      normal.set(0, 0, 1);
      basisX.set(1, 0, 0);
      basisY.set(0, 1, 0);
      break;
  }
  return { plane, normal, basisX, basisY };
}

// Place a cutout marker on a face. Cutouts are drawn as dark slabs slightly
// proud of the wall surface so they are clearly visible. The slab thickness
// follows the generator's cut depth (issue #183): depth 0 means auto (the
// face's wall/plane thickness), otherwise abs(depth), each +0.04 so the cut
// pierces the wall (YAPPgenerator_v3.scad:2367).
//
// Placement follows the generator (processFaceList and translate2Box_* in
// YAPPgenerator_v3.scad) for the default PCB coordinate system (issue #178):
// item[0] is the horizontal anchor and item[1] the vertical anchor of the
// shape corner; width (item[2]) extends horizontally and length (item[3])
// vertically on all four side faces. The shape geometry is corner-anchored
// (see cutoutShape), so the marker's local origin is the entered position.
function addCutoutToFace(group, face, item, p, shell, materials, stands = []) {
  const isSphere = item[5] === C.yappSphere;
  const isRing = item[5] === C.yappRing;

  const faceDepth = face === "lid" ? p.lidPlaneThickness
                  : face === "base" ? p.basePlaneThickness
                  : p.wallThickness;
  const markerDepth = (item[6] || 0) === 0
    ? faceDepth + 0.04
    : Math.abs(item[6]) + 0.04;

  // The sphere cutout is a 3D object, not an extruded 2D shape (issue #165).
  let geo;
  if (isSphere) {
    geo = new THREE.SphereGeometry(Math.max(item[4] || 0, 0.1), 24, 16);
  } else {
    const shape = cutoutShape(item);
    geo = new THREE.ExtrudeGeometry(shape, { depth: markerDepth, bevelEnabled: false, curveSegments: 16 });
  }

  const mesh = new THREE.Mesh(geo, materials.cut);

  const pcb = getPCB(p, shell, stands);
  // Per-face placement, derived from the generator's face rotations and
  // coordinate mapping (see faceFrame). "anchor" is where the corner-anchored
  // slab sits; "plane" is the wall surface point (used for the sphere centre);
  // "normal" points outward from the wall; basisX/basisY/basisZ map the
  // shape's local X/Y/Z axes onto global directions. Each basis is
  // right-handed.
  const frame = faceFrame(face, item, p, shell, pcb);
  const { plane, normal, basisX, basisY } = frame;
  const anchor = new THREE.Vector3();
  const basisZ = new THREE.Vector3();

  // The slab starts 0.15 proud of the wall surface and extrudes outward by
  // markerDepth, so every face uses the same anchor rule. With the
  // yappFromInside named argument (n(h), issue #165) the marker instead
  // starts on the inside face of the wall and points into the wall, the
  // visual counterpart of the generator cutting from inside towards outside
  // (YAPPgenerator_v3.scad:2371).
  const fromInside = item[10] === C.yappFromInside;
  basisZ.copy(normal);
  if (fromInside) {
    anchor.copy(plane).addScaledVector(normal, -faceDepth);
    basisZ.multiplyScalar(-1);
  } else {
    anchor.copy(plane).addScaledVector(normal, 0.15);
  }

  // yappCenter (n(e), issue #165): position names the centre of the shape
  // instead of its corner (generateShape useCenter, YAPPgenerator_v3.scad:
  // 4592-4660). The mesh geometry stays corner-anchored; the anchor point is
  // shifted back by half the extent so the shape ends up centred on the
  // entered position.
  const useCenter = item[13] === C.yappCenter;
  if (useCenter && !isSphere) {
    const halfW = Math.max(item[2] || 0, 0.1) / 2;
    const halfL = Math.max(item[3] || 0, 0.1) / 2;
    anchor.addScaledVector(basisX, -halfW);
    anchor.addScaledVector(basisY, -halfL);
  }

  mesh.position.copy(anchor);
  if (isSphere) {
    // The sphere centre sits at the entered position on the wall plane,
    // offset along the face normal by width (item[2]); negative moves the
    // center below (into) the wall, as in the generator. With
    // yappFromInside the offset flips to the inside side of the wall.
    mesh.position.copy(plane).addScaledVector(normal, fromInside ? -(faceDepth + (item[2] || 0)) : (item[2] || 0));
  } else {
    mesh.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(basisX, basisY, basisZ));
    mesh.rotateZ((item[7] || 0) * Math.PI / 180);
    if (isRing && (item[2] || 0) !== 0) {
      // The ring connectors are bars of remaining material crossing the
      // ring hole: |width| thick, one bar for positive width, a cross for
      // negative width. Drawn in the wall colour, slightly in front of the
      // dark cutout marker. The ring is corner-anchored, so its centre (and
      // the bars) sit at (outerRadius, outerRadius) in shape space.
      const cx = Math.max(item[4] || 0, 0.2);
      const barZ = fromInside ? -0.16 : markerDepth + 0.16;
      const barGeo = new THREE.BoxGeometry(Math.abs(item[2]), cx * 2, 0.3);
      const bar1 = new THREE.Mesh(barGeo, materials.wallOuter);
      bar1.position.set(cx, cx, barZ);
      mesh.add(bar1);
      if (item[2] < 0) {
        const bar2 = new THREE.Mesh(barGeo, materials.wallOuter);
        bar2.position.set(cx, cx, barZ);
        bar2.rotation.z = Math.PI / 2;
        mesh.add(bar2);
      }
    }
  }
  // Issue #194: the cutout is now a real hole (CSG); the marker mesh stays
  // hidden so the placement math remains testable (test-164/test-165 assert
  // on it) and can be re-enabled as a debug overlay.
  mesh.visible = false;
  group.add(mesh);
}

// Centred 2D opening shape for a mask cell (generator generateShape with
// useCenter=true, YAPPgenerator_v3.scad:4592). Only the opening shapes the
// predefined masks use are supported.
function maskCellShape(mask, ow, ol, thickness) {
  let shape;
  if (mask.openingShape === "circle") {
    shape = new THREE.Shape();
    shape.absarc(0, 0, Math.max(mask.oradius || 0, 0.1), 0, Math.PI * 2, false);
  } else if (mask.openingShape === "roundedRect") {
    shape = roundedRectPath(new THREE.Shape(), ow, ol, Math.min(mask.oradius || 0, ow / 2, ol / 2));
  } else if (mask.openingShape === "polygon" && mask.polygon) {
    shape = new THREE.Shape();
    shape.moveTo(mask.polygon[0][0] * ow, mask.polygon[0][1] * ol);
    for (let i = 1; i < mask.polygon.length; i++) {
      shape.lineTo(mask.polygon[i][0] * ow, mask.polygon[i][1] * ol);
    }
    shape.closePath();
  } else {
    shape = new THREE.Shape();
    shape.moveTo(-ow / 2, -ol / 2);
    shape.lineTo(ow / 2, -ol / 2);
    shape.lineTo(ow / 2, ol / 2);
    shape.lineTo(-ow / 2, ol / 2);
    shape.closePath();
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 8 });
  // 2D shapes have no rotateZ in three.js; rotate the extruded prism.
  if (mask.oRotation) geo.rotateZ(mask.oRotation * Math.PI / 180);
  return geo;
}

// Mask solid: the tiled grid of cell prisms over the cutout bounding box,
// mirroring genMask/genMaskfromParam (YAPPgenerator_v3.scad:4717-4811). The
// cells are disjoint for the predefined masks, so they are merged without a
// CSG union; the caller intersects the result with the cutout shape.
// rotDeg = the mask's own grid rotation plus the n(c) rotation.
function buildMaskSolid(maskName, hOffset, vOffset, rotation, cutW, cutH, z0, z1) {
  const mask = predefinedMasks[maskName];
  if (!mask) return null;
  const rotDeg = mask.rotation + (rotation || 0);
  let hRepeat = mask.hRepeat === 0 ? cutW : mask.hRepeat;
  let vRepeat = mask.vRepeat === 0 ? cutH : mask.vRepeat;
  if (hRepeat <= 0 || vRepeat <= 0) return null;
  const rad = ((360 + rotDeg) % 90) * Math.PI / 180;
  const s = Math.sin(rad);
  const c = Math.cos(rad);
  const rotatedHeight = s * cutW + c * cutH;
  const rotatedWidth = s * cutH + c * cutW;
  const ow = mask.ow === 0 ? cutW : mask.ow;
  const ol = mask.ol === 0 ? cutH : mask.ol;
  // Clamp the repeat distances when the cell count exceeds the cap, so a
  // dense mask cannot explode the CSG tree (issue #138).
  const est = (Math.floor(rotatedWidth / hRepeat) + 2) *
              (Math.floor(rotatedHeight / vRepeat) + 2) *
              (mask.pattern === "hex" ? 2 : 1);
  if (est > MAX_MASK_CELLS) {
    const k = Math.sqrt(est / MAX_MASK_CELLS);
    hRepeat *= k;
    vRepeat *= k;
    console.warn("mask cell count clamped:", maskName);
  }
  const cellGeo = maskCellShape(mask, ow, ol, (z1 - z0) + 0.08);
  const cells = [];
  if (mask.pattern === "square") {
    for (let h = -hRepeat; h <= rotatedWidth + hRepeat; h += hRepeat) {
      for (let v = -vRepeat; v <= rotatedHeight + vRepeat; v += vRepeat) {
        cells.push([h + (hOffset || 0), v + (vOffset || 0)]);
      }
    }
  } else {
    const hh = hRepeat;
    const hv = Math.sqrt(3) * hRepeat / 2;
    for (let h = -hh; h <= rotatedWidth + hh; h += hh) {
      for (let v = -hv; v <= rotatedHeight + 2 * hv; v += 2 * hv) {
        cells.push([h + (hOffset || 0), v + (vOffset || 0)]);
        cells.push([h - hh / 2 + (hOffset || 0), v + hv + (vOffset || 0)]);
      }
    }
  }
  const geos = cells.map(([x, y]) => {
    const g = cellGeo.clone();
    g.translate(x, y, z0 - 0.04);
    return g;
  });
  const merged = mergeGeometries(geos, false);
  // Generator order: rotate(grid) then translate(-rw/2, -rh/2) -> applied to
  // vertices: translate first, then rotate.
  merged.translate(-rotatedWidth / 2, -rotatedHeight / 2, 0);
  merged.rotateZ(rotDeg * Math.PI / 180);
  return merged;
}

// World-space CSG brush for one cutout (issue #194): the piercing prism of
// the cutout shape (or sphere), with ring connector bars subtracted and the
// mask pattern intersected. Returns null when the cutout is disabled.
function buildCutoutBrush(item, face, p, shell, materials, evaluator, stands = []) {
  if (item[8] === false) return null;
  const faceDepth = face === "lid" ? p.lidPlaneThickness
                  : face === "base" ? p.basePlaneThickness
                  : p.wallThickness;
  const brushDepth = (item[6] || 0) === 0 ? faceDepth + 0.08 : Math.abs(item[6]) + 0.08;
  const pcb = getPCB(p, shell, stands);
  const frame = faceFrame(face, item, p, shell, pcb);
  const fromInside = item[10] === C.yappFromInside;
  const useCenter = item[13] === C.yappCenter;

  if (item[5] === C.yappSphere) {
    // Sphere solid; the centre offset along the normal follows item[2]
    // (negative = below the surface), as in the generator.
    const r = Math.max(item[4] || 0, 0.1);
    const brush = new Brush(new THREE.SphereGeometry(r, 16, 12), materials.cut);
    const off = fromInside ? -(faceDepth + (item[2] || 0)) : (item[2] || 0);
    brush.position.copy(frame.plane).addScaledVector(frame.normal, off);
    brush.updateMatrixWorld();
    return brush;
  }

  // Piercing z-span in shape-local coords (local +z = outward from the wall).
  const z1 = fromInside ? -faceDepth - 0.02 + brushDepth : 0.02;
  const z0 = z1 - brushDepth;
  const shape = cutoutShape(item);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: brushDepth, bevelEnabled: false, curveSegments: 8 });
  geo.translate(0, 0, z0);
  let brush = new Brush(geo, materials.cut);

  // Ring connector bars: remaining material inside the hole (generator
  // connectorCount: width 0 none, >0 one bar, <0 cross).
  if (item[5] === C.yappRing && (item[2] || 0) !== 0) {
    const outer = Math.max(item[4] || 0, 0.2);
    const barW = Math.abs(item[2]);
    const barZ = (z0 + z1) / 2;
    const bar1 = new THREE.BoxGeometry(barW, outer * 2, brushDepth + 0.2);
    bar1.translate(outer, outer, barZ);
    const bars = [bar1];
    if (item[2] < 0) {
      const bar2 = new THREE.BoxGeometry(outer * 2, barW, brushDepth + 0.2);
      bar2.translate(outer, outer, barZ);
      bars.push(bar2);
    }
    brush.updateMatrixWorld();
    const barBrush = new Brush(mergeGeometries(bars, false), materials.cut);
    barBrush.updateMatrixWorld();
    const res = evaluator.evaluate(brush, barBrush, SUBTRACTION);
    brush = new Brush(res.geometry, materials.cut);
  }

  // Mask (n(b)/n(c)): opening = shape INTERSECT mask pattern. The tiling
  // extents come from the shape bounding box (the generator uses the cutout
  // width/length, which are 0 for circle/sphere shapes).
  if (item[14] && predefinedMasks[item[14]]) {
    brush.geometry.computeBoundingBox();
    const bb = brush.geometry.boundingBox;
    const maskGeo = buildMaskSolid(item[14], item[15], item[16], item[17],
      bb.max.x - bb.min.x, bb.max.y - bb.min.y, z0, z1);
    if (maskGeo) {
      maskGeo.translate((bb.max.x + bb.min.x) / 2, (bb.max.y + bb.min.y) / 2, 0);
      brush.updateMatrixWorld();
      const maskBrush = new Brush(maskGeo, materials.cut);
      maskBrush.updateMatrixWorld();
      const res = evaluator.evaluate(brush, maskBrush, INTERSECTION);
      brush = new Brush(res.geometry, materials.cut);
    }
  }

  // World placement: the shape corner sits at the plane point; yappCenter
  // (n(e)) shifts the anchor so the shape centre lands on the position.
  const anchor = frame.plane.clone();
  if (useCenter) {
    const halfW = Math.max(item[2] || 0, 0.1) / 2;
    const halfL = Math.max(item[3] || 0, 0.1) / 2;
    anchor.addScaledVector(frame.basisX, -halfW);
    anchor.addScaledVector(frame.basisY, -halfL);
  }
  brush.position.copy(anchor);
  brush.quaternion.setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(frame.basisX, frame.basisY, frame.normal));
  brush.rotateZ((item[7] || 0) * Math.PI / 180);
  brush.updateMatrixWorld();
  return brush;
}

// Subtract every brush from every shell mesh it overlaps (issue #194). Each
// part only removes its own material, so a side-face cutout crossing the
// seam leaves complementary openings in base and lid that align when
// assembled (generator makeCutouts, YAPPgenerator_v3.scad:2214-2232). The
// AABB guard keeps non-overlapping meshes free of CSG calls.
function applyCutouts(group, brushes, evaluator) {
  if (!brushes || brushes.length === 0) return;
  for (const brush of brushes) {
    brush.updateMatrixWorld();
    const brushBox = new THREE.Box3().setFromObject(brush);
    for (const mesh of [...group.children]) {
      if (!mesh.isMesh) continue;
      const meshBox = new THREE.Box3().setFromObject(mesh);
      if (!brushBox.intersectsBox(meshBox)) continue;
      const target = new Brush(mesh.geometry, mesh.material);
      target.position.copy(mesh.position);
      target.quaternion.copy(mesh.quaternion);
      target.updateMatrixWorld();
      const result = evaluator.evaluate(target, brush, SUBTRACTION);
      // three-bvh-csg 0.0.16 bakes the result geometry into world
      // coordinates (issue #207), and the group is at the identity during
      // the build, so the result needs no extra transform.
      mesh.geometry.dispose();
      mesh.parent.remove(mesh);
      group.add(result);
    }
  }
}

// --- Feature arrays (issue #150) ---
// Simplified preview representations of the YAPP feature arrays. The element
// layouts are documented in yappState.js.

// Same as the generator's minOutside: the outside diameter is at least
// (ins*1.5+0.2), used for connector tubes (issue #179).
function minOutside(ins, outs) {
  const v = ins * 1.5 + 0.2;
  return v >= outs ? v : outs;
}

// Mounting tabs on the outside of the walls (issue #195). The preview draws
// the generator's tab shape (printBoxMounts/oneMount, YAPPgenerator_v3.scad:
// 985): a rounded tab protruding from the wall with the slot hole cut
// through it. The slot runs along the wall when p(2) >= 0 (0 = circular
// hole) and across the wall when p(2) < 0. Simplifications compared to the
// generator: the fillet is not drawn, and the across-wall slot keeps the tab
// long enough to contain the hole instead of trimming it at the wall.
// yappCenter shifts the slot so its centre lands on the position; yappAltOrigin
// mirrors the position on the Back and Right faces; lid mounts hang from the
// top of the lid. Base mounts sit on the box bottom (z = 0), as before.
// Rounded rectangle outline in the XY plane (the tab footprint).
function boxMountTabShape(x0, x1, y0, y1, r) {
  const shape = new THREE.Shape();
  shape.moveTo(x0 + r, y0);
  shape.lineTo(x1 - r, y0);
  shape.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(x1, y1 - r);
  shape.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  shape.lineTo(x0 + r, y1);
  shape.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(x0, y0 + r);
  shape.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
}

// Capsule (slot) hole outline around two [x, y] hole centres.
function capsuleHolePath(a, b, radius) {
  const path = new THREE.Path();
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  path.absarc(a[0], a[1], radius, ang + Math.PI / 2, ang + Math.PI * 1.5, false);
  path.absarc(b[0], b[1], radius, ang - Math.PI / 2, ang + Math.PI / 2, false);
  path.closePath();
  return path;
}

// Single circular hole outline.
function circleHolePath(c, radius) {
  const path = new THREE.Path();
  path.absarc(c[0], c[1], radius, 0, Math.PI * 2, false);
  return path;
}

// Tab outline + slot hole for one face, in world XY coordinates (the tab is
// a horizontal plate; the slot is cut vertically through it).
function buildBoxMountGeometry(face, shell, pos, off, screwD, wAdd, center, altOrigin, height) {
  const alongIsY = face === "front" || face === "back";
  const wallLen = alongIsY ? shell.shellWidth : shell.shellLength;
  const horizontal = wAdd >= 0;
  const sep = Math.max(Math.min(horizontal ? wAdd : -wAdd, wallLen - 4 * screwD), 0);
  // Slot hole centres, measured as a distance from the wall face.
  let d1, d2, protrusion;
  if (horizontal) {
    d1 = d2 = screwD + Math.max(off, 0);
    protrusion = 2 * screwD + Math.max(off, 0);
  } else {
    d1 = screwD / 2 + 0.4;
    d2 = d1 + sep;
    protrusion = d2 + screwD / 2 + 0.4;
  }
  // Position along the wall: p(0) marks the left screw unless yappCenter
  // shifts the slot centre onto the position (generator oneMount).
  let along = horizontal ? (center ? pos : pos + sep / 2) : pos;
  if (altOrigin && (face === "back" || face === "right")) along = wallLen - along;
  const tabAlong = horizontal ? sep + 2 * screwD : 2 * screwD;
  const rc = Math.max(Math.min(screwD, tabAlong / 2 - 0.15, protrusion / 2 - 0.15), 0.2);

  // Map (along, radial) coordinates to world X/Y for each face.
  const toWorld = (a, r) => {
    if (face === "front") return [shell.shellLength + r, a];
    if (face === "back") return [-r, a];
    if (face === "left") return [a, -r];
    return [a, shell.shellWidth + r];
  };
  const c0 = toWorld(along - tabAlong / 2, 0);
  const c1 = toWorld(along + tabAlong / 2, 0);
  const c2 = toWorld(along + tabAlong / 2, protrusion);
  const c3 = toWorld(along - tabAlong / 2, protrusion);
  const xs = [c0[0], c1[0], c2[0], c3[0]];
  const ys = [c0[1], c1[1], c2[1], c3[1]];
  const shape = boxMountTabShape(Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), rc);

  // Slot hole: two circles joined by a capsule, or a single circle when the
  // opening addition is 0.
  const hr = screwD / 2;
  if (horizontal) {
    const h1 = toWorld(along - (sep / 2), d1);
    const h2 = toWorld(along + (sep / 2), d1);
    shape.holes.push(sep > 0 ? capsuleHolePath(h1, h2, hr) : circleHolePath(h1, hr));
  } else {
    const h1 = toWorld(along, d1);
    const h2 = toWorld(along, d2);
    shape.holes.push(sep > 0 ? capsuleHolePath(h1, h2, hr) : circleHolePath(h1, hr));
  }
  return new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
}

function addBoxMounts(group, p, shell, mounts, part) {
  for (const m of mounts || []) {
    const mountPart = m[7] === "lid" ? "lid" : "base";
    if (mountPart !== (part || "base")) continue;
    const pos0 = Array.isArray(m[0]) ? m[0][0] : m[0];
    const off = (Array.isArray(m[0]) && m[0][1]) || 0;
    const screwD = Math.max(m[1] || 0, 0.5);
    const wAdd = m[2] || 0;
    const h = Math.max(m[3] || 1, 0.5);
    const z0 = mountPart === "lid" ? shell.shellHeight - h : 0;
    for (const face of boxMountFaces(m)) {
      const geo = buildBoxMountGeometry(face, shell, pos0 || 0, off, screwD, wAdd,
        m[8] === true, m[9] === true, h);
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x888888 }));
      mesh.position.z = z0;
      group.add(mesh);
    }
  }
}

// Lid-feature position resolution (issues #196/#197). Mirrors the
// generator's getCoordSystem/translate2Box_X/Y for the lid face
// (YAPPgenerator_v3.scad:5830-5899): yappCoordPCB (default, n(a)) anchors
// at the PCB corner with no mirroring on the lid; yappCoordBox measures
// from the box corner and is mirrored by yappAltOrigin (n(b));
// yappCoordBoxInside measures from the inner wall face, also mirrored by
// yappAltOrigin. The n(d) PCB name resolves against the single manual PCB
// ("Main"), as for cutouts. Shared by the lightTubes (t[10]/t[11]) and
// pushButtons (b[17]/b[18]) arrays.
function lidFeatureXY(x, y, coord, alt, p, shell) {
  const pcb = getPCB(p, shell);
  if (coord === "yappCoordBox") {
    return [alt ? shell.shellLength - x : x, y];
  }
  if (coord === "yappCoordBoxInside") {
    return [alt ? shell.shellInsideLength - x + p.wallThickness : x + p.wallThickness,
            y + p.wallThickness];
  }
  return [pcb.x + x, pcb.y + y];
}

// Circle tolerance for the tube type (p6): the manual stores "circle"/
// "rectangle", generator arrays carry the yappCircle/yappRectangle
// sentinels (issue #196).
function lightTubeIsCircle(t) {
  const v = t[6];
  return v === "circle" || v === "yappCircle" || v === yappConstants.yappCircle;
}

// Light tubes: hollow translucent tubes hanging from the lid plane down to
// gapAbovePcb (p5) above the PCB top (issue #165). The bottom follows the
// Height to top of PCB (p8, default standoffHeight + pcbThickness) plus the
// gap; the generator centres the tube at pcbTop2Lid/2 with that height
// (buildLightTubes, YAPPgenerator_v3.scad:2703-2775). The tube body is
// hollow: the generator subtracts the bore (tubeWidth x tubeLength, circle
// bore diameter = tubeWidth) from the outer solid (tubeWall added on both
// sides); the preview mirrors that with a CSG subtraction (issue #196).
// lensThickness (p7, default 0) is honoured by the lid hole
// (buildLightTubeBrush): material is left on top of the lid, 0 = open hole.
function addLightTubes(group, p, shell, tubes) {
  const evaluator = new Evaluator();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffaa, transparent: true, opacity: 0.6 });
  for (const t of tubes || []) {
    const [x, y] = lidFeatureXY(t[0], t[1], t[10] || "yappCoordPCB", t[11] === true, p, shell);
    const wall = Math.max(t[4] || 0, 0);
    const len = Math.max(t[2] || 0, 0.1);
    const wid = Math.max(t[3] || 0, 0.1);
    // Bottom of the tube: p8 above the base plane plus gapAbovePcb; p8 = 0
    // falls back to standoffHeight + pcbThickness (generator default,
    // getParamWithDefault).
    const defTop = resolveStandoffHeight(p, shell) + p.pcbThickness;
    const toTop = t[8] > 0 ? t[8] : defTop;
    const topZ = shell.shellHeight - p.lidPlaneThickness;
    const bottomZ = p.basePlaneThickness + toTop + (t[5] || 0);
    const h = Math.max(topZ - bottomZ, p.lidPlaneThickness);
    const zc = topZ - h / 2;
    // Outer solid minus the bore, extended past both ends so the tube is
    // open (generator circle: :2741-2753, rectangle: :2755-2764).
    let outer;
    let bore;
    if (lightTubeIsCircle(t)) {
      const r = Math.max(wid, len) / 2 + wall;
      outer = new THREE.CylinderGeometry(r, r, h, 24);
      outer.rotateX(Math.PI / 2);
      bore = new THREE.CylinderGeometry(wid / 2, wid / 2, h + 0.2, 24);
      bore.rotateX(Math.PI / 2);
    } else {
      // Generator (:2756): cube X = tubeWidth + 2*wall, Y = tubeLength +
      // 2*wall (issue #183).
      outer = new THREE.BoxGeometry(wid + 2 * wall, len + 2 * wall, h);
      bore = new THREE.BoxGeometry(wid, len, h + 0.2);
    }
    outer.translate(x, y, zc);
    bore.translate(x, y, zc);
    const outerBrush = new Brush(outer, mat);
    const boreBrush = new Brush(bore, mat);
    outerBrush.updateMatrixWorld();
    boreBrush.updateMatrixWorld();
    const result = evaluator.evaluate(outerBrush, boreBrush, SUBTRACTION);
    group.add(new THREE.Mesh(result.geometry, mat));
  }
}

// CSG brush for the light-tube hole through the lid (issue #196): the
// generator's lightTubeCutout (YAPPgenerator_v3.scad:2665-2699) pierces the
// lid plane and leaves lensThickness (p7) of material on top; 0 = open
// hole. Circle hole diameter = tubeLength (generator cutout radius
// tLength/2), rectangle hole = tubeWidth x tubeLength.
function buildLightTubeBrush(t, p, shell, materials) {
  const [x, y] = lidFeatureXY(t[0], t[1], t[10] || "yappCoordPCB", t[11] === true, p, shell);
  const lens = Math.max(t[7] || 0, 0);
  // lensThickness covering the whole lid plane leaves no hole at all.
  if (p.lidPlaneThickness - lens <= 0) return null;
  // The hole runs from below the lid plane up to the remaining lens
  // material; with lens = 0 it pierces the lid top for a clean open hole.
  const z0 = shell.shellHeight - p.lidPlaneThickness - 0.04;
  const z1 = shell.shellHeight - lens + (lens <= 0 ? 0.04 : 0);
  let geo;
  if (lightTubeIsCircle(t)) {
    const r = Math.max(t[2] || 0, 0.1) / 2;
    geo = new THREE.CylinderGeometry(r, r, z1 - z0, 24);
    geo.rotateX(Math.PI / 2);
  } else {
    geo = new THREE.BoxGeometry(Math.max(t[3] || 0, 0.1), Math.max(t[2] || 0, 0.1), z1 - z0);
  }
  geo.translate(x, y, (z0 + z1) / 2);
  const brush = new Brush(geo, materials.cut);
  brush.updateMatrixWorld();
  return brush;
}

// Push-button shape resolution (issue #197): the manual stores short names
// ("rectangle", "circle", ...), generator arrays carry the yapp* sentinels
// or names. Returns the canonical short name; anything unknown falls back
// to yappRectangle, as the generator's getShapeWithDefault does
// (YAPPgenerator_v3.scad:5727-5733).
function buttonShapeName(b) {
  const v = b[10];
  if (typeof v === "number") {
    if (v === C.yappCircle) return "circle";
    if (v === C.yappPolygon) return "polygon";
    if (v === C.yappRoundedRect) return "roundedRect";
    if (v === C.yappCircleWithFlats) return "circleWithFlats";
    if (v === C.yappCircleWithKey) return "circleWithKey";
    return "rectangle";
  }
  if (typeof v === "string") {
    const bare = v.startsWith("yapp") ? v.slice(4) : v;
    const key = bare.charAt(0).toLowerCase() + bare.slice(1);
    if (["rectangle", "circle", "polygon", "roundedRect",
         "circleWithFlats", "circleWithKey"].includes(key)) return key;
  }
  return "rectangle";
}

// Centered extruded prism for a push-button outline (issue #197). Width =
// capLength, Length = capWidth; the circle shapes use the radius only, as
// generateShape does (YAPPgenerator_v3.scad:4592). `expand` grows the
// outline, mirroring the generator's offset() for the cup outer solid
// (expand = buttonWall). The result spans z = 0 .. depth, centered on the
// origin in XY; the button's angle rotation is applied by the caller.
function buttonPrism(shapeName, capL, capW, capR, polygonText, depth, expand = 0) {
  const w = Math.max(capL, 0.1) + 2 * expand;
  const l = Math.max(capW, 0.1) + 2 * expand;
  const r = Math.max(capR, 0.05) + expand;
  let shape;
  let cx = 0, cy = 0; // centre offset for corner-anchored shapes
  if (shapeName === "circle") {
    shape = new THREE.Shape();
    shape.absarc(0, 0, r, 0, Math.PI * 2, false);
  } else if (shapeName === "roundedRect") {
    shape = roundedRectPath(new THREE.Shape(), w, l, Math.min(r, w / 2, l / 2));
  } else if (shapeName === "circleWithFlats") {
    // Flats spaced Width apart on a circle of Radius (issue #183 helpers).
    shape = circleWithFlatsShape(r, w);
    cx = r; cy = r;
  } else if (shapeName === "circleWithKey") {
    shape = circleWithKeyShape(r, w, l);
    cx = r; cy = r;
  } else if (shapeName === "polygon") {
    // Points are normalized to about -0.5..0.5 and scaled by the extent,
    // as for cutouts (cutoutShape); they are already centered.
    const pts = parsePolygonDef(polygonText);
    shape = new THREE.Shape();
    if (pts) {
      shape.moveTo(pts[0][0] * w, pts[0][1] * l);
      for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0] * w, pts[i][1] * l);
    } else {
      shape.moveTo(-w / 2, -l / 2);
      shape.lineTo(w / 2, -l / 2);
      shape.lineTo(w / 2, l / 2);
      shape.lineTo(-w / 2, l / 2);
    }
    shape.closePath();
  } else {
    // yappRectangle and fallback.
    shape = new THREE.Shape();
    shape.moveTo(-w / 2, -l / 2);
    shape.lineTo(w / 2, -l / 2);
    shape.lineTo(w / 2, l / 2);
    shape.lineTo(-w / 2, l / 2);
    shape.closePath();
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 16 });
  if (cx || cy) geo.translate(-cx, -cy, 0);
  return geo;
}

// CSG brush for the push-button hole through the lid (issue #197): the
// generator's buttonCutout (YAPPgenerator_v3.scad:2780-2813) pierces the
// lid plane with the cap shape plus buttonSlack on width/length and
// buttonSlack on the radius.
function buildPushButtonBrush(b, p, shell, materials) {
  const [x, y] = lidFeatureXY(b[0] || 0, b[1] || 0, b[17] || "yappCoordPCB",
                              b[18] === true, p, shell);
  const slack = b[15] > 0 ? b[15] : 0.25;
  const depth = p.lidPlaneThickness + 0.08;
  const geo = buttonPrism(buttonShapeName(b), b[2], b[3], b[4], b[21], depth, slack);
  geo.rotateZ((b[11] || 0) * Math.PI / 180);
  geo.translate(x, y, shell.shellHeight - p.lidPlaneThickness - 0.04);
  const brush = new Brush(geo, materials.cut);
  brush.updateMatrixWorld();
  return brush;
}

// Push buttons (issue #197): the cap above the lid plus the assembly that
// extends through the lid into the inside of the box, mirroring the
// generator's buildButtons (YAPPgenerator_v3.scad:2818-3024): the lid
// carries a hollow cup and a pole-holder tube hanging below the lid plane
// (preCuts branch); the cap plate sits in the lid hole with a pole reaching
// down towards the switch (makeSwitchExtender). Simplifications compared to
// the generator: fillets (p12 / n(c)) are not drawn and non-rectangular
// outlines are approximated (the cup outer solid's offset() is a uniform
// grow). The switch body itself is drawn on the PCB by addSwitchBodies.
function addPushButtons(group, p, shell, buttons, evaluator) {
  const lidBottom = shell.shellHeight - p.lidPlaneThickness;
  const capMat = new THREE.MeshStandardMaterial({ color: 0x44aa44 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xd78b3a });
  // Cup and pole holder are one printed part (they hang together from the
  // lid), so the CSG result gets a single material.
  const cupMat = new THREE.MeshStandardMaterial({ color: 0x888888 });
  for (const b of buttons || []) {
    const [x, y] = lidFeatureXY(b[0] || 0, b[1] || 0, b[17] || "yappCoordPCB",
                                b[18] === true, p, shell);
    // Defaults follow the generator's globals (buttonWall 2.0,
    // buttonPlateThickness 2.5, buttonSlack 0.25, snapSlack 0.05); the
    // manual treats 0 as "use the default" (yappState.js layout comment).
    const wall = b[13] > 0 ? b[13] : 2.0;
    const plateT = b[14] > 0 ? b[14] : 2.5;
    const slack = b[15] > 0 ? b[15] : 0.25;
    const aboveLid = b[5] || 0;
    const swHeight = b[6] || 0;
    const swTravel = Math.max(b[7] || 0, 0.5);
    const pDiam = b[8] || 0;
    const shapeName = buttonShapeName(b);
    const capL = b[2] || 0;
    const capW = b[3] || 0;
    const capR = b[4] || 0;

    // Generator formulas (buildButtons):
    const cupExtra = aboveLid < 0 ? -aboveLid : 0;
    const toTop = b[9] > 0 ? b[9] : resolveStandoffHeight(p, shell) + p.pcbThickness;
    const pcbTop2Lid = (p.baseWallHeight + p.lidWallHeight) - toTop;
    const cupDepth = cupExtra + swTravel + slack * 2;
    const buttonTop2Lid = pcbTop2Lid - swHeight;
    const holderLength = buttonTop2Lid - cupDepth - wall - plateT - slack;
    const poleLen = buttonTop2Lid - 0.5 - cupExtra; // extHeight

    // Cap plate: spans the lid plane plus capAboveLid, sitting in the lid
    // hole (makeSwitchExtender: cap dimensions minus buttonSlack).
    const capT = p.lidPlaneThickness + Math.max(aboveLid, 0);
    const capGeo = buttonPrism(shapeName, capL - slack, capW - slack, capR, b[21], capT);
    capGeo.rotateZ((b[11] || 0) * Math.PI / 180);
    capGeo.translate(x, y, lidBottom);
    group.add(new THREE.Mesh(capGeo, capMat));

    // Pole from the cap down towards the switch (makeSwitchExtender pole:
    // diameter poleDiameter minus buttonSlack).
    const poleD = pDiam - slack;
    if (poleD > 0.05 && poleLen > 0.05) {
      const poleGeo = new THREE.CylinderGeometry(poleD / 2, poleD / 2, poleLen, 20);
      poleGeo.rotateX(Math.PI / 2);
      poleGeo.translate(x, y, lidBottom - poleLen / 2);
      group.add(new THREE.Mesh(poleGeo, poleMat));
    }

    // Cup and pole holder below the lid plane: the outer solid (cup prism
    // plus holder cylinder) minus the cup cavity and the holder bore, as
    // the generator's difference() does. The bore reaches into the cup
    // bottom so the pole path stays open (buildButtons preCuts branch).
    const holderD = pDiam > 0.05 && holderLength > 0.05;
    if (cupDepth > 0.05 || holderD) {
      const cupOuter = buttonPrism(shapeName, capL, capW, capR, b[21],
                                   Math.max(cupDepth, 0.05) + wall, wall);
      cupOuter.rotateZ((b[11] || 0) * Math.PI / 180);
      cupOuter.translate(x, y, lidBottom - Math.max(cupDepth, 0.05) - wall);
      let outerGeo = cupOuter;
      let holderZ = 0;
      if (holderD) {
        // The cylinder overlaps the cup bottom slightly (like the
        // generator's +0.02 overshoot) so the union stays a solid body.
        holderZ = lidBottom - Math.max(cupDepth, 0.05) - wall - holderLength / 2;
        const holderGeo = new THREE.CylinderGeometry((pDiam + slack + wall) / 2,
          (pDiam + slack + wall) / 2, holderLength + 0.06, 20);
        holderGeo.rotateX(Math.PI / 2);
        holderGeo.translate(x, y, holderZ + 0.03);
        const cupBrush = new Brush(cupOuter, cupMat);
        const holderBrush = new Brush(holderGeo, cupMat);
        cupBrush.updateMatrixWorld();
        holderBrush.updateMatrixWorld();
        outerGeo = evaluator.evaluate(cupBrush, holderBrush, ADDITION).geometry;
      }
      const cavityGeo = buttonPrism(shapeName, capL, capW, capR, b[21],
                                    Math.max(cupDepth, 0.05) + 0.04, slack);
      cavityGeo.rotateZ((b[11] || 0) * Math.PI / 180);
      cavityGeo.translate(x, y, lidBottom - Math.max(cupDepth, 0.05));
      const outerBrush = new Brush(outerGeo, cupMat);
      const cavityBrush = new Brush(cavityGeo, cupMat);
      outerBrush.updateMatrixWorld();
      cavityBrush.updateMatrixWorld();
      let res = evaluator.evaluate(outerBrush, cavityBrush, SUBTRACTION);
      if (holderD) {
        const boreGeo = new THREE.CylinderGeometry((pDiam + slack * 2) / 2,
          (pDiam + slack * 2) / 2, holderLength + wall + 0.08, 20);
        boreGeo.rotateX(Math.PI / 2);
        boreGeo.translate(x, y, holderZ);
        const boreBrush = new Brush(boreGeo, cupMat);
        boreBrush.updateMatrixWorld();
        res = evaluator.evaluate(new Brush(res.geometry, cupMat), boreBrush, SUBTRACTION);
      }
      group.add(new THREE.Mesh(res.geometry, cupMat));
    }
  }
}

// Switch body references on the PCB (issue #197): the generator's
// drawSwitchOnPCB (YAPPgenerator_v3.scad:5327-5359, preview only via
// showSwitches) draws a 5 x 5 cube of height switchHeight - travel plus a
// travel indicator cylinder on top. The position uses raw PCB coordinates
// (the generator does not apply the n(a) coordinate system here) and the
// body sits basePlaneThickness above the PCB bottom, as in the generator.
function addSwitchBodies(group, p, shell, buttons, stands = []) {
  const pcb = getPCB(p, shell, stands);
  const z0 = pcb.z - p.pcbThickness + p.basePlaneThickness;
  for (const b of buttons || []) {
    const swHeight = b[6] || 0;
    if (swHeight <= 0) continue;
    const travel = Math.min(b[7] || 0, 0.5);
    const bodyH = Math.max(swHeight - travel, 0.1);
    const body = new THREE.Mesh(new THREE.BoxGeometry(5, 5, bodyH),
      new THREE.MeshStandardMaterial({ color: 0x333333 }));
    body.position.set(pcb.x + (b[0] || 0), pcb.y + (b[1] || 0), z0 + bodyH / 2);
    group.add(body);
    if (travel > 0.05) {
      const indicator = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, travel, 16),
        new THREE.MeshStandardMaterial({ color: 0xdddddd }));
      indicator.position.set(pcb.x + (b[0] || 0), pcb.y + (b[1] || 0),
        z0 + swHeight - travel / 2);
      indicator.rotation.x = Math.PI / 2;
      group.add(indicator);
    }
  }
}

// Corner placements for the pcbStands and connectors arrays (issue #162),
// mirroring the generator: yappBackLeft is the prime origin, yappFrontLeft
// mirrors X, yappFrontRight mirrors both axes, yappBackRight mirrors Y and
// yappAllCorners places the item at all four corners. The mirrored
// coordinates are relative to the PCB, the generator's default coordinate
// system for both arrays.
function cornerPositions(p, posx, posy, corner) {
  const x2 = p.pcbLength - posx;
  const y2 = p.pcbWidth - posy;
  switch (corner) {
    case "allCorners": return [[posx, posy], [x2, posy], [x2, y2], [posx, y2]];
    case "frontLeft": return [[x2, posy]];
    case "frontRight": return [[x2, y2]];
    case "backRight": return [[posx, y2]];
    default: return [[posx, posy]]; // none / yappBackLeft
  }
}

// Connectors: cylinders from the box bottom (z = 0) up to standHeight above
// the PCB top. Generator (connectorNew, YAPPgenerator_v3.scad): connHeight =
// conn[2] + getPCB_Z in PCB coordinates, and the outside diameter is
// minOutside(insertDiameter + 1, outsideDiameter) (issue #179).
// The n(f) = yappThroughLid option (issue #165) moves the screw hole from the
// base to the lid and the socket from the lid to the base
// (YAPPgenerator_v3.scad:4068-4070).
function addConnectors(group, p, shell, connectors, stands = []) {
  const pcb = getPCB(p, shell, stands);
  for (const c of connectors || []) {
    const [posx, posy, standH, , , insertD, outD, , , , corner, throughLid] = c;
    const h = Math.max(standH + pcb.z, 0.5);
    const r = Math.max(minOutside((insertD || 0) + 1, outD || 0), 2) / 2;
    // With throughLid the connector cylinder hangs from the lid plane
    // downwards instead of rising from the base plane.
    const zCenter = throughLid ? shell.shellHeight - p.lidPlaneThickness - h / 2 : h / 2;
    for (const [x, y] of cornerPositions(p, posx, posy, corner)) {
      const geo = new THREE.CylinderGeometry(r, r, h, 20);
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xcc8833 }));
      mesh.position.set(pcb.x + x, pcb.y + y, zCenter);
      mesh.rotation.x = Math.PI / 2;
      group.add(mesh);
    }
  }
}

// Corner positions of a pcbStand in world XY (issue #198). Mirrors the
// generator's pcbHolders/pcbPushdowns: the n(c) corner option mirrors the
// position, the extent comes from the n(d) coordinate system (PCB size for
// yappCoordPCB, shell size for yappCoordBox, inside size for
// yappCoordBoxInside) and the matching origin offset is added.
function pcbStandPositions(item, p, shell, pcb) {
  const coord = pcbStandCoord(item);
  const offX = coord === "yappCoordBox" ? 0 : coord === "yappCoordBoxInside" ? p.wallThickness : pcb.x;
  const offY = coord === "yappCoordBox" ? 0 : coord === "yappCoordBoxInside" ? p.wallThickness : pcb.y;
  const lenX = coord === "yappCoordBox" ? shell.shellLength
             : coord === "yappCoordBoxInside" ? shell.shellInsideLength : p.pcbLength;
  const lenY = coord === "yappCoordBox" ? shell.shellWidth
             : coord === "yappCoordBoxInside" ? shell.shellInsideWidth : p.pcbWidth;
  const x = item[0] || 0;
  const y = item[1] || 0;
  const pts = [[x, y]];
  const corner = pcbStandCorner(item);
  if (corner === "allCorners") pts.push([lenX - x, y], [lenX - x, lenY - y], [x, lenY - y]);
  else if (corner === "frontLeft") pts.push([lenX - x, y]);
  else if (corner === "frontRight") pts.push([lenX - x, lenY - y]);
  else if (corner === "backRight") pts.push([x, lenY - y]);
  return pts.map(([px, py]) => [offX + px, offY + py]);
}

// Pin diameter, hole slack and pin length of a pcbStand (issue #198). The
// generator (pcbStandoff, YAPPgenerator_v3.scad:3640-3657) defaults the pin
// length to pcbGap + stand height + pin diameter and reads diameters/slack
// with getParamWithDefault; the manual stores 0 as "use the standoff
// default". yappSelfThreading (n(g)) makes the hole a self threading hole:
// the bore then uses the pin diameter instead of pin diameter + slack.
function pcbStandPinInfo(s, p, h, gap) {
  const pinD = Math.max(s[5] || p.standoffPinDiameter, 0.5);
  const slack = s[6] || p.standoffHoleSlack;
  const pinLength = (typeof s[8] === "number" && s[8] !== 0) ? h + s[8] : gap + h + pinD;
  return { pinD, slack, pinLength };
}

// Bore of a hole stand (issue #198): the generator's standHole
// (YAPPgenerator_v3.scad:3726-3787) subtracts a cylinder of pin diameter +
// hole slack (pin diameter for yappSelfThreading) from the tube.
function standBoreGeometry(s, length, pinD, slack) {
  const boreR = (s[15] === true ? pinD : pinD + slack) / 2;
  const geo = new THREE.CylinderGeometry(boreR, boreR, length + 0.04, 16);
  geo.rotateX(Math.PI / 2);
  return geo;
}

// PCB stands: the base-side stands (issue #198). Generator (pcbHolders,
// YAPPgenerator_v3.scad:2020-2085) draws a stand for every element unless
// yappLidOnly selects the lid; the tube spans the stand height and yappPin
// adds the pin on the base (standPin, :3702-3724: cylinder with the half
// sphere tip at its upper end), while yappHole/yappTopPin leave a hole
// (CSG bore). A stand that resolves to zero height or less is not drawn
// (cylinder h <= 0). Simplification: the fillet (p7) is not drawn.
function addPcbStands(group, p, shell, stands, evaluator) {
  const pcb = getPCB(p, shell, stands);
  const tubeMat = new THREE.MeshStandardMaterial({ color: 0x666666 });
  const pinMat = new THREE.MeshStandardMaterial({ color: 0xd78b3a });
  for (const s of stands || []) {
    if (pcbStandPart(s) === "lidOnly") continue;
    const h = pcbStandHeight(s, p, shell);
    if (h <= 0) continue;
    const gap = pcbStandGap(s, p);
    const { pinD, slack, pinLength } = pcbStandPinInfo(s, p, h, gap);
    const noFillet = s[13] === true;
    const r = Math.max(s[4] || p.standoffDiameter, 1) / 2;
    for (const [x, y] of pcbStandPositions(s, p, shell, pcb)) {
      const zMid = p.basePlaneThickness + h / 2;
      if (pcbStandType(s) !== "pin") {
        // Hole type: subtract the bore from the tube. The CSG result is
        // baked into world coordinates, so the mesh stays at the origin.
        const tubeGeo = new THREE.CylinderGeometry(r, r, h, 16);
        tubeGeo.rotateX(Math.PI / 2);
        tubeGeo.translate(x, y, zMid);
        const boreGeo = standBoreGeometry(s, h, pinD, slack);
        boreGeo.translate(x, y, zMid);
        const tube = new Brush(tubeGeo, tubeMat);
        const bore = new Brush(boreGeo, tubeMat);
        tube.updateMatrixWorld();
        bore.updateMatrixWorld();
        group.add(new THREE.Mesh(evaluator.evaluate(tube, bore, SUBTRACTION).geometry, tubeMat));
      } else {
        // Solid tube plus the pin (yappPin): points up, tip above the PCB.
        const tubeGeo = new THREE.CylinderGeometry(r, r, h, 16);
        tubeGeo.rotateX(Math.PI / 2);
        const mesh = new THREE.Mesh(tubeGeo, tubeMat);
        mesh.position.set(x, y, zMid);
        group.add(mesh);
        const pinGeo = new THREE.CylinderGeometry(pinD / 2, pinD / 2, pinLength, 16);
        const pin = new THREE.Mesh(pinGeo, pinMat);
        pin.position.set(x, y, p.basePlaneThickness + pinLength / 2);
        pin.rotation.x = Math.PI / 2;
        group.add(pin);
        if (!noFillet) {
          const tip = new THREE.Mesh(new THREE.SphereGeometry(pinD / 2, 16, 12), pinMat);
          tip.position.set(x, y, p.basePlaneThickness + pinLength);
          group.add(tip);
        }
      }
    }
  }
}

// Lid pushdowns (issue #198): the stands that press the PCB from above.
// Generator (pcbPushdowns, YAPPgenerator_v3.scad:2091-2162): the tube spans
// from the inside of the lid down by shellInsideHeight - (stand height +
// PCB gap), so its lower end meets the top of the PCB; yappBaseOnly skips
// the lid. yappPin/yappHole leave a hole in the lid (CSG bore), yappTopPin
// keeps the tube solid (the generator's lid pin is embedded in the tube).
// Simplification: the fillet (p7) is not drawn.
function addPcbPushdowns(group, p, shell, stands, evaluator) {
  const pcb = getPCB(p, shell, stands);
  const tubeMat = new THREE.MeshStandardMaterial({ color: 0x999999 });
  const lidBottom = shell.shellHeight - p.lidPlaneThickness;
  for (const s of stands || []) {
    if (pcbStandPart(s) === "baseOnly") continue;
    const h = pcbStandHeight(s, p, shell);
    const gap = pcbStandGap(s, p);
    const L = shell.shellInsideHeight - (h + gap);
    if (L <= 0) continue;
    const { pinD, slack } = pcbStandPinInfo(s, p, h, gap);
    const r = Math.max(s[4] || p.standoffDiameter, 1) / 2;
    for (const [x, y] of pcbStandPositions(s, p, shell, pcb)) {
      const zMid = lidBottom - L / 2;
      let tubeGeo = new THREE.CylinderGeometry(r, r, L, 16);
      tubeGeo.rotateX(Math.PI / 2);
      tubeGeo.translate(x, y, zMid);
      if (pcbStandType(s) !== "topPin") {
        // Hole type: subtract the bore from the tube.
        const boreGeo = standBoreGeometry(s, L, pinD, slack);
        boreGeo.translate(x, y, zMid);
        const tube = new Brush(tubeGeo, tubeMat);
        const bore = new Brush(boreGeo, tubeMat);
        tube.updateMatrixWorld();
        bore.updateMatrixWorld();
        tubeGeo = evaluator.evaluate(tube, bore, SUBTRACTION).geometry;
      }
      group.add(new THREE.Mesh(tubeGeo, tubeMat));
    }
  }
}

// Labels: text drawn on a canvas texture, placed on the selected plane.
// Negative depth = raised (drawn proud of the surface), positive = flush.
// The text colour comes from the box preview setting labelColor (issue
// #199). Mipmaps are disabled on the texture: the label planes are small on
// screen, and mip averaging with the transparent canvas background washed
// the text out until it disappeared in the camera view (issue #199).
function addLabels(group, p, shell, labels) {
  for (const l of labels || []) {
    const [posA, posB, rotation, depth, plane, font, size, text] = l;
    if (!text) continue;
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext("2d");
    ctx.font = `bold ${Math.max(Math.round(size * 8), 16)}px ${font || "sans-serif"}`;
    ctx.fillStyle = p.labelColor || "#222222";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 128, 64);
    const w = Math.max(text.length * size * 0.6, size * 2);
    const h = size * 1.5;
    const texture = new THREE.CanvasTexture(canvas);
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide })
    );

    const out = depth < 0 ? 0.3 : 0.05;
    const normal = new THREE.Vector3();
    const pos = new THREE.Vector3();
    if (plane === "lid") {
      // Lid labels keep their in-plane rotation (YAPPgenerator_v3.scad:3084,
      // issue #182).
      pos.set(posA, posB, shell.shellHeight + out);
      mesh.rotation.z = (rotation || 0) * Math.PI / 180;
    } else if (plane === "base") {
      // Generator (:3106-3108): base labels sit at shellWidth - label[1],
      // rotated 180 - label[2] and mirrored. The X flip plus this in-plane
      // rotation reproduces that frame: reading direction (cos r, -sin r)
      // and up (-sin r, -cos r) match the generator for any rotation r.
      pos.set(posA, shell.shellWidth - posB, -out);
      mesh.rotation.set(Math.PI, 0, (rotation || 0) * Math.PI / 180);
    } else {
      // Vertical faces: first in-plane coordinate is the horizontal axis.
      normal.set(plane === "front" ? 1 : plane === "back" ? -1 : 0,
                 plane === "left" ? -1 : plane === "right" ? 1 : 0, 0);
      if (plane === "front" || plane === "back") {
        // Back mirrors horizontally: shellWidth - label[0] (:3158, issue #182).
        pos.set(plane === "front" ? shell.shellLength + out : -out,
                plane === "front" ? posA : shell.shellWidth - posA, posB);
      } else {
        // Right mirrors horizontally: shellLength - label[0] (:3208). The
        // generator's -1.5 Z offset on the right face (:3208, "Not sure why
        // this is off by 1.5") is reproduced so both render identically.
        pos.set(plane === "left" ? posA : shell.shellLength - posA,
                plane === "left" ? -out : shell.shellWidth + out,
                plane === "right" ? posB - 1.5 : posB);
      }
      mesh.up.set(0, 0, 1);
      mesh.position.copy(pos);
      mesh.lookAt(pos.clone().add(normal));
      mesh.rotateZ((rotation || 0) * Math.PI / 180);
      group.add(mesh);
      continue;
    }
    mesh.position.copy(pos);
    group.add(mesh);
  }
}

// Ridge extensions: a rib on the outside of the wall marking the relocated
// seam on that face. Generator (template docs + processRidgeExtList_Face,
// YAPPgenerator_v3.scad): ridgeExt[2] gives the new seam position above the
// PCB top (yappCoordPCB), i.e. getPCB_Z + height above the box bottom
// (issue #180). The rib spans from the original seam to the relocated seam.
function addRidgeExtensions(group, p, shell, arrays) {
  const seamZ = p.basePlaneThickness + p.baseWallHeight;
  const pcb = getPCB(p, shell);
  const protrusion = p.wallThickness * 0.6;
  for (const [face, list] of arrays) {
    for (const r of list || []) {
      const [pos, width, height] = r;
      const zNew = pcb.z + height;
      const z0 = Math.min(seamZ, zNew);
      const z1 = Math.max(seamZ, zNew);
      if (z1 - z0 < 0.05) continue; // seam not relocated by this item
      const h = z1 - z0;
      const mid = (z0 + z1) / 2;
      const w = Math.max(width, 2);
      let geo;
      let posV;
      if (face === "front" || face === "back") {
        geo = new THREE.BoxGeometry(protrusion, w, h);
        posV = new THREE.Vector3(face === "front" ? shell.shellLength + protrusion / 2 : -protrusion / 2, pos, mid);
      } else {
        geo = new THREE.BoxGeometry(w, protrusion, h);
        posV = new THREE.Vector3(pos, face === "left" ? -protrusion / 2 : shell.shellWidth + protrusion / 2, mid);
      }
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x777d85 }));
      mesh.position.copy(posV);
      group.add(mesh);
    }
  }
}

// Snap joins: cylinders across the seam on the selected faces (issue #192).
// Generator (printSnapJoins, YAPPgenerator_v3.scad:1183-1420): snap diameter
// = wallThickness (diamond: wallThickness/sqrt(2)), z at the seam minus half
// the diameter, clamped to stay roundRadius + width/2 from the corners.
// n(b) = yappSymmetric mirrors the snap on the opposite side; n(c) =
// yappRectangle makes a diamond snap (drawn as a smaller cylinder).
function addSnapJoins(group, p, shell, snaps) {
  const seamZ = p.basePlaneThickness + p.baseWallHeight;
  const wall = p.wallThickness;
  for (const s of snaps || []) {
    const [pos, width, faces, useCenter, symmetric, diamond] = s;
    const diam = diamond ? wall / Math.SQRT2 : wall;
    const z = seamZ - diam / 2;
    const w = Math.max(width || 0, 1);
    const minA = (p.roundRadius || 0) + w / 2;
    const start = useCenter === C.yappCenter ? pos - w / 2 : pos;
    for (const face of Array.isArray(faces) ? faces : [faces]) {
      const sideLength = (face === "left" || face === "right") ? shell.shellLength : shell.shellWidth;
      const aPos = Math.min(Math.max(start + w / 2, minA), sideLength - minA);
      const positions = [[aPos - w / 2]];
      if (symmetric === C.yappSymmetric) positions.push([sideLength - (aPos + w / 2)]);
      for (const [x] of positions) {
        const geo = new THREE.CylinderGeometry(diam / 2, diam / 2, w, 16);
        const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x4477cc }));
        if (face === "left" || face === "right") {
          mesh.rotation.z = Math.PI / 2;
          mesh.position.set(x + w / 2, face === "left" ? wall / 2 : shell.shellWidth - wall / 2, z);
        } else {
          mesh.rotation.x = Math.PI / 2;
          mesh.position.set(face === "front" ? shell.shellLength - wall / 2 : wall / 2, x + w / 2, z);
        }
        group.add(mesh);
      }
    }
  }
}

// Images plane: a marker slab at the entered position on the selected plane
// (issue #192). The generator imports the SVG (drawImages,
// YAPPgenerator_v3.scad:3235+); the preview shows a translucent plate sized
// by the entered position, positive depth = cut into the case, negative =
// raised. Scale (p6) multiplies the plate size.
function addImagesPlane(group, p, shell, images) {
  for (const img of images || []) {
    const [posA, posB, , depth, plane, , scaleBy] = img;
    const s = Math.max(scaleBy || 1, 0.01);
    const w = 20 * s;
    const h = 15 * s;
    const t = Math.max(Math.abs(depth || 0.6), 0.2);
    const out = depth < 0 ? 0.3 : 0.05;
    let geo;
    let pos;
    let rotZ = 0;
    if (plane === "lid") {
      geo = new THREE.BoxGeometry(w, h, t);
      pos = new THREE.Vector3(posA, posB, shell.shellHeight + (depth < 0 ? out : -t / 2));
      rotZ = (img[2] || 0) * Math.PI / 180;
    } else if (plane === "base") {
      geo = new THREE.BoxGeometry(w, h, t);
      pos = new THREE.Vector3(posA, posB, depth < 0 ? -out : t / 2);
      rotZ = (img[2] || 0) * Math.PI / 180;
    } else {
      // Vertical faces: plate lies in the face plane.
      const normal = new THREE.Vector3(
        plane === "front" ? 1 : plane === "back" ? -1 : 0,
        plane === "left" ? -1 : plane === "right" ? 1 : 0, 0);
      geo = new THREE.BoxGeometry(w, t, h);
      if (plane === "front" || plane === "back") {
        pos = new THREE.Vector3(plane === "front" ? shell.shellLength + out : -out, posA, posB);
      } else {
        pos = new THREE.Vector3(posA, plane === "left" ? -out : shell.shellWidth + out, posB);
      }
      rotZ = (img[2] || 0) * Math.PI / 180;
    }
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color: 0x88aacc, transparent: true, opacity: 0.55 }));
    mesh.position.copy(pos);
    if (plane === "lid" || plane === "base") mesh.rotation.z = rotZ;
    group.add(mesh);
  }
}

// Display mounts (issue #192): a lid cutout for the display window plus
// mounting posts. Generator (addDisplayMounts, YAPPgenerator_v3.scad:5385-
// 5484): the face plate spans max(display + pin insets, window + 2*wall);
// posts rise from the lid plane down towards the PCB. Simplified preview:
// the cutout slab and four posts at the pin positions.
function addDisplayMounts(group, p, shell, mounts) {
  const wall = p.wallThickness;
  for (const m of mounts || []) {
    const [posX, posY, dispW, dispH, pinInsetH, pinInsetV, pinD,
           , , , winW, winH] = m;
    // Generator: faceWidth = max(displayWidth + (pinInsetH - pinD/2 - postOverhang) * -2,
    // windowWidth + wall*2); postOverhang defaults to pinDiameter (issue #192).
    const postOverhang = pinD || 0;
    const faceW = Math.max(dispW + (pinInsetH - pinD / 2 - postOverhang) * -2, winW + wall * 2);
    const faceH = Math.max(dispH + (pinInsetV - pinD / 2 - postOverhang) * -2, winH + wall * 2);
    // Cutout slab in the lid plane.
    const cutGeo = new THREE.BoxGeometry(Math.max(faceW, 1), Math.max(faceH, 1), p.lidPlaneThickness + 0.1);
    const cut = new THREE.Mesh(cutGeo, new THREE.MeshStandardMaterial({
      color: 0x44506a, transparent: true, opacity: 0.85 }));
    cut.position.set(posX + faceW / 2, posY + faceH / 2, shell.shellHeight - p.lidPlaneThickness / 2);
    group.add(cut);
    // Four posts at the pin positions (inset from the display corners).
    const postR = Math.max(pinD / 2, 0.5);
    const postH = Math.max(p.standoffHeight + p.pcbThickness, 1);
    for (const [dx, dy] of [[pinInsetH, pinInsetV], [dispW - pinInsetH, pinInsetV],
                            [pinInsetH, dispH - pinInsetV], [dispW - pinInsetH, dispH - pinInsetV]]) {
      const postGeo = new THREE.CylinderGeometry(postR, postR, postH, 12);
      const post = new THREE.Mesh(postGeo, new THREE.MeshStandardMaterial({ color: 0x888888 }));
      post.position.set(posX + dx, posY + dy, shell.shellHeight - p.lidPlaneThickness - postH / 2);
      group.add(post);
    }
  }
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

// Move the PCB section caps (issue #214) to the active clipping planes.
// cutX/cutY are the absolute cut coordinates, or null when that axis is not
// clipped (slider at 100%). A cap shows only while the cut plane passes
// through the board, i.e. strictly inside its bounds; outside that range the
// board is either fully kept (no cross section) or fully clipped (hidden).
// The caps sit a hair inside the cut plane: three.js discards fragments that
// lie exactly on a clipping plane, so a quad placed precisely at cutX/cutY
// would be clipped by the very plane it caps (verified empirically; 0.01 mm
// is invisible at model scale).
const CAP_EPS = 0.01;

export function updatePcbSectionCaps(group, cutX, cutY) {
  const info = group && group.userData && group.userData.pcbSection;
  if (!info) return;
  const b = info.bounds;
  const zc = (b.z0 + b.z1) / 2;
  const showX = cutX !== null && cutX > b.x0 && cutX < b.x1;
  info.capX.visible = showX;
  if (showX) {
    info.capX.position.set(cutX - CAP_EPS, (b.y0 + b.y1) / 2, zc);
    info.capX.scale.set(b.z1 - b.z0, b.y1 - b.y0, 1);
  }
  const showY = cutY !== null && cutY > b.y0 && cutY < b.y1;
  info.capY.visible = showY;
  if (showY) {
    info.capY.position.set((b.x0 + b.x1) / 2, cutY - CAP_EPS, zc);
    info.capY.scale.set(b.x1 - b.x0, b.z1 - b.z0, 1);
  }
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

  // CSG brushes for the cutout holes (issue #194). Side-face cutouts are
  // shared between base and lid so a seam-crossing cutout continues into
  // both parts; cutoutsBase/cutoutsLid are part-specific (generator
  // makeCutouts, YAPPgenerator_v3.scad:2214-2232).
  const evaluator = new Evaluator();
  // pcbStands can raise the PCB (issue #198); every helper that anchors at
  // the PCB resolves the same stand list.
  const stands = state.pcbStands || [];
  const sideBrushes = [];
  for (const face of ["front", "back", "left", "right"]) {
    for (const item of state["cutouts" + face.charAt(0).toUpperCase() + face.slice(1)] || []) {
      const brush = buildCutoutBrush(item, face, p, shell, materials, evaluator, stands);
      if (brush) sideBrushes.push(brush);
    }
  }
  const baseBrushes = sideBrushes.concat((state.cutoutsBase || [])
    .map(item => buildCutoutBrush(item, "base", p, shell, materials, evaluator, stands))
    .filter(Boolean));
  // Light-tube holes (issue #196) and push-button holes (issue #197) pierce
  // the lid plane; they are lid-only, like the generator's lightTubeCutout
  // and buttonCutout.
  const lidBrushes = sideBrushes
    .concat((state.cutoutsLid || [])
      .map(item => buildCutoutBrush(item, "lid", p, shell, materials, evaluator, stands))
      .filter(Boolean))
    .concat((state.lightTubes || [])
      .map(item => buildLightTubeBrush(item, p, shell, materials))
      .filter(Boolean))
    .concat((state.pushButtons || [])
      .map(item => buildPushButtonBrush(item, p, shell, materials))
      .filter(Boolean));

  if (options.showBase !== false) {
    const baseGroup = buildBase(p, shell, materials, baseBrushes, evaluator);
    for (const face of ["front", "back", "left", "right", "base"]) {
      for (const item of state["cutouts" + face.charAt(0).toUpperCase() + face.slice(1)] || []) {
        if (item[8] === false) continue; // disabled cutout: hide in preview
        addCutoutToFace(baseGroup, face, item, p, shell, materials, stands);
      }
    }
    addPcbStands(baseGroup, p, shell, stands, evaluator);
    addConnectors(baseGroup, p, shell, state.connectors, stands);
    addBoxMounts(baseGroup, p, shell, state.boxMounts, "base");
    addSnapJoins(baseGroup, p, shell, state.snapJoins);
    addImagesPlane(baseGroup, p, shell, (state.imagesPlane || []).filter(i => i[4] !== "lid"));
    addRidgeExtensions(baseGroup, p, shell, [
      ["left", state.ridgeExtLeft],
      ["right", state.ridgeExtRight],
      ["front", state.ridgeExtFront],
      ["back", state.ridgeExtBack],
    ]);
    addLabels(baseGroup, p, shell, (state.labelsPlane || []).filter(l => l[4] !== "lid"));
    group.add(baseGroup);
  }

  if (options.showLid !== false) {
    const lidGroup = buildLid(p, shell, materials, lidBrushes, evaluator);
    for (const item of state.cutoutsLid || []) {
      if (item[8] === false) continue; // disabled cutout: hide in preview
      addCutoutToFace(lidGroup, "lid", item, p, shell, materials, stands);
    }
    addPcbPushdowns(lidGroup, p, shell, stands, evaluator);
    addLightTubes(lidGroup, p, shell, state.lightTubes);
    addPushButtons(lidGroup, p, shell, state.pushButtons, evaluator);
    addDisplayMounts(lidGroup, p, shell, state.displayMounts);
    addBoxMounts(lidGroup, p, shell, state.boxMounts, "lid");
    addImagesPlane(lidGroup, p, shell, (state.imagesPlane || []).filter(i => i[4] === "lid"));
    addLabels(lidGroup, p, shell, (state.labelsPlane || []).filter(l => l[4] === "lid"));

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
    // The PCB rests on the stands (issue #198): getPCB resolves the height
    // from the pcbStands, so the board sits on the base stands and under
    // the lid pushdowns.
    const pcb = getPCB(p, shell, stands);
    pcbMesh.position.set(pcb.x + p.pcbLength / 2, pcb.y + p.pcbWidth / 2, pcb.z - p.pcbThickness / 2);
    group.add(pcbMesh);
    // Section caps (issue #214): the clipping planes cut the board open and
    // would leave the cross section hollow, so the board reads as having no
    // thickness. Two quads in a distinct copper colour cap the cut faces;
    // main.js moves them with the section sliders via updatePcbSectionCaps().
    const capMat = new THREE.MeshStandardMaterial({
      color: PCB_SECTION_COLOR,
      wireframe: options.wireframe || false,
      side: THREE.DoubleSide,
    });
    const capX = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), capMat);
    capX.rotation.y = Math.PI / 2;  // normal +X: width spans Y, height spans Z
    const capY = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), capMat);
    capY.rotation.x = -Math.PI / 2; // normal +Y: width spans X, height spans Z
    capX.visible = false;
    capY.visible = false;
    group.add(capX, capY);
    group.userData.pcbSection = {
      capX, capY,
      bounds: {
        x0: pcb.x, x1: pcb.x + p.pcbLength,
        y0: pcb.y, y1: pcb.y + p.pcbWidth,
        z0: pcb.z - p.pcbThickness, z1: pcb.z,
      },
    };
    // Switch body references sit on the PCB (issue #197), like the
    // generator's showSwitches/drawSwitchOnPCB preview.
    addSwitchBodies(group, p, shell, state.pushButtons, stands);
  }

  // Axis rulers at the origin corner, independent of the part checkboxes.
  group.add(buildAxisRulers(shell));

  return group;
}