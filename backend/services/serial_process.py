"""Parent-side stand-in for SerialPlayback that runs it in a worker process.

Same methods as SerialPlayback, so the desktop bridge and the page are
unchanged. The worker owns the serial port and the 10 ms output loop; this
side forwards calls and pumps the VLC media clock to it. If the worker cannot
start, everything falls back to the in-process SerialPlayback (the previous
behaviour), so the device always works.
"""
import logging
import os
import secrets
import subprocess
import sys
import threading
import time
from multiprocessing.connection import Listener

from services.serial_playback import SerialPlayback

log = logging.getLogger(__name__)

WORKER_FLAG = "--serial-worker"
START_TIMEOUT = 15.
CALL_TIMEOUT = 5.
CLOCK_PUMP_INTERVAL = .012

_ERRORS = {"ValueError": ValueError, "RuntimeError": RuntimeError, "IOError": IOError, "OSError": OSError}


def _worker_command():
    if getattr(sys, "frozen", False):
        return [sys.executable, WORKER_FLAG]
    backend = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    code = f"import sys; sys.path.insert(0, {backend!r}); from services.serial_worker import run; run()"
    return [sys.executable, "-c", code]


class SerialOutputProcess:
    def __init__(self, media_clock=None, use_worker=True):
        self._media_clock = media_clock
        self._use_worker = use_worker and os.environ.get("VAULT_SERIAL_IN_PROCESS") != "1"
        self._local = SerialPlayback(media_clock)  # ports(), status() before connect, and fallback
        self._fallback = False
        self._proc = None
        self._rpc = None
        self._clock_channel = None
        self._call_lock = threading.Lock()
        self._session = None
        self._pump = None
        self._pump_stop = threading.Event()

    # ── worker lifecycle ──────────────────────────────────────────────────────
    def _alive(self):
        return self._proc is not None and self._proc.poll() is None and self._rpc is not None

    def _start_worker(self):
        if self._alive():
            return True
        if not self._use_worker or self._fallback:
            return False
        self._stop_worker()
        key = secrets.token_bytes(32)
        listener = Listener(("127.0.0.1", 0), authkey=key)
        host, port = listener.address
        env = dict(os.environ, VAULT_SERIAL_WORKER_ADDRESS=f"{host}:{port}", VAULT_SERIAL_WORKER_KEY=key.hex())
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            self._proc = subprocess.Popen(_worker_command(), env=env, creationflags=flags,
                                          stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            accepted = {}

            def accept():
                try:
                    accepted["rpc"] = listener.accept()
                    accepted["clock"] = listener.accept()
                except Exception as exc:  # pragma: no cover - surfaced below
                    accepted["error"] = exc

            waiter = threading.Thread(target=accept, daemon=True)
            waiter.start()
            waiter.join(START_TIMEOUT)
            if "clock" not in accepted:
                raise RuntimeError(f"serial worker did not connect ({accepted.get('error') or 'timeout'})")
            self._rpc, self._clock_channel = accepted["rpc"], accepted["clock"]
        except Exception as exc:
            log.warning("Serial output worker unavailable, using in-process output: %s", exc)
            self._fallback = True
            self._stop_worker()
            return False
        finally:
            listener.close()
        self._pump_stop.clear()
        self._pump = threading.Thread(target=self._pump_clock, name="vault-tcode-clock-pump", daemon=True)
        self._pump.start()
        return True

    def _stop_worker(self):
        self._pump_stop.set()
        rpc, self._rpc = self._rpc, None
        if rpc is not None:
            try:
                rpc.send(("shutdown", ()))
                if rpc.poll(2):
                    rpc.recv()
            except Exception:
                pass
            try:
                rpc.close()
            except Exception:
                pass
        channel, self._clock_channel = self._clock_channel, None
        if channel is not None:
            try:
                channel.close()
            except Exception:
                pass
        proc, self._proc = self._proc, None
        if proc is not None:
            try:
                proc.wait(timeout=3)
            except Exception:
                proc.kill()

    def _call(self, op, *args):
        with self._call_lock:
            if not self._alive():
                raise RuntimeError("Serial device is not connected")
            try:
                self._rpc.send((op, args))
                if not self._rpc.poll(CALL_TIMEOUT):
                    raise RuntimeError("Serial output did not respond")
                reply = self._rpc.recv()
            except (EOFError, OSError) as exc:
                self._stop_worker()
                raise RuntimeError(f"Serial output stopped: {exc}") from exc
        if reply[0] == "ok":
            return reply[1]
        raise _ERRORS.get(reply[1], RuntimeError)(reply[2])

    def _pump_clock(self):
        """Forward the VLC clock to the worker. Delays here are harmless: the
        worker's clock follower extrapolates between observations."""
        last = None
        while not self._pump_stop.wait(CLOCK_PUMP_INTERVAL):
            session = self._session
            if not session or not self._media_clock or self._clock_channel is None:
                continue
            try:
                clock = self._media_clock(session)
            except Exception:
                clock = None
            message = dict(clock, session=session) if clock else {"session": session, "missing": True}
            marker = (session, message.get("observedAt"), message.get("revision"), message.get("playing"), message.get("missing"))
            if marker == last:
                continue
            last = marker
            try:
                self._clock_channel.send(message)
            except Exception:
                break

    # ── SerialPlayback API ────────────────────────────────────────────────────
    def ports(self):
        return self._local.ports()

    def connect(self, device):
        if self._start_worker():
            return self._call("connect", device)
        return self._local.connect(device)

    def start(self, payload):
        if payload.get("owner") == "video" and payload.get("mediaSession"):
            self._session = payload["mediaSession"]
        else:
            self._session = None
        if self._alive():
            return self._call("start", payload)
        return self._local.start(payload)

    def update(self, patch):
        if self._alive():
            return self._call("update", patch)
        return self._local.update(patch)

    def move(self, axis, position, duration, generation):
        if self._alive():
            return self._call("move", axis, position, duration, generation)
        return self._local.move(axis, position, duration, generation)

    def stop(self, generation, park=False):
        if self._alive():
            return self._call("stop", generation, park)
        return self._local.stop(generation, park)

    def status(self):
        if self._alive():
            try:
                return self._call("status")
            except RuntimeError:
                pass
        return self._local.status()

    def disconnect(self):
        self._session = None
        if self._alive():
            try:
                self._call("disconnect")
            except Exception:
                pass
            self._stop_worker()
        self._local.disconnect()
