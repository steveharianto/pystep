"""Line-by-line Python execution tracer for PyStep."""

import builtins
import json
import reprlib
import sys
import traceback
import types

USER_FILE = "<user>"

_REPR = reprlib.Repr()
_REPR.maxlevel = 4
_REPR.maxtuple = 8
_REPR.maxlist = 8
_REPR.maxarray = 8
_REPR.maxdict = 6
_REPR.maxset = 8
_REPR.maxfrozenset = 8
_REPR.maxdeque = 8
_REPR.maxstring = 160
_REPR.maxlong = 60
_REPR.maxother = 160


class NeedInputSignal(BaseException):
    """Raised when user code requests stdin that has not been provided yet."""


class _StepLimitExceeded(BaseException):
    """Raised when traced execution exceeds the configured step budget."""


def _pystep_record(source, step_limit, inputs_json):
    """Execute Python source under sys.settrace and return JSON step events."""
    user_inputs = json.loads(inputs_json)
    input_idx = 0
    events = []
    step = 0
    current_event = None
    current_frame = None
    waiting_for_input = False
    limit_hit = False
    unwinding = False

    class Capture:
        def __init__(self):
            self.chunks = []

        def write(self, text):
            if text:
                self.chunks.append(text)
            return len(text) if text else 0

        def flush(self):
            pass

        def pop(self):
            if not self.chunks:
                return ""
            t = "".join(self.chunks)
            self.chunks.clear()
            return t

    stdout_cap = Capture()
    stderr_cap = Capture()

    call_stack_frames = []
    call_stack_names = []
    stacks_pool = []
    stacks_map = {}
    locals_pool = []
    locals_map = {}

    def intern_stack(names_tuple):
        idx = stacks_map.get(names_tuple)
        if idx is None:
            idx = len(stacks_pool)
            stacks_map[names_tuple] = idx
            stacks_pool.append(list(names_tuple))
        return idx

    def intern_locals(snap_dict):
        key = tuple(snap_dict.items())
        idx = locals_map.get(key)
        if idx is None:
            idx = len(locals_pool)
            locals_map[key] = idx
            locals_pool.append(snap_dict)
        return idx

    empty_stack_idx = intern_stack(())
    empty_locals_idx = intern_locals({})

    def format_value(v):
        if isinstance(v, types.ModuleType):
            return f"<module {v.__name__}>"
        if isinstance(v, types.FunctionType):
            return f"def {v.__name__}()"
        if isinstance(v, types.MethodType):
            return f"method {v.__qualname__}()"
        if isinstance(v, type):
            return f"class {v.__name__}"
        try:
            r = _REPR.repr(v)
            if len(r) > 160:
                r = r[:157] + "\u2026"
            return r
        except Exception:
            return "<unrepresentable>"

    def snapshot(locals_):
        out = {}
        for k, v in locals_.items():
            if k.startswith("__"):
                continue
            out[k] = format_value(v)
        return out

    def flush_current(waiting_input=False, return_val=None):
        nonlocal current_event, current_frame
        if current_event is None:
            return
        if current_frame is not None:
            current_event["l"] = intern_locals(snapshot(current_frame.f_locals))
        out_t = stdout_cap.pop()
        err_t = stderr_cap.pop()
        if out_t:
            current_event["out"] += out_t
        if err_t:
            current_event["err"] += err_t
        if waiting_input:
            current_event["waiting_input"] = True
        if return_val is not None:
            current_event["return_val"] = return_val
        events.append(current_event)
        current_event = None
        current_frame = None

    def custom_input(prompt_msg=""):
        nonlocal input_idx, waiting_for_input
        prompt_str = str(prompt_msg) if prompt_msg is not None else ""
        if prompt_str:
            stdout_cap.write(prompt_str)

        if input_idx < len(user_inputs):
            val = str(user_inputs[input_idx])
            input_idx += 1
            stdout_cap.write(val + "\n")
            return val
        waiting_for_input = True
        raise NeedInputSignal()

    class StdinCapture:
        def readline(self, size=-1):
            res = custom_input("") + "\n"
            if size is not None and size >= 0:
                return res[:size]
            return res

        def read(self, size=-1):
            return self.readline(size)

        def __iter__(self):
            return self

        def __next__(self):
            return self.readline()

    def global_trace(frame, event, arg):
        if frame.f_code.co_filename != USER_FILE:
            return None
        if event == "call":
            call_stack_frames.append(frame)
            call_stack_names.append(frame.f_code.co_name)
            return local_trace
        return None

    def local_trace(frame, event, arg):
        nonlocal step, current_event, current_frame, limit_hit, unwinding
        if waiting_for_input or limit_hit:
            return None

        if event == "line":
            unwinding = False
            flush_current()
            step += 1
            if step > step_limit:
                limit_hit = True
                raise _StepLimitExceeded()

            current_frame = frame
            current_event = {
                "line": frame.f_lineno,
                "out": "",
                "err": "",
                "l": empty_locals_idx,
                "s": intern_stack(tuple(call_stack_names)),
                "waiting_input": False,
            }
        elif event == "exception":
            unwinding = True
        elif event == "return":
            if current_frame is frame:
                ret_val = (
                    format_value(arg)
                    if (not unwinding and frame.f_code.co_name != "<module>")
                    else None
                )
                flush_current(return_val=ret_val)
            elif current_event is None and events and not unwinding:
                ev = {
                    "line": frame.f_lineno,
                    "out": stdout_cap.pop(),
                    "err": stderr_cap.pop(),
                    "l": intern_locals(snapshot(frame.f_locals)),
                    "s": intern_stack(tuple(call_stack_names)),
                    "waiting_input": False,
                }
                if frame.f_code.co_name != "<module>":
                    ev["return_val"] = format_value(arg)
                events.append(ev)
            if call_stack_frames and call_stack_frames[-1] is frame:
                call_stack_frames.pop()
                call_stack_names.pop()
        return local_trace

    old_out, old_err = sys.stdout, sys.stderr
    old_in = sys.stdin
    old_input = builtins.input

    sys.stdout, sys.stderr = stdout_cap, stderr_cap
    sys.stdin = StdinCapture()
    builtins.input = custom_input

    try:
        try:
            code = compile(source, USER_FILE, "exec")
        except SyntaxError as e:
            events.append({
                "line": e.lineno or 0,
                "out": "",
                "err": "SyntaxError: %s\n" % e.msg,
                "l": empty_locals_idx,
                "s": empty_stack_idx,
                "waiting_input": False,
                "is_error": True,
            })
            return json.dumps({
                "stacks": stacks_pool,
                "locals": locals_pool,
                "events": events,
            })

        g = {"__name__": "__main__"}
        sys.settrace(global_trace)
        try:
            exec(code, g)
            flush_current()
        finally:
            sys.settrace(None)

    except NeedInputSignal:
        flush_current(waiting_input=True)
    except _StepLimitExceeded:
        flush_current()
        events.append({
            "line": 0,
            "out": "",
            "err": "\n[step limit reached: %d]\n" % step_limit,
            "l": events[-1]["l"] if events else empty_locals_idx,
            "s": events[-1]["s"] if events else empty_stack_idx,
            "waiting_input": False,
            "is_error": True,
        })
    except Exception as e:
        flush_current()
        tb = e.__traceback__
        while tb and tb.tb_frame.f_code.co_filename != USER_FILE:
            tb = tb.tb_next
        last_user_tb = tb
        cur_tb = tb
        while cur_tb:
            if cur_tb.tb_frame.f_code.co_filename == USER_FILE:
                last_user_tb = cur_tb
            cur_tb = cur_tb.tb_next
        err_line = last_user_tb.tb_lineno if last_user_tb else 0
        formatted = "".join(traceback.format_exception(type(e), e, tb))
        leftover_out = stdout_cap.pop()
        leftover_err = stderr_cap.pop()
        events.append({
            "line": err_line,
            "out": leftover_out,
            "err": leftover_err + formatted,
            "l": events[-1]["l"] if events else empty_locals_idx,
            "s": events[-1]["s"] if events else empty_stack_idx,
            "waiting_input": False,
            "is_error": True,
        })
    finally:
        sys.stdout, sys.stderr = old_out, old_err
        sys.stdin = old_in
        builtins.input = old_input

    return json.dumps({
        "stacks": stacks_pool,
        "locals": locals_pool,
        "events": events,
    })
