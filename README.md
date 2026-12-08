# PyStep

A zero-setup, in-browser Python execution visualizer with time-travel stepping and live variable inspection.

## Features

- **Time-travel debugging** — Play forward at adjustable speed (including instant mode), step forward line-by-line, or step backward through execution history.
- **Scope-accurate variable inspector** — View variables in the active stack frame as they are created or modified.
- **Interactive terminal `input()`** — Pause execution when `input()` or `sys.stdin` is requested and resume seamlessly once submitted.
- **Zero-build static architecture** — Runs entirely in the browser via [Pyodide](https://pyodide.org/) (CPython compiled to WebAssembly) and [CodeMirror 6](https://codemirror.net/) over native ES modules.

## Project Structure

```text
pystep/
├── index.html             # Markup, importmap, and module entry point
├── styles.css             # Theme variables, layout, and animations
├── py/
│   └── recorder.py        # Python sys.settrace execution recorder
├── js/
│   ├── main.js            # App bootstrap, parallel Pyodide/recorder init, UI wiring
│   ├── editor.js          # CodeMirror 6 setup & animated step line indicator
│   ├── player.js          # Recording cache, playback loop, step/reset state machine
│   ├── renderer.js        # Batched output rendering, O(1) step-back, variables pane
│   └── storage.js         # localStorage persistence & default example script
└── tests/
    └── test_recorder.py   # Unit tests for py/recorder.py
```

## Running Locally

Because native ES modules and `fetch("./py/recorder.py")` require HTTP, serve the directory with any static file server:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000` in your browser.

## Running Tests

```bash
python -m unittest discover -s tests -v
```
