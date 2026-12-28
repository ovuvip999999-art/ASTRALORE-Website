import test from "node:test";
import assert from "node:assert/strict";
import { auditStaticProjectFunctionality } from "./static-project-functionality-quality.mjs";

const request = "Build an interactive Student Management Dashboard. Add, edit and delete students, search records, calculate average marks and total students, and display an interactive performance chart.";
const brokenFiles = [
  { path: "index.html", content: '<html><head><script src="app.js" defer></script></head><body><input id="search-input"><button id="add-student-btn">Add Student</button><table><tbody></tbody></table></body></html>' },
  { path: "styles.css", content: "body { display: flex; }" },
  { path: "app.js", content: "document.addEventListener('DOMContentLoaded',()=>{const students=[{name:'Alice'}];const addBtn=document.getElementById('add-student-btn');addBtn.addEventListener('click',()=>{alert('Add Student Modal would open here.');});});" }
];
const workingJs = [
  'const students = [{name:"Alice",marks:85}];',
  'const addStudent = (student) => { students.push(student); render(); };',
  'const editStudent = (id, changes) => { const index = students.findIndex(student => student.id === id); if(index >= 0) students[index] = {...students[index], ...changes}; render(); };',
  'const deleteStudent = (id) => { const index = students.findIndex(student => student.id === id); if(index >= 0) students.splice(index, 1); render(); };',
  'const render = () => { const average = students.reduce((sum, student) => sum + student.marks, 0) / Math.max(1, students.length); document.getElementById("average-marks").textContent = average.toFixed(1); document.getElementById("total-students").textContent = students.length; const canvas = document.getElementById("performance-chart"); const ctx = canvas.getContext("2d"); ctx.clearRect(0, 0, canvas.width, canvas.height); students.forEach((student, index) => ctx.fillRect(index * 20, 0, 12, student.marks)); };',
  'document.getElementById("add-student-btn").addEventListener("click", () => addStudent({name:"New",marks:0}));',
  'document.getElementById("edit-student-btn").addEventListener("click", () => editStudent(students[0]?.id, {marks:90}));',
  'document.getElementById("delete-student-btn").addEventListener("click", () => deleteStudent(students[0]?.id));',
  'document.getElementById("search-input").addEventListener("input", event => students.filter(student => student.name.toLowerCase().includes(event.target.value.toLowerCase())));',
  'render();'
].join("\n");
const workingFiles = [
  { path: "index.html", content: '<html><head><script src="app.js" defer></script></head><body><input id="search-input"><button id="add-student-btn">Add Student</button><button id="edit-student-btn">Edit</button><button id="delete-student-btn">Delete</button><canvas id="performance-chart"></canvas><table><tbody></tbody></table><output id="average-marks"></output><output id="total-students"></output></body></html>' },
  { path: "styles.css", content: "body { display: grid; }" },
  { path: "app.js", content: workingJs }
];

test("rejects the reported static dashboard with placeholder Add and no CRUD", () => {
  const result = auditStaticProjectFunctionality(brokenFiles, request);
  assert.equal(result.ok, false);
  assert.ok(result.checks.some(item => item.id === "no-placeholder-actions" && !item.passed));
  assert.ok(result.checks.some(item => item.id === "delete-operation" && !item.passed));
  assert.ok(result.checks.some(item => item.id === "chart-implementation" && !item.passed));
});
test("accepts a project containing the requested interaction primitives", () => {
  const result = auditStaticProjectFunctionality(workingFiles, request);
  assert.equal(result.ok, true, result.feedback);
  assert.ok(result.checks.every(item => item.passed));
});
test("rejects projects with visible buttons but no event-handling path", () => {
  const files = [
    { path: "index.html", content: '<html><body><button>Delete record</button><div role="button">Open reports</div><script src="app.js"></script></body></html>' },
    { path: "app.js", content: 'const state = { records: [] };' }
  ];
  const result = auditStaticProjectFunctionality(files, "Create an interactive records dashboard.");
  assert.ok(result.checks.some(item => item.id === "interactive-control-events" && !item.passed));
});

test("rejects a button that is merely referenced but never receives a click handler", () => {
  const files = [
    { path: "index.html", content: '<html><body><button id="save">Save</button><script src="app.js"></script></body></html>' },
    { path: "app.js", content: 'const save = document.getElementById("save"); save.textContent = "Save"; document.addEventListener("change", () => {});' }
  ];
  const result = auditStaticProjectFunctionality(files, "Create an interactive editor.");
  assert.ok(result.checks.some(item => item.id === "button-event-wiring" && !item.passed));
});

