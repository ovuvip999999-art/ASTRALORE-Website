const COMPILER_URL = "https://cdn.jsdelivr.net/npm/typescript@5.7.3/lib/typescript.js";
const MAX_ANALYZED_FILE_BYTES = 1024 * 1024;
const MAX_ANALYZED_TOTAL_BYTES = 5 * 1024 * 1024;

const GLOBAL_SHIMS = `
interface Object {}
interface Function {}
interface CallableFunction extends Function {}
interface NewableFunction extends Function {}
interface IArguments { length: number; callee: Function; [index: number]: any; }
interface String { readonly length: number; charAt(pos: number): string; slice(start?: number, end?: number): string; substring(start: number, end?: number): string; toLowerCase(): string; toUpperCase(): string; trim(): string; trimStart(): string; trimEnd(): string; split(separator: string | RegExp): string[]; includes(search: string): boolean; startsWith(search: string): boolean; endsWith(search: string): boolean; indexOf(search: string): number; lastIndexOf(search: string): number; replace(search: string | RegExp, replacement: string): string; replaceAll(search: string, replacement: string): string; match(pattern: RegExp): RegExpMatchArray | null; matchAll(pattern: RegExp): Iterable<RegExpMatchArray>; padStart(length: number, fill?: string): string; padEnd(length: number, fill?: string): string; repeat(count: number): string; }
interface Number {}
interface Boolean {}
interface RegExp {}\ninterface RegExpMatchArray extends Array<string> { index?: number; input?: string; }
interface Array<T> {
  readonly length: number; [n: number]: T;
  push(...items: T[]): number; pop(): T | undefined; shift(): T | undefined;
  unshift(...items: T[]): number; map<U>(fn: (value: T, index: number, array: T[]) => U): U[];
  forEach(fn: (value: T, index: number, array: T[]) => void): void;
  filter(fn: (value: T, index: number, array: T[]) => unknown): T[];
  find(fn: (value: T, index: number, array: T[]) => unknown): T | undefined;
  includes(value: T): boolean; indexOf(value: T): number; slice(start?: number, end?: number): T[];
  join(separator?: string): string; sort(compare?: (a: T, b: T) => number): this;
}
interface ReadonlyArray<T> extends Array<T> {}
interface PromiseLike<T> { then<TResult1 = T, TResult2 = never>(onfulfilled?: ((value: T) => TResult1 | PromiseLike<TResult1>) | null, onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null): PromiseLike<TResult1 | TResult2>; }
interface Promise<T> extends PromiseLike<T> { catch<TResult = never>(onrejected?: ((reason: any) => TResult | PromiseLike<TResult>) | null): Promise<T | TResult>; finally(onfinally?: (() => void) | null): Promise<T>; }
interface PromiseConstructor { new <T>(executor: (resolve: (value: T | PromiseLike<T>) => void, reject: (reason?: any) => void) => void): Promise<T>; resolve<T>(value: T | PromiseLike<T>): Promise<T>; reject(reason?: any): Promise<never>; all<T>(values: readonly (T | PromiseLike<T>)[]): Promise<T[]>; }
declare var Promise: PromiseConstructor;
interface Map<K, V> { readonly size: number; get(key: K): V | undefined; set(key: K, value: V): this; has(key: K): boolean; delete(key: K): boolean; clear(): void; keys(): Iterable<K>; values(): Iterable<V>; entries(): Iterable<[K, V]>; forEach(callback: (value: V, key: K, map: Map<K, V>) => void): void; }
interface Set<T> { readonly size: number; add(value: T): this; has(value: T): boolean; delete(value: T): boolean; clear(): void; values(): Iterable<T>; keys(): Iterable<T>; entries(): Iterable<[T, T]>; forEach(callback: (value: T, key: T, set: Set<T>) => void): void; }
interface WeakMap<K extends object, V> { get(key: K): V | undefined; set(key: K, value: V): this; }
interface WeakSet<T extends object> { add(value: T): this; has(value: T): boolean; }
interface SymbolConstructor { readonly iterator: symbol; readonly asyncIterator: symbol; }
declare var Symbol: SymbolConstructor;
type PropertyKey = string | number | symbol;
type Record<K extends PropertyKey, T> = { [P in K]: T };
type Partial<T> = { [P in keyof T]?: T[P] };
type Required<T> = { [P in keyof T]-?: T[P] };
type Pick<T, K extends keyof T> = { [P in K]: T[P] };
type Omit<T, K extends keyof any> = Pick<T, Exclude<keyof T, K>>;
type Exclude<T, U> = T extends U ? never : T;
type Extract<T, U> = T extends U ? T : never;
type NonNullable<T> = T extends null | undefined ? never : T;
type ReturnType<T extends (...args: any) => any> = T extends (...args: any) => infer R ? R : any;
type Parameters<T extends (...args: any) => any> = T extends (...args: infer P) => any ? P : never;
type ConstructorParameters<T extends abstract new (...args: any) => any> = T extends abstract new (...args: infer P) => any ? P : never;
type InstanceType<T extends abstract new (...args: any) => any> = T extends abstract new (...args: any) => infer R ? R : any;
type Awaited<T> = T extends PromiseLike<infer U> ? Awaited<U> : T;
declare var console: any, document: any, window: any, navigator: any, globalThis: any, undefined: any;
declare var process: any, Buffer: any, module: any, exports: any, require: any;
declare var setTimeout: any, clearTimeout: any, setInterval: any, clearInterval: any;
declare var requestAnimationFrame: any, cancelAnimationFrame: any, queueMicrotask: any;
declare var fetch: any, alert: any, confirm: any, prompt: any, localStorage: any, sessionStorage: any, indexedDB: any;
declare var crypto: any, URL: any, URLSearchParams: any, TextEncoder: any, TextDecoder: any;
declare var Blob: any, File: any, FileReader: any, FormData: any, Headers: any, Request: any, Response: any, AbortController: any;
declare var DOMParser: any, MutationObserver: any, ResizeObserver: any, IntersectionObserver: any;
declare var HTMLElement: any, Element: any, Node: any, Event: any, CustomEvent: any, MouseEvent: any, KeyboardEvent: any;
declare var HTMLInputElement: any, HTMLButtonElement: any, HTMLCanvasElement: any, SVGElement: any, CSS: any;
declare var getComputedStyle: any, atob: any, btoa: any, performance: any, location: any, history: any, self: any;
declare var Worker: any, WebSocket: any, WebAssembly: any, structuredClone: any, Math: any, JSON: any, Date: any, Error: any, TypeError: any;
declare var RangeError: any, Map: any, Set: any, WeakMap: any, WeakSet: any, Reflect: any, Proxy: any, Intl: any, BigInt: any, Array: any, Object: any, String: any, Number: any, Boolean: any, RegExp: any;
declare namespace JSX { interface Element {} interface IntrinsicElements { [elementName: string]: any; } }
declare module "*" { const imported: any; export = imported; }
`;

