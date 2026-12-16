// fileVersion: [19] - 16-12-2026 11:39
// Main entry point: sets up Three.js viewport, page navigation and forms.

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
// Nested imports carry the same ?v= cache-busting version as index.html so
// deployments always reach the browser (issue #157).
import { state, subscribe, computeShell, resetToDefaults, loadStateFromCookie, updateBoxParam } from "./yappState.js?v=27";
import { buildBoxPreview, updatePcbSectionCaps } from "./yappGeometry.js?v=27";
import { buildBoxPage, buildCutoutEditor, buildControlPage, buildFeatureEditor, featureEditors } from "./yappForms.js?v=27";
import { exportForPage } from "./yappCode.js?v=27";

// --- Three.js setup ---
const container = document.getElementById("canvasContainer");
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf4f5f7);

const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);
// The box geometry is z-up (XY plane is the bottom); make the camera agree
// so the grid and the box bottom both read as "flat on the ground".
camera.up.set(0, 0, 1);

let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.setPixelRatio(window.devicePixelRatio);
  // Section-view clipping planes (issue #200): the renderer clips everything
  // beyond the two planes; the planes stay far outside the box until the
  // user drags a slider, so the default view is unaffected.
  renderer.localClippingEnabled = true;
  container.append(renderer.domElement);
} catch (e) {
  container.innerHTML = "<p style='color:#e6e6e6;padding:20px'>WebGL is not available in this browser. The 3D preview is disabled, but the parameter forms still work.</p>";
}

const controls = renderer ? new OrbitControls(camera, renderer.domElement) : null;
if (controls) {
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  // Generous zoom limits so the user can always zoom out enough to see everything.
  controls.minDistance = 10;
  controls.maxDistance = 5000;
}

// Lighting
scene.add(new THREE.AmbientLight(0xffffff, 0.6));
const dir = new THREE.DirectionalLight(0xffffff, 0.8);
dir.position.set(100, 150, 200);
scene.add(dir);

// Grid helper, rebuilt in updatePreview() so it matches the box size and
// lies in the XY plane (z = 0), under the flat-lying base.
let grid = null;

let boxGroup = null;

function updatePreview() {
  if (!renderer) return;

  if (boxGroup) {
    scene.remove(boxGroup);
    boxGroup.traverse(obj => {
      if (obj.geometry) obj.geometry.dispose();
      // Meshes can carry an array of materials (multi-material walls);
      // dispose every entry so no TypeError leaves the scene empty.
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const material of materials) {
        if (!material) continue;
        if (material.map) material.map.dispose(); // axis label sprites
        material.dispose();
      }
    });
  }

  const shell = computeShell(state.box);

  // Rebuild the grid: GridHelper lies in the XZ plane by default; rotate it
  // into the XY plane so it sits at z = 0, under the flat-lying box.
  if (grid) {
    scene.remove(grid);
    grid.geometry.dispose();
    grid.material.dispose();
  }
  const gridSize = Math.ceil((Math.max(shell.shellLength, shell.shellWidth) + 100) / 10) * 10;
  grid = new THREE.GridHelper(gridSize, gridSize / 10, 0xb0b6c0, 0xd8dce2);
  grid.rotation.x = Math.PI / 2;
  scene.add(grid);

  boxGroup = buildBoxPreview(state, {
    wireframe: document.getElementById("chkWireframe").checked,
    showLid: document.getElementById("chkLid").checked,
    showBase: document.getElementById("chkBase").checked,
    showPcb: document.getElementById("chkPcb").checked,
  });
  scene.add(boxGroup);
  // Position the PCB section caps on the fresh group (issue #214).
  applySectionPlanes();
}

// The CSG cutout evaluation (issue #194) makes a full rebuild heavier, so
// state-driven rebuilds are debounced: typing in a numeric field no longer
// queues one CSG pass per keystroke.
let previewTimer = null;
function updatePreviewDebounced() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(updatePreview, 120);
}

