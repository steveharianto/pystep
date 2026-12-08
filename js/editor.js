import {
    EditorView,
    keymap,
    lineNumbers,
    highlightActiveLine,
    highlightSpecialChars,
    drawSelection,
} from "@codemirror/view";
import { EditorState, Prec } from "@codemirror/state";
import {
    defaultKeymap,
    history,
    historyKeymap,
    indentWithTab,
} from "@codemirror/commands";
import { python } from "@codemirror/lang-python";
import { oneDark } from "@codemirror/theme-one-dark";
import { bracketMatching, indentOnInput } from "@codemirror/language";

export function createEditor({
    host,
    initialDoc,
    getDelay,
    isPlaying,
    onDocChange,
    onSaveCode,
    onRun,
    onStepForward,
    onStepBack,
    onPause,
}) {
    let hasActiveHighlightPosition = false;
    let saveCodeTimer = null;
    let stepIndicatorRaf = 0;
    let pulseAnim = null;

    const editorView = new EditorView({
        state: EditorState.create({
            doc: initialDoc,
            extensions: [
                lineNumbers(),
                highlightActiveLine(),
                highlightSpecialChars(),
                drawSelection(),
                history(),
                bracketMatching(),
                indentOnInput(),
                python(),
                oneDark,
                Prec.high(
                    keymap.of([
                        {
                            key: "Mod-Enter",
                            run: () => {
                                onRun?.();
                                return true;
                            },
                        },
                        {
                            key: "Alt-ArrowRight",
                            run: () => {
                                onStepForward?.();
                                return true;
                            },
                        },
                        {
                            key: "Alt-ArrowLeft",
                            run: () => {
                                onStepBack?.();
                                return true;
                            },
                        },
                        {
                            key: "Escape",
                            run: () => {
                                if (isPlaying()) {
                                    onPause?.();
                                    return true;
                                }
                                return false;
                            },
                        },
                    ]),
                ),
                keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
                EditorView.updateListener.of((update) => {
                    if (update.docChanged) {
                        const docStr = update.state.doc.toString();
                        clearTimeout(saveCodeTimer);
                        saveCodeTimer = setTimeout(
                            () => onSaveCode(docStr),
                            250,
                        );
                        onDocChange();
                    }
                }),
            ],
        }),
        parent: host,
    });

    const stepIndicator = document.createElement("div");
    stepIndicator.className = "cm-step-indicator";
    stepIndicator.innerHTML = '<div class="indicator-bar"></div>';
    editorView.scrollDOM.insertBefore(stepIndicator, editorView.contentDOM);

    function getCode() {
        return editorView.state.doc.toString();
    }

    function setStepLine(
        lineNumber,
        { pulse = true, scroll = true, error = false } = {},
    ) {
        cancelAnimationFrame(stepIndicatorRaf);
        stepIndicatorRaf = 0;

        if (lineNumber < 1 || lineNumber > editorView.state.doc.lines) {
            stepIndicator.style.opacity = "0";
            stepIndicator.classList.remove("error");
            hasActiveHighlightPosition = false;
            return;
        }

        const initialLine = editorView.state.doc.line(lineNumber);

        if (scroll) {
            editorView.dispatch({
                effects: EditorView.scrollIntoView(initialLine.from, {
                    y: "nearest",
                }),
            });
        }

        stepIndicatorRaf = requestAnimationFrame(() => {
            stepIndicatorRaf = 0;
            if (lineNumber < 1 || lineNumber > editorView.state.doc.lines) {
                stepIndicator.style.opacity = "0";
                stepIndicator.classList.remove("error");
                hasActiveHighlightPosition = false;
                return;
            }

            const targetLine = editorView.state.doc.line(lineNumber);
            const scroller = editorView.scrollDOM;
            const scrollerRect = scroller.getBoundingClientRect();
            const gutters = scroller.querySelector(".cm-gutters");
            const guttersRect = gutters
                ? gutters.getBoundingClientRect()
                : null;

            let lineEl = null;
            try {
                const dom = editorView.domAtPos(targetLine.from);
                const node =
                    dom.node.nodeType === 1
                        ? dom.node
                        : dom.node.parentElement;
                lineEl = node?.closest(".cm-line");
            } catch {}

            let top, height;
            if (lineEl) {
                const lineRect = lineEl.getBoundingClientRect();
                top = lineRect.top - scrollerRect.top + scroller.scrollTop;
                height = lineRect.height;
            } else {
                const coords = editorView.coordsAtPos(targetLine.from);
                if (coords) {
                    top = coords.top - scrollerRect.top + scroller.scrollTop;
                    height = coords.bottom - coords.top;
                } else {
                    const block = editorView.lineBlockAt(targetLine.from);
                    const contentTop = editorView.contentDOM.offsetTop || 8;
                    top = block.top + contentTop;
                    height = block.height;
                }
            }

            const baseLeft = guttersRect
                ? Math.round(
                      guttersRect.right -
                          scrollerRect.left +
                          scroller.scrollLeft,
                  )
                : 0;

            const lineText = targetLine.text;
            const indentMatch = lineText.match(/^\s*/);
            const indentCount = indentMatch ? indentMatch[0].length : 0;

            let left = baseLeft;
            if (indentCount > 0) {
                const indentPos = targetLine.from + indentCount;
                const indentCoords = editorView.coordsAtPos(indentPos);
                if (indentCoords) {
                    const charLeft = Math.round(
                        indentCoords.left -
                            scrollerRect.left +
                            scroller.scrollLeft,
                    );
                    left = Math.max(baseLeft, charLeft - 6);
                } else {
                    const charWidth = editorView.defaultCharacterWidth || 8.1;
                    left = Math.round(baseLeft + indentCount * charWidth);
                }
                stepIndicator.classList.add("indented");
            } else {
                stepIndicator.classList.remove("indented");
            }

            const currentDelay = getDelay();
            const duration =
                !isPlaying() && !hasActiveHighlightPosition
                    ? 0
                    : currentDelay === 0
                      ? 0
                      : Math.min(240, Math.max(60, currentDelay * 0.65));

            const contentWidth = Math.max(
                scroller.clientWidth,
                scroller.scrollWidth,
            );

            stepIndicator.style.setProperty(
                "--slide-duration",
                `${duration}ms`,
            );
            stepIndicator.style.transform = `translate3d(${left}px, ${Math.round(top)}px, 0)`;
            stepIndicator.style.height = `${Math.round(height)}px`;
            stepIndicator.style.width = `${Math.max(0, Math.round(contentWidth - left))}px`;
            stepIndicator.style.opacity = "1";
            stepIndicator.classList.toggle("error", Boolean(error));
            hasActiveHighlightPosition = true;

            if (pulse && typeof stepIndicator.animate === "function") {
                pulseAnim?.cancel();
                pulseAnim = stepIndicator.animate(
                    [
                        { filter: "brightness(1.35)" },
                        { filter: "brightness(1)" },
                    ],
                    { duration: 300, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" },
                );
            }
        });
    }

    function focus() {
        editorView.focus();
    }

    return {
        getCode,
        setStepLine,
        focus,
    };
}