test("accepts delegated click handling for controls without individual IDs", () => {
  const files = [
    { path: "index.html", content: '<html><body><button data-action="delete">Delete record</button><div role="button" data-action="reports">Open reports</div><script src="app.js"></script></body></html>' },
    { path: "app.js", content: 'document.addEventListener("click", event => { const action = event.target.closest("[data-action]")?.dataset.action; if (action === "delete") event.target.remove(); if (action === "reports") document.body.dataset.view = "reports"; });' }
  ];
  const result = auditStaticProjectFunctionality(files, "Create an interactive records dashboard.");
  assert.equal(result.ok, true, result.feedback);
});

test("skips interaction checks for a plain informational document", () => {
  const result = auditStaticProjectFunctionality([{path:"index.html",content:"<h1>Hello</h1>"}], "Create a plain informational HTML page.");
  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
});

// Regression fixture covers the reported inert Add Student control and missing CRUD implementation.


test("accepts a data-driven Canvas renderer without chart/canvas variable names", () => {
  const files = workingFiles.map(file => file.path === "app.js"
    ? {...file, content: file.content.replace('const chart = canvas.getContext("2d");', 'const ctx = canvas.getContext("2d"); students.forEach((student, index) => ctx.fillRect(index * 20, 0, 12, student.marks));')}
    : file);
  const result = auditStaticProjectFunctionality(files, request);
  assert.equal(result.ok, true, result.feedback);
});

test("accepts a data-driven Canvas surface created by local JavaScript", () => {
  const files = workingFiles.map(file => {
    if (file.path === "index.html") return { ...file, content: file.content.replace('<canvas id="performance-chart"></canvas>', '') };
    if (file.path === "app.js") return { ...file, content: file.content.replace(
      'const canvas = document.getElementById("performance-chart");',
      'const canvas = document.createElement("canvas"); canvas.id = "performance-chart"; document.body.appendChild(canvas);'
    ) };
    return file;
  });
  const result = auditStaticProjectFunctionality(files, request);
  assert.equal(result.ok, true, result.feedback);
});

test("rejects a decorative canvas with no data-driven drawing", () => {
  const files = workingFiles.map(file => file.path === "app.js"
    ? {...file, content: file.content.replace('students.forEach((student, index) => ctx.fillRect(index * 20, 0, 12, student.marks));', 'ctx.fillRect(0, 0, 12, 85);')}
    : file);
  const result = auditStaticProjectFunctionality(files, request);
  assert.ok(result.checks.some(item => item.id === "chart-implementation" && !item.passed));
});


test("recognizes camel-case event handlers and immutable collection updates", () => {
  const files = [
    { path: "index.html", content: '<html><body><button id="add-student-btn">Add</button><button id="edit-student-btn">Edit</button><button id="delete-student-btn">Delete</button><input id="search-input"><canvas id="performance-chart"></canvas><output id="avg-marks"></output><output id="total-students"></output><script src="app.js"></script></body></html>' },
    { path: "app.js", content: [
      'let students = [{id:1,name:"A",marks:80}];',
      'function render(list = students) { const avgMarks = list.reduce((sum, student) => sum + student.marks, 0) / Math.max(1, list.length); document.getElementById("avg-marks").textContent = avgMarks.toFixed(1); document.getElementById("total-students").textContent = students.length; const canvas = document.getElementById("performance-chart"); const ctx = canvas.getContext("2d"); ctx.clearRect(0,0,canvas.width,canvas.height); list.forEach((student,index) => ctx.fillRect(index * 20,0,12,student.marks)); }',
      'function handleAddStudent(student) { students = [...students, student]; render(); }',
      'const handleEditStudent = (id, patch) => { students = students.map(student => student.id === id ? {...student,...patch} : student); render(); };',
      'function handleDeleteStudent(id) { students = students.filter(student => student.id !== id); render(); }',
      'document.getElementById("add-student-btn").addEventListener("click", () => handleAddStudent({id:2,name:"B",marks:70}));',
      'document.getElementById("edit-student-btn").addEventListener("click", () => handleEditStudent(1,{marks:90}));',
      'document.getElementById("delete-student-btn").addEventListener("click", () => handleDeleteStudent(1));',
      'document.getElementById("search-input").addEventListener("input", event => render(students.filter(student => student.name.toLowerCase().includes(event.target.value.toLowerCase()))));'
    ].join("\\n") }
  ];
  const result = auditStaticProjectFunctionality(files,
    "Build an interactive Student Management Dashboard. Add, edit and delete students, search records, calculate average marks and total students, and display an interactive performance chart.");
  assert.equal(result.ok, true, result.feedback);
});


