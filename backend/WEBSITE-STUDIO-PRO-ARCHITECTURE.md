# ASTRALORE Website Studio — Professional Architecture

## Product objective

Build a practical, extensible website-development studio that can create, edit, preview, validate, and export real websites. All capabilities must be presented inside ONE unified Web Development workspace/page. Internal services are modular engineering layers, not separate user-facing product pages. It must support multiple site categories and project types without pretending that unsupported runtimes already work.

## Non-negotiable product constraints

- Mandatory operating cost remains ₹0; no paid service or cloud account is required.
- Local-first by default. Project files and state remain on the user's device unless the user explicitly chooses an optional integration.
- No compulsory API keys or BYOK. Never place shared provider secrets in browser code.
- Preserve existing working features and legacy Behavior Passport functionality.
- Production remains untouched unless the user explicitly authorizes a production change.
- No fake controls, fake diagnostics, or claims of build/test success without evidence.
- Implement in small milestones with tests and verifiable acceptance criteria.

## Supported creation outcomes

- Business, landing, and SaaS websites.
- E-commerce storefronts and product catalogues (local/static workflows first).
- Dashboards and data-oriented applications.
- Documentation, knowledge bases, and blogs.
- Portfolios, creative sites, and campaign pages.
- Multi-page web applications.

## Unified Web Development workspace (single user-facing destination)

The user opens one Web Development workspace and stays there to create, structure, design, code, preview, validate, and deliver a website. Page management, visual editing, responsive controls, components/templates, assets, diagnostics, data tools, and export are integrated as contextual panels, tabs, inspectors, and workspace actions. Do not create separate standalone pages for these capabilities. The workspace should progressively reveal tools relevant to the selected project and current task while keeping the code editor and preview central.

## System architecture

```text
Studio Shell / Workspace
  ├── Project Engine + Virtual File System
  ├── Editor Engine
  ├── Visual Design Engine
  ├── Component + Template System
  ├── Asset + Content Engine
  ├── Preview + Runtime Engine
  ├── Quality + Developer Tools
  ├── Data + Backend Integration Layer
  └── Delivery / Export / Recovery Engine

Project Engine
  ├── Versioned project manifest
  ├── Canonical relative paths and folder tree
  ├── Typed text and binary assets
  ├── Safe create / move / rename / delete operations
  ├── Import conflict handling and validation
  └── Schema migration and recovery

Runtime Adapter Registry
  ├── Static HTML / CSS / JavaScript adapter
  ├── Vanilla multi-page / SPA adapter
  ├── React + Vite adapter (planned)
  ├── Vue + Vite adapter (planned)
  ├── Svelte + Vite adapter (planned)
  └── Other adapters only after runtime and export gates pass
```

## Core subsystem contracts

### 1. Studio shell and workspace

Owns navigation, project selection, panels, command surfaces, accessibility, responsive layout, and clear capability status. It must not own project parsing or runtime-specific behavior.

### 2. Project model and virtual file system

Owns a versioned project manifest, canonical normalized relative paths, folders, typed text/binary file records, safe operations, import validation, collision policy, storage migrations, and recovery. File operations must update references and open tabs consistently.

### 3. Project types and runtime adapters

Each adapter should declare its identity and supported capabilities and implement a contract equivalent to: detect project, validate project, enumerate entry points, resolve routes, resolve assets, prepare preview, collect diagnostics, and produce an export plan. An adapter must not advertise a runnable build unless its runtime is actually available.

### 4. Preview and runtime engine

Provides isolated preview execution, route-aware navigation, local asset resolution, responsive viewports, runtime error reporting, and explicit network restrictions. Validate all preview messages by source, origin, and message shape. Runtime isolation must not be weakened to make convenience features work.

### 5. Editor engine

Begins with the current local text editor behind an editor interface. A richer editor (for example Monaco or CodeMirror) may be integrated only after bundle size, license, offline behavior, accessibility, and performance are checked. Editing must preserve binary assets without interpreting them as text.

### 6. Visual design and component workflow

Provides page structure inspection, visual selection, style controls, responsive breakpoints, reusable components, tokens, and design systems. Visual changes must map to source files transparently and remain editable in code.

