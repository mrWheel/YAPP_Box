// fileVersion: [13] - 14-12-2026 - 23:30
// OpenSCAD code export for the interactive manual (issue #168).
// Serializes the manual's state into the exact syntax YAPP_Template_v3.scad
// expects, so users can copy the code and paste it into their own program.

import { state, yappConstants, boxMountFaces, boxMountFilletRadius, migratePcbStand,
  pcbStandCorner, pcbStandPart, pcbStandType, pcbStandCoord, pcbStandFillet } from "./yappState.js?v=26";

const C = yappConstants;

// Reverse lookup: internal sentinel value -> yapp* constant name.
const constantNames = new Map(Object.entries(C).map(([name, value]) => [value, name]));

// Format a number without trailing float noise (issue #168): integers stay
// integers, other values are rounded to 4 decimals and trimmed.
function formatNumber(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "0";
  if (Number.isInteger(num)) return String(num);
  const rounded = Math.round(num * 10000) / 10000;
  return String(rounded);
}

// Render one value: yapp* constants by name, strings quoted, numbers bare.
function formatValue(value) {
  if (typeof value === "number") {
    return constantNames.has(value) ? constantNames.get(value) : formatNumber(value);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return `"${value}"`;
  return formatNumber(value);
}

// Render one array element as an OpenSCAD row. Manual-only extra fields
// (beyond the generator's positional parameters) are dropped by the caller
// via the `length` argument; trailing default/zero values are trimmed so the
// pasted code stays minimal (issue #168).
function formatElement(item, length) {
  const values = [];
  for (let i = 0; i < length; i++) {
    values.push(formatValue(item[i]));
  }
  // Trim trailing zeros/defaults: they mean "use the generator default".
  while (values.length > 1 && values[values.length - 1] === "0") values.pop();
  return "  [" + values.join(", ") + "]";
}

// Export one feature array as an OpenSCAD assignment. `length` is the number
// of generator positional parameters to emit; fields beyond it are
// manual-only (e.g. the cutout Enable checkbox, polygonDef text) and are
// never exported (issue #168).
export function exportArray(name, items, length) {
  if (!items || items.length === 0) return `${name} = [];`;
  const lines = items.map(item => formatElement(item, length));
  return `${name} =\n[\n${lines.join(",\n")}\n];`;
}

// Parse a polygonDef text field into a list of [x, y] pairs (same acceptance
// rules as the manual's geometry side): JSON array of pairs, or a bare comma
// separated point list wrapped automatically. Returns null when invalid.
function parsePolygonPoints(text) {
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

// Export one cutout item: positional p(0)-p(7) plus the named arguments
// n(a)-n(h) in the forms the generator scans for (bare sentinels, [sentinel,
// value] pairs, and the nested [yappMaskDef, def] offsets form). Trailing
// positional zeros are trimmed; named arguments are never trimmed.
function formatCutoutItem(item) {
  const values = [];
  for (let i = 0; i < 8; i++) values.push(formatValue(item[i]));
  while (values.length > 1 && values[values.length - 1] === "0") values.pop();
  // n(h) / n(d) / n(f) / n(e): bare sentinel tokens.
  if (item[10] === yappConstants.yappFromInside) values.push("yappFromInside");
  if (item[11] === "yappCoordBox") values.push("yappCoordBox");
  if (item[11] === "yappCoordBoxInside") values.push("yappCoordBoxInside");
  if (item[12] === yappConstants.yappAltOrigin) values.push("yappAltOrigin");
  if (item[13] === yappConstants.yappCenter) values.push("yappCenter");
  // n(a): polygon definition, required when shape = yappPolygon.
  if (item[5] === yappConstants.yappPolygon) {
    const pts = parsePolygonPoints(item[9]);
    if (pts) values.push(`[yappPolygonDef, ${JSON.stringify(pts)}]`);
  }
  // n(b)/n(c): mask definition, with offsets/rotation when non-zero. The
  // generator's getVector/getVectorInVector read the mask variable itself
  // (maskHoneycomb = [yappMaskDef, innerList]), so it goes in as a bare
  // element (n(b)) or as the first sub-element of the offsets list (n(c)).
  if (item[14]) {
    const h = item[15] || 0;
    const v = item[16] || 0;
    const r = item[17] || 0;
    if (h === 0 && v === 0 && r === 0) {
      values.push(item[14]);
    } else {
      values.push(`[${item[14]}, ${formatNumber(h)}, ${formatNumber(v)}, ${formatNumber(r)}]`);
    }
  }
  // n(g): PCB name, only when it differs from the default "Main".
  if (item[18] && item[18] !== "Main") values.push(`[yappPCBName, ${formatValue(item[18])}]`);
  return "  [" + values.join(", ") + "]";
}

// Corner tokens for the pcbStands n(c) argument (issue #198). "none" and
// "backLeft" place the stand at the prime origin, which the generator treats
// as the default, so neither is exported.
const pcbStandCornerTokens = {
  allCorners: "yappAllCorners",
  frontLeft: "yappFrontLeft",
  frontRight: "yappFrontRight",
  backRight: "yappBackRight",
};

// Export one pcbStands item: positional p(0)-p(8) plus the named arguments
// n(a)-n(g) in the forms the generator scans for (bare sentinel tokens and
// the [yappPCBName, name] pair). Trailing positional zeros are trimmed;
// named arguments are never trimmed (issue #198). Legacy elements are
// migrated first, so the export is always in the current layout.
function formatPcbStandItem(item) {
  migratePcbStand(item);
  const values = [];
  for (let i = 0; i < 7; i++) values.push(formatValue(item[i]));
  values.push(formatValue(pcbStandFillet(item)));
  values.push(formatValue(item[8] || 0));
  while (values.length > 1 && values[values.length - 1] === "0") values.pop();
  const part = pcbStandPart(item);
  if (part !== "both") values.push(part === "lidOnly" ? "yappLidOnly" : "yappBaseOnly");
  const type = pcbStandType(item);
  if (type !== "pin") values.push(type === "hole" ? "yappHole" : "yappTopPin");
  const corner = pcbStandCorner(item);
  if (pcbStandCornerTokens[corner]) values.push(pcbStandCornerTokens[corner]);
  const coord = pcbStandCoord(item);
  if (coord === "yappCoordBox") values.push("yappCoordBox");
  if (coord === "yappCoordBoxInside") values.push("yappCoordBoxInside");
  if (item[13] === true) values.push("yappNoFillet");
  if (item[14] && item[14] !== "Main") values.push(`[yappPCBName, ${formatValue(item[14])}]`);
  if (item[15] === true) values.push("yappSelfThreading");
  return "  [" + values.join(", ") + "]";
}

export function exportPcbStands(items) {
  if (!items || items.length === 0) return "pcbStands = [];";
  const lines = items.map(formatPcbStandItem);
  return `pcbStands =\n[\n${lines.join(",\n")}\n];`;
}

// Face tokens for the boxMounts n(a) argument (issue #195).
const boxMountFaceTokens = {
  left: "yappLeft",
  right: "yappRight",
  front: "yappFront",
  back: "yappBack",
};

// Export one boxMount item: positional p(0)-p(4) plus the named arguments
// n(a)-n(e) in the forms the generator scans for (bare sentinel tokens).
// p(0) keeps its [pos, offset] vector form when an offset is set; trailing
// positional zeros are trimmed, named arguments are never trimmed. The faces
// and the fillet radius are read with the generator's tolerance (boxMountFaces
// / boxMountFilletRadius), so a face sentinel in the filletRadius slot is
// exported as a named argument instead of a positional one.
function formatBoxMountItem(item) {
  const values = [];
  if (Array.isArray(item[0])) {
    values.push(`[${formatValue(item[0][0])}, ${formatValue(item[0][1] || 0)}]`);
  } else {
    values.push(formatValue(item[0]));
  }
  for (let i = 1; i < 4; i++) values.push(formatValue(item[i]));
  values.push(formatValue(boxMountFilletRadius(item)));
  while (values.length > 1 && values[values.length - 1] === "0") values.pop();
  for (const face of boxMountFaces(item)) values.push(boxMountFaceTokens[face] || face);
  if (item[6] === true) values.push("yappNoFillet");
  if (item[7] === "lid") values.push("yappLid");
  if (item[8] === true) values.push("yappCenter");
  if (item[9] === true) values.push("yappAltOrigin");
  return "  [" + values.join(", ") + "]";
}

export function exportBoxMounts(items) {
  if (!items || items.length === 0) return "boxMounts = [];";
  const lines = items.map(formatBoxMountItem);
  return `boxMounts =\n[\n${lines.join(",\n")}\n];`;
}

// Light-tube type token (issue #196): the manual stores "circle"/
// "rectangle", generator arrays may carry the yappCircle/yappRectangle
// sentinels; the export always uses the generator's sentinel names.
function lightTubeTypeToken(item) {
  const v = item[6];
  if (v === "circle" || v === "yappCircle" || v === yappConstants.yappCircle) return "yappCircle";
  if (v === "rectangle" || v === "yappRectangle" || v === yappConstants.yappRectangle) return "yappRectangle";
  return formatValue(v);
}

// Export one lightTubes item: positional p(0)-p(9) plus the named arguments
// n(a)-n(d) in the forms the generator scans for (bare sentinel tokens and
// the [yappPCBName, name] pair). Trailing positional zeros are trimmed;
// named arguments are never trimmed (issue #196).
function formatLightTubeItem(item) {
  const values = [];
  for (let i = 0; i < 6; i++) values.push(formatValue(item[i]));
  values.push(lightTubeTypeToken(item));
  for (let i = 7; i < 10; i++) values.push(formatValue(item[i]));
  while (values.length > 1 && values[values.length - 1] === "0") values.pop();
  const coord = item[10];
  if (coord === "yappCoordBox") values.push("yappCoordBox");
  if (coord === "yappCoordBoxInside") values.push("yappCoordBoxInside");
  if (item[11] === true) values.push("yappAltOrigin");
  if (item[12] === true) values.push("yappNoFillet");
  if (item[13] && item[13] !== "Main") values.push(`[yappPCBName, ${formatValue(item[13])}]`);
  return "  [" + values.join(", ") + "]";
}

export function exportLightTubes(items) {
  if (!items || items.length === 0) return "lightTubes = [];";
  const lines = items.map(formatLightTubeItem);
  return `lightTubes =\n[\n${lines.join(",\n")}\n];`;
}

// Push-button shape token (issue #197): the manual stores the short names
// ("rectangle", "circle", ...), generator arrays carry the yapp* sentinels;
// the export always uses the generator's sentinel names.
const buttonShapeTokens = new Map([
  ["rectangle", "yappRectangle"],
  ["circle", "yappCircle"],
  ["polygon", "yappPolygon"],
  ["roundedRect", "yappRoundedRect"],
  ["circleWithFlats", "yappCircleWithFlats"],
  ["circleWithKey", "yappCircleWithKey"],
]);
function buttonShapeToken(v) {
  if (typeof v === "string") {
    if (buttonShapeTokens.has(v)) return buttonShapeTokens.get(v);
    // Generator-style name ("yappCircle") passes through unchanged.
    if (v.startsWith("yapp")) return v;
  }
  if (typeof v === "number" && constantNames.has(v)) return constantNames.get(v);
  return formatValue(v);
}

// Export one pushButtons item: positional p(0)-p(16) plus the named
// arguments n(a)-n(d) in the forms the generator scans for (bare sentinel
// tokens and the [yappPCBName, name] pair). The polygon definition goes in
// as the [yappPolygonDef, points] named argument when shape = yappPolygon.
// Trailing positional zeros are trimmed; named arguments are never trimmed
// (issue #197).
function formatPushButtonItem(item) {
  const values = [];
  for (let i = 0; i < 10; i++) values.push(formatValue(item[i]));
  values.push(buttonShapeToken(item[10]));
  for (let i = 11; i < 17; i++) values.push(formatValue(item[i]));
  while (values.length > 1 && values[values.length - 1] === "0") values.pop();
  const coord = item[17];
  if (coord === "yappCoordBox") values.push("yappCoordBox");
  if (coord === "yappCoordBoxInside") values.push("yappCoordBoxInside");
  if (item[18] === true) values.push("yappAltOrigin");
  if (item[19] === true) values.push("yappNoFillet");
  if (buttonShapeToken(item[10]) === "yappPolygon") {
    const pts = parsePolygonPoints(item[21]);
    if (pts) values.push(`[yappPolygonDef, ${JSON.stringify(pts)}]`);
  }
  if (item[20] && item[20] !== "Main") values.push(`[yappPCBName, ${formatValue(item[20])}]`);
  return "  [" + values.join(", ") + "]";
}

export function exportPushButtons(items) {
  if (!items || items.length === 0) return "pushButtons = [];";
  const lines = items.map(formatPushButtonItem);
  return `pushButtons =\n[\n${lines.join(",\n")}\n];`;
}

export function exportCutouts(name, items) {
  if (!items || items.length === 0) return `${name} = [];`;
  const lines = items.map(item => formatCutoutItem(item));
  return `${name} =\n[\n${lines.join(",\n")}\n];`;
}

// The panel header shows the array name; the exported code itself keeps the
// assignment form (`name = [...]`) so it pastes directly into a template.

// Export the box-dimensions page as a copyable parameter block. Only the
// parameters that map 1:1 to YAPP_Template_v3.scad variables are emitted,
// skipping the manual-only preview options (showSideBySide, colours, etc.).
const boxExportParams = [
  "pcbLength", "pcbWidth", "pcbThickness",
  "standoffHeight", "standoffDiameter", "standoffPinDiameter", "standoffHoleSlack",
  "paddingFront", "paddingBack", "paddingRight", "paddingLeft",
  "wallThickness", "basePlaneThickness", "lidPlaneThickness",
  "baseWallHeight", "lidWallHeight",
  "ridgeHeight", "ridgeSlack", "ridgeGap", "roundRadius", "boxType",
];

export function exportBoxParams() {
  const lines = boxExportParams
    .filter(key => state.box[key] !== undefined)
    .map(key => `${key} = ${formatValue(state.box[key])};`);
  return lines.join("\n");
}

// Page id -> export function. The Cutouts page exports the array of the
// currently selected face; the RidgeExtensions page exports all four arrays.
export function exportForPage(pageId, cutoutArrayName) {
  switch (pageId) {
    case "page-box":
      return exportBoxParams();
    case "page-cutouts":
      return exportCutouts(cutoutArrayName, state[cutoutArrayName]);
    case "page-boxmounts":
      return exportBoxMounts(state.boxMounts);
    case "page-lighttubes":
      return exportLightTubes(state.lightTubes);
    case "page-pushbuttons":
      return exportPushButtons(state.pushButtons);
    case "page-connectors":
      return exportArray("connectors", state.connectors, 10);
    case "page-pcbstands":
      return exportPcbStands(state.pcbStands);
    case "page-labels":
      return exportArray("labelsPlane", state.labelsPlane, 8);
    case "page-ridgeextensions":
      return [
        exportArray("ridgeExtLeft", state.ridgeExtLeft, 3),
        exportArray("ridgeExtRight", state.ridgeExtRight, 3),
        exportArray("ridgeExtFront", state.ridgeExtFront, 3),
        exportArray("ridgeExtBack", state.ridgeExtBack, 3),
      ].join("\n\n");
    case "page-snapjoins":
      return exportArray("snapJoins", state.snapJoins, 3);
    case "page-images":
      return exportArray("imagesPlane", state.imagesPlane, 6);
    case "page-displaymounts":
      return exportArray("displayMounts", state.displayMounts, 15);
    default:
      return "";
  }
}