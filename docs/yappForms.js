// fileVersion: [20] - 15-12-2026 - 00:03
// Form builders for the interactive manual pages.

import { state, updateBoxParam, defaultBoxParams, shapeNames, faceNames, yappConstants, notify, boxMountFaces, migratePcbStand } from "./yappState.js?v=25";

const C = yappConstants;

// Simple numeric input row.
function numberRow(label, value, onChange, step = 0.1, min = undefined) {
  const row = document.createElement("div");
  row.className = "param-row";
  const lab = document.createElement("label");
  lab.textContent = label;
  const input = document.createElement("input");
  input.type = "number";
  input.step = step;
  if (min !== undefined) input.min = min;
  input.value = value;
  input.addEventListener("input", () => onChange(parseFloat(input.value) || 0));
  row.append(lab, input);
  return row;
}

// Free text input row.
function textRow(label, value, onChange) {
  const row = document.createElement("div");
  row.className = "param-row";
  const lab = document.createElement("label");
  lab.textContent = label;
  const input = document.createElement("input");
  input.type = "text";
  input.value = value;
  input.addEventListener("input", () => onChange(input.value));
  row.append(lab, input);
  return row;
}

// Single checkbox row (boolean named arguments, issue #195).
function checkRow(label, checked, onChange) {
  const row = document.createElement("div");
  row.className = "param-row";
  const lab = document.createElement("label");
  lab.style.display = "flex";
  lab.style.gap = "4px";
  lab.style.alignItems = "center";
  const chk = document.createElement("input");
  chk.type = "checkbox";
  chk.checked = checked;
  chk.addEventListener("change", () => onChange(chk.checked));
  lab.append(chk, document.createTextNode(label));
  row.append(lab);
  return row;
}

// Group of checkboxes stored as an array of selected values (multi-select
// named arguments such as the boxMounts faces, issue #195). Legacy saves may
// hold a single string; it is treated as a one-element selection.
function checkGroupRow(label, values, options, onChange) {
  const selected = Array.isArray(values) ? values : (values ? [values] : []);
  const row = document.createElement("div");
  row.className = "param-row";
  const lab = document.createElement("label");
  lab.textContent = label;
  row.append(lab);
  const box = document.createElement("div");
  box.style.display = "flex";
  box.style.gap = "10px";
  box.style.flexWrap = "wrap";
  for (const opt of options) {
    const item = document.createElement("label");
    item.style.display = "flex";
    item.style.gap = "4px";
    item.style.alignItems = "center";
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = selected.includes(opt.value);
    chk.addEventListener("change", () => {
      const next = [...selected];
      if (chk.checked) next.push(opt.value);
      else next.splice(next.indexOf(opt.value), 1);
      selected.length = 0;
      selected.push(...next);
      onChange(next);
    });
    item.append(chk, document.createTextNode(opt.label));
    box.append(item);
  }
  row.append(box);
  return row;
}

// Select row.
function selectRow(label, value, options, onChange) {
  const row = document.createElement("div");
  row.className = "param-row";
  const lab = document.createElement("label");
  lab.textContent = label;
  const sel = document.createElement("select");
  for (const opt of options) {
    const o = document.createElement("option");
    o.value = opt.value;
    o.textContent = opt.label;
    if (opt.value === value) o.selected = true;
    sel.append(o);
  }
  sel.addEventListener("change", () => onChange(sel.value));
  row.append(lab, sel);
  return row;
}

