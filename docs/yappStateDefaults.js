// fileVersion: [2] - 15-12-2026 - 00:03
// Default state for the YAPP_Box interactive manual, kept in its own module
// so "Reset to defaults" can rebuild a fresh copy (issue #173).
// Mirrors the parameter names and defaults of YAPP_Template_v3.scad.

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
  boxType: 0, // YAPP_Template_v3.scad default: all edges rounded (issue #181)
  showSideBySide: true,
  onLidGap: 0,
  outerColor: "#c8cdd4",
  innerColor: "#4f81c7",
  // Preview-only text label colour (issue #199). Dark by default so the
  // labels contrast with both default box colours (light gray / blue).
  labelColor: "#222222",
};

// A fresh copy of the complete default state: box parameters plus every
// feature array, so resetting the whole manual is a single deep rebuild.
export function defaultState() {
  return {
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
    imagesPlane: [],
    displayMounts: [],
    snapJoins: [],
    ridgeExtLeft: [],
    ridgeExtRight: [],
    ridgeExtFront: [],
    ridgeExtBack: [],
  };
}