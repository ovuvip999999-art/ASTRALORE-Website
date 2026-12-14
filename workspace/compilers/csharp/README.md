# ASTRA browser-local C# compiler

This folder is populated by `.github/workflows/astra-csharp-compiler.yml`.

- Compiler: Microsoft Roslyn 5.0, sourced from .NET SDK 10.0.100.
- Runtime: .NET 10 WebAssembly.
- Bridge: RoslynWeb, MIT licensed, pinned to source commit `c19ad8ee486e59061514697f8b63755cb6f1d300`.
- Execution: browser-local Web Worker and WebAssembly.
- Source handling: ASTRA passes source text to the local compiler worker; it does not send source to a remote compiler API.

The workflow builds the upstream bridge from source, runs its managed/runtime validation, then copies the runtime modules and generated `dist` assets here. Keep the upstream MIT license and third-party notices alongside the bundle.

ASTRA uses Roslyn to compile C# into real managed IL and the bridge's WebAssembly backend to execute the compiled program. The WebAssembly backend has a documented compatibility boundary; a successful C# compile does not guarantee every .NET API or IL instruction can execute in the browser. Unsupported constructs must return explicit diagnostics rather than silently falling back to the Mini interpreter.