// Box dimensions page.
export function buildBoxPage(container) {
  container.innerHTML = "<h2>1. Box dimensions</h2><p>Define the standard box. All arrays below use this box as their starting point.</p>";

  const fields = [
    ["pcbLength", "PCB length (X)"],
    ["pcbWidth", "PCB width (Y)"],
    ["pcbThickness", "PCB thickness"],
    ["standoffHeight", "Standoff height"],
    ["standoffDiameter", "Standoff diameter"],
    ["standoffPinDiameter", "Standoff pin diameter"],
    ["standoffHoleSlack", "Standoff hole slack"],
    ["paddingFront", "Padding front"],
    ["paddingBack", "Padding back"],
    ["paddingRight", "Padding right"],
    ["paddingLeft", "Padding left"],
    ["wallThickness", "Wall thickness"],
    ["basePlaneThickness", "Base plane thickness"],
    ["lidPlaneThickness", "Lid plane thickness"],
    ["baseWallHeight", "Base wall height"],
    ["lidWallHeight", "Lid wall height"],
    ["ridgeHeight", "Ridge height"],
    ["ridgeSlack", "Ridge slack"],
    ["ridgeGap", "Ridge gap"],
    ["roundRadius", "Corner radius"],
  ];

  const fs = document.createElement("fieldset");
  fs.className = "fieldset";
  const legend = document.createElement("legend");
  legend.textContent = "Box parameters";
  fs.append(legend);

  for (const [key, label] of fields) {
    fs.append(numberRow(label, state.box[key], v => updateBoxParam(key, v)));
  }

  // Box type selects the shell edge styling (issue #181), mirroring the
  // generator's boxStyles[boxType] = [shellEdgeTopBottom, shellEdgeVert].
  const boxTypeLabels = [
    "0: all edges rounded (template default)",
    "1: all edges square",
    "2: all edges chamfered",
    "3: square top/bottom, rounded verticals",
    "4: square top/bottom, chamfered verticals",
    "5: chamfered top/bottom, rounded verticals (generator default)",
  ];
  fs.append(selectRow("Box type", state.box.boxType,
    boxTypeLabels.map((label, i) => ({ value: i, label })),
    v => updateBoxParam("boxType", parseInt(v))));

  container.append(fs);

  // Box-only reset. The global "Reset to defaults" button (all arrays plus
  // box parameters) lives in the tab bar and is handled in main.js (issue
  // #173).
  const reset = document.createElement("button");
  reset.textContent = "Reset box parameters";
  reset.className = "btn-add";
  reset.addEventListener("click", () => {
    state.box = { ...defaultBoxParams };
    buildBoxPage(container);
    // trigger re-render
    notify();
  });
  container.append(reset);
}

