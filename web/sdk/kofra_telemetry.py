"""Kofra telemetry SDK for Python 3.8+. Standard library only.

    import kofra_telemetry as kofra
    kofra.init(server="https://apps.example.com", key="kti_...", version="1.4.0")
    kofra.track("export.completed", rows=1200)

Sends a session on init, your events, and uncaught exceptions as crashes (sys.excepthook
and threading.excepthook). Events are sent in the background every few seconds and at exit.
"""
import atexit
import json
import os
import platform
import sys
import threading
import traceback
import urllib.request
import uuid
from datetime import datetime, timezone

_lock = threading.Lock()
_queue = []
_cfg = None
_session = None
_device = None
_timer = None


def _device_id():
    path = os.path.join(os.path.expanduser("~"), ".kofra", "device-id")
    try:
        with open(path) as f:
            return f.read().strip()
    except OSError:
        pass
    value = str(uuid.uuid4())
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            f.write(value)
    except OSError:
        pass
    return value


def _os():
    return {"Windows": "windows", "Darwin": "macos", "Linux": "linux"}.get(platform.system(), platform.system().lower())


def _arch():
    m = platform.machine().lower()
    return {"amd64": "x64", "x86_64": "x64", "aarch64": "arm64", "arm64": "arm64"}.get(m, m)


def _push(event):
    if _cfg is None:
        return
    event.setdefault("version", _cfg["version"])
    event.update(os=_os(), arch=_arch(), deviceId=_device, sessionId=_session,
                 timestamp=datetime.now(timezone.utc).isoformat())
    with _lock:
        _queue.append(event)
        size = len(_queue)
    if size >= 50 or event["type"] == "crash":
        flush()
    else:
        _schedule()


def _schedule():
    global _timer
    with _lock:
        if _timer is None:
            _timer = threading.Timer(_cfg.get("flush_interval", 5.0), flush)
            _timer.daemon = True
            _timer.start()


def flush():
    """Sends queued events now. Called automatically; safe to call yourself."""
    global _timer
    with _lock:
        _timer = None
        events, _queue[:] = _queue[:100], _queue[100:]
    if not events or _cfg is None:
        return
    req = urllib.request.Request(
        _cfg["server"].rstrip("/") + "/ingest/v1/events",
        data=json.dumps({"events": events}).encode(),
        headers={"content-type": "application/json", "x-kofra-key": _cfg["key"]},
        method="POST",
    )
    try:
        urllib.request.urlopen(req, timeout=10).read()
    except Exception:  # keep the app running if the store is unreachable
        with _lock:
            if len(_queue) < 500:
                _queue[:0] = events


def _error(kind, exc_type, exc, tb, **props):
    return {
        "type": kind,
        "name": exc_type.__name__,
        "message": str(exc),
        "stack": "".join(traceback.format_exception(exc_type, exc, tb))[-16000:],
        "props": props or None,
    }


def init(server, key, version, auto_capture=True, flush_interval=5.0):
    """Starts reporting for this process."""
    global _cfg, _session, _device
    _cfg = {"server": server, "key": key, "version": version, "flush_interval": flush_interval}
    _session = str(uuid.uuid4())
    _device = _device_id()
    _push({"type": "session"})
    atexit.register(flush)
    if not auto_capture:
        return
    previous = sys.excepthook

    def hook(exc_type, exc, tb):
        if not issubclass(exc_type, KeyboardInterrupt):
            _push(_error("crash", exc_type, exc, tb))
        previous(exc_type, exc, tb)

    sys.excepthook = hook
    if hasattr(threading, "excepthook"):
        thread_previous = threading.excepthook

        def thread_hook(args):
            _push(_error("crash", args.exc_type, args.exc_value, args.exc_traceback, thread=args.thread.name if args.thread else None))
            thread_previous(args)

        threading.excepthook = thread_hook


def track(name, **props):
    """Counts something people do: track("report.exported", rows=12)."""
    _push({"type": "event", "name": str(name)[:200], "props": props or None})


def capture_exception(exc=None, fatal=False, **props):
    """Reports a handled exception (the current one if exc is None)."""
    if exc is None:
        exc_type, exc, tb = sys.exc_info()
    else:
        exc_type, tb = type(exc), exc.__traceback__
    if exc is not None:
        _push(_error("crash" if fatal else "error", exc_type, exc, tb, **props))