// Fit the camera to the current box (or to base + lid when shown side by
// side). Called on initial load and from "Reset view", but NOT on every
// parameter change, so editing the box no longer moves the camera (issue
// #173).
function fitCameraToBox() {
  const shell = computeShell(state.box);
  const sideBySide = state.box.showSideBySide;
  const centerY = sideBySide ? shell.shellWidth + 10 : shell.shellWidth / 2;
  const center = new THREE.Vector3(shell.shellLength / 2, centerY, shell.shellHeight / 2);
  if (controls) controls.target.copy(center);
  const spanY = sideBySide ? 2 * shell.shellWidth + 20 : shell.shellWidth;
  const dist = Math.max(shell.shellLength, spanY, shell.shellHeight) * 2.2;
  camera.position.set(center.x + dist, center.y - dist, center.z + dist * 0.8);
  camera.updateProjectionMatrix();
}

function animate() {
  if (!renderer) return;
  requestAnimationFrame(animate);
  if (controls) controls.update();
  renderer.render(scene, camera);
}
animate();

// --- Page navigation (one tab per array) ---
const pages = [
  { id: "page-box", label: "Box" },
  { id: "page-cutouts", label: "Cutouts" },
  { id: "page-boxmounts", label: "BoxMounts" },
  { id: "page-lighttubes", label: "LightTubes" },
  { id: "page-pushbuttons", label: "PushButtons" },
  { id: "page-connectors", label: "Connectors" },
  { id: "page-pcbstands", label: "PcbStands" },
  { id: "page-labels", label: "Labels" },
  { id: "page-ridgeextensions", label: "RidgeExtensions" },
  { id: "page-snapjoins", label: "SnapJoins" },
  { id: "page-images", label: "Images" },
  { id: "page-displaymounts", label: "DisplayMounts" },
  { id: "page-control", label: "Control" },
];

const nav = document.getElementById("pageNav");
for (const page of pages) {
  const btn = document.createElement("button");
  btn.textContent = page.label;
  btn.addEventListener("click", () => { showPage(page.id); updateCodePanel(); });
  nav.append(btn);
}

let currentPageId = "page-box";

function showPage(id) {
  currentPageId = id;
  for (const page of pages) {
    document.getElementById(page.id).classList.toggle("hidden", page.id !== id);
  }
  for (const btn of nav.children) {
    btn.classList.toggle("active", btn.textContent === pages.find(p => p.id === id).label);
  }
}

// --- Build pages ---
buildBoxPage(document.getElementById("page-box"));

// Cutouts page: one sub-tab per face, so only the selected face's
// cutout editor is shown (issue #153).
const cutoutsContainer = document.getElementById("page-cutouts");
cutoutsContainer.innerHTML = "<h2>Cutouts</h2><p>Select the face to edit its cutouts. Use the Enable checkbox to activate or hide a cutout.</p>";
const cutoutFaces = [
  ["cutoutsFront", "Front face"],
  ["cutoutsBack", "Back face"],
  ["cutoutsLeft", "Left face"],
  ["cutoutsRight", "Right face"],
  ["cutoutsBase", "Base"],
  ["cutoutsLid", "Lid"],
];

const faceNav = document.createElement("div");
faceNav.className = "sub-nav";
const faceContent = document.createElement("div");

let currentCutoutFace = 0;

function showCutoutFace(index) {
  currentCutoutFace = index;
  if (currentPageId === "page-cutouts") updateCodePanel();
  for (let i = 0; i < faceNav.children.length; i++) {
    faceNav.children[i].classList.toggle("active", i === index);
  }
  faceContent.innerHTML = "";
  buildCutoutEditor(faceContent, cutoutFaces[index][0], cutoutFaces[index][1]);
}

cutoutFaces.forEach(([arr], index) => {
  const btn = document.createElement("button");
  btn.textContent = arr;
  btn.addEventListener("click", () => showCutoutFace(index));
  faceNav.append(btn);
});

cutoutsContainer.append(faceNav, faceContent);
showCutoutFace(0);