// Generic array editor for cutout arrays.
// Each item: [posX, posY, width, length, radius, shape, depth, angle,
//             enabled, polygonDef, fromInside, coordSystem, altOrigin,
//             center, maskName, hOffset, vOffset, maskRotation, pcbName]
// polygonDef is a manual-only text field holding the yappPolygonDef point
// list (generator n(a)); it is only used when shape = yappPolygon. The
// trailing named arguments follow the generator's n(a)-n(h) set (issue #194).
export function buildCutoutEditor(container, arrayName, title) {
  const div = document.createElement("div");
  div.className = "array-editor";
  const h3 = document.createElement("h3");
  h3.textContent = title;
  div.append(h3);

  function renderItem(item, index) {
    const itemDiv = document.createElement("div");
    itemDiv.className = "array-item" + (item[8] === false ? " disabled" : "");

    const header = document.createElement("div");
    header.className = "array-item-header";
    const span = document.createElement("span");
    span.textContent = `Cutout ${index + 1}`;

    // Enable/disable checkbox: disabled cutouts are hidden in the preview.
    const enableLabel = document.createElement("label");
    enableLabel.style.display = "flex";
    enableLabel.style.gap = "4px";
    enableLabel.style.alignItems = "center";
    const enableChk = document.createElement("input");
    enableChk.type = "checkbox";
    enableChk.checked = item[8] !== false;
    enableChk.addEventListener("change", () => {
      item[8] = enableChk.checked;
      itemDiv.classList.toggle("disabled", !enableChk.checked);
      notifyState();
    });
    enableLabel.append(enableChk, document.createTextNode("Enable"));

    const remove = document.createElement("button");
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      state[arrayName].splice(index, 1);
      notify();
      buildCutoutEditor(container, arrayName, title);
    });
    header.append(span, enableLabel, remove);
    itemDiv.append(header);

    itemDiv.append(numberRow("Position X (p0)", item[0], v => { item[0] = v; notifyState(); }));
    itemDiv.append(numberRow("Position Y (p1)", item[1], v => { item[1] = v; notifyState(); }));
    itemDiv.append(numberRow("Width (p2)", item[2], v => { item[2] = v; notifyState(); }));
    itemDiv.append(numberRow("Length (p3)", item[3], v => { item[3] = v; notifyState(); }));
    itemDiv.append(numberRow("Radius (p4)", item[4], v => { item[4] = v; notifyState(); }));
    itemDiv.append(selectRow("Shape (p5)", item[5],
      shapeNames.map(s => ({ value: C[s], label: s })),
      v => { item[5] = parseInt(v); notifyState(); }));
    itemDiv.append(numberRow("Depth (p6)", item[6], v => { item[6] = v; notifyState(); }));
    itemDiv.append(numberRow("Angle (deg, p7)", item[7], v => { item[7] = v; notifyState(); }));
    itemDiv.append(textRow("Polygon points (yappPolygon only)", item[9] || "", v => { item[9] = v; notifyState(); }));

    // Named argument n(b): mask pattern (issue #194). The cutout opening
    // becomes shape INTERSECT mask pattern; "" = no mask.
    itemDiv.append(selectRow("Mask (n(b))", item[14] || "",
      [
        { value: "", label: "none (default)" },
        { value: "maskHoneycomb", label: "maskHoneycomb" },
        { value: "maskHexCircles", label: "maskHexCircles" },
        { value: "maskCircles", label: "maskCircles" },
        { value: "maskSquares", label: "maskSquares" },
        { value: "maskBars", label: "maskBars" },
        { value: "maskOffsetBars", label: "maskOffsetBars" },
      ],
      v => { item[14] = v; notifyState(); }));

    // Named argument n(c): mask grid shift/rotation (degrees).
    itemDiv.append(numberRow("Mask h offset (n(c))", item[15] || 0, v => { item[15] = v; notifyState(); }));
    itemDiv.append(numberRow("Mask v offset (n(c))", item[16] || 0, v => { item[16] = v; notifyState(); }));
    itemDiv.append(numberRow("Mask rotation deg (n(c))", item[17] || 0, v => { item[17] = v; notifyState(); }));

    // Named argument n(g): PCB name. The manual has a single PCB ("Main");
    // the field is stored and exported, coordinates resolve against Main.
    itemDiv.append(textRow("PCB name (n(g))", item[18] || "Main", v => { item[18] = v; notifyState(); }));

    // Named argument n(h) = yappFromInside (issue #165): the cut is made
    // from the inside of the box towards the outside, instead of the default
    // outside-to-inside cut.
    const fromInsideLabel = document.createElement("label");
    fromInsideLabel.style.display = "flex";
    fromInsideLabel.style.gap = "4px";
    fromInsideLabel.style.alignItems = "center";
    const fromInsideChk = document.createElement("input");
    fromInsideChk.type = "checkbox";
    fromInsideChk.checked = item[10] === C.yappFromInside;
    fromInsideChk.addEventListener("change", () => {
      item[10] = fromInsideChk.checked ? C.yappFromInside : undefined;
      notifyState();
    });
    fromInsideLabel.append(fromInsideChk, document.createTextNode("Cut from inside (yappFromInside)"));
    itemDiv.append(fromInsideLabel);

    // Named argument n(e): source coordinate system for the position
    // (generator getCoordSystem, YAPPgenerator_v3.scad:5830-5839).
    itemDiv.append(selectRow("Coordinate system (n(d))", item[11] || "yappCoordPCB",
      [
        { value: "yappCoordPCB", label: "yappCoordPCB (default)" },
        { value: "yappCoordBox", label: "yappCoordBox" },
        { value: "yappCoordBoxInside", label: "yappCoordBoxInside" },
      ],
      v => { item[11] = v; notifyState(); }));

    // Named argument n(f): mirror on Lid/Back/Right faces.
    itemDiv.append(selectRow("Origin mirroring (n(f))", item[12] === C.yappAltOrigin ? "alt" : "global",
      [
        { value: "global", label: "yappGlobalOrigin (default)" },
        { value: "alt", label: "yappAltOrigin" },
      ],
      v => { item[12] = v === "alt" ? C.yappAltOrigin : undefined; notifyState(); }));

    // Named argument n(e): yappCenter places the position at the centre of
    // the shape instead of its corner (YAPPgenerator_v3.scad:633).
    const centerLabel = document.createElement("label");
    centerLabel.style.display = "flex";
    centerLabel.style.gap = "4px";
    centerLabel.style.alignItems = "center";
    const centerChk = document.createElement("input");
    centerChk.type = "checkbox";
    centerChk.checked = item[13] === C.yappCenter;
    centerChk.addEventListener("change", () => {
      item[13] = centerChk.checked ? C.yappCenter : undefined;
      notifyState();
    });
    centerLabel.append(centerChk, document.createTextNode("Centre position (yappCenter)"));
    itemDiv.append(centerLabel);

    return itemDiv;
  }

  for (let i = 0; i < state[arrayName].length; i++) {
    div.append(renderItem(state[arrayName][i], i));
  }

  const add = document.createElement("button");
  add.textContent = "Add cutout";
  add.className = "btn-add";
  add.addEventListener("click", () => {
    state[arrayName].push([10, 10, 10, 10, 0, C.yappRectangle, 0, 0, true, "",
      undefined, undefined, undefined, undefined, "", 0, 0, 0, "Main"]);
    notify();
    buildCutoutEditor(container, arrayName, title);
  });
  div.append(add);

  container.append(div);
}

function notifyState() {
  notify();
}