const EXTENSIONS = /\.(?:[cm]?js|jsx|tsx?|d\.ts)$/i;
const normalize = value => String(value || "").replace(/\\/g, "/").replace(/^\.\//, "");
const bytes = value => new TextEncoder().encode(value).byteLength;

export async function loadTypeScriptCompiler(url = globalThis.ASTRA_TYPESCRIPT_COMPILER_URL || COMPILER_URL) {
  if (globalThis.ts && typeof globalThis.ts.createProgram === "function") return globalThis.ts;
  if (typeof document === "undefined") throw new Error("The browser compiler loader is unavailable.");
  if (!globalThis.__astraTypeScriptPromise) {
    globalThis.__astraTypeScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.crossOrigin = "anonymous";
      script.async = true;
      script.onload = () => {
        if (globalThis.ts && typeof globalThis.ts.createProgram === "function") resolve(globalThis.ts);
        else reject(new Error("The TypeScript compiler loaded without its compiler API."));
      };
      script.onerror = () => { globalThis.__astraTypeScriptPromise = null; reject(new Error("Could not load the TypeScript compiler. Check your connection and retry.")); };
      document.head.append(script);
    });
  }
  return globalThis.__astraTypeScriptPromise;
}

/**
 * TypeScript Compiler API analysis over in-memory project files.
 * Project source is never uploaded or executed. External packages are treated
 * as untyped unless their declaration files are included in the project.
 */