// Feature pages: one editor per array (issue #150). The four ridge
// extension arrays share the RidgeExtensions page.
const featurePages = {
  boxMounts: "page-boxmounts",
  lightTubes: "page-lighttubes",
  pushButtons: "page-pushbuttons",
  connectors: "page-connectors",
  pcbStands: "page-pcbstands",
  labelsPlane: "page-labels",
  ridgeExtLeft: "page-ridgeextensions",
  ridgeExtRight: "page-ridgeextensions",
  ridgeExtFront: "page-ridgeextensions",
  ridgeExtBack: "page-ridgeextensions",
  snapJoins: "page-snapjoins",
  imagesPlane: "page-images",
  displayMounts: "page-displaymounts",
};
const featurePageTitles = {
  "page-boxmounts": "BoxMounts",
  "page-lighttubes": "LightTubes",
  "page-pushbuttons": "PushButtons",
  "page-connectors": "Connectors",
  "page-pcbstands": "PcbStands",
  "page-labels": "Labels",
  "page-ridgeextensions": "RidgeExtensions",
  "page-snapjoins": "SnapJoins",
  "page-images": "Images",
  "page-displaymounts": "DisplayMounts",
};
for (const [pageId, title] of Object.entries(featurePageTitles)) {
  document.getElementById(pageId).innerHTML = "<h2>" + title + "</h2>";
}
for (const editor of featureEditors) {
  buildFeatureEditor(
    document.getElementById(featurePages[editor.arrayName]),
    editor.arrayName,
    editor.title,
    editor.fields,
    editor.makeItem,
    editor.migrate
  );
}

buildControlPage(document.getElementById("page-control"));

// Rebuild every form from the current state (after a reset).
function rebuildAllPages() {
  buildBoxPage(document.getElementById("page-box"));
  showCutoutFace(currentCutoutFace);
  for (const editor of featureEditors) {
    const container = document.getElementById(featurePages[editor.arrayName]);
    const heading = container.querySelector("h2");
    container.innerHTML = "";
    container.append(heading);
    buildFeatureEditor(container, editor.arrayName, editor.title, editor.fields, editor.makeItem, editor.migrate);
  }
  buildControlPage(document.getElementById("page-control"));
}

// Global "Reset to defaults" button (issue #173).
const globalReset = document.createElement("button");
globalReset.textContent = "Reset to defaults";
globalReset.className = "btn-add";
globalReset.addEventListener("click", () => {
  resetToDefaults();
  rebuildAllPages();
  syncViewportControls();
});
document.getElementById("pageNav").append(globalReset);

// --- Code export panel (issue #168) ---
const codeOutput = document.getElementById("codeOutput");
const btnCopyCode = document.getElementById("btnCopyCode");

function updateCodePanel() {
  if (!codeOutput) return;
  const cutoutArrayName = cutoutFaces[currentCutoutFace][0];
  codeOutput.textContent = exportForPage(currentPageId, cutoutArrayName);
  // Keep the header label in sync with what is exported (issue #168
  // feedback: the array name must be visible).
  const label = document.querySelector("#codePanelHeader span");
  if (label) {
    const page = pages.find(p => p.id === currentPageId);
    label.textContent = page ? page.label + " code" : "OpenSCAD code";
  }
}

btnCopyCode.addEventListener("click", () => {
  const text = codeOutput.textContent;
  if (!text) return;
  const done = () => {
    btnCopyCode.textContent = "Copied!";
    setTimeout(() => { btnCopyCode.textContent = "Copy"; }, 1500);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
  } else {
    fallbackCopy(text, done);
  }
});

// Clipboard API fallback for non-secure contexts or older browsers.
function fallbackCopy(text, done) {
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  try { document.execCommand("copy"); done(); } catch (e) { /* ignore */ }
  area.remove();
}

// --- Viewport controls ---
document.getElementById("btnResetView").addEventListener("click", fitCameraToBox);
for (const id of ["chkWireframe", "chkLid", "chkBase", "chkPcb"]) {
  document.getElementById(id).addEventListener("change", updatePreviewDebounced);
}