// Generic editor for a feature array (issue #150).
// fields: [{ label, index, type, options }] where type is "number", "select",
// "text", "boolean" (checkbox), "checkgroup" (checkbox group stored as an
// array, issue #195) or "positionVector" (two number inputs for a p(0) value
// that is either a scalar or a [pos, offset] vector, issue #195).
// makeItem: function returning a default element for the array.
// migrate: optional function normalising a legacy element to the current
// layout before it is rendered (issue #198).
export function buildFeatureEditor(container, arrayName, title, fields, makeItem, migrate) {
  const div = document.createElement("div");
  div.className = "array-editor";
  const h3 = document.createElement("h3");
  h3.textContent = title;
  div.append(h3);

  function renderItem(item, index) {
    if (migrate) migrate(item);
    const itemDiv = document.createElement("div");
    itemDiv.className = "array-item";

    const header = document.createElement("div");
    header.className = "array-item-header";
    const span = document.createElement("span");
    span.textContent = `${title} ${index + 1}`;
    const remove = document.createElement("button");
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      state[arrayName].splice(index, 1);
      notify();
      buildFeatureEditor(container, arrayName, title, fields, makeItem);
    });
    header.append(span, remove);
    itemDiv.append(header);

    for (const field of fields) {
      const set = v => { item[field.index] = v; notify(); };
      if (field.type === "select") {
        itemDiv.append(selectRow(field.label, item[field.index], field.options, set));
      } else if (field.type === "text") {
        itemDiv.append(textRow(field.label, item[field.index], set));
      } else if (field.type === "boolean") {
        itemDiv.append(checkRow(field.label, item[field.index] === true, set));
      } else if (field.type === "checkgroup") {
        // The selected values are read through field.read when given (a
        // generator-style boxMount element may carry face sentinels in the
        // filletRadius slot); toggling one moves such a sentinel out of the
        // positional slot into the faces array (staleIndex).
        const current = field.read ? field.read(item) : item[field.index];
        itemDiv.append(checkGroupRow(field.label, current, field.options, v => {
          if (field.read && !(typeof item[field.staleIndex] === "number" && item[field.staleIndex] > -30000)) {
            item[field.staleIndex] = undefined;
          }
          item[field.index] = v;
          notify();
        }));
      } else if (field.type === "positionVector") {
        // p(0) is a scalar or a [pos, offset] vector (issue #195). The offset
        // is kept in the same element so the exported array matches the
        // generator; a zero offset collapses to the scalar form.
        const current = () => Array.isArray(item[field.index]) ? item[field.index] : [item[field.index], 0];
        itemDiv.append(numberRow(field.label, current()[0] || 0, v => {
          const off = current()[1] || 0;
          item[field.index] = off ? [v, off] : v;
          notify();
        }));
        itemDiv.append(numberRow("Offset X (p0, 2nd element)", current()[1] || 0, v => {
          const pos = current()[0] || 0;
          item[field.index] = v ? [pos, v] : pos;
          notify();
        }));
      } else {
        itemDiv.append(numberRow(field.label, item[field.index], set));
      }
    }
    return itemDiv;
  }

  for (let i = 0; i < state[arrayName].length; i++) {
    div.append(renderItem(state[arrayName][i], i));
  }

  const add = document.createElement("button");
  add.textContent = `Add ${title.toLowerCase()}`;
  add.className = "btn-add";
  add.addEventListener("click", () => {
    state[arrayName].push(makeItem());
    notify();
    buildFeatureEditor(container, arrayName, title, fields, makeItem);
  });
  div.append(add);

  container.append(div);
}

// Face/plane options shared by the feature editors. Labels show the yapp*
// constants the user will type in their own file (issue #168).
const faceOptions = [
  { value: "left", label: "yappLeft" },
  { value: "right", label: "yappRight" },
  { value: "front", label: "yappFront" },
  { value: "back", label: "yappBack" },
];

const planeOptions = [...faceOptions,
  { value: "lid", label: "yappLid" },
  { value: "base", label: "yappBase" },
];

// Shape options for the pushButtons array (issue #197): the generator's
// shape set for buttons (YAPPgenerator_v3.scad:757-758). The manual stores
// the short names; the export maps them to the yapp* sentinels.
const pushButtonShapeOptions = [
  { value: "rectangle", label: "yappRectangle" },
  { value: "circle", label: "yappCircle" },
  { value: "polygon", label: "yappPolygon" },
  { value: "roundedRect", label: "yappRoundedRect" },
  { value: "circleWithFlats", label: "yappCircleWithFlats" },
  { value: "circleWithKey", label: "yappCircleWithKey" },
];

// Corner placement options for the pcbStands and connectors arrays
// (issue #162), mirroring the generator's n(c) option set. "none" is
// the prime origin (same placement as yappBackLeft).
const cornerOptions = [
  { value: "none", label: "yappBackLeft (default)" },
  { value: "allCorners", label: "yappAllCorners" },
  { value: "frontLeft", label: "yappFrontLeft" },
  { value: "frontRight", label: "yappFrontRight" },
  { value: "backLeft", label: "yappBackLeft" },
  { value: "backRight", label: "yappBackRight" },
];

