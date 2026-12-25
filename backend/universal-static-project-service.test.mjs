import test from "node:test";
import assert from "node:assert/strict";
import { createStaticProjectArtifact } from "./universal-static-project-service.mjs";
import { auditStaticProjectFunctionality } from "./static-project-functionality-quality.mjs";
import { auditStaticProjectDesign } from "./static-project-design-quality.mjs";

test("creates a statically validated project without connected apps or external tools", async () => {
  let offeredTools = null;
  const result = await createStaticProjectArtifact({
    request: "Create a small static website",
    generatePlan: async ({ tools }) => {
      offeredTools = tools;
      return JSON.stringify({ steps: [
        { kind: "write_files", files: [
          { path: "index.html", content: '<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><h1>Welcome</h1></body></html>' },
          { path: "styles.css", content: ":root { --paper: #fffaf2; --ink: #24212a; --space: 1rem; } body { font-family: Georgia, serif; line-height: 1.6; } main { display: grid; gap: var(--space); } .card { border-radius: 1rem; box-shadow: 0 1rem 2rem rgba(0,0,0,.1); } .hero::before { content: none; background: radial-gradient(circle, #ddd, transparent); } @media (max-width: 700px) { main { display: flex; flex-direction: column; } }" }
        ] },
        { kind: "build" },
        { kind: "test" }
      ] });
    }
  });
  assert.deepEqual(offeredTools, []);
  assert.equal(result.ok, true);
  assert.equal(result.execution, "not-executed");
  assert.equal(result.artifact.entry, "index.html");
  assert.equal(result.artifact.files.length, 2);
  assert.equal(result.verification.artifactReady, true);
  assert.equal(result.diagnosticReport.status, "succeeded");
  assert.ok(result.diagnosticReport.timeline.some(item => item.stage === "PLANNING" && item.type === "MODEL_RESPONSE"));
});