// Preview layout controls live in the camera view window (issue #215):
// side-by-side placement and the on-lid gap only affect the 3D preview and
// are skipped in the generated OpenSCAD code.
const chkSideBySide = document.getElementById("chkSideBySide");
const numOnLidGap = document.getElementById("numOnLidGap");

function syncViewportControls() {
  chkSideBySide.checked = state.box.showSideBySide;
  numOnLidGap.value = state.box.onLidGap;
  // The gap only applies while the lid is stacked on top of the base.
  numOnLidGap.disabled = chkSideBySide.checked;
}

chkSideBySide.addEventListener("change", () => {
  updateBoxParam("showSideBySide", chkSideBySide.checked);
  syncViewportControls();
});
numOnLidGap.addEventListener("change", () => updateBoxParam("onLidGap", Number(numOnLidGap.value)));

// --- Section view (issue #200) ---
// Two clipping planes cut the model along X and Y so the interior can be
// inspected (Onshape-style cross section). The slider value is a percentage
// of the box extent along that axis; 100% keeps the plane beyond the box
// (full view). The planes are shared with every preview material, so moving
// a slider clips live without a rebuild.
const sectionPlanes = {
  x: new THREE.Plane(new THREE.Vector3(-1, 0, 0), 1e6),
  y: new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6),
};

// Absolute cut coordinates of the section planes, or null per axis when the
// slider sits at 100% (plane far beyond the box). Extents are measured from
// the box origin corner (the model spans x = 0..shellLength; y = 0..shellWidth,
// or up to 2*shellWidth+20 when the lid is shown side by side). The slider
// percentage maps linearly: 0% = plane at origin (all clipped), 100% = plane
// at the far extent (nothing clipped).
function currentSectionCuts() {
  const shell = computeShell(state.box);
  const sideBySide = state.box.showSideBySide;
  const extentX = shell.shellLength;
  const extentY = sideBySide ? 2 * shell.shellWidth + 20 : shell.shellWidth;
  const px = Number(document.getElementById("sldSectionX").value) / 100;
  const py = Number(document.getElementById("sldSectionY").value) / 100;
  return {
    x: px >= 1 ? null : extentX * px,
    y: py >= 1 ? null : extentY * py,
  };
}

function applySectionPlanes() {
  if (!renderer) return;
  const cuts = currentSectionCuts();
  // Plane normal points away from the kept side; constant is the signed
  // distance from the origin along the normal. null -> plane far beyond the
  // box (nothing clipped); a value -> plane at the cut position.
  sectionPlanes.x.constant = cuts.x === null ? 1e6 : cuts.x;
  sectionPlanes.y.constant = cuts.y === null ? 1e6 : cuts.y;
  renderer.clippingPlanes = [sectionPlanes.x, sectionPlanes.y];
  // The PCB cross section gets a solid cap in its own colour (issue #214).
  updatePcbSectionCaps(boxGroup, cuts.x, cuts.y);
}

function resetSectionView() {
  document.getElementById("sldSectionX").value = 100;
  document.getElementById("sldSectionY").value = 100;
  applySectionPlanes();
}

for (const id of ["sldSectionX", "sldSectionY"]) {
  document.getElementById(id).addEventListener("input", applySectionPlanes);
}
document.getElementById("btnSectionReset").addEventListener("click", resetSectionView);

// Keep the clipping planes in sync when the box size changes (the extents
// they are positioned against are derived from the shell).
subscribe(applySectionPlanes);

// --- Reactivity ---
subscribe(updatePreviewDebounced);
subscribe(updateCodePanel);

// --- Resize ---
window.addEventListener("resize", () => {
  if (!renderer) return;
  camera.aspect = container.clientWidth / container.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(container.clientWidth, container.clientHeight);
});

// Initial render: restore the saved state first, then rebuild the forms
// from it so the page reload shows all previously entered data (issue #173).
loadStateFromCookie();
rebuildAllPages();
syncViewportControls();
showPage("page-box");
updatePreview();
fitCameraToBox();
updateCodePanel();
applySectionPlanes();