// Field definitions and default elements per feature array. The layouts
// match the generator's positional parameter order (p(0)..p(n)) as
// documented in YAPPgenerator_v3.scad; see the layout comments in
// yappState.js (issue #165).
export const featureEditors = [
  {
    arrayName: "boxMounts", title: "BoxMounts",
    // Element layout follows the generator's positional parameters p(0)-p(4);
    // the named arguments n(a)-n(e) are stored as extra fields after them
    // (issue #195): faces (array), yappNoFillet, mount part, yappCenter and
    // yappAltOrigin as booleans/strings.
    fields: [
      { label: "Position along wall (p0)", index: 0, type: "positionVector" },
      { label: "Screw diameter (p1)", index: 1, type: "number" },
      { label: "Opening addition (p2, 0 = circular hole, < 0 = slot across wall)", index: 2, type: "number" },
      { label: "Height (p3)", index: 3, type: "number" },
      { label: "Fillet radius (0 = auto) (p4)", index: 4, type: "number" },
      { label: "Faces (n(a), one or more)", index: 5, type: "checkgroup", options: faceOptions,
        read: boxMountFaces, staleIndex: 4 },
      { label: "No fillet (n(b), yappNoFillet)", index: 6, type: "boolean" },
      { label: "Mount part (n(c))", index: 7, type: "select", options: [
        { value: "base", label: "yappBase (default)" },
        { value: "lid", label: "yappLid" },
      ] },
      { label: "Centre position (n(d), yappCenter)", index: 8, type: "boolean" },
      { label: "Alt origin (n(e), yappAltOrigin, Back/Right only)", index: 9, type: "boolean" },
    ],
    makeItem: () => [10, 3, 0, 8, 0, ["front"], false, "base", false, false],
  },
  {
    arrayName: "lightTubes", title: "LightTubes",
    // Element layout follows the generator's positional parameters p(0)-p(9);
    // the named arguments n(a)-n(d) are stored as extra fields after them
    // (issue #196): coordSystem (string), altOrigin, noFillet and pcbName as
    // boolean/string fields.
    fields: [
      { label: "Position X (p0)", index: 0, type: "number" },
      { label: "Position Y (p1)", index: 1, type: "number" },
      { label: "Tube length (p2)", index: 2, type: "number" },
      { label: "Tube width (p3)", index: 3, type: "number" },
      { label: "Tube wall (p4)", index: 4, type: "number" },
      { label: "Gap above PCB (p5)", index: 5, type: "number" },
      { label: "Type (p6)", index: 6, type: "select", options: [
        { value: "circle", label: "yappCircle" },
        { value: "rectangle", label: "yappRectangle" },
      ] },
      { label: "Lens thickness (p7, 0 = open hole)", index: 7, type: "number" },
      { label: "Height to top of PCB (p8, 0 = standoffHeight + pcbThickness)", index: 8, type: "number" },
      { label: "Fillet radius (0 = auto) (p9)", index: 9, type: "number" },
      { label: "Coordinate system (n(a))", index: 10, type: "select", options: [
        { value: "yappCoordPCB", label: "yappCoordPCB (default)" },
        { value: "yappCoordBox", label: "yappCoordBox" },
        { value: "yappCoordBoxInside", label: "yappCoordBoxInside" },
      ] },
      { label: "Alt origin (n(b), yappAltOrigin, Top/Back/Right only)", index: 11, type: "boolean" },
      { label: "No fillet (n(c), yappNoFillet)", index: 12, type: "boolean" },
      { label: "PCB name (n(d))", index: 13, type: "text" },
    ],
    makeItem: () => [10, 10, 6, 3, 1.5, 2, "rectangle", 0, 0, 0, "yappCoordPCB", false, false, "Main"],
  },
  {
    arrayName: "pushButtons", title: "PushButtons",
    // Element layout follows the generator's positional parameters p(0)-p(16);
    // the named arguments n(a)-n(d) are stored as extra fields after them
    // (issue #197): coordSystem (string), altOrigin, noFillet and pcbName as
    // boolean/string fields, plus a manual-only polygonDef text field (the
    // generator's [yappPolygonDef, points] named argument, as for cutouts).
    fields: [
      { label: "Position X (p0)", index: 0, type: "number" },
      { label: "Position Y (p1)", index: 1, type: "number" },
      { label: "Cap length (p2)", index: 2, type: "number" },
      { label: "Cap width (p3)", index: 3, type: "number" },
      { label: "Cap radius (p4)", index: 4, type: "number" },
      { label: "Cap above lid (p5)", index: 5, type: "number" },
      { label: "Switch height (p6)", index: 6, type: "number" },
      { label: "Switch travel (p7)", index: 7, type: "number" },
      { label: "Pole diameter (p8)", index: 8, type: "number" },
      { label: "Height to top of PCB (p9, 0 = standoffHeight + pcbThickness)", index: 9, type: "number" },
      { label: "Shape (p10)", index: 10, type: "select", options: pushButtonShapeOptions },
      { label: "Angle (deg, p11)", index: 11, type: "number" },
      { label: "Fillet radius (0 = auto) (p12)", index: 12, type: "number" },
      { label: "Button wall (p13, default 2.0)", index: 13, type: "number" },
      { label: "Button plate thickness (p14, default 2.5)", index: 14, type: "number" },
      { label: "Button slack (p15, default 0.25)", index: 15, type: "number" },
      { label: "Snap slack (p16, default 0.05)", index: 16, type: "number" },
      { label: "Coordinate system (n(a))", index: 17, type: "select", options: [
        { value: "yappCoordPCB", label: "yappCoordPCB (default)" },
        { value: "yappCoordBox", label: "yappCoordBox" },
        { value: "yappCoordBoxInside", label: "yappCoordBoxInside" },
      ] },
      { label: "Alt origin (n(b), yappAltOrigin, Top/Back/Right only)", index: 18, type: "boolean" },
      { label: "No fillet (n(c), yappNoFillet)", index: 19, type: "boolean" },
      { label: "PCB name (n(d))", index: 20, type: "text" },
      { label: "Polygon points (yappPolygon only)", index: 21, type: "text" },
    ],
    makeItem: () => [10, 10, 12, 12, 2, 3, 6, 1.2, 0, 0, "rectangle", 0, 0, 2.0, 2.5, 0.25, 0.05,
      "yappCoordPCB", false, false, "Main", ""],
  },
  {
    arrayName: "connectors", title: "Connectors",
    fields: [
      { label: "Position X", index: 0, type: "number" },
      { label: "Position Y", index: 1, type: "number" },
      { label: "Stand height (p2)", index: 2, type: "number" },
      { label: "Screw diameter (p3)", index: 3, type: "number" },
      { label: "Screw head diameter (p4)", index: 4, type: "number" },
      { label: "Insert diameter (p5)", index: 5, type: "number" },
      { label: "Outside diameter (p6)", index: 6, type: "number" },
      { label: "Insert depth (p7, 0 = full connector height)", index: 7, type: "number" },
      { label: "PCB gap (p8, 0 = pcbThickness)", index: 8, type: "number" },
      { label: "Fillet radius (p9, 0 = auto)", index: 9, type: "number" },
      { label: "Corner (n(a))", index: 10, type: "select", options: cornerOptions },
      { label: "Through lid (n(f), yappThroughLid)", index: 11, type: "select", options: [
        { value: false, label: "Off (screw hole in base, socket in lid)" },
        { value: true, label: "On (screw hole in lid, socket in base)" },
      ] },
    ],
    makeItem: () => [10, 10, 8, 3, 6, 4, 8, 0, 0, 0, "none", false],
  },
  {
    arrayName: "pcbStands", title: "PcbStands",
    // Element layout follows the generator's positional parameters p(0)-p(8);
    // the named arguments n(a)-n(g) are stored as extra fields after them
    // (issue #198). Legacy elements (corner at index 7, gap placeholder 0)
    // are migrated to this layout on load and before rendering.
    fields: [
      { label: "Position X (p0)", index: 0, type: "number" },
      { label: "Position Y (p1)", index: 1, type: "number" },
      { label: "Height to bottom of PCB (p2, 0 = standoffHeight, negative = from lid inside to top of PCB)", index: 2, type: "number" },
      { label: "PCB gap (p3, -1 = default)", index: 3, type: "number" },
      { label: "Stand diameter (p4, 0 = standoffDiameter)", index: 4, type: "number" },
      { label: "Pin diameter (p5, 0 = standoffPinDiameter)", index: 5, type: "number" },
      { label: "Hole slack (p6, 0 = standoffHoleSlack)", index: 6, type: "number" },
      { label: "Fillet radius (p7, 0 = auto)", index: 7, type: "number" },
      { label: "Pin length (p8, 0 = default)", index: 8, type: "number" },
      { label: "Part (n(a))", index: 9, type: "select", options: [
        { value: "both", label: "yappBoth (default)" },
        { value: "lidOnly", label: "yappLidOnly" },
        { value: "baseOnly", label: "yappBaseOnly" },
      ] },
      { label: "Type (n(b))", index: 10, type: "select", options: [
        { value: "pin", label: "yappPin (pin on base, hole on lid)" },
        { value: "hole", label: "yappHole (hole on both)" },
        { value: "topPin", label: "yappTopPin (hole on base, pin on lid)" },
      ] },
      { label: "Corner (n(c))", index: 11, type: "select", options: cornerOptions },
      { label: "Coordinate system (n(d))", index: 12, type: "select", options: [
        { value: "yappCoordPCB", label: "yappCoordPCB (default)" },
        { value: "yappCoordBox", label: "yappCoordBox" },
        { value: "yappCoordBoxInside", label: "yappCoordBoxInside" },
      ] },
      { label: "No fillet (n(e), yappNoFillet)", index: 13, type: "boolean" },
      { label: "PCB name (n(f))", index: 14, type: "text" },
      { label: "Self threading (n(g), yappSelfThreading)", index: 15, type: "boolean" },
    ],
    makeItem: () => [10, 10, 0, -1, 0, 0, 0, 0, 0, "both", "pin", "none",
      "yappCoordPCB", false, "Main", false],
    migrate: migratePcbStand,
  },
  {
    arrayName: "labelsPlane", title: "Labels",
    fields: [
      { label: "Position X", index: 0, type: "number" },
      { label: "Position Y/Z", index: 1, type: "number" },
      { label: "Rotation (deg, p2)", index: 2, type: "number" },
      { label: "Depth (p3)", index: 3, type: "number" },
      { label: "Plane (p4)", index: 4, type: "select", options: planeOptions },
      { label: "Font (p5)", index: 5, type: "text" },
      { label: "Size (p6)", index: 6, type: "number" },
      { label: "Text (p7)", index: 7, type: "text" },
    ],
    makeItem: () => [10, 10, 0, 0.6, "front", "Liberation Sans", 6, "Label"],
  },
  {
    arrayName: "snapJoins", title: "SnapJoins",
    fields: [
      { label: "Position (p0)", index: 0, type: "number" },
      { label: "Width (p1)", index: 1, type: "number" },
      { label: "Face (p2)", index: 2, type: "select", options: faceOptions },
      { label: "Centre (n(a), yappCenter)", index: 3, type: "select", options: [
        { value: undefined, label: "Off (default)" },
        { value: -30400, label: "yappCenter" },
      ] },
      { label: "Symmetric (n(b), yappSymmetric)", index: 4, type: "select", options: [
        { value: undefined, label: "Off (default)" },
        { value: -30402, label: "yappSymmetric" },
      ] },
      { label: "Diamond (n(c), yappRectangle)", index: 5, type: "select", options: [
        { value: undefined, label: "Off (default)" },
        { value: -30000, label: "yappRectangle (diamond)" },
      ] },
    ],
    makeItem: () => [50, 8, "front", undefined, undefined, undefined],
  },
  {
    arrayName: "imagesPlane", title: "Images",
    fields: [
      { label: "Position X (p0)", index: 0, type: "number" },
      { label: "Position Y (p1)", index: 1, type: "number" },
      { label: "Rotation deg (p2)", index: 2, type: "number" },
      { label: "Depth (p3, + = cut, - = raised)", index: 3, type: "number" },
      { label: "Plane (p4)", index: 4, type: "select", options: planeOptions },
      { label: "Image file (p5)", index: 5, type: "text" },
      { label: "Scale (p6, default 1)", index: 6, type: "number" },
    ],
    makeItem: () => [70, 50, 0, 0.6, "lid", "image.svg", 1],
  },
  {
    arrayName: "displayMounts", title: "DisplayMounts",
    fields: [
      { label: "Position X (p0)", index: 0, type: "number" },
      { label: "Position Y (p1)", index: 1, type: "number" },
      { label: "Display width (p2)", index: 2, type: "number" },
      { label: "Display height (p3)", index: 3, type: "number" },
      { label: "Pin inset H (p4)", index: 4, type: "number" },
      { label: "Pin inset V (p5)", index: 5, type: "number" },
      { label: "Pin diameter (p6)", index: 6, type: "number" },
      { label: "Post overhang (p7, 0 = centered)", index: 7, type: "number" },
      { label: "Wall to PCB gap (p8)", index: 8, type: "number" },
      { label: "PCB thickness (p9)", index: 9, type: "number" },
      { label: "Window width (p10)", index: 10, type: "number" },
      { label: "Window height (p11)", index: 11, type: "number" },
      { label: "Window offset H (p12)", index: 12, type: "number" },
      { label: "Window offset V (p13)", index: 13, type: "number" },
      { label: "Bevel (p14)", index: 14, type: "number" },
      { label: "Rotation deg (p15)", index: 15, type: "number" },
      { label: "Snap diameter (p16, 0 = pin*2)", index: 16, type: "number" },
      { label: "Wall thickness (p17, 0 = lidPlaneThickness)", index: 17, type: "number" },
      { label: "Cap slack (p18)", index: 18, type: "number" },
    ],
    makeItem: () => [20, 20, 40, 30, 3, 3, 2, 0, 2, 1.6, 32, 22, 0, 0, 0, 0, 0, 0, 0],
  },
  {
    arrayName: "ridgeExtLeft", title: "RidgeExtension Left",
    fields: [
      { label: "Position", index: 0, type: "number" },
      { label: "Width", index: 1, type: "number" },
      { label: "Height", index: 2, type: "number" },
    ],
    makeItem: () => [50, 10, 30],
  },
  {
    arrayName: "ridgeExtRight", title: "RidgeExtension Right",
    fields: [
      { label: "Position", index: 0, type: "number" },
      { label: "Width", index: 1, type: "number" },
      { label: "Height", index: 2, type: "number" },
    ],
    makeItem: () => [50, 10, 30],
  },
  {
    arrayName: "ridgeExtFront", title: "RidgeExtension Front",
    fields: [
      { label: "Position", index: 0, type: "number" },
      { label: "Width", index: 1, type: "number" },
      { label: "Height", index: 2, type: "number" },
    ],
    makeItem: () => [50, 10, 30],
  },
  {
    arrayName: "ridgeExtBack", title: "RidgeExtension Back",
    fields: [
      { label: "Position", index: 0, type: "number" },
      { label: "Width", index: 1, type: "number" },
      { label: "Height", index: 2, type: "number" },
    ],
    makeItem: () => [50, 10, 30],
  },
];

