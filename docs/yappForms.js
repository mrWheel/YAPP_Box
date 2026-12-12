// fileVersion: [2] - 12-12-2026 - 22:01
// Form builders for the interactive manual pages.

import { state, updateBoxParam, defaultBoxParams, shapeNames, faceNames, yappConstants } from "./yappState.js";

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

  container.append(fs);

  const reset = document.createElement("button");
  reset.textContent = "Reset to defaults";
  reset.className = "btn-add";
  reset.addEventListener("click", () => {
    state.box = { ...defaultBoxParams };
    buildBoxPage(container);
    // trigger re-render
    import("./yappState.js").then(m => m.notify());
  });
  container.append(reset);
}

// Generic array editor for cutout arrays.
// Each item: [posX, posY, width, length, radius, shape, depth, angle, enabled]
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
      import("./yappState.js").then(m => m.notify());
      buildCutoutEditor(container, arrayName, title);
    });
    header.append(span, enableLabel, remove);
    itemDiv.append(header);

    itemDiv.append(numberRow("Position X", item[0], v => { item[0] = v; notifyState(); }));
    itemDiv.append(numberRow("Position Y", item[1], v => { item[1] = v; notifyState(); }));
    itemDiv.append(numberRow("Width", item[2], v => { item[2] = v; notifyState(); }));
    itemDiv.append(numberRow("Length", item[3], v => { item[3] = v; notifyState(); }));
    itemDiv.append(numberRow("Radius", item[4], v => { item[4] = v; notifyState(); }));
    itemDiv.append(selectRow("Shape", item[5],
      shapeNames.map(s => ({ value: C[s], label: s })),
      v => { item[5] = parseInt(v); notifyState(); }));
    itemDiv.append(numberRow("Depth", item[6], v => { item[6] = v; notifyState(); }));
    itemDiv.append(numberRow("Angle (deg)", item[7], v => { item[7] = v; notifyState(); }));

    return itemDiv;
  }

  for (let i = 0; i < state[arrayName].length; i++) {
    div.append(renderItem(state[arrayName][i], i));
  }

  const add = document.createElement("button");
  add.textContent = "Add cutout";
  add.className = "btn-add";
  add.addEventListener("click", () => {
    state[arrayName].push([10, 10, 10, 10, 0, C.yappRectangle, 0, 0, true]);
    import("./yappState.js").then(m => m.notify());
    buildCutoutEditor(container, arrayName, title);
  });
  div.append(add);

  container.append(div);
}

function notifyState() {
  import("./yappState.js").then(m => m.notify());
}

// Placeholder page for an array that is not editable yet (see issue #150).
export function buildArrayPlaceholder(container, title) {
  container.innerHTML = "<h2>" + title + "</h2><p>This array is not editable yet. Implementation is tracked in <a href=\"https://github.com/mrWheel/YAPP_Box/issues/150\" target=\"_blank\" rel=\"noopener\">issue #150</a>.</p>";
}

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

  container.append(colorFs);
}