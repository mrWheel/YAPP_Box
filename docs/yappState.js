// fileVersion: [18] - 14-12-2026 - 23:30
// Central state for the YAPP_Box interactive manual.
// Mirrors the parameter names and defaults of YAPP_Template_v3.scad.

export const yappConstants = {
  yappRectangle:      -30000,
  yappCircle:         -30001,
  yappPolygon:        -30002,
  yappRoundedRect:    -30003,
  yappCircleWithFlats:-30004,
  yappCircleWithKey:  -30005,
  yappRing:           -30006,
  yappSphere:         -30007,
  yappLeft:           -30300,
  yappRight:          -30301,
  yappFront:          -30302,
  yappBack:           -30303,
  yappLid:            -30304,
  yappBase:           -30305,
  yappCenter:         -30400,
  yappNoFillet:       -30600,
  yappSelfThreading:  -30602,
  yappCoordPCB:       -30700,
  yappCoordBox:       -30701,
  yappCoordBoxInside: -30702,
  yappGlobalOrigin:   -30711,
  yappAltOrigin:      -30710,
  yappThroughLid:     -30500,
  yappPin:            -30201,
  yappHole:           -30200,
  yappTopPin:         -30202,
  yappBoth:           -30100,
  yappLidOnly:        -30101,
  yappBaseOnly:       -30102,
  yappAllCorners:     -30403,
  yappFrontLeft:      -30404,
  yappFrontRight:     -30405,
  yappBackLeft:       -30406,
  yappBackRight:      -30407,
  yappFromInside:     -30410,
  yappSymmetric:      -30402,
  yappPatternSquareGrid: -30800,
  yappPatternHexGrid:    -30801,
  yappMaskDef:        -30900,
  yappPCBName:        -30902,
};

export const shapeNames = [
  "yappRectangle", "yappCircle", "yappRoundedRect",
  "yappCircleWithFlats", "yappCircleWithKey",
  "yappPolygon", "yappRing", "yappSphere",
];

export const faceNames = ["yappLeft", "yappRight", "yappFront", "yappBack"];

// BoxMounts element helpers (issue #195). They mirror the generator's
// tolerance: named arguments are scanned over the whole element (isTrue,
// YAPPgenerator_v3.scad:5664) and a sentinel value in a positional slot
// counts as the default (getParamWithDefault, :5721), so a generator array
// such as [13, 3, 3, 3, yappFront] parses the same way here.
const faceSentinels = new Map(faceNames.map(name => [yappConstants[name], name.slice(4).toLowerCase()]));
// Lower-case lookup so "front", "Front" and "yappFront" all resolve.
const faceShortNames = new Map();
for (const name of faceNames) {
  const short = name.slice(4).toLowerCase();
  faceShortNames.set(name.toLowerCase(), short);
  faceShortNames.set(short, short);
}

// Selected faces of a boxMount element, in order of appearance. Accepts the
// manual's short names ("front"), full yapp* names and the yapp* sentinels.
export function boxMountFaces(m) {
  const found = [];
  const flat = [];
  for (const value of m || []) {
    // The faces field is stored as an array (n(a) allows several faces);
    // generator arrays keep the sentinels as bare elements.
    if (Array.isArray(value)) flat.push(...value);
    else flat.push(value);
  }
  for (const value of flat) {
    let short = null;
    if (typeof value === "string") {
      const key = value.toLowerCase();
      if (faceShortNames.has(key)) short = faceShortNames.get(key);
    } else if (typeof value === "number" && faceSentinels.has(value)) {
      short = faceSentinels.get(value);
    }
    if (short && !found.includes(short)) found.push(short);
  }
  return found;
}

// Fillet radius of a boxMount element: only a plain number counts, a sentinel
// (or the manual's face strings) in the slot means the generator default 0.
export function boxMountFilletRadius(m) {
  const value = m[4];
  return typeof value === "number" && value > -30000 ? value : 0;
}

// Edge styling per boxType, mirroring the generator's boxStyles mapping
// (YAPPgenerator_v3.scad:334-344): [shellEdgeTopBottom, shellEdgeVert].
// Index = boxType; 0 = the YAPP_Template_v3.scad default (all rounded).
export const boxStyles = [
  ["rounded", "rounded"],     // 0
  ["square", "square"],       // 1
  ["chamfered", "chamfered"], // 2
  ["square", "rounded"],      // 3
  ["square", "chamfered"],    // 4
  ["chamfered", "rounded"],   // 5 (generator default)
];

// Default box parameters live in yappStateDefaults.js so "Reset to defaults"
// can rebuild a fresh copy; re-exported here for existing importers.
export { defaultBoxParams } from "./yappStateDefaults.js?v=26";
import { defaultBoxParams, defaultState } from "./yappStateDefaults.js?v=26";