test("rejects plans that try to invoke a connected tool", async () => {
  const result = await createStaticProjectArtifact({
    request: "Create a website",
    generatePlan: async () => JSON.stringify({ steps: [
      { kind: "tool", toolId: "github_list_repositories", input: {} },
      { kind: "write_files", files: [{ path: "index.html", content: "<h1>Hello</h1>" }] },
      { kind: "build" }, { kind: "test" }
    ] })
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /connected tools are not available/i);
});

test("fills in omitted static build and test stages for a source-only planner response", async () => {
  let offeredTools;
  const result = await createStaticProjectArtifact({
    request: "Create a simple HTML file with a heading, paragraph and working button.",
    generatePlan: async ({ tools }) => {
      offeredTools = tools;
      return JSON.stringify({ steps: [
        { kind: "write_files", files: [
          { path: "index.html", content: '<!doctype html><html><head><title>Simple page</title><link rel="stylesheet" href="styles.css"><script src="app.js" defer></script></head><body><main><h1>Hello</h1><p>A simple page.</p><button id="action" type="button">Click me</button><output id="result"></output></main></body></html>' },
          { path: "styles.css", content: ":root { --paper: #fffaf2; --ink: #24212a; --space: 1rem; } body { color: var(--ink); font-family: Georgia, serif; line-height: 1.6; background: linear-gradient(135deg, var(--paper), #eee2d8); } main { display: grid; gap: var(--space); max-width: 48rem; margin: 10vh auto; padding: 2rem; } button { padding: .8rem 1.2rem; border-radius: 999px; } @media (max-width: 700px) { main { margin: 1rem; } }" },
          { path: "app.js", content: 'document.querySelector("#action").addEventListener("click", () => { document.querySelector("#result").textContent = "Button works!"; });' }
        ] }
      ] });
    }
  });
  assert.deepEqual(offeredTools, []);
  assert.equal(result.ok, true);
  assert.equal(result.execution, "not-executed");
  assert.equal(result.artifact.files.length, 3);
  assert.equal(result.verification.artifactReady, true);
});


test("normalizes compact top-level file manifests into the static write pipeline", async () => {
  const result = await createStaticProjectArtifact({
    request: "Create a simple HTML file",
    generatePlan: async () => JSON.stringify({ files: [
      { path: "index.html", content: '<!doctype html><html><head><title>Hello</title><link rel="stylesheet" href="styles.css"></head><body><main><h1>Hello</h1><p>Welcome.</p></main></body></html>' },
      { path: "styles.css", content: ":root { --paper: #fffaf2; --ink: #24212a; --space: 1rem; } body { color: var(--ink); font-family: Georgia, serif; line-height: 1.6; background: linear-gradient(135deg, var(--paper), #eee2d8); } main { display: grid; gap: var(--space); max-width: 48rem; margin: 10vh auto; padding: 2rem; border-radius: 1.25rem; box-shadow: 0 1rem 2rem rgba(0,0,0,.1); } @media (max-width: 700px) { main { margin: 1rem; } }" }
    ], steps: [] })
  });
  assert.equal(result.ok, true);
  assert.equal(result.artifact.files.length, 2);
  assert.equal(result.verification.artifactReady, true);
});

test("reports an empty planner step list and identifies the missing file manifest", async () => {
  let calls = 0;
  const result = await createStaticProjectArtifact({
    request: "Create a small static website",
    generatePlan: async () => { calls++; return JSON.stringify({ steps: [] }); }
  });
  assert.equal(calls, 3);
  assert.equal(result.ok, false);
  assert.match(result.error, /no workflow steps returned/);
  assert.match(result.error, /source file entries: 0/);
  assert.ok(result.error.includes("ASTRA constructs write/build/test stages locally"));
});

test("recovers a valid static project on the third compact-prompt attempt", async () => {
  let calls = 0;
  const result = await createStaticProjectArtifact({
    request: "Create a small static website",
    generatePlan: async ({ request }) => {
      calls++;
      if (calls < 3) return JSON.stringify({ files: [] });
      assert.match(request, /FINAL COMPACT RECOVERY/);
      return JSON.stringify({ files: [
        { path: "index.html", content: '<!doctype html><html><head><title>Starter</title><link rel="stylesheet" href="styles.css"></head><body><main><h1>Starter</h1><p>Welcome to the project.</p></main></body></html>' },
        { path: "styles.css", content: ":root { --paper: #fffaf2; --ink: #24212a; --space: 1rem; } body { color: var(--ink); font-family: Georgia, serif; line-height: 1.6; background: linear-gradient(135deg, var(--paper), #eee2d8); } main { display: grid; gap: var(--space); max-width: 48rem; margin: 10vh auto; padding: 2rem; } @media (max-width: 700px) { main { margin: 1rem; } }" }
      ] });
    }
  });
  assert.equal(calls, 3);
  assert.equal(result.ok, true);
  assert.equal(result.artifact.files.length, 2);
  assert.equal(result.verification.artifactReady, true);
});

test("does not require or accept a connected app registry", async () => {
  const result = await createStaticProjectArtifact({
    request: "Create a page",
    generatePlan: async () => JSON.stringify({ steps: [
      { kind: "write_files", files: [{ path: "index.html", content: "<h1>Hello</h1>" }] },
      { kind: "build" }, { kind: "test" }
    ] })
  });
  assert.equal(result.ok, true);
});

test("automatically repairs interactive HTML into local HTML, CSS and JavaScript files", async () => {
  const plannerRequests = [];
  let call = 0;
  const result = await createStaticProjectArtifact({
    request: "Create an interactive calculator website with addition and subtraction.",
    generatePlan: async ({ request, tools }) => {
      plannerRequests.push(request);
      assert.deepEqual(tools, []);
      call++;
      const files = call === 1 ? [
        { path: "index.html", content: '<!doctype html><html><body><button onclick="calculate()">Add</button><script>function calculate(){}</script></body></html>' },
        { path: "styles.css", content: "button { padding: 1rem; }" }
      ] : [
        { path: "index.html", content: '<!doctype html><html><head><link rel="stylesheet" href="styles.css"><script src="app.js" defer></script></head><body><label for="a">First number</label><input id="a" type="number"><label for="b">Second number</label><input id="b" type="number"><button id="add">Add</button><output id="result"></output></body></html>' },
        { path: "styles.css", content: ":root { --paper: #fffaf2; --ink: #24212a; --accent: #8b3150; --space: 1rem; } body { color: var(--ink); font-family: Georgia, serif; font-size: 1rem; line-height: 1.6; background: linear-gradient(135deg, var(--paper), #f1e5dc); } body::before { content: \"\"; position: fixed; inset: 0; pointer-events: none; background: radial-gradient(circle at top right, rgba(139,49,80,.12), transparent 40%); } main { display: grid; gap: var(--space); } button { border-radius: 999px; box-shadow: 0 .5rem 1.5rem rgba(0,0,0,.12); } @media (max-width: 700px) { main { display: flex; flex-direction: column; } }" },
        { path: "app.js", content: 'document.querySelector("#add").addEventListener("click", () => { const a = Number(document.querySelector("#a").value); const b = Number(document.querySelector("#b").value); document.querySelector("#result").textContent = String(a + b); });' }
      ];
      return JSON.stringify({ steps: [
        { kind: "write_files", files },
        { kind: "build" },
        { kind: "test" }
      ] });
    }
  });
  assert.equal(call, 2);
  assert.match(plannerRequests[0], /STATIC WEBSITE FILE-SAFETY CONTRACT/);
  assert.match(plannerRequests[1], /REPAIR REQUIRED/);
  assert.equal(result.ok, true);
  assert.equal(result.artifact.files.length, 3);
  assert.equal(result.artifact.files.find(file => file.path === "app.js")?.content.includes("addEventListener"), true);
  assert.equal(result.artifact.files.find(file => file.path === "index.html")?.content.includes('src="app.js"'), true);
  assert.equal(result.execution, "not-executed");
});

test("repairs visually generic CSS and returns a passing design review", async () => {
  let attempts = 0;
  const generic = "body { color: #333; font-family: Arial; }";
  const result = await createStaticProjectArtifact({
    request: "Create a premium wedding invitation website",
    generatePlan: async ({ request }) => {
      attempts += 1;
      if (attempts === 2) assert.match(request, /VISUAL DESIGN REPAIR REQUIRED/);
      return JSON.stringify({ steps: [
        { kind: "write_files", files: [
          { path: "index.html", content: '<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><main><h1>Invitation</h1></main></body></html>' },
          { path: "styles.css", content: attempts === 1 ? generic : ":root { --paper: #fffaf2; --ink: #24212a; --space: 1rem; } body { font-family: Georgia, serif; line-height: 1.6; } main { display: grid; gap: var(--space); } .card { border-radius: 1rem; box-shadow: 0 1rem 2rem rgba(0,0,0,.1); } .hero::before { content: none; background: radial-gradient(circle, #ddd, transparent); } @media (max-width: 700px) { main { display: flex; flex-direction: column; } }" }
        ] },
        { kind: "build" }, { kind: "test" }
      ] });
    }
  });
  assert.equal(attempts, 2);
  assert.equal(result.ok, true);
  assert.equal(result.qualityReview.ok, true);
  assert.equal(result.qualityReview.score, 100);
});


test("normalizes files wrapped in a provider output envelope", async () => {
  const result = await createStaticProjectArtifact({
    request: "Create a simple static page",
    generatePlan: async () => JSON.stringify({ output: { result: { files: [
      { path: "index.html", content: '<!doctype html><html><head><title>Wrapped</title><link rel="stylesheet" href="styles.css"></head><body><main><h1>Wrapped manifest</h1><p>Works.</p></main></body></html>' },
      { path: "styles.css", content: ":root { --paper: #fffaf2; --ink: #24212a; --space: 1rem; } body { color: var(--ink); font-family: Georgia, serif; line-height: 1.6; background: linear-gradient(135deg, var(--paper), #eee2d8); } main { display: grid; gap: var(--space); max-width: 48rem; margin: 10vh auto; padding: 2rem; border-radius: 1.25rem; box-shadow: 0 1rem 2rem rgba(0,0,0,.1); } @media (max-width: 700px) { main { margin: 1rem; } }" }
    ] } } })
  });
  assert.equal(result.ok, true);
  assert.equal(result.artifact.files.length, 2);
});


test("retries a malformed targeted JavaScript repair and preserves current source context", async () => {
  const request = "Build an interactive Student Management Dashboard. Add, edit and delete students, search records, calculate average marks and total students, and display an interactive performance chart.";
  const html = '<!doctype html><html><head><title>Student Dashboard</title><link rel="stylesheet" href="styles.css"><script src="app.js" defer></script></head><body><main><h1>Student Dashboard</h1><input id="search-input" aria-label="Search students"><button id="add-student-btn">Add Student</button><button id="edit-student-btn">Edit Student</button><button id="delete-student-btn">Delete Student</button><canvas id="performance-chart"></canvas><output id="avg-marks"></output><output id="total-students"></output></main></body></html>';
  const css = ":root { --paper: #fffaf2; --ink: #24212a; --accent: #8b3150; --space: 1rem; } body { color: var(--ink); font-family: Georgia, serif; line-height: 1.6; background: linear-gradient(135deg, var(--paper), #eee2d8); } main { display: grid; gap: var(--space); max-width: 48rem; margin: 10vh auto; padding: 2rem; border-radius: 1.25rem; box-shadow: 0 1rem 2rem rgba(0,0,0,.1); } @media (max-width: 700px) { main { margin: 1rem; } }";
  const brokenJs = 'document.getElementById("add-student-btn").addEventListener("click", () => alert("Add Student Modal would open here."));';
  const goodJs = [
    'let students = [{id:1,name:"A",marks:80}];',
    'function render(list = students) { const avgMarks = list.reduce((sum, student) => sum + student.marks, 0) / Math.max(1, list.length); document.getElementById("avg-marks").textContent = avgMarks.toFixed(1); document.getElementById("total-students").textContent = students.length; const canvas = document.getElementById("performance-chart"); const ctx = canvas.getContext("2d"); ctx.clearRect(0,0,canvas.width,canvas.height); list.forEach((student,index) => ctx.fillRect(index * 20,0,12,student.marks)); }',
    'function handleAddStudent(student) { students.push(student); render(); }',
    'function handleEditStudent(id, patch) { const index = students.findIndex(student => student.id === id); if (index >= 0) students[index] = {...students[index], ...patch}; render(); }',
    'function handleDeleteStudent(id) { const index = students.findIndex(student => student.id === id); if (index >= 0) students.splice(index, 1); render(); }',
    'document.getElementById("add-student-btn").addEventListener("click", () => handleAddStudent({id:2,name:"B",marks:70}));',
    'document.getElementById("edit-student-btn").addEventListener("click", () => handleEditStudent(1,{marks:90}));',
    'document.getElementById("delete-student-btn").addEventListener("click", () => handleDeleteStudent(1));',
    'document.getElementById("search-input").addEventListener("input", event => render(students.filter(student => student.name.toLowerCase().includes(event.target.value.toLowerCase()))));',
    'render();'
  ].join("\n");
  const originalFiles = [
    {path:"index.html", content:html},
    {path:"styles.css", content:css},
    {path:"app.js", content:brokenJs}
  ];
  let call = 0;
  const repairRequests = [];
  const result = await createStaticProjectArtifact({
    request,
    generatePlan: async ({request: prompt}) => {
      call++;
      if (call <= 3) return JSON.stringify({files: originalFiles});
      repairRequests.push(prompt);
      if (call === 4) return '{"files":[{"path":"app.js","content":"function broken(){';
      return JSON.stringify({ files: [{ path: "app.js", content: goodJs }] });
    }
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(call, 5);
  assert.equal(repairRequests.length, 2);
  assert.match(repairRequests[0], /Existing JavaScript source/);
  assert.match(repairRequests[0], /one fenced JavaScript code block/i);
  assert.match(repairRequests[1], /FUNCTIONALITY-ONLY REPAIR RETRY/);
  assert.match(repairRequests[0], /STATIC GATE ACCEPTANCE REQUIREMENTS/);
  assert.match(repairRequests[0], /findIndex/);
  assert.match(repairRequests[0], /derive a named total\/count from the live collection/);
  assert.match(repairRequests[0], /addEventListener\('input'/);
  assert.match(repairRequests[0], /Do not merely call filter and discard its result/);
  assert.match(repairRequests[0], /draw data-derived bars\/points\/labels/);
  assert.match(repairRequests[0], /redraw after mutations/);
  assert.equal(result.artifact.files.find(file => file.path === "app.js").content, goodJs);
});

test("accepts a structured model response envelope containing a top-level file manifest", async () => {
  const result = await createStaticProjectArtifact({
    request: "Create a simple static page",
    generatePlan: async () => ({ response: JSON.stringify({files:[
      {path:"index.html",content:'<!doctype html><html><head><title>Structured</title><link rel="stylesheet" href="styles.css"></head><body><main><h1>Structured response</h1><p>Valid.</p></main></body></html>'},
      {path:"styles.css",content:":root { --paper: #fffaf2; --ink: #24212a; --space: 1rem; } body { color: var(--ink); font-family: Georgia, serif; line-height: 1.6; background: linear-gradient(135deg, var(--paper), #eee2d8); } main { display: grid; gap: var(--space); max-width: 48rem; margin: 10vh auto; padding: 2rem; border-radius: 1.25rem; box-shadow: 0 1rem 2rem rgba(0,0,0,.1); } @media (max-width: 700px) { main { margin: 1rem; } }"}
    ]}) })
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.artifact.files.length, 2);
});


test("accepts bare JavaScript source from targeted recovery when JSON formatting is omitted", async () => {
  const request = "Create an interactive student manager. Add students.";
  const html = '<!doctype html><html><head><title>Student manager</title><link rel="stylesheet" href="styles.css"><script src="app.js" defer></script></head><body><main><h1>Student manager</h1><label for="student-name">Student name</label><input id="student-name"><button id="add-student">Add student</button><ul id="student-list"></ul></main></body></html>';
  const css = ":root { --paper: #fffaf2; --ink: #24212a; --space: 1rem; } body { color: var(--ink); font-family: Georgia, serif; line-height: 1.6; background: linear-gradient(135deg, var(--paper), #eee2d8); } main { display: grid; gap: var(--space); max-width: 40rem; margin: 10vh auto; padding: 2rem; border-radius: 1rem; box-shadow: 0 1rem 2rem rgba(0,0,0,.1); } @media (max-width: 700px) { main { margin: 1rem; } }";
  const broken = 'document.getElementById("add-student").addEventListener("click", () => alert("Coming soon"));';
  const good = 'const students = []; const render = () => { document.getElementById("student-list").innerHTML = students.map(student => "<li>" + student + "</li>").join(""); }; function addStudent(name) { students.push(name); render(); } document.getElementById("add-student").addEventListener("click", () => { const name = document.getElementById("student-name").value.trim(); if (name) addStudent(name); });';
  let calls = 0;
  const result = await createStaticProjectArtifact({
    request,
    generatePlan: async ({request: prompt}) => {
      calls++;
      if (calls <= 3) return JSON.stringify({files:[
        {path:"index.html",content:html},{path:"styles.css",content:css},{path:"app.js",content:broken}
      ]});
      assert.match(prompt, /FUNCTIONALITY-ONLY REPAIR/);
      return good;
    }
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(calls, 4);
  assert.equal(result.artifact.files.find(file => file.path === "app.js").content, good);
});


test("normalizes a single top-level path/content object into a one-file manifest", async () => {
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Single file</title></head><body><main><h1>Single-file response</h1><p>The model returned one file object.</p></main></body></html>';
  const result = await createStaticProjectArtifact({
    request: "Create a plain informational HTML page.",
    generatePlan: async () => JSON.stringify({path:"index.html",content:html})
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.artifact.files.length, 1);
  assert.equal(result.artifact.files[0].path, "index.html");
  assert.equal(result.artifact.files[0].content, html);
});

test("normalizes a structured response envelope containing one path/content object", async () => {
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Nested single file</title></head><body><main><h1>Nested response</h1><p>The file object is nested in response.</p></main></body></html>';
  const result = await createStaticProjectArtifact({
    request: "Create a plain informational HTML page.",
    generatePlan: async () => ({response:{path:"index.html",content:html}})
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.artifact.files.length, 1);
  assert.equal(result.artifact.files[0].path, "index.html");
  assert.equal(result.artifact.files[0].content, html);
});

test("repairs missing stylesheet and JavaScript by regenerating the complete project manifest", async () => {
  const request = "Build a complete interactive Student Management Dashboard. Include Add, Edit, Delete, Search, total students, average marks, and a live performance chart.";
  const incompleteHtml = '<!doctype html><html lang="en"><head><title>Student Dashboard</title><link rel="stylesheet" href="styles.css"><script src="app.js" defer></script></head><body><main><h1>Student Dashboard</h1><input id="search-input" aria-label="Search students"><button id="add-student-btn">Add student</button><button id="edit-student-btn">Edit student</button><button id="delete-student-btn">Delete student</button><canvas id="performance-chart"></canvas><output id="avg-marks"></output><output id="total-students"></output></main></body></html>';
  const completeHtml = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Student Dashboard</title><script src="https://cdn.example.invalid/remote.js"></script></head><body><main><h1>Student Dashboard</h1><label for="student-name">Student name</label><input id="student-name"><label for="student-marks">Marks</label><input id="student-marks" type="number"><input id="search-input" aria-label="Search students"><button id="add-student-btn" onclick="bad()">Add student</button><button id="edit-student-btn">Edit student</button><button id="delete-student-btn">Delete student</button><a href="javascript:bad()">unsafe link</a><script>window.bad = true;</script><ul id="student-list"></ul><output id="avg-marks"></output><output id="total-students"></output><canvas id="performance-chart"></canvas></main></body></html>';
  const css = ':root { --paper:#f7f4ed; --ink:#222; --accent:#315b75; --space:1rem; } body { color:var(--ink); font-family:Arial,sans-serif; line-height:1.6; background:radial-gradient(circle at top right,#dce8ef,transparent 45%),var(--paper); } main { display:grid; gap:var(--space); max-width:60rem; margin:5vh auto; padding:2rem; background:white; border-radius:1rem; box-shadow:0 1rem 2rem rgba(0,0,0,.1); } button { border-radius:.6rem; padding:.7rem 1rem; } @media(max-width:700px) { main { margin:1rem; padding:1rem; } }';
  const js = [
    'let students = [{id:1,name:"Aarav",marks:80},{id:2,name:"Riya",marks:90}];',
    'function renderStudents(list = students) { document.getElementById("student-list").innerHTML = list.map(student => "<li>" + student.name + " — " + student.marks + "</li>").join(""); }',
    'function addStudent(student) { students.push(student); render(); }',
    'function editStudent(id, updates) { const index = students.findIndex(student => student.id === id); if (index >= 0) students[index] = {...students[index], ...updates}; render(); }',
    'function deleteStudent(id) { const index = students.findIndex(student => student.id === id); if (index >= 0) students.splice(index, 1); render(); }',
    'function searchStudents(query) { const filtered = students.filter(student => student.name.toLowerCase().includes(query.toLowerCase())); renderStudents(filtered); }',
    'function calculateAverage() { const average = students.length ? students.reduce((sum, student) => sum + student.marks, 0) / students.length : 0; document.getElementById("avg-marks").textContent = "Average: " + average.toFixed(1); }',
    'function calculateTotal() { const total = students.length; document.getElementById("total-students").textContent = "Total students: " + total; }',
    'function drawChart() { const canvas = document.getElementById("performance-chart"); const ctx = canvas.getContext("2d"); ctx.clearRect(0,0,canvas.width,canvas.height); students.forEach((student,index) => { ctx.fillRect(index * 35, canvas.height - student.marks, 24, student.marks); }); }',
    'function render() { renderStudents(); calculateAverage(); calculateTotal(); drawChart(); }',
    'document.getElementById("add-student-btn").addEventListener("click", () => addStudent({id:Date.now(),name:document.getElementById("student-name").value,marks:Number(document.getElementById("student-marks").value)}));',
    'document.getElementById("edit-student-btn").addEventListener("click", () => { if (students.length) editStudent(students[0].id,{name:document.getElementById("student-name").value,marks:Number(document.getElementById("student-marks").value)}); });',
    'document.getElementById("delete-student-btn").addEventListener("click", () => { if (students.length) deleteStudent(students[0].id); });',
    'document.getElementById("search-input").addEventListener("input", event => searchStudents(event.target.value));',
    'render();'
  ].join("\n");
  let calls = 0;
  const prompts = [];
  const result = await createStaticProjectArtifact({
    request,
    generatePlan: async ({request: prompt}) => {
      calls++;
      prompts.push(prompt);
      if (calls <= 3) return JSON.stringify({files:[{path:"index.html",content:incompleteHtml}]});
      assert.match(prompt, /GENERATE ONE REQUIRED PROJECT FILE/);
      assert.match(prompt, /single requested file/);
      if (prompt.includes("— index.html")) return "```html\n" + completeHtml + "\n```";
      if (prompt.includes("— styles.css")) return "```css\n" + css + "\n```";
      if (prompt.includes("— app.js")) return "```javascript\n" + js + "\n```";
      throw new Error("Unexpected repair target in prompt.");
    }
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(calls, 6);
  assert.equal(result.artifact.files.length, 3);
  assert.ok(result.artifact.files.some(file => file.path === "styles.css"));
  assert.ok(result.artifact.files.some(file => file.path === "app.js"));
  assert.equal(result.functionalityReview.ok, true);
  const repairedHtml = result.artifact.files.find(file => file.path === "index.html").content;
  assert.doesNotMatch(repairedHtml, /onclick\s*=|<script>window\.bad|cdn\.example\.invalid|javascript:/i);
  assert.match(repairedHtml, /href="styles\.css"/);
  assert.match(repairedHtml, /src="app\.js" defer/);
});


test("uses a targeted CSS-only repair when all full-project design retries remain visually weak", async () => {
  let calls = 0;
  const requests = [];
  const files = [
    { path: "index.html", content: '<!doctype html><html lang="en"><head><title>Studio</title><link rel="stylesheet" href="styles.css"></head><body><main><section class="hero"><h1>Studio</h1><p>Welcome to the studio.</p></section><article class="card"><h2>Our work</h2></article></main></body></html>' },
    { path: "styles.css", content: "body { color: #333; font-family: Arial; }" }
  ];
  const polishedCss = `:root { --ink: #18202c; --paper: #f4f1eb; --surface: rgba(255,255,255,.86); --accent: #a45c42; --space: clamp(1rem, 3vw, 2rem); }
* { box-sizing: border-box; }
body { margin: 0; color: var(--ink); background: radial-gradient(circle at 90% 8%, rgba(164,92,66,.18), transparent 32%), linear-gradient(135deg, #f4f1eb, #e8edf0); font-family: Georgia, serif; font-size: 1rem; line-height: 1.65; }
main { display: grid; gap: var(--space); width: min(100% - 2rem, 70rem); margin: clamp(2rem, 8vh, 6rem) auto; }
.hero, .card { padding: clamp(1.5rem, 4vw, 3rem); border: 1px solid rgba(24,32,44,.1); border-radius: 1.5rem; background: var(--surface); box-shadow: 0 1.5rem 4rem rgba(24,32,44,.12); }
h1 { font-size: clamp(2.5rem, 7vw, 5rem); line-height: 1.05; letter-spacing: -.04em; }
.hero::before { content: ""; display: block; width: 4rem; height: .25rem; margin-bottom: 1.5rem; border-radius: 99px; background: linear-gradient(90deg, var(--accent), transparent); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 3px; }
@media (max-width: 700px) { main { width: min(100% - 1rem, 70rem); margin: 1rem auto; } .hero, .card { border-radius: 1rem; } }`;
  const result = await createStaticProjectArtifact({
    request: "Create a polished studio landing page.",
    generatePlan: async ({ request }) => {
      calls++;
      requests.push(request);
      if (calls <= 3) return JSON.stringify({ files });
      assert.match(request, /VISUAL DESIGN-ONLY REPAIR/);
      assert.match(request, /Preserve the existing HTML structure/);
      return "```css\\n" + polishedCss + "\\n```";
    }
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(calls, 4);
  assert.equal(result.qualityReview.ok, true);
  assert.equal(result.artifact.files.find(file => file.path === "styles.css").content, polishedCss);
  assert.equal(result.artifact.files.find(file => file.path === "index.html").content, files[0].content);
});


test("returns a structured diagnostic report when the planner repeatedly violates the manifest contract", async () => {
  const result = await createStaticProjectArtifact({
    request: "Create a small static website",
    diagnosticId: "static-diagnostic-regression",
    generatePlan: async () => JSON.stringify({ files: [] })
  });
  assert.equal(result.ok, false);
  assert.equal(result.diagnosticId, "static-diagnostic-regression");
  assert.equal(result.diagnosticReport.primaryFailure.code, "PLANNER_OUTPUT_CONTRACT_MISMATCH");
  assert.ok(result.diagnosticReport.timeline.some(item => item.code === "INVALID_MANIFEST"));
  assert.ok(result.diagnosticReport.recommendations.some(item => item.includes("parser")));
  assert.equal(JSON.stringify(result.diagnosticReport).includes("files: []"), false);
});

test("accepts common provider response envelopes while preserving the static manifest contract", async () => {
  const { parseStaticProjectModelResponse } = await import("./universal-static-project-service.mjs");
  const manifest = { files: [{ path: "index.html", content: "<!doctype html><title>Provider envelope</title>" }] };
  const json = JSON.stringify(manifest);
  const responses = [
    { response: json },
    { choices: [{ message: { content: json } }] },
    { candidates: [{ content: { parts: [{ text: json }] } }] },
    { output: [{ content: [{ type: "output_text", text: json }] }] },
    { content: [{ type: "text", text: json }] }
  ];
  for (const response of responses) assert.deepEqual(parseStaticProjectModelResponse(response), manifest);
  assert.throws(() => parseStaticProjectModelResponse("not json"), /complete valid JSON plan/);
});

test("terminal recovery failure outranks a transient planner parse error in diagnostics", async () => {
  const { createStaticProjectDiagnosticRecorder } = await import("./static-project-diagnostics.mjs");
  const recorder = createStaticProjectDiagnosticRecorder({ diagnosticId: "terminal-priority-regression" });
  recorder.record({ stage: "PLANNING", type: "PARSE_ERROR", ok: false, attempt: 1, code: "INVALID_MANIFEST" });
  recorder.record({ stage: "FUNCTIONALITY_AUDIT", type: "QUALITY_CHECKS", ok: false, failedCheckIds: ["EDIT_OPERATION", "CALCULATION_OPERATION"] });
  recorder.record({ stage: "DESIGN_RECOVERY", type: "REPAIR_VALIDATION", ok: false, failedCheckIds: ["DESIGN_TOKENS", "TYPOGRAPHIC_HIERARCHY"] });
  const report = recorder.buildReport({ finalCode: "STATIC_PROJECT_INTEGRITY_FAILED", finalError: "Recovery failed its final design review." });
  assert.equal(report.primaryFailure.code, "PROJECT_INTEGRITY_GATE_FAILURE");
  assert.equal(report.primaryFailure.stage, "RECOVERY");
  assert.deepEqual(report.latestFailedChecks.ids, ["DESIGN_TOKENS", "TYPOGRAPHIC_HIERARCHY"]);
  assert.equal(report.historicalPlannerFailures.length, 1);
});

test("recovery failures are not mislabeled as HTML safety violations", async () => {
  const { createStaticProjectDiagnosticRecorder } = await import("./static-project-diagnostics.mjs");
  const recorder = createStaticProjectDiagnosticRecorder();
  recorder.record({ stage: "RECOVERY", type: "REPAIR_ATTEMPT", ok: false, code: "FULL_PROJECT_REPAIR_FAILED", message: "Functionality review failed: event handlers are missing." });
  const report = recorder.buildReport({ finalCode: "STATIC_PROJECT_INTEGRITY_FAILED", finalError: "Functionality recovery failed." });
  assert.notEqual(report.primaryFailure.code, "STATIC_SOURCE_SAFETY_REJECTION");
  assert.equal(report.primaryFailure.code, "PROJECT_INTEGRITY_GATE_FAILURE");
});

test("continues to targeted JavaScript repair when full-project recovery fixes assets but misses behaviors", async () => {
  const request = "Build an interactive Student Management Dashboard with Add, Edit, Delete, Search, total students, average marks, and a live performance chart.";
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Student Dashboard</title><link rel="stylesheet" href="styles.css"><script src="app.js" defer></script></head><body><main><h1>Student Dashboard</h1><label for="student-name">Student name</label><input id="student-name"><label for="student-marks">Marks</label><input id="student-marks" type="number"><label for="search-input">Search</label><input id="search-input"><button id="add-student-btn">Add</button><button id="edit-student-btn">Edit</button><button id="delete-student-btn">Delete</button><ul id="student-list"></ul><output id="avg-marks"></output><output id="total-students"></output><canvas id="performance-chart" width="600" height="260"></canvas></main></body></html>';
  const css = ':root { --ink:#18202c; --paper:#f4f1eb; --surface:rgba(255,255,255,.9); --accent:#a45c42; --space:clamp(1rem,3vw,2rem); }\n* { box-sizing:border-box; }\nbody { margin:0; color:var(--ink); background:radial-gradient(circle at 90% 8%,rgba(164,92,66,.18),transparent 32%),linear-gradient(135deg,#f4f1eb,#e8edf0); font-family:Georgia,serif; font-size:1rem; line-height:1.65; }\nmain { display:grid; gap:var(--space); width:min(100% - 2rem,70rem); margin:clamp(2rem,8vh,6rem) auto; padding:2rem; border:1px solid rgba(24,32,44,.1); border-radius:1.5rem; background:var(--surface); box-shadow:0 1.5rem 4rem rgba(24,32,44,.12); }\nh1 { font-size:clamp(2.5rem,7vw,5rem); line-height:1.05; letter-spacing:-.04em; }\nmain::before { content:""; display:block; width:4rem; height:.25rem; border-radius:99px; background:linear-gradient(90deg,var(--accent),transparent); }\n:focus-visible { outline:3px solid var(--accent); outline-offset:3px; }\n@media(max-width:700px) { main { width:min(100% - 1rem,70rem); margin:1rem auto; padding:1rem; } }';
  const incompleteJs = 'let students = [{id:1,name:"Aarav",marks:80}];\nfunction renderStudents(list = students) { document.getElementById("student-list").innerHTML = list.map(student => "<li>" + student.name + "</li>").join(""); }\nfunction addStudent(student) { students.push(student); render(); }\nfunction deleteStudent(id) { const index = students.findIndex(student => student.id === id); if (index >= 0) students.splice(index, 1); render(); }\nfunction searchStudents(query) { renderStudents(students.filter(student => student.name.toLowerCase().includes(query.toLowerCase()))); }\nfunction calculateTotal() { document.getElementById("total-students").textContent = students.length; }\nfunction render() { renderStudents(); calculateTotal(); }\ndocument.getElementById("add-student-btn").addEventListener("click", () => addStudent({id:Date.now(),name:document.getElementById("student-name").value,marks:Number(document.getElementById("student-marks").value)}));\ndocument.getElementById("delete-student-btn").addEventListener("click", () => { if (students.length) deleteStudent(students[0].id); });\ndocument.getElementById("search-input").addEventListener("input", event => searchStudents(event.target.value));\nrender();';
  const repairedJs = 'let students = [{id:1,name:"Aarav",marks:80},{id:2,name:"Riya",marks:90}];\nfunction renderStudents(list = students) { document.getElementById("student-list").innerHTML = list.map(student => "<li>" + student.name + " — " + student.marks + "</li>").join(""); }\nfunction addStudent(student) { students.push(student); render(); }\nfunction editStudent(id, updates) { const index = students.findIndex(student => student.id === id); if (index >= 0) students[index] = {...students[index], ...updates}; render(); }\nfunction deleteStudent(id) { const index = students.findIndex(student => student.id === id); if (index >= 0) students.splice(index, 1); render(); }\nfunction searchStudents(query) { renderStudents(students.filter(student => student.name.toLowerCase().includes(query.toLowerCase()))); }\nfunction calculateAverage() { const average = students.length ? students.reduce((sum, student) => sum + student.marks, 0) / students.length : 0; document.getElementById("avg-marks").textContent = average.toFixed(1); }\nfunction calculateTotal() { const total = students.length; document.getElementById("total-students").textContent = total; }\nfunction drawChart() { const canvas = document.getElementById("performance-chart"); const ctx = canvas.getContext("2d"); ctx.clearRect(0,0,canvas.width,canvas.height); students.forEach((student,index) => { ctx.fillRect(index * 35, canvas.height - student.marks, 24, student.marks); }); }\nfunction render() { renderStudents(); calculateAverage(); calculateTotal(); drawChart(); }\ndocument.getElementById("add-student-btn").addEventListener("click", () => addStudent({id:Date.now(),name:document.getElementById("student-name").value,marks:Number(document.getElementById("student-marks").value)}));\ndocument.getElementById("edit-student-btn").addEventListener("click", () => { if (students.length) editStudent(students[0].id,{name:document.getElementById("student-name").value,marks:Number(document.getElementById("student-marks").value)}); });\ndocument.getElementById("delete-student-btn").addEventListener("click", () => { if (students.length) deleteStudent(students[0].id); });\ndocument.getElementById("search-input").addEventListener("input", event => searchStudents(event.target.value));\nrender();';
  const fence = String.fromCharCode(96).repeat(3);
  let calls = 0;
  const result = await createStaticProjectArtifact({
    request,
    generatePlan: async ({ request: prompt }) => {
      calls++;
      if (calls <= 3) return JSON.stringify({ files: [{ path: "index.html", content: '<!doctype html><html lang="en"><head><title>Incomplete</title><link rel="stylesheet" href="styles.css"><script src="app.js" defer></script></head><body><main><h1>Student Dashboard</h1><button id="add-student-btn">Add</button><button id="edit-student-btn">Edit</button><button id="delete-student-btn">Delete</button><input id="search-input"><canvas id="performance-chart"></canvas><output id="avg-marks"></output><output id="total-students"></output></main></body></html>' }] });
      if (prompt.includes("GENERATE ONE REQUIRED PROJECT FILE")) {
        if (prompt.includes("— index.html")) return fence + "html\n" + html + "\n" + fence;
        if (prompt.includes("— styles.css")) return fence + "css\n" + css + "\n" + fence;
        if (prompt.includes("— app.js")) return fence + "javascript\n" + incompleteJs + "\n" + fence;
      }
      if (prompt.includes("FUNCTIONALITY-ONLY REPAIR")) return fence + "javascript\n" + repairedJs + "\n" + fence;
      throw new Error("Unexpected generation request.");
    }
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(calls, 7);
  assert.equal(result.functionalityReview.ok, true);
  assert.equal(result.artifact.files.length, 3);
  assert.match(result.artifact.files.find(file => file.path === "app.js").content, /function editStudent/);
});


test("functionality quality gate catches destructive table rendering and recursive or unsafe delete handlers", () => {
  const html = '<!doctype html><html><body><table><tbody id="student-table"><tr><td><input id="new-name"></td></tr></tbody></table><button id="delete">Delete</button><a href="#" data-action="settings">Settings</a></body></html>';
  const js = [
    'const studentTable = document.getElementById("student-table");',
    'function renderStudents() { studentTable.innerHTML = ""; }',
    'const deleteButton = document.getElementById("delete");',
    'deleteButton.addEventListener("click", function() { deleteButton.click(); });',
    'function removeStudent(student) { students.splice(students.indexOf(student), 1); }'
  ].join("\n");
  const review = auditStaticProjectFunctionality([
    { path: "index.html", content: html },
    { path: "styles.css", content: "body { display:grid; }" },
    { path: "app.js", content: js }
  ], "Build a student management dashboard with delete and navigation actions.");
  const failed = new Set(review.checks.filter(item => !item.passed).map(item => item.id));
  assert.ok(failed.has("form-controls-survive-render"));
  assert.ok(failed.has("no-recursive-click-handlers"));
  assert.ok(failed.has("safe-delete-index"));
  assert.ok(failed.has("navigation-actions-wired"));
});

test("functionality quality gate accepts guarded deletes and forms outside rendered table bodies", () => {
  const html = '<!doctype html><html><body><form id="student-form"><input id="new-name"></form><table><tbody id="student-table"></tbody></table><button id="delete">Delete</button></body></html>';
  const js = [
    'function renderStudents() { document.getElementById("student-table").innerHTML = ""; }',
    'function removeStudent(id) { const index = students.findIndex(item => item.id === id); if (index >= 0) students.splice(index, 1); }',
    'document.getElementById("delete").addEventListener("click", () => removeStudent(1));'
  ].join("\n");
  const review = auditStaticProjectFunctionality([
    { path: "index.html", content: html },
    { path: "styles.css", content: "body { display:grid; }" },
    { path: "app.js", content: js }
  ], "Build a student dashboard with delete.");
  assert.equal(review.checks.find(item => item.id === "form-controls-survive-render")?.passed, true);
  assert.equal(review.checks.find(item => item.id === "no-recursive-click-handlers")?.passed, true);
  assert.equal(review.checks.find(item => item.id === "safe-delete-index")?.passed, true);
});


test("design quality audit rejects placeholder image assets and resolves nested stylesheet paths", () => {
  const files = [
    { path: "styles.css", content: ":root { --ink:#18202c; --paper:#f4f1eb; --space:1rem; } body { display:grid; color:var(--ink); font-family:Arial,sans-serif; line-height:1.6; background-image:url('https://example.com/pattern.png'); } main { border-radius:1rem; box-shadow:0 1rem 2rem rgba(0,0,0,.1); } @media(max-width:700px){main{display:flex;}}" },
    { path: "pages/index.html", content: '<!doctype html><html><head><link rel="stylesheet" href="../styles.css"></head><body><main><h1>Dashboard</h1></main></body></html>' }
  ];
  const review = auditStaticProjectDesign(files);
  assert.equal(review.ok, false);
  assert.equal(review.checks.find(item => item.label === "usable non-placeholder visual assets")?.passed, false);
  assert.deepEqual(review.checks.filter(item => item.label === "design tokens" || item.label === "layout system").map(item => item.passed), [true,true]);
});

test("design quality audit accepts a polished local stylesheet linked from a nested entry", () => {
  const files = [
    { path: "styles.css", content: ":root { --ink:#18202c; --paper:#f4f1eb; --space:1rem; } body { display:grid; color:var(--ink); font-family:Arial,sans-serif; line-height:1.6; background:linear-gradient(135deg,#f4f1eb,#e8edf0); } main { border-radius:1rem; box-shadow:0 1rem 2rem rgba(0,0,0,.1); } @media(max-width:700px){main{display:flex;}}" },
    { path: "pages/index.html", content: '<!doctype html><html><head><link rel="stylesheet" href="../styles.css"></head><body><main><h1>Dashboard</h1></main></body></html>' }
  ];
  const review = auditStaticProjectDesign(files);
  assert.equal(review.ok, true, review.feedback);
});


test("full-project recovery generates JavaScript before HTML and reconciles every static DOM selector", async () => {
  const request = "Build an interactive Student Management Dashboard with Add, Edit, Delete, Search, class filter, total students, average marks, and a live performance chart.";
  const incompleteHtml = '<!doctype html><html><head><title>Incomplete</title></head><body><main><h1>Students</h1></main></body></html>';
  const css = ':root { --ink:#18202c; --paper:#f4f1eb; --space:1rem; } * { box-sizing:border-box; } body { margin:0; color:var(--ink); background:linear-gradient(135deg,#f4f1eb,#e8edf0); font-family:Arial,sans-serif; line-height:1.6; } main { display:grid; gap:var(--space); width:min(100% - 2rem,70rem); margin:2rem auto; padding:2rem; border-radius:1rem; box-shadow:0 1rem 2rem rgba(0,0,0,.1); } @media(max-width:700px){main{width:min(100% - 1rem,70rem);padding:1rem;}}';
  const js = [
    'let students = [{id:1,name:"Aarav",marks:80,className:"12A"}];',
    'function renderStudents(list = students) { document.getElementById("student-list").innerHTML = list.map(student => "<li>" + student.name + "</li>").join(""); }',
    'function addStudent(student) { students.push(student); render(); }',
    'function editStudent(id, updates) { const index = students.findIndex(student => student.id === id); if (index >= 0) students[index] = {...students[index], ...updates}; render(); }',
    'function deleteStudent(id) { const index = students.findIndex(student => student.id === id); if (index >= 0) students.splice(index, 1); render(); }',
    'function applyFilters() { const query = document.getElementById("search-input").value.toLowerCase(); const selectedClass = document.getElementById("class-filter-input").value; renderStudents(students.filter(student => student.name.toLowerCase().includes(query) && (!selectedClass || student.className === selectedClass))); }',
    'function calculateAverage() { const average = students.length ? students.reduce((sum, student) => sum + student.marks, 0) / students.length : 0; document.getElementById("avg-marks").textContent = average.toFixed(1); }',
    'function calculateTotal() { document.getElementById("total-students").textContent = students.length; }',
    'function drawChart() { const canvas = document.getElementById("performance-chart"); const ctx = canvas.getContext("2d"); ctx.clearRect(0,0,canvas.width,canvas.height); students.forEach((student,index) => { ctx.fillRect(index * 35, canvas.height - student.marks, 24, student.marks); }); }',
    'function render() { applyFilters(); calculateAverage(); calculateTotal(); drawChart(); }',
    'document.getElementById("add-student-btn").addEventListener("click", () => addStudent({id:Date.now(),name:document.getElementById("student-name").value,marks:Number(document.getElementById("student-marks").value),className:document.getElementById("class-filter-input").value}));',
    'document.getElementById("edit-student-btn").addEventListener("click", () => { if (students.length) editStudent(students[0].id,{name:document.getElementById("student-name").value,marks:Number(document.getElementById("student-marks").value)}); });',
    'document.getElementById("delete-student-btn").addEventListener("click", () => { if (students.length) deleteStudent(students[0].id); });',
    'document.getElementById("search-input").addEventListener("input", applyFilters);',
    'document.getElementById("class-filter-input").addEventListener("input", applyFilters);',
    'render();'
  ].join("\\n");
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Student Dashboard</title></head><body><main><h1>Student Dashboard</h1><label for="student-name">Name</label><input id="student-name"><label for="student-marks">Marks</label><input id="student-marks" type="number"><label for="search-input">Search</label><input id="search-input"><label for="class-filter-input">Class</label><select id="class-filter-input"><option value="">All classes</option><option value="12A">12A</option></select><button id="add-student-btn">Add</button><button id="edit-student-btn">Edit</button><button id="delete-student-btn">Delete</button><ul id="student-list"></ul><output id="avg-marks"></output><output id="total-students"></output><canvas id="performance-chart" width="600" height="260"></canvas></main></body></html>';
  const fence = String.fromCharCode(96).repeat(3);
  const generatedTargets = [];
  let calls = 0;
  const result = await createStaticProjectArtifact({
    request,
    generatePlan: async ({ request: prompt }) => {
      calls++;
      if (calls <= 3) return JSON.stringify({ files: [{ path: "index.html", content: incompleteHtml }] });
      if (!prompt.includes("GENERATE ONE REQUIRED PROJECT FILE")) throw new Error("Unexpected recovery prompt.");
      if (prompt.includes("— styles.css")) { generatedTargets.push("styles.css"); return fence + "css\\n" + css + "\\n" + fence; }
      if (prompt.includes("— app.js")) { generatedTargets.push("app.js"); return fence + "javascript\\n" + js + "\\n" + fence; }
      if (prompt.includes("— index.html")) {
        generatedTargets.push("index.html");
        assert.match(prompt, /EVERY static getElementById\\/querySelector selector/);
        assert.match(prompt, /class-filter-input/);
        return fence + "html\\n" + html + "\\n" + fence;
      }
      throw new Error("Unknown repair target.");
    }
  });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(generatedTargets, ["styles.css", "app.js", "index.html"]);
  assert.equal(result.functionalityReview.ok, true);
  const finalHtml = result.artifact.files.find(file => file.path === "index.html").content;
  assert.match(finalHtml, /id="search-input"/);
  assert.match(finalHtml, /id="class-filter-input"/);
  assert.match(finalHtml, /href="styles.css"/);
  assert.match(finalHtml, /src="app.js" defer/);
});
