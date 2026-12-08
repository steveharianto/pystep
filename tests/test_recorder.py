import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from py.recorder import _pystep_record


DEFAULT_SAMPLE = """def calculate(x):
    y = x * 2
    if y > 5:
        result = y + 10
    else:
        result = y - 10
    return result

num = int(input("Enter a number: "))
ans = calculate(num)
print(f"Final: {ans}")
"""


class RecorderTests(unittest.TestCase):
    def record_raw(self, source, inputs=None, step_limit=8000):
        inputs_json = json.dumps(inputs or [])
        return json.loads(_pystep_record(source, step_limit, inputs_json))

    def record(self, source, inputs=None, step_limit=8000):
        payload = self.record_raw(source, inputs=inputs, step_limit=step_limit)
        stacks = payload["stacks"]
        locals_pool = payload["locals"]
        events = payload["events"]
        for ev in events:
            ev["locals"] = locals_pool[ev["l"]]
            ev["stack"] = stacks[ev["s"]]
        return events

    def test_pauses_on_missing_input_with_module_locals(self):
        events = self.record(DEFAULT_SAMPLE)
        last = events[-1]
        self.assertTrue(last["waiting_input"])
        self.assertEqual(last["line"], 9)
        self.assertEqual(last["out"], "Enter a number: ")
        self.assertIn("calculate", last["locals"])

    def test_frame_scoped_locals_across_call_and_return(self):
        events = self.record(DEFAULT_SAMPLE, inputs=["5"])

        call_events = [e for e in events if e["line"] == 10]
        self.assertEqual(len(call_events), 1)
        self.assertEqual(call_events[0]["locals"].get("num"), "5")
        self.assertNotIn("x", call_events[0]["locals"])

        ret_events = [e for e in events if e["line"] == 7]
        self.assertEqual(len(ret_events), 1)
        self.assertEqual(
            ret_events[0]["locals"],
            {"x": "5", "y": "10", "result": "20"},
        )

        print_events = [e for e in events if e["line"] == 11]
        self.assertEqual(len(print_events), 1)
        self.assertEqual(print_events[0]["locals"].get("ans"), "20")
        self.assertEqual(print_events[0]["out"], "Final: 20\n")

    def test_nested_function_input_pause_and_resume(self):
        src = (
            "def ask():\n"
            "    name = input('Name: ')\n"
            "    return name\n"
            "res = ask()\n"
        )
        paused = self.record(src)
        self.assertTrue(paused[-1]["waiting_input"])
        self.assertEqual(paused[-1]["line"], 2)
        self.assertEqual(paused[-1]["out"], "Name: ")

        resumed = self.record(src, inputs=["Ada"])
        self.assertFalse(resumed[-1]["waiting_input"])
        self.assertEqual(resumed[-1]["locals"].get("res"), "'Ada'")

    def test_try_except_exception_does_not_swallow_input(self):
        src = (
            "try:\n"
            "    x = int(input('N: '))\n"
            "except Exception:\n"
            "    x = -1\n"
        )
        events = self.record(src)
        self.assertTrue(events[-1]["waiting_input"])

    def test_try_except_exception_does_not_swallow_step_limit(self):
        src = (
            "while True:\n"
            "    try:\n"
            "        pass\n"
            "    except Exception:\n"
            "        pass\n"
        )
        events = self.record(src, step_limit=20)
        self.assertIn("[step limit reached: 20]", events[-1]["err"])

    def test_syntax_error_reported_with_line_and_err(self):
        events = self.record("x = (\n")
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["line"], 1)
        self.assertEqual(events[0]["out"], "")
        self.assertIn("SyntaxError:", events[0]["err"])

    def test_runtime_error_preserves_output_stderr_and_failing_line(self):
        src = (
            "import sys\n"
            "print('ok', end='')\n"
            "sys.stderr.write('warn\\n')\n"
            "1 / 0\n"
        )
        events = self.record(src)
        self.assertTrue(any(e["out"] == "ok" for e in events))
        self.assertTrue(any(e["err"] == "warn\n" for e in events))
        self.assertEqual(events[-1]["line"], 4)
        self.assertIn("ZeroDivisionError", events[-1]["err"])

    def test_simultaneous_stdout_and_stderr_stay_separate(self):
        src = "import sys\nprint('hi', end=''); sys.stderr.write('e')\n"
        events = self.record(src)
        self.assertEqual(events[-1]["out"], "hi")
        self.assertEqual(events[-1]["err"], "e")

    def test_stdin_readline_size_and_iteration(self):
        src = (
            "import sys\n"
            "first = sys.stdin.readline(2)\n"
            "second = sys.stdin.readline()\n"
            "it = iter(sys.stdin)\n"
            "third = next(it)\n"
        )
        events = self.record(src, inputs=["abcd", "hello", "world"])
        locals_ = events[-1]["locals"]
        self.assertEqual(locals_.get("first"), "'ab'")
        self.assertEqual(locals_.get("second"), "'hello\\n'")
        self.assertEqual(locals_.get("third"), "'world\\n'")

    def test_event_schema_has_no_unused_fields(self):
        payload = self.record_raw(DEFAULT_SAMPLE, inputs=["5"])
        self.assertEqual(set(payload.keys()), {"stacks", "locals", "events"})
        base_keys = {"line", "out", "err", "l", "s", "waiting_input"}
        optional_keys = {"return_val", "is_error"}
        for event in payload["events"]:
            keys = set(event.keys())
            self.assertTrue(base_keys.issubset(keys))
            self.assertTrue(keys.issubset(base_keys | optional_keys))

    def test_call_stack_breadcrumb_and_return_value(self):
        events = self.record(DEFAULT_SAMPLE, inputs=["5"])

        call_ev = [e for e in events if e["line"] == 10][0]
        self.assertEqual(call_ev["stack"], ["<module>"])
        self.assertNotIn("return_val", call_ev)

        inner_ev = [e for e in events if e["line"] == 2][0]
        self.assertEqual(inner_ev["stack"], ["<module>", "calculate"])

        ret_ev = [e for e in events if e["line"] == 7][0]
        self.assertEqual(ret_ev["stack"], ["<module>", "calculate"])
        self.assertEqual(ret_ev.get("return_val"), "20")

        print_ev = [e for e in events if e["line"] == 11][0]
        self.assertEqual(print_ev["stack"], ["<module>"])
        self.assertNotIn("return_val", print_ev)

    def test_clean_variable_formatting(self):
        src = (
            "import sys\n"
            "class Box:\n"
            "    def show(self):\n"
            "        pass\n"
            "def calc():\n"
            "    pass\n"
            "b = Box()\n"
            "m = b.show\n"
        )
        events = self.record(src)
        locals_ = events[-1]["locals"]
        self.assertEqual(locals_.get("sys"), "<module sys>")
        self.assertEqual(locals_.get("Box"), "class Box")
        self.assertEqual(locals_.get("calc"), "def calc()")
        self.assertEqual(locals_.get("m"), "method Box.show()")

    def test_is_error_flag_only_on_fatal_errors(self):
        syn = self.record("x = (\n")
        self.assertTrue(syn[-1].get("is_error"))

        lim = self.record("while True:\n    pass\n", step_limit=10)
        self.assertTrue(lim[-1].get("is_error"))

        runtime = self.record(
            "import sys\nsys.stderr.write('warn\\n')\n1 / 0\n"
        )
        warn_ev = [e for e in runtime if e["err"] == "warn\n"][0]
        self.assertFalse(warn_ev.get("is_error", False))
        self.assertTrue(runtime[-1].get("is_error"))

    def test_reprlib_truncates_large_containers_without_full_repr(self):
        src = "arr = list(range(50000))\n"
        events = self.record(src)
        val = events[-1]["locals"].get("arr", "")
        self.assertIn("...", val)
        self.assertLessEqual(len(val), 160)

    def test_pool_deduplicates_unchanged_stacks_and_locals(self):
        src = (
            "x = 1\n"
            "for i in range(50):\n"
            "    pass\n"
        )
        payload = self.record_raw(src)
        self.assertEqual(len(payload["stacks"]), 2)
        self.assertLess(len(payload["locals"]), len(payload["events"]))

    def test_capture_handles_many_writes_in_one_step(self):
        src = "for _ in range(200): print('x', end='')\n"
        events = self.record(src)
        total_out = "".join(e["out"] for e in events)
        self.assertEqual(total_out, "x" * 200)


if __name__ == "__main__":
    unittest.main()