// Derived shell dimensions, same formulas as YAPPgenerator_v3.scad.
export function computeShell(p) {
  const shellInsideLength = p.pcbLength + p.paddingFront + p.paddingBack;
  const shellInsideWidth  = p.pcbWidth  + p.paddingLeft  + p.paddingRight;
  const shellInsideHeight = p.baseWallHeight + p.lidWallHeight;
  return {
    shellInsideLength,
    shellInsideWidth,
    shellInsideHeight,
    shellLength: shellInsideLength + 2 * p.wallThickness,
    shellWidth:  shellInsideWidth  + 2 * p.wallThickness,
    shellHeight: p.basePlaneThickness + shellInsideHeight + p.lidPlaneThickness,
    seamZ: p.basePlaneThickness + p.baseWallHeight,
  };
}

// A negative standoffHeight measures from the inside of the lid down to the
// top of the PCB (generator standoffHeight(), YAPPgenerator_v3.scad:5712-5715,
// issue #183).
export function resolveStandoffHeight(p, shell) {
  return p.standoffHeight < 0
    ? shell.shellInsideHeight - p.pcbThickness + p.standoffHeight
    : p.standoffHeight;
}

// pcbStands parameter resolution (issue #198). The generator reads the same
// parameters in pcbHolders/pcbPushdowns/pcbStandoff
// (YAPPgenerator_v3.scad:2020-2162, 3623-3868): p(2) is the height to the
// bottom of the PCB (negative = from the inside of the lid to the top of the
// PCB, the same resolution as standoffHeight(), issue #183), p(3) is the PCB
// gap with -1 as the generator default sentinel, and p(8) the pin length
// with 0 as "use the default formula". The manual stores 0 as "use the
// standoff default" for diameters and slack, as documented in the layout
// comment below.
export function pcbStandHeight(item, p, shell) {
  const raw = item[2];
  if (typeof raw === "number" && raw < 0) {
    return shell.shellInsideHeight - p.pcbThickness + raw;
  }
  if (typeof raw === "number" && raw > 0) return raw;
  return resolveStandoffHeight(p, shell);
}

// PCB gap (p3): -1 or missing selects the generator default (pcbThickness
// for yappCoordPCB, 0 for the box coordinate systems).
export function pcbStandGap(item, p) {
  const coord = pcbStandCoord(item);
  const gap = item[3];
  if (typeof gap === "number" && gap !== -1) return gap;
  return coord === "yappCoordPCB" ? p.pcbThickness : 0;
}

// Named-argument readers with legacy tolerance (issue #198): old saves keep
// the corner at index 7, new items store it at index 11.
export function pcbStandCorner(item) {
  if (typeof item[11] === "string") return item[11];
  if (typeof item[7] === "string") return item[7];
  return "none";
}

export function pcbStandPart(item) {
  return item[9] === "lidOnly" || item[9] === "baseOnly" ? item[9] : "both";
}

export function pcbStandType(item) {
  return item[10] === "hole" || item[10] === "topPin" ? item[10] : "pin";
}

export function pcbStandCoord(item) {
  return typeof item[12] === "string" ? item[12] : "yappCoordPCB";
}

// Fillet radius (p7): only a plain number counts, a legacy corner string in
// the slot means the generator default 0 (auto), same tolerance as
// boxMountFilletRadius.
export function pcbStandFillet(item) {
  return typeof item[7] === "number" ? item[7] : 0;
}

// Migrate a legacy pcbStands element (issue #198): old saves carry the corner
// as a string at index 7 and a placeholder gap of 0. Move the corner to its
// named-argument slot, restore the generator default sentinel (-1) for the
// gap and pad the element with defaults for the parameters added by #198.
export function migratePcbStand(item) {
  if (Array.isArray(item) && item.length <= 8 &&
      (typeof item[7] === "string" || item.length === 7)) {
    const corner = typeof item[7] === "string" ? item[7] : "none";
    item[7] = 0;          // filletRadius (p7), 0 = auto
    item[8] = 0;          // pinLength (p8), 0 = default formula
    item[9] = "both";     // part (n(a))
    item[10] = "pin";     // type (n(b))
    item[11] = corner;    // corner (n(c))
    item[12] = "yappCoordPCB"; // coordSystem (n(d))
    item[13] = false;     // noFillet (n(e))
    item[14] = "Main";    // pcbName (n(f))
    item[15] = false;     // selfThreading (n(g))
    if (item[3] === 0) item[3] = -1; // placeholder -> generator default
  }
  return item;
}

