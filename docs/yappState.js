// fileVersion: [4] - 12-12-2026 - 23:08
// Central state for the YAPP_Box interactive manual.
// Mirrors the parameter names and defaults of YAPP_Template_v3.scad.

export const yappConstants = {
  yappRectangle:      -30000,
  yappCircle:         -30001,
  yappPolygon:        -30002,
  yappRoundedRect:    -30003,
  yappCircleWithFlats:-30004,
  yappCircleWithKey:  -30005,
  yappLeft:           -30300,
  yappRight:          -30301,
  yappFront:          -30302,
  yappBack:           -30303,
  yappLid:            -30304,
  yappBase:           -30305,
  yappCenter:         -30400,
  yappNoFillet:       -30600,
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
};

export const shapeNames = [
  "yappRectangle", "yappCircle", "yappRoundedRect",
  "yappCircleWithFlats", "yappCircleWithKey",
];

export const faceNames = ["yappLeft", "yappRight", "yappFront", "yappBack"];

// Default box parameters, matching YAPP_Template_v3.scad defaults.
export const defaultBoxParams = {
  pcbLength: 150,
  pcbWidth: 100,
  pcbThickness: 1.6,
  standoffHeight: 1.0,
  standoffDiameter: 7,
  standoffPinDiameter: 2.4,
  standoffHoleSlack: 0.4,
  paddingFront: 2,
  paddingBack: 2,
  paddingRight: 2,
  paddingLeft: 2,
  wallThickness: 2.0,
  basePlaneThickness: 1.5,
  lidPlaneThickness: 1.5,
  baseWallHeight: 25,
  lidWallHeight: 23,
  ridgeHeight: 5.0,
  ridgeSlack: 0.3,
  ridgeGap: 0.5,
  roundRadius: 3.0,
  showSideBySide: true,
  onLidGap: 0,
  outerColor: "#c8cdd4",
  innerColor: "#4f81c7",
};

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

// PCB anchor helpers, same as generator.
export function getPCB(p, shell) {
  return {
    x: p.wallThickness + p.paddingBack,
    y: p.wallThickness + p.paddingLeft,
    z: p.standoffHeight + p.pcbThickness + p.basePlaneThickness,
  };
}

// Reactive state object with a simple subscriber mechanism.
//
// Feature array element layouts (simplified versions of the documented
// YAPP_Template_v3.scad formats; named parameters are stored as plain
// extra fields because the manual is JS-only):
//   boxMounts:    [pos, screwDiameter, openingAddition, height, face]
//   lightTubes:   [posx, posy, tubeLength, tubeWidth, tubeWall, gapAbovePcb, type]
//   pushButtons:  [posx, posy, capLength, capWidth, capRadius, capAboveLid,
//                  switchHeight, switchTravel, poleDiameter, shape]
//   connectors:   [posx, posy, standHeight, screwDiameter, screwHeadDiameter,
//                  insertDiameter, outsideDiameter, corner]
//   pcbStands:    [posx, posy, height, gap, diameter, pinDiameter, holeSlack,
//                  corner]
//   corner: "none" (prime origin / yappBackLeft) | "allCorners" |
//           "frontLeft" | "frontRight" | "backLeft" | "backRight"
//           (issue #162, mirrors the generator's n(c) option set)
//   labelsPlane:  [posx, posyOrZ, rotation, depth, plane, font, size, text]
//   ridgeExt*:    [pos, width, height]
export const state = {
  box: { ...defaultBoxParams },
  cutoutsFront: [],
  cutoutsBack: [],
  cutoutsLeft: [],
  cutoutsRight: [],
  cutoutsBase: [],
  cutoutsLid: [],
  boxMounts: [],
  lightTubes: [],
  pushButtons: [],
  connectors: [],
  pcbStands: [],
  labelsPlane: [],
  ridgeExtLeft: [],
  ridgeExtRight: [],
  ridgeExtFront: [],
  ridgeExtBack: [],
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify() {
  for (const fn of listeners) fn();
}

export function updateBoxParam(name, value) {
  state.box[name] = value;
  notify();
}