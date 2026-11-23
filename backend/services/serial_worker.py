"""Child-process side of the T-Code serial output.

Runs SerialPlayback in its own interpreter so the 10 ms output loop never waits
for the backend's interpreter lock. Measured on a real library: inside the
backend process, browsing/tagging requests delayed ticks by up to ~220 ms
(the device jitters); in a separate process the worst gap stayed ~14 ms.

Two connections come from the parent: an RPC channel (one request, one reply)
and a one-way media-clock channel fed from the VLC monitor. The worker exits,
closing the port, as soon as the parent goes away.
"""
import os
import sys
import threading
import time
from multiprocessing.connection import Client

# Matches the native surface: a clock older than this is not playing.
CLOCK_LEASE_SECONDS = 2.


def run(address=None, authkey=None):
    host, port = (address or os.environ["VAULT_SERIAL_WORKER_ADDRESS"]).rsplit(":", 1)
    key = bytes.fromhex(authkey or os.environ["VAULT_SERIAL_WORKER_KEY"])
    rpc = Client((host, int(port)), authkey=key)
    clock_channel = Client((host, int(port)), authkey=key)
    sys.setswitchinterval(.001)

    from services.serial_playback import SerialPlayback

    latest = {"clock": None}

    def media_clock(session_id):
        clock = latest["clock"]
        if not clock or clock.get("session") != session_id or clock.get("missing"):
            return None
        fresh = time.perf_counter() - float(clock.get("observedAt", 0)) <= CLOCK_LEASE_SECONDS
        return {**clock, "playing": bool(clock.get("playing")) and fresh}

    def receive_clock():
        try:
            while True:
                latest["clock"] = clock_channel.recv()
        except (EOFError, OSError):
            pass

    threading.Thread(target=receive_clock, name="vault-tcode-clock", daemon=True).start()
    playback = SerialPlayback(media_clock)
    allowed = {"connect", "start", "update", "move", "stop", "status", "disconnect", "ports"}
    try:
        while True:
            try:
                op, args = rpc.recv()
            except (EOFError, OSError):
                break
            if op == "shutdown":
                rpc.send(("ok", None))
                break
            if op == "clock_probe":
                rpc.send(("ok", media_clock(*args)))
                continue
            if op not in allowed:
                rpc.send(("err", "ValueError", f"Unknown serial operation {op}"))
                continue
            try:
                rpc.send(("ok", getattr(playback, op)(*args)))
            except Exception as exc:  # surfaced to the page like before
                rpc.send(("err", type(exc).__name__, str(exc)))
    finally:
        try:
            playback.disconnect()
        except Exception:
            pass
        for channel in (rpc, clock_channel):
            try:
                channel.close()
            except Exception:
                pass


if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    run()