// Height of the PCB bottom above the inside of the base: the box standoff
// height, raised by any pcbStand that supports the PCB from below (issue
// #198). Lid-only pushdowns press from above and do not lift the PCB.
export function pcbBottomHeight(p, shell, stands) {
  let h = resolveStandoffHeight(p, shell);
  for (const item of stands || []) {
    if (pcbStandPart(item) === "lidOnly") continue;
    h = Math.max(h, pcbStandHeight(item, p, shell));
  }
  return h;
}

// PCB anchor helpers, same as generator. The optional stands argument
// (issue #198) lets pcbStands raise the PCB: the bottom of the PCB follows
// the highest stand that supports it from below, as in the preview.
export function getPCB(p, shell, stands = []) {
  return {
    x: p.wallThickness + p.paddingBack,
    y: p.wallThickness + p.paddingLeft,
    z: pcbBottomHeight(p, shell, stands) + p.pcbThickness + p.basePlaneThickness,
  };
}

// Reactive state object with a simple subscriber mechanism.
//
// Feature array element layouts follow the generator's positional parameter
// order (p(0)..p(n) as documented in YAPPgenerator_v3.scad); manual-only
// named arguments are appended after the last positional parameter as plain
// extra fields because the manual is JS-only. The generator's optional
// positional parameters are included so the indices never drift (issue #165);
// a value of 0 means "use the generator's default" for the parameters noted:
//   boxMounts:    [pos, screwDiameter, openingAddition, height, filletRadius,
//                  faces, noFillet, mountPart, center, altOrigin]
//                  (pos = scalar or [pos, offsetX] (issue #195); faces =
//                  array of face names, n(a); noFillet = n(b) yappNoFillet;
//                  mountPart = n(c) "base" | "lid"; center = n(d) yappCenter;
//                  altOrigin = n(e) yappAltOrigin; filletRadius 0 = auto)
//   lightTubes:   [posx, posy, tubeLength, tubeWidth, tubeWall, gapAbovePcb,
//                  type, lensThickness, heightToTopOfPcb, filletRadius,
//                  coordSystem, altOrigin, noFillet, pcbName]
//                  (lensThickness 0 = open hole, heightToTopOfPcb 0 =
//                  standoffHeight + pcbThickness, filletRadius 0 = auto,
//                  coordSystem = n(a) "yappCoordPCB" | "yappCoordBox" |
//                  "yappCoordBoxInside"; altOrigin = n(b) yappAltOrigin
//                  (Top/Back/Right faces only); noFillet = n(c)
//                  yappNoFillet; pcbName = n(d), "Main" in the single-PCB
//                  manual; issue #196)
//   pushButtons:  [posx, posy, capLength, capWidth, capRadius, capAboveLid,
//                  switchHeight, switchTravel, poleDiameter, heightToTopOfPcb,
//                  shape, angle, filletRadius, buttonWall, buttonPlateThickness,
//                  buttonSlack, snapSlack, coordSystem, altOrigin, noFillet,
//                  pcbName, polygonDef]
//                  (heightToTopOfPcb 0 = standoffHeight + pcbThickness;
//                  shape = "rectangle" | "circle" | "polygon" | "roundedRect" |
//                  "circleWithFlats" | "circleWithKey" (issue #197);
//                  filletRadius 0 = auto; buttonWall / buttonPlateThickness /
//                  buttonSlack 0 = generator default 2.0 / 2.5 / 0.25;
//                  snapSlack 0 = 0.05; coordSystem = n(a) "yappCoordPCB" |
//                  "yappCoordBox" | "yappCoordBoxInside"; altOrigin = n(b)
//                  yappAltOrigin (Top/Back/Right faces only); noFillet = n(c)
//                  yappNoFillet; pcbName = n(d), "Main" in the single-PCB
//                  manual; polygonDef = yappPolygon points text field)
//   connectors:   [posx, posy, standHeight, screwDiameter, screwHeadDiameter,
//                  insertDiameter, outsideDiameter, insertDepth, pcbGap,
//                  filletRadius, corner, throughLid] (insertDepth 0 = full
//                  connector height, pcbGap 0 = pcbThickness, filletRadius 0
//                  = auto, corner = n(a), throughLid = n(f) yappThroughLid:
//                  screw hole in lid, socket in base)
//   pcbStands:    [posx, posy, height, gap, diameter, pinDiameter, holeSlack,
//                  filletRadius, pinLength, part, type, corner, coordSystem,
//                  noFillet, pcbName, selfThreading]
//                  (height = p2, height to the bottom of the PCB, 0 =
//                  standoffHeight and negative = from the inside of the lid
//                  to the top of the PCB; gap = p3, -1 = generator default
//                  (pcbThickness for yappCoordPCB, 0 otherwise);
//                  diameter/pinDiameter/holeSlack 0 = standoffXxx default;
//                  filletRadius 0 = auto; pinLength 0 = generator default
//                  formula; part = n(a) "both" | "lidOnly" | "baseOnly";
//                  type = n(b) "pin" | "hole" | "topPin"; corner = n(c)
//                  "none" (prime origin / yappBackLeft) | "allCorners" |
//                  "frontLeft" | "frontRight" | "backLeft" | "backRight"
//                  (issue #162, mirrors the generator's n(c) option set);
//                  coordSystem = n(d) "yappCoordPCB" | "yappCoordBox" |
//                  "yappCoordBoxInside"; noFillet = n(e) yappNoFillet;
//                  pcbName = n(f), "Main" in the single-PCB manual;
//                  selfThreading = n(g) yappSelfThreading; issue #198.
//                  Legacy elements (corner at index 7, gap placeholder 0)
//                  are migrated on load.)
//   labelsPlane:  [posx, posyOrZ, rotation, depth, plane, font, size, text]
//   ridgeExt*:    [pos, width, height]
//   cutouts*:     [posX, posY, width, length, radius, shape, depth, angle,
//                  enabled, polygonDef, fromInside, coordSystem,
//                  altOrigin, center, maskName, hOffset, vOffset,
//                  maskRotation, pcbName]
//                  (fromInside = n(h) yappFromInside; coordSystem = n(d)
//                  "yappCoordPCB" | "yappCoordBox" | "yappCoordBoxInside";
//                  altOrigin = n(f) yappAltOrigin mirroring; center = n(e)
//                  yappCenter; maskName = n(b) one of the predefined mask
//                  names or "" for none; hOffset/vOffset/maskRotation = n(c)
//                  mask grid shift/rotation in degrees; pcbName = n(g),
//                  "Main" in the single-PCB manual)
export const state = defaultState();

