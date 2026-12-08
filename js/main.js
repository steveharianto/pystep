import { storage } from "./storage.js";
import { createEditor } from "./editor.js";
import { createRenderer } from "./renderer.js";
import { createPlayer } from "./player.js";

const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v0.26.2/full/";

const editorHost = document.getElementById("editor");
const outputEl = document.getElementById("output");
const outputWrap = document.getElementById("outputWrap");
const varsEl = document.getElementById("vars");
const callStackEl = document.getElementById("callStack");
const runBtn = document.getElementById("runBtn");
const stepBackBtn = document.getElementById("stepBackBtn");
const stepBtn = document.getElementById("stepBtn");
const resetBtn = document.getElementById("resetBtn");
const delayInput = document.getElementById("delay");
const delayValue = document.getElementById("delayValue");
const scrubber = document.getElementById("scrubber");
const scrubberValue = document.getElementById("scrubberValue");
const statusEl = document.getElementById("status");
const runtimeBanner = document.getElementById("runtimeBanner");

const renderer = createRenderer({
    outputEl,
    outputWrap,
    varsEl,
    callStackEl,
    statusEl,
});

let player = null;
let resizeRaf = 0;
let scrubRaf = 0;
let pendingScrubStep = -1;

function getDelay() {
    return Number(delayInput.value);
}

function updateButtons() {
    if (!player) return;
    const { ready, playing, hasEvents, current, total, isInputWaiting } =
        player.getStatusSnapshot();

    runBtn.classList.toggle("running", playing);
    runBtn.setAttribute("aria-label", playing ? "Pause" : "Run");
    runBtn.disabled = !ready;
    resetBtn.disabled = !ready;
    stepBtn.disabled =
        !ready ||
        playing ||
        isInputWaiting ||
        (hasEvents && current >= total - 1);
    stepBackBtn.disabled = !ready || playing || current <= -1;

    scrubber.max = String(total);
    scrubber.value = String(current + 1);
    scrubber.disabled = !ready || !hasEvents;
    scrubberValue.textContent = `${current + 1} / ${total}`;
}

const editor = createEditor({
    host: editorHost,
    initialDoc: storage.loadCode(),
    getDelay,
    isPlaying: () => player?.isPlaying() ?? false,
    onDocChange: () => player?.handleDocChanged(),
    onSaveCode: (code) => storage.saveCode(code),
    onRun: () => player?.runOrPause(),
    onStepForward: () => player?.stepForward(),
    onStepBack: () => player?.stepBack(),
    onPause: () => player?.pause(),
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

scrubber.addEventListener("input", () => {
    scrubberValue.textContent = `${scrubber.value} / ${scrubber.max}`;
    pendingScrubStep = Number(scrubber.value) - 1;
    if (scrubRaf) return;
    scrubRaf = requestAnimationFrame(() => {
        scrubRaf = 0;
        player.seekTo(pendingScrubStep);
    });
});

window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented) return;

    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        player.runOrPause();
        return;
    }

    if (e.key === "Escape") {
        if (player.isPlaying()) {
            e.preventDefault();
            player.pause();
        }
        return;
    }

    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (e.target?.id === "activeConsoleInput") return;
        if (e.key === "ArrowRight") {
            e.preventDefault();
            player.stepForward();
        } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            player.stepBack();
        }
    }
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
            editor.setStepLine(line, {
                pulse: false,
                scroll: false,
                error: player.isCurrentError(),
            });
        }
    });
});

document.fonts?.ready?.then(() => {
    const line = player.getCurrentLine();
    if (line > 0) {
        editor.setStepLine(line, {
            pulse: false,
            scroll: false,
            error: player.isCurrentError(),
        });
    }
});

function showRuntimeError(statusLabel, message) {
    renderer.setStatus(statusLabel, "error");
    runtimeBanner.textContent = "";

    const text = document.createElement("span");
    text.textContent = message;

    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "secondary";
    retryBtn.textContent = "Retry";
    retryBtn.addEventListener("click", () => loadRuntime());

    runtimeBanner.append(text, retryBtn);
    runtimeBanner.hidden = false;
}

async function loadRuntime() {
    runtimeBanner.hidden = true;
    runtimeBanner.textContent = "";
    renderer.setStatus("Loading Python…", "");
    updateButtons();

    const [pyodideRes, recorderRes] = await Promise.allSettled([
        (async () => {
            if (typeof loadPyodide !== "function") {
                throw new Error("Pyodide script failed to load.");
            }
            return loadPyodide({ indexURL: PYODIDE_URL });
        })(),
        fetch("./py/recorder.py", { cache: "no-cache" }).then((res) => {
            if (!res.ok) {
                throw new Error(`Failed to fetch recorder.py (${res.status})`);
            }
            return res.text();
        }),
    ]);

    if (pyodideRes.status === "rejected") {
        showRuntimeError(
            "Offline",
            "Could not load the Python runtime. Check your connection and retry.",
        );
        return;
    }

    if (recorderRes.status === "rejected") {
        showRuntimeError("Init error", "Failed to fetch the Python tracer.");
        console.error(recorderRes.reason);
        return;
    }

    try {
        const pyodide = pyodideRes.value;
        pyodide.runPython(recorderRes.value);
        const recordFn = pyodide.globals.get("_pystep_record");
        player.setRuntime(pyodide, recordFn);
    } catch (err) {
        showRuntimeError(
            "Init error",
            "Failed to initialise the Python tracer.",
        );
        console.error(err);
        return;
    }

    if (window.scrollY === 0 && document.activeElement === document.body) {
        editor.focus();
    }
}

function init() {
    const savedDelay = storage.loadDelay();
    delayInput.value = savedDelay;
    delayValue.textContent =
        savedDelay === 0 ? "instant" : `${savedDelay} ms`;
    renderer.resetVariables();
    loadRuntime();
}

init();
