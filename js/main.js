import { storage } from "./storage.js";
import { createEditor } from "./editor.js";
import { createRenderer } from "./renderer.js";
import { createPlayer } from "./player.js";

const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.26.2/full/";

const editorHost = document.getElementById("editor");
const outputEl = document.getElementById("output");
const outputWrap = document.getElementById("outputWrap");
const varsEl = document.getElementById("vars");
const runBtn = document.getElementById("runBtn");
const stepBackBtn = document.getElementById("stepBackBtn");
const stepBtn = document.getElementById("stepBtn");
const resetBtn = document.getElementById("resetBtn");
const delayInput = document.getElementById("delay");
const delayValue = document.getElementById("delayValue");
const statusEl = document.getElementById("status");
const loader = document.getElementById("loader");

const renderer = createRenderer({
    outputEl,
    outputWrap,
    varsEl,
    statusEl,
});

let player = null;
let resizeRaf = 0;

function getDelay() {
    return Number(delayInput.value);
}

function updateButtons() {
    if (!player) return;
    const { ready, playing, hasEvents, current, total, isInputWaiting } =
        player.getStatusSnapshot();

    runBtn.textContent = playing ? "⏸ Pause" : "▶ Run";
    runBtn.classList.toggle("running", playing);
    runBtn.disabled = !ready;
    resetBtn.disabled = !ready;
    stepBtn.disabled =
        !ready ||
        playing ||
        isInputWaiting ||
        (hasEvents && current >= total - 1);
    stepBackBtn.disabled = !ready || playing || current <= -1;
}

const editor = createEditor({
    host: editorHost,
    initialDoc: storage.loadCode(),
    getDelay,
    isPlaying: () => player?.isPlaying() ?? false,
    onDocChange: () => player?.handleDocChanged(),
    onSaveCode: (code) => storage.saveCode(code),
});

player = createPlayer({
    editor,
    renderer,
    getDelay,
    onStateChange: updateButtons,
});

runBtn.addEventListener("click", () => player.runOrPause());
stepBtn.addEventListener("click", () => player.stepForward());
stepBackBtn.addEventListener("click", () => player.stepBack());
resetBtn.addEventListener("click", () => {
    if (!player.getStatusSnapshot().busy) player.reset();
});

delayInput.addEventListener("input", () => {
    const val = getDelay();
    delayValue.textContent = val === 0 ? "instant" : `${val} ms`;
    storage.saveDelay(val);
});

outputWrap.addEventListener("click", () => {
    if (window.getSelection()?.toString()) return;
    const activeInput = renderer.getActiveInput();
    if (activeInput) activeInput.focus();
});

window.addEventListener("resize", () => {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        const line = player.getCurrentLine();
        if (line > 0) {
            editor.setStepLine(line, { pulse: false, scroll: false });
        }
    });
});

document.fonts?.ready?.then(() => {
    const line = player.getCurrentLine();
    if (line > 0) {
        editor.setStepLine(line, { pulse: false, scroll: false });
    }
});

async function init() {
    const savedDelay = storage.loadDelay();
    delayInput.value = savedDelay;
    delayValue.textContent =
        savedDelay === 0 ? "instant" : `${savedDelay} ms`;
    renderer.resetVariables();

    renderer.setStatus("Loading…", "");
    updateButtons();

    const [pyodideRes, recorderRes] = await Promise.allSettled([
        (async () => {
            if (typeof loadPyodide !== "function") {
                throw new Error("Pyodide script failed to load.");
            }
            return loadPyodide({ indexURL: PYODIDE_URL });
        })(),
        fetch("./py/recorder.py").then((res) => {
            if (!res.ok) {
                throw new Error(`Failed to fetch recorder.py (${res.status})`);
            }
            return res.text();
        }),
    ]);

    if (pyodideRes.status === "rejected") {
        renderer.setStatus("Offline", "error");
        loader.innerHTML =
            '<div class="error-msg">Could not load the Python runtime.<br>Check your network connection and reload the page.</div>';
        return;
    }

    if (recorderRes.status === "rejected") {
        renderer.setStatus("Init error", "error");
        loader.innerHTML =
            '<div class="error-msg">Failed to initialise the recorder.</div>';
        console.error(recorderRes.reason);
        return;
    }

    try {
        const pyodide = pyodideRes.value;
        pyodide.runPython(recorderRes.value);
        const recordFn = pyodide.globals.get("_pystep_record");
        player.setRuntime(pyodide, recordFn);
    } catch (err) {
        renderer.setStatus("Init error", "error");
        loader.innerHTML =
            '<div class="error-msg">Failed to initialise the recorder.</div>';
        console.error(err);
        return;
    }

    loader.classList.add("hidden");
    setTimeout(() => loader.remove?.(), 400);

    editor.focus();
}

init();
