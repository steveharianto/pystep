function escapeHtml(str) {
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

export function createRenderer({
    outputEl,
    outputWrap,
    varsEl,
    callStackEl,
    statusEl,
}) {
    let previousVariables = {};
    let renderedUpTo = -1;

    function setStatus(text, statusClass = "") {
        statusEl.textContent = text;
        statusEl.className = statusClass;
    }

    function clearOutput() {
        outputEl.innerHTML = "";
        renderedUpTo = -1;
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
        if (!stack.length) {
            callStackEl.innerHTML = "";
            return;
        }
        callStackEl.innerHTML = stack
            .map((name, i) => {
                const active = i === stack.length - 1 ? " active" : "";
                return `<span class="stack-frame${active}">${escapeHtml(name)}</span>`;
            })
            .join('<span class="stack-sep">›</span>');
    }

    function renderVariables(vars = {}, returnVal = undefined) {
        const keys = Object.keys(vars).sort();
        if (!keys.length && returnVal === undefined) {
            varsEl.innerHTML = '<div class="empty">— no variables —</div>';
            previousVariables = {};
            return;
        }

        const hadPrevVars = Object.keys(previousVariables).length > 0;

        const rows = keys.map((k) => {
            const val = vars[k];
            const isChanged =
                previousVariables[k] !== undefined &&
                previousVariables[k] !== val;
            const isNew = previousVariables[k] === undefined && hadPrevVars;
            const animationClass = isChanged
                ? " changed"
                : isNew
                  ? " new-var"
                  : "";

            return `
        <div class="var${animationClass}">
          <span class="k">${escapeHtml(k)}</span>
          <span class="eq">=</span>
          <span class="v">${escapeHtml(val)}</span>
        </div>
      `;
        });

        if (returnVal !== undefined) {
            rows.push(`
        <div class="var return-val new-var">
          <span class="k">return</span>
          <span class="eq">→</span>
          <span class="v">${escapeHtml(returnVal)}</span>
        </div>
      `);
        }

        varsEl.innerHTML = rows.join("");

        previousVariables = vars;
    }

    function resetVariables() {
        previousVariables = {};
        renderCallStack([]);
        renderVariables({});
    }

    function removeActiveInput() {
        const existing = document.getElementById("activeInputLine");
        if (existing) existing.remove();
    }

    function getActiveInput() {
        return document.getElementById("activeConsoleInput");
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
        hint.textContent = "[Enter ↵]";

        wrap.appendChild(input);
        wrap.appendChild(hint);
        outputEl.appendChild(wrap);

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
        removeActiveInput();

        if (targetIndex === -1 || renderedUpTo === -1) {
            clearOutput();
        } else if (targetIndex < renderedUpTo) {
            while (
                outputEl.lastElementChild &&
                Number(outputEl.lastElementChild.dataset.step) > targetIndex
            ) {
                outputEl.lastElementChild.remove();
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
        }

        renderedUpTo = targetIndex;
        outputWrap.scrollTop = outputWrap.scrollHeight;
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
