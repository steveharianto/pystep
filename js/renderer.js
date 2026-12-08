function createVarRow(name, val, isNew) {
    const row = document.createElement("div");
    row.className = isNew ? "var new-var" : "var";

    const keyEl = document.createElement("span");
    keyEl.className = "k";
    keyEl.textContent = name;

    const eqEl = document.createElement("span");
    eqEl.className = "eq";
    eqEl.textContent = "=";

    const valEl = document.createElement("span");
    valEl.className = "v";
    valEl.textContent = val;

    row.append(keyEl, eqEl, valEl);
    return { row, valEl };
}

export function createRenderer({
    outputEl,
    outputWrap,
    varsEl,
    callStackEl,
    statusEl,
}) {
    let previousVariables = {};
    let previousVarsRef = null;
    let previousReturnVal = undefined;
    let previousStack = null;
    let renderedUpTo = -1;
    let activeInputWrap = null;
    let activeInputEl = null;

    const varRowMap = new Map();
    let returnRow = null;
    let returnValEl = null;
    let emptyRow = null;

    function setStatus(text, statusClass = "") {
        statusEl.textContent = text;
        statusEl.className = statusClass;
    }

    function clearOutput() {
        outputEl.textContent = "";
        renderedUpTo = -1;
        activeInputWrap = null;
        activeInputEl = null;
    }

    function showFatalError(message) {
        clearOutput();
        const span = document.createElement("span");
        span.className = "out-chunk err animate-in";
        span.textContent = message;
        outputEl.appendChild(span);
    }

    function renderCallStack(stack = []) {
        if (!callStackEl) return;
        if (
            stack === previousStack ||
            (previousStack &&
                previousStack.length === stack.length &&
                stack.every((name, i) => name === previousStack[i]))
        ) {
            return;
        }

        previousStack = stack;
        if (!stack.length) {
            callStackEl.textContent = "";
            return;
        }

        const frag = document.createDocumentFragment();
        for (let i = 0; i < stack.length; i++) {
            if (i > 0) {
                const sep = document.createElement("span");
                sep.className = "stack-sep";
                sep.textContent = "›";
                frag.appendChild(sep);
            }
            const frame = document.createElement("span");
            frame.className =
                i === stack.length - 1 ? "stack-frame active" : "stack-frame";
            frame.textContent = stack[i];
            frag.appendChild(frame);
        }
        callStackEl.replaceChildren(frag);
    }

    function renderVariables(vars = {}, returnVal = undefined) {
        if (vars === previousVarsRef && returnVal === previousReturnVal) {
            return;
        }

        const keys = Object.keys(vars).sort();
        if (!keys.length && returnVal === undefined) {
            varRowMap.clear();
            returnRow = null;
            returnValEl = null;
            if (!emptyRow) {
                emptyRow = document.createElement("div");
                emptyRow.className = "empty";
                emptyRow.textContent = "(no variables)";
            }
            varsEl.replaceChildren(emptyRow);
            previousVariables = {};
            previousVarsRef = vars;
            previousReturnVal = undefined;
            return;
        }

        if (emptyRow) {
            emptyRow.remove();
            emptyRow = null;
        }

        for (const [k, entry] of varRowMap) {
            if (!Object.prototype.hasOwnProperty.call(vars, k)) {
                entry.row.remove();
                varRowMap.delete(k);
            }
        }

        const hadPrevVars = Object.keys(previousVariables).length > 0;
        let expectedNode = varsEl.firstElementChild;

        for (const k of keys) {
            const val = vars[k];
            let entry = varRowMap.get(k);
            if (entry) {
                if (previousVariables[k] !== val) {
                    entry.valEl.textContent = val;
                    entry.row.animate?.(
                        [
                            { background: "rgba(78, 201, 176, 0.25)" },
                            { background: "transparent" },
                        ],
                        { duration: 450, easing: "ease-out" },
                    );
                }
            } else {
                entry = createVarRow(k, val, hadPrevVars);
                varRowMap.set(k, entry);
            }

            if (entry.row !== expectedNode) {
                varsEl.insertBefore(entry.row, expectedNode);
            } else {
                expectedNode = expectedNode.nextElementSibling;
            }
        }

        if (returnVal !== undefined) {
            if (!returnRow) {
                returnRow = document.createElement("div");
                returnRow.className = "var return-val new-var";

                const keyEl = document.createElement("span");
                keyEl.className = "k";
                keyEl.textContent = "return";

                const eqEl = document.createElement("span");
                eqEl.className = "eq";
                eqEl.textContent = "→";

                returnValEl = document.createElement("span");
                returnValEl.className = "v";

                returnRow.append(keyEl, eqEl, returnValEl);
            }
            returnValEl.textContent = returnVal;
            if (returnRow !== expectedNode) {
                varsEl.insertBefore(returnRow, expectedNode);
            }
        } else if (returnRow) {
            returnRow.remove();
            returnRow = null;
            returnValEl = null;
        }

        previousVariables = vars;
        previousVarsRef = vars;
        previousReturnVal = returnVal;
    }

    function resetVariables() {
        previousVariables = {};
        previousVarsRef = null;
        previousReturnVal = undefined;
        previousStack = null;
        varRowMap.clear();
        returnRow = null;
        returnValEl = null;
        emptyRow = null;
        renderCallStack([]);
        renderVariables({});
    }

    function removeActiveInput() {
        if (activeInputWrap) {
            activeInputWrap.remove();
            activeInputWrap = null;
            activeInputEl = null;
        }
    }

    function getActiveInput() {
        return activeInputEl;
    }

    function attachTerminalInput(onSubmit) {
        removeActiveInput();

        const wrap = document.createElement("span");
        wrap.id = "activeInputLine";
        wrap.className = "console-input-line";

        const input = document.createElement("input");
        input.type = "text";
        input.id = "activeConsoleInput";
        input.className = "console-input";
        input.autocomplete = "off";
        input.spellcheck = false;

        const hint = document.createElement("span");
        hint.className = "console-hint";
        hint.innerHTML =
            '[Enter <svg class="icon" width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="12.5,3.5 12.5,10 4,10" /><polyline points="6.5,7.5 4,10 6.5,12.5" /></svg>]';

        wrap.appendChild(input);
        wrap.appendChild(hint);
        outputEl.appendChild(wrap);

        activeInputWrap = wrap;
        activeInputEl = input;

        input.addEventListener("input", () => {
            input.style.width =
                Math.max(60, (input.value.length + 1) * 9) + "px";
        });

        input.addEventListener("keydown", async (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                const val = input.value;
                input.disabled = true;
                await onSubmit(val);
            }
        });

        input.focus();
        outputWrap.scrollTop = outputWrap.scrollHeight;
    }

    function renderOutputTo(events, targetIndex, animateNew = true) {
        let outputChanged = false;
        if (activeInputWrap) {
            removeActiveInput();
            outputChanged = true;
        }

        if (targetIndex === -1 || renderedUpTo === -1) {
            if (outputEl.childNodes.length > 0) {
                outputChanged = true;
            }
            clearOutput();
        } else if (targetIndex < renderedUpTo) {
            while (
                outputEl.lastElementChild &&
                Number(outputEl.lastElementChild.dataset.step) > targetIndex
            ) {
                outputEl.lastElementChild.remove();
                outputChanged = true;
            }
        }

        const frag = document.createDocumentFragment();
        for (
            let i = renderedUpTo + 1;
            i <= targetIndex && i < events.length;
            i++
        ) {
            const ev = events[i];
            if (!ev) continue;

            const anim = animateNew && i === targetIndex ? " animate-in" : "";

            if (ev.out) {
                const span = document.createElement("span");
                span.className = "out-chunk" + anim;
                span.dataset.step = String(i);
                span.textContent = ev.out;
                frag.appendChild(span);
            }
            if (ev.err) {
                const span = document.createElement("span");
                span.className = "out-chunk err" + anim;
                span.dataset.step = String(i);
                span.textContent = ev.err;
                frag.appendChild(span);
            }
        }
        if (frag.childNodes.length) {
            outputEl.appendChild(frag);
            outputChanged = true;
        }

        renderedUpTo = targetIndex;
        if (outputChanged) {
            outputWrap.scrollTop = outputWrap.scrollHeight;
        }
    }

    return {
        setStatus,
        clearOutput,
        showFatalError,
        renderCallStack,
        renderVariables,
        resetVariables,
        removeActiveInput,
        getActiveInput,
        attachTerminalInput,
        renderOutputTo,
    };
}