### 7. Asset and content engine

Manages images, fonts, icons, media, metadata, content collections, and local asset references. Preserve original bytes on import/export and provide useful diagnostics for missing or unsupported assets.

### 8. Quality and developer tools

Provides syntax and project diagnostics, route/link checks, accessibility checks, responsive checks, console output, and test workflows. Do not run arbitrary project commands in the privileged Studio page. Any future build execution must happen in an appropriately isolated, explicitly supported runtime.

### 9. Data and backend integrations

Start with local JSON/CSV data and clearly labelled mock data. Optional external APIs or backend integrations must be opt-in, explain network and credential requirements, and never embed secrets in exported browser bundles. Distinguish mock, local, and production-connected modes.

### 10. Delivery, export, and recovery

Provide faithful ZIP export, portable project metadata, import validation, collision resolution, backups/recovery, and clear runtime requirements. Export must not silently omit files or transform binary assets.

All workflows below happen within the same unified Web Development workspace; they are not separate product pages.

## User workflows

1. Create: choose blank, starter, or a supported project type.
2. Structure: create/import folders and files; manage pages and assets.
3. Build: edit code, compose reusable components, and optionally use visual controls.
4. Validate: inspect diagnostics, routes, assets, accessibility, and responsive layouts.
5. Preview: run the supported adapter in an isolated, route-aware preview.
6. Deliver: export the project and show any external runtime/deployment requirements honestly.

## Incremental implementation roadmap

### Milestone 0 — Baseline and project model

- Record current behavior and preserve IndexedDB projects and ZIP export.
- Introduce a versioned project manifest and canonical path utilities.
- Add tests for safe paths, collisions, folder derivation, and storage migration.

### Milestone 1 — Multi-page static website engine (first implementation target)

- Support multiple HTML entry pages and nested folders.
- Resolve relative links, stylesheets, scripts, images, fonts, and media against the correct source page.
- Intercept only safe same-project navigation links and load the matching project page in the preview.
- Preserve query strings and hash fragments; handle encoded paths and directory index rules.
- Prevent traversal outside the project and report missing/unsupported references.
- Add tests for root and nested routes, dot segments, query/hash, encoded paths, missing files, and traversal attempts.

### Milestone 2 — Professional editor

- Introduce an editor abstraction, language-aware editing, find/replace, formatting hooks, and robust tab state.
- Evaluate richer editor libraries only against offline, licensing, bundle, and accessibility requirements.

### Milestone 3 — Responsive and visual design tools

- Add device presets and custom viewport dimensions.
- Add DOM inspection and source-mapped visual selection/style editing.
- Provide breakpoint-aware design tokens and safe undo/redo.

### Milestone 4 — Components, templates, and design systems

- Build reusable components, page sections, templates, theme tokens, and site-wide design systems.
- Make template capabilities and dependencies explicit.

### Milestone 5 — Framework adapters

- Add React/Vite, Vue/Vite, and Svelte/Vite only with a working local or isolated build/preview runtime.
- Keep framework support separate from static HTML support and clearly label unsupported commands.

### Milestone 6 — Quality, testing, and data workflows

- Add route/link, accessibility, asset, responsive, and project validation.
- Add local JSON/CSV workflows and opt-in integrations with clear credential/network boundaries.

### Milestone 7 — Delivery and production hardening

- Validate import/export round trips, large project behavior, recovery, security boundaries, keyboard access, and browser compatibility.
- Add deployment guidance only; never deploy or modify production without explicit authorization.

## Acceptance gates

- Every milestone has focused automated tests and a documented manual browser workflow.
- Existing project persistence, binary asset handling, preview isolation, and ZIP export remain intact.
- Route resolution is deterministic and cannot escape the project root.
- Preview navigation never grants same-origin access to the Studio shell.
- All UI controls perform real actions or are clearly marked as planned and are not presented as active.
- A feature is not called complete until the relevant checks have actually run.

## First engineering slice

Implement and test the static multi-page route/path resolver as a small, isolated change. Then connect it to preview navigation and asset rewriting inside the existing unified Web Development workspace. Do not split page management into another page. Avoid introducing framework runtimes, cloud dependencies, or unrelated UI changes in this first slice.