export const STEP_LIMIT = 8000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createPlayer({ editor, renderer, getDelay, onStateChange }) {
    const state = {
        pyodide: null,
        recordFn: null,
        events: [],
        current: -1,
        playing: false,
        playToken: 0,
        recordedCode: null,
        recordedInputsKey: null,
        providedInputs: [],
        busy: false,
        wasPlayingBeforeInput: false,
    };

    function notify() {
        onStateChange();
    }

    function setPlaying(isPlaying) {
        state.playing = isPlaying;
        notify();
    }

    function setRuntime(pyodide, recordFn) {
        state.pyodide = pyodide;
        state.recordFn = recordFn;
        renderer.setStatus("Ready", "ready");
        notify();
    }

    function getStatusSnapshot() {
        return {
            ready: Boolean(state.pyodide && state.recordFn && !state.busy),
            busy: state.busy,
            playing: state.playing,
            hasEvents: state.events.length > 0,
            current: state.current,
            total: state.events.length,
            isInputWaiting: Boolean(renderer.getActiveInput()),
        };
    }

    function isPlaying() {
        return state.playing;
    }

    function getCurrentLine() {
        if (state.current >= 0 && state.events[state.current]) {
            return state.events[state.current].line;
        }
        return -1;
    }

    function isCurrentError() {
        return Boolean(state.events[state.current]?.is_error);
    }

    function invalidateRecording() {
        state.playToken++;
        if (state.playing) setPlaying(false);
        if (state.recordedCode === null) return;
        state.events = [];
        state.recordedCode = null;
        state.recordedInputsKey = null;
        state.current = -1;
        renderer.clearOutput();
        editor.setStepLine(-1);
        renderer.resetVariables();
        renderer.setStatus("Ready", "ready");
        notify();
    }

    function handleDocChanged() {
        state.providedInputs = [];
        state.recordedInputsKey = null;
        state.wasPlayingBeforeInput = false;
        invalidateRecording();
    }

    function reset() {
        state.playToken++;
        setPlaying(false);
        state.wasPlayingBeforeInput = false;
        state.events = [];
        state.recordedCode = null;
        state.recordedInputsKey = null;
        state.providedInputs = [];
        state.current = -1;
        renderer.clearOutput();
        editor.setStepLine(-1);
        renderer.resetVariables();
        renderer.setStatus("Ready", "ready");
        notify();
    }

    async function handleInputSubmit(val) {
        const token = state.playToken;
        const codeAtSubmit = editor.getCode();
        state.providedInputs.push(val);

        const shouldResume = state.wasPlayingBeforeInput;
        state.wasPlayingBeforeInput = false;

        const stepBefore = state.current;

        const ok = await ensureRecorded(true);
        if (
            !ok ||
            token !== state.playToken ||
            editor.getCode() !== codeAtSubmit
        ) {
            return;
        }

        const targetStep = Math.min(stepBefore, state.events.length - 1);
        renderer.clearOutput();
        renderTo(targetStep, false);

        if (shouldResume) {
            await sleep(Math.min(getDelay() || 200, 200));
            if (
                token !== state.playToken ||
                editor.getCode() !== codeAtSubmit
            ) {
                return;
            }
            play();
        }
    }

    function renderTo(targetIndex, animateNew = true) {
        if (targetIndex < -1) targetIndex = -1;

        renderer.renderOutputTo(state.events, targetIndex, animateNew);
        state.current = targetIndex;

        const currentEvent =
            targetIndex >= 0 ? state.events[targetIndex] : null;
        editor.setStepLine(
            currentEvent && currentEvent.line > 0 ? currentEvent.line : -1,
            { error: Boolean(currentEvent?.is_error) },
        );
        renderer.renderCallStack(currentEvent?.stack || []);
        renderer.renderVariables(
            currentEvent?.locals || {},
            currentEvent?.return_val,
        );

        const isWaitingInput = Boolean(currentEvent?.waiting_input);

        if (isWaitingInput) {
            renderer.attachTerminalInput(handleInputSubmit);
            renderer.setStatus("Waiting for input…", "busy");
        } else if (targetIndex >= 0) {
            renderer.setStatus(
                `Step ${targetIndex + 1} / ${state.events.length}`,
                "ready",
            );
        } else if (state.events.length) {
            renderer.setStatus(`${state.events.length} steps`, "ready");
        } else {
            renderer.setStatus("Ready", "ready");
        }

        notify();
    }

    async function ensureRecorded(force = false) {
        if (!state.pyodide || !state.recordFn) return false;

        const code = editor.getCode();
        const isCodeChange = state.recordedCode !== code;
        if (isCodeChange) {
            state.providedInputs = [];
        }
        const inputsKey = JSON.stringify(state.providedInputs);

        if (
            !force &&
            !isCodeChange &&
            state.recordedInputsKey === inputsKey
        ) {
            return true;
        }

        state.busy = true;
        notify();
        renderer.setStatus("Running…", "busy");

        await sleep(0);

        try {
            if (isCodeChange) {
                renderer.clearOutput();
                state.current = -1;
                editor.setStepLine(-1);
                renderer.resetVariables();
            }

            const json = state.recordFn(code, STEP_LIMIT, inputsKey);
            const { stacks, locals, events } = JSON.parse(json);
            for (const ev of events) {
                ev.locals = locals[ev.l] ?? {};
                ev.stack = stacks[ev.s] ?? [];
            }

            state.events = events;
            state.recordedCode = code;
            state.recordedInputsKey = inputsKey;

            if (isCodeChange) {
                state.current = -1;
                renderer.clearOutput();
                renderer.setStatus(`${state.events.length} steps`, "ready");
            }

            state.busy = false;
            notify();
            return true;
        } catch (err) {
            state.events = [];
            state.recordedCode = null;
            state.recordedInputsKey = null;
            renderer.setStatus("Error", "error");
            renderer.showFatalError(String(err?.message || err));

            state.busy = false;
            notify();
            return false;
        }
    }

    async function play() {
        if (state.playing || !state.events.length) return;

        const token = ++state.playToken;
        setPlaying(true);

        while (
            state.playing &&
            token === state.playToken &&
            state.current < state.events.length - 1
        ) {
            const delay = getDelay();

            if (delay <= 0) {
                let target = state.events.length - 1;
                for (let i = state.current + 1; i < state.events.length; i++) {
                    if (state.events[i]?.waiting_input) {
                        target = i;
                        break;
                    }
                }
                renderTo(target, false);
                if (!state.playing || token !== state.playToken) break;
                if (state.events[state.current]?.waiting_input) {
                    state.wasPlayingBeforeInput = true;
                    setPlaying(false);
                    return;
                }
                break;
            }

            renderTo(state.current + 1, true);
            if (!state.playing || token !== state.playToken) break;

            if (state.events[state.current]?.waiting_input) {
                state.wasPlayingBeforeInput = true;
                setPlaying(false);
                return;
            }

            await sleep(delay);
        }

        if (token === state.playToken) setPlaying(false);
    }

    function pause() {
        state.playToken++;
        setPlaying(false);
    }

    async function runOrPause() {
        if (state.busy) return;

        const activeInput = renderer.getActiveInput();
        if (activeInput) {
            activeInput.focus();
            return;
        }

        if (state.playing) {
            pause();
            return;
        }

        if (
            state.events.length > 0 &&
            state.current >= state.events.length - 1
        ) {
            reset();
        }

        if (await ensureRecorded()) play();
    }

    async function stepForward() {
        if (state.busy || state.playing) return;

        const activeInput = renderer.getActiveInput();
        if (activeInput) {
            activeInput.focus();
            return;
        }

        if (!(await ensureRecorded())) return;
        if (state.current >= state.events.length - 1) return;
        renderTo(state.current + 1, true);
    }

    function stepBack() {
        if (state.busy || state.playing) return;
        if (state.current <= -1) return;
        renderTo(state.current - 1, false);
    }

    function seekTo(targetIndex) {
        if (state.busy || !state.events.length) return;
        if (state.playing) pause();
        const clamped = Math.max(
            -1,
            Math.min(state.events.length - 1, targetIndex),
        );
        renderTo(clamped, false);
    }

    return {
        setRuntime,
        getStatusSnapshot,
        isPlaying,
        getCurrentLine,
        isCurrentError,
        handleDocChanged,
        invalidateRecording,
        reset,
        ensureRecorded,
        renderTo,
        play,
        pause,
        runOrPause,
        stepForward,
        stepBack,
        seekTo,
    };
}