test("rejects an HTML stylesheet reference when styles.css is missing", () => {
  const files = [
    { path: "index.html", content: '<html><head><link rel="stylesheet" href="styles.css"><script src="app.js" defer></script></head><body><h1>Dashboard</h1></body></html>' },
    { path: "app.js", content: 'document.querySelector("h1").textContent = "Ready";' }
  ];
  const result = auditStaticProjectFunctionality(files, "Create a simple website.");
  assert.equal(result.ok, false);
  assert.ok(result.checks.some(item => item.id === "local-asset-references" && !item.passed));
  assert.match(result.feedback, /local stylesheet\/script file/i);
});

test("rejects invalid JavaScript syntax before artifact delivery", () => {
  const files = [
    { path: "index.html", content: '<html><head><script src="app.js"></script></head><body><h1>Broken</h1></body></html>' },
    { path: "app.js", content: "function broken( {" }
  ];
  const result = auditStaticProjectFunctionality(files, "Create a simple website.");
  assert.equal(result.ok, false);
  assert.ok(result.checks.some(item => item.id === "javascript-syntax" && !item.passed));
});

test("resolves nested local asset references relative to their HTML file", () => {
  const files = [
    { path: "pages/index.html", content: '<html><head><link rel="stylesheet" href="../styles/site.css"><script src="../scripts/app.js"></script></head><body><h1>Nested</h1></body></html>' },
    { path: "styles/site.css", content: "body { color: black; }" },
    { path: "scripts/app.js", content: "document.querySelector('h1');" }
  ];
  const result = auditStaticProjectFunctionality(files, "Create a simple website.");
  assert.equal(result.ok, true, result.feedback);
  assert.ok(result.checks.some(item => item.id === "local-asset-references" && item.passed));
});


test("rejects the reported const reassignment and missing DOM element defects", () => {
  const files = [
    { path: "index.html", content: '<html><head><link rel="stylesheet" href="styles.css"><script src="app.js"></script></head><body><section id="chart"></section></body></html>' },
    { path: "styles.css", content: "body { color: black; }" },
    { path: "app.js", content: 'const chartSurface = document.getElementById("chart"); chartSurface = document.createElementNS("svg"); document.getElementById("add-button").addEventListener("click", () => {}); function renderStudents(students = students) {}' }
  ];
  const result = auditStaticProjectFunctionality(files, "Create an interactive student management dashboard.");
  assert.equal(result.ok, false);
  assert.ok(result.checks.some(item => item.id === "dom-targets-exist" && !item.passed));
  assert.ok(result.checks.some(item => item.id === "obvious-runtime-defects" && !item.passed));
});


test("accepts delegated click handling on a component container", () => {
  const files = [
    { path: "index.html", content: '<html><body><section id="student-actions"><button id="add-student">Add</button><button id="edit-student">Edit</button></section><script src="app.js"></script></body></html>' },
    { path: "app.js", content: 'const actions = document.querySelector("#student-actions"); actions.addEventListener("click", event => { const button = event.target.closest("button"); if (!button) return; if (button.id === "add-student") addStudent(); if (button.id === "edit-student") editStudent(); }); function addStudent(){ students.push({name:"New",marks:0}); } function editStudent(){ const index = students.findIndex(item => item.id === "a"); if (index >= 0) students[index] = {...students[index], marks:90}; } const averageMarks = students.reduce((sum, item) => sum + item.marks, 0) / Math.max(1, students.length);' }
  ];
  const result = auditStaticProjectFunctionality(files, "Create an interactive student dashboard. Add and edit students and calculate average marks.");
  assert.equal(result.ok, true, result.feedback);
});

test("accepts camelCase operation names and querySelectorAll button wiring", () => {
  const files = [
    { path: "index.html", content: '<html><body><button id="add">Add</button><button id="edit">Edit</button><button id="delete">Delete</button><output>Average Marks</output><script src="app.js"></script></body></html>' },
    { path: "app.js", content: 'let students = [{id:1,marks:70}]; function handleAddStudent(){ students = [...students, {id:2,marks:80}]; } function handleEditStudent(id, updates){ const index = students.findIndex(item => item.id === id); if(index >= 0) students[index] = {...students[index], ...updates}; } function handleDeleteStudent(id){ students = students.filter(item => item.id !== id); } function calculateAverageMarks(){ return students.reduce((sum,item) => sum + item.marks,0) / Math.max(1,students.length); } document.querySelectorAll("button").forEach(button => button.addEventListener("click", event => { event.currentTarget.dataset.clicked = "true"; }));' }
  ];
  const result = auditStaticProjectFunctionality(files, "Create an interactive student management dashboard. Add, edit, delete students and calculate average marks.");
  assert.equal(result.ok, true, result.feedback);
});
