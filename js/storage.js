export const STORAGE_KEY = "pystep.code.v1";
export const DELAY_KEY = "pystep.delay.v1";

export const DEFAULT_CODE = `# Welcome to PyStep.
#
# ▶ Run   — plays the execution forward.
# ⏮ Back  — steps back one executed line.
# ⏭ Step  — advances one line.
# ↺ Reset — clears output, variables, and highlights.

def calculate(x):
    y = x * 2
    if y > 5:
        result = y + 10
    else:
        result = y - 10
    return result

num = int(input("Enter a number: "))
ans = calculate(num)
print(f"Final: {ans}")
`;

export const storage = {
    loadCode() {
        try {
            const val = localStorage.getItem(STORAGE_KEY);
            return val ?? DEFAULT_CODE;
        } catch {
            return DEFAULT_CODE;
        }
    },
    saveCode(val) {
        try {
            localStorage.setItem(STORAGE_KEY, val);
        } catch {}
    },
    loadDelay() {
        try {
            const val = localStorage.getItem(DELAY_KEY);
            if (val === null) return 300;
            const n = Number(val);
            return Number.isFinite(n) ? Math.min(1500, Math.max(0, n)) : 300;
        } catch {
            return 300;
        }
    },
    saveDelay(val) {
        try {
            localStorage.setItem(DELAY_KEY, String(val));
        } catch {}
    },
};