export function analyzeWithTypeScript(ts, inputFiles) {
  if (!ts || typeof ts.createProgram !== "function") throw new TypeError("A TypeScript Compiler API instance is required.");
  const sourceFiles = (Array.isArray(inputFiles) ? inputFiles : [])
    .filter(file => file && typeof file.path === "string" && typeof file.content === "string" && EXTENSIONS.test(file.path))
    .map(file => ({ path: normalize(file.path), content: file.content }));
  const diagnostics = [];
  let totalBytes = 0;
  const analyzed = [];

  for (const file of sourceFiles) {
    const size = bytes(file.content);
    if (size > MAX_ANALYZED_FILE_BYTES || totalBytes + size > MAX_ANALYZED_TOTAL_BYTES) {
      diagnostics.push({
        id: file.path + ":COMPILER_SIZE_LIMIT",
        path: file.path, line: 1, column: 1, offset: 0,
        code: "COMPILER_SIZE_LIMIT", severity: "warning",
        rule: "compiler/analysis-size-limit",
        message: "Compiler analysis skipped this file because the local analysis size limit was reached."
      });
      continue;
    }
    totalBytes += size;
    analyzed.push(file);
  }

  const virtualFiles = new Map([["/__astra_globals.d.ts", GLOBAL_SHIMS]]);
  for (const file of analyzed) virtualFiles.set("/" + file.path, file.content);
  const options = {
    allowJs: true,
    checkJs: true,
    noEmit: true,
    noLib: true,
    skipLibCheck: true,
    strict: false,
    noImplicitAny: false,
    noResolve: false,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    allowSyntheticDefaultImports: true,
    esModuleInterop: true,
    types: [],
    allowNonTsExtensions: true
  };
  const absolutePath = value => {
    const parts = [];
    for (const part of String(value || "").replace(/\\\\/g, "/").split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") parts.pop();
      else parts.push(part);
    }
    return "/" + parts.join("/");
  };
  const host = {
    getCurrentDirectory: () => "/",
    getCanonicalFileName: fileName => absolutePath(fileName),
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    getDefaultLibFileName: () => "/__astra_globals.d.ts",
    writeFile: () => {},
    fileExists: fileName => virtualFiles.has(absolutePath(fileName)),
    readFile: fileName => virtualFiles.get(absolutePath(fileName)),
    directoryExists: directoryName => {
      const prefix = absolutePath(directoryName).replace(/\/$/, "") + "/";
      return [...virtualFiles.keys()].some(fileName => fileName.startsWith(prefix));
    },
    getDirectories: () => [],
    realpath: fileName => absolutePath(fileName),
    getSourceFile: (fileName, languageVersion, onError) => {
      const path = absolutePath(fileName);
      const content = virtualFiles.get(path);
      if (content === undefined) {
        onError?.("Source file not found in the in-memory project: " + path);
        return undefined;
      }
      return ts.createSourceFile(path, content, languageVersion, true);
    },
    resolveModuleNames: (moduleNames, containingFile) => moduleNames.map(moduleName => {
      if (!moduleName.startsWith(".") && !moduleName.startsWith("/")) return undefined;
      const containingDirectory = absolutePath(containingFile).slice(0, absolutePath(containingFile).lastIndexOf("/") + 1);
      const base = moduleName.startsWith("/") ? absolutePath(moduleName) : absolutePath(containingDirectory + moduleName);
      const candidates = [base];
      if (!/\.[a-z0-9]+$/i.test(base)) {
        for (const extension of [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".d.ts"]) candidates.push(base + extension);
        for (const extension of [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".d.ts"]) candidates.push(base.replace(/\/$/, "") + "/index" + extension);
      }
      const resolvedFileName = candidates.find(candidate => virtualFiles.has(candidate));
      if (!resolvedFileName) return undefined;
      const extension = resolvedFileName.endsWith(".tsx") ? ts.Extension.Tsx
        : resolvedFileName.endsWith(".jsx") ? ts.Extension.Jsx
        : resolvedFileName.endsWith(".js") ? ts.Extension.Js
        : resolvedFileName.endsWith(".mjs") ? ts.Extension.Mjs
        : resolvedFileName.endsWith(".cjs") ? ts.Extension.Cjs
        : ts.Extension.Ts;
      return { resolvedFileName, extension, isExternalLibraryImport: false };
    })
  };

  const rootNames = ["/__astra_globals.d.ts", ...analyzed.map(file => "/" + file.path)];
  const program = ts.createProgram({ rootNames, options, host });
  const findings = ts.getPreEmitDiagnostics(program).filter(item => {
    if (!item.file || item.file.fileName === "/__astra_globals.d.ts") return false;
    if (item.code === 2318 || item.code === 6053 || item.code === 2688) return false;
    return item.category === ts.DiagnosticCategory.Error;
  });

  for (const item of findings) {
    const path = normalize(item.file.fileName).replace(/^\//, "");
    const source = item.file.text;
    const offset = Math.max(0, item.start || 0);
    const position = item.file.getLineAndCharacterOfPosition(offset);
    const message = ts.flattenDiagnosticMessageText(item.messageText, "\n");
    diagnostics.push({
      id: path + ":TS" + item.code + ":" + offset,
      path, line: position.line + 1, column: position.character + 1, offset,
      code: "TS" + item.code, severity: "error",
      rule: "typescript/compiler",
      message
    });
  }

  diagnostics.sort((a, b) => a.path.localeCompare(b.path) || a.offset - b.offset || a.code.localeCompare(b.code));
  return Object.freeze({
    engine: "TypeScript Compiler API",
    version: ts.version || "unknown",
    analyzedFiles: analyzed.length,
    diagnostics: Object.freeze(diagnostics),
    limitations: "External package declarations are not installed or fetched. Package imports are treated as untyped unless their declaration files are included in the project. This compiler pass does not execute source."
  });
}