// --- Cookie persistence (issue #173) ---
// The complete state is serialized into a cookie after every change, so a
// page reload restores all entered parameters and array data.

const STORAGE_COOKIE = "yappManualState";
const STORAGE_MAX_AGE_DAYS = 365;

function serializeState() {
  return JSON.stringify({ v: 1, box: state.box, arrays: {
    cutoutsFront: state.cutoutsFront, cutoutsBack: state.cutoutsBack,
    cutoutsLeft: state.cutoutsLeft, cutoutsRight: state.cutoutsRight,
    cutoutsBase: state.cutoutsBase, cutoutsLid: state.cutoutsLid,
    boxMounts: state.boxMounts, lightTubes: state.lightTubes,
    pushButtons: state.pushButtons, connectors: state.connectors,
    pcbStands: state.pcbStands, labelsPlane: state.labelsPlane,
    ridgeExtLeft: state.ridgeExtLeft, ridgeExtRight: state.ridgeExtRight,
    ridgeExtFront: state.ridgeExtFront, ridgeExtBack: state.ridgeExtBack,
    snapJoins: state.snapJoins, imagesPlane: state.imagesPlane,
    displayMounts: state.displayMounts,
  } });
}

function saveStateToCookie() {
  const maxAge = STORAGE_MAX_AGE_DAYS * 24 * 60 * 60;
  document.cookie = `${STORAGE_COOKIE}=${encodeURIComponent(serializeState())}; path=/; max-age=${maxAge}; SameSite=Lax`;
}

export function clearStateCookie() {
  document.cookie = `${STORAGE_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
}

// Restore a previously saved state (issue #173). Returns true when saved
// data was found and applied. Shape/face/corner values are stored as-is;
// unknown array keys are ignored so newer saves stay load-compatible.
export function loadStateFromCookie() {
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${STORAGE_COOKIE}=([^;]*)`));
  if (!match) return false;
  let data;
  try {
    data = JSON.parse(decodeURIComponent(match[1]));
  } catch (e) {
    return false;
  }
  if (!data || !data.box || !data.arrays) return false;
  Object.assign(state.box, data.box);
  for (const [key, value] of Object.entries(data.arrays)) {
    if (key in state && Array.isArray(value)) {
      // pcbStands elements saved before issue #198 use the old layout.
      state[key] = key === "pcbStands" ? value.map(migratePcbStand) : value;
    }
  }
  return true;
}

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify() {
  saveStateToCookie();
  for (const fn of listeners) fn();
}

export function updateBoxParam(name, value) {
  state.box[name] = value;
  notify();
}

// Global reset: restore the full default state (issue #173). The saved
// cookie is replaced with a fresh default save so a reload after a reset
// shows the defaults consistently. Callers must re-render the forms.
export function resetToDefaults() {
  const fresh = defaultState();
  for (const key of Object.keys(state)) {
    state[key] = fresh[key];
  }
  clearStateCookie();
  notify();
}