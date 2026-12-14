// fileVersion: [7] - 14-12-2026 - 14:14
// OpenSCAD code export for the interactive manual (issue #168).
// Serializes the manual's state into the exact syntax YAPP_Template_v3.scad
// expects, so users can copy the code and paste it into their own program.

import { state, yappConstants } from "./yappState.js?v=18";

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
      return exportArray(cutoutArrayName, state[cutoutArrayName], 8);
    case "page-boxmounts":
      return exportArray("boxMounts", state.boxMounts, 5);
    case "page-lighttubes":
      return exportArray("lightTubes", state.lightTubes, 7);
    case "page-pushbuttons":
      return exportArray("pushButtons", state.pushButtons, 10);
    case "page-connectors":
      return exportArray("connectors", state.connectors, 10);
    case "page-pcbstands":
      return exportArray("pcbStands", state.pcbStands, 7);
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