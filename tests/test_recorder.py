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
    def record(self, source, inputs=None, step_limit=8000):
        inputs_json = json.dumps(inputs or [])
        return json.loads(_pystep_record(source, step_limit, inputs_json))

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
        events = self.record(DEFAULT_SAMPLE, inputs=["5"])
        for event in events:
            self.assertEqual(
                set(event.keys()),
                {"line", "out", "err", "locals", "waiting_input"},
            )


if __name__ == "__main__":
    unittest.main()