// Colour palette offered by the colour dropdowns on the Control page.
const colorPalette = [
  ["Light gray", "#c8cdd4"],
  ["Blue", "#4f81c7"],
  ["Green", "#58a55c"],
  ["Red", "#c75450"],
  ["Orange", "#d78b3a"],
  ["Purple", "#8b5cc7"],
  ["Teal", "#3aa0a0"],
  ["Yellow", "#d7c33a"],
];

// Palette for the text label colour (issue #199): covers the common
// light/dark choices (white, black) plus the box palette colours.
const labelColorPalette = [
  ["Black", "#222222"],
  ["White", "#f2f2f2"],
  ["Red", "#c75450"],
  ["Orange", "#d78b3a"],
  ["Yellow", "#d7c33a"],
  ["Green", "#58a55c"],
  ["Blue", "#4f81c7"],
  ["Purple", "#8b5cc7"],
  ["Teal", "#3aa0a0"],
];

// Control page: preview layout and display options.
// New options can be added here as more settings become available.
export function buildControlPage(container) {
  container.innerHTML = "<h2>4. Control</h2><p>Preview layout and display options.</p>";

  const fs = document.createElement("fieldset");
  fs.className = "fieldset";
  const legend = document.createElement("legend");
  legend.textContent = "Preview layout";
  fs.append(legend);

  const sideBySideRow = document.createElement("div");
  sideBySideRow.className = "param-row";
  const sideBySideLab = document.createElement("label");
  sideBySideLab.textContent = "Show side by side";
  const sideBySideChk = document.createElement("input");
  sideBySideChk.type = "checkbox";
  sideBySideChk.checked = state.box.showSideBySide;
  sideBySideChk.addEventListener("change", () => updateBoxParam("showSideBySide", sideBySideChk.checked));
  sideBySideRow.append(sideBySideLab, sideBySideChk);
  fs.append(sideBySideRow);

  fs.append(numberRow("On-lid gap", state.box.onLidGap, v => updateBoxParam("onLidGap", v)));

  container.append(fs);

  // Box colours: outer and inner surfaces of the preview.
  const colorFs = document.createElement("fieldset");
  colorFs.className = "fieldset";
  const colorLegend = document.createElement("legend");
  colorLegend.textContent = "Box colours";
  colorFs.append(colorLegend);

  const colorOptions = colorPalette.map(([label, value]) => ({ value, label }));
  colorFs.append(selectRow("Outer colour", state.box.outerColor, colorOptions,
    v => updateBoxParam("outerColor", v)));
  colorFs.append(selectRow("Inner colour", state.box.innerColor, colorOptions,
    v => updateBoxParam("innerColor", v)));
  // Text label colour (issue #199): preview-only, like the box colours.
  colorFs.append(selectRow("Label colour", state.box.labelColor,
    labelColorPalette.map(([label, value]) => ({ value, label })),
    v => updateBoxParam("labelColor", v)));

  container.append(colorFs);
}