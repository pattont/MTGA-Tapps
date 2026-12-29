"""Run one foreground check at a time across local Tapps worktrees (POSIX)."""

import argparse
import os
from pathlib import Path
import socket
import sys


class CheckBlocked(Exception):
    def __init__(self, message, code):
        super().__init__(message)
        self.code = code


def acquire(label, *, loopback=False):
    """Return an open lock. Closing it or exiting releases the slot."""
    import fcntl

    cache = Path.home() / ("Library/Caches" if sys.platform == "darwin" else ".cache")
    folder = cache / "MTGA-Tapps-checks"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = folder / "heavy.lock"
    # A wrapped pytest invocation can reuse the descriptor across exec. Check
    # its identity and reacquire flock rather than trusting an environment flag.
    try:
        fd = int(os.environ["TAPPS_CHECK_FD"])
        if not os.path.samestat(os.fstat(fd), path.stat()):
            raise ValueError
        lock = os.fdopen(os.dup(fd), "a+")
    except (KeyError, ValueError, OSError):
        lock = path.open("a+")

    try:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            lock.seek(0)
            owner = lock.read(512).strip() or "another session"
            raise CheckBlocked(f"BUSY: {owner}. Check did not run.", 75) from None
        if loopback:
            try:
                with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
                    probe.bind(("127.0.0.1", 0))
                    probe.listen(1)
            except OSError as exc:
                raise CheckBlocked(f"Localhost unavailable ({exc}). Check did not run.", 77)
        lock.seek(0)
        lock.truncate()
        lock.write(f"PID {os.getpid()} ({label}) in {Path.cwd()}\n")
        lock.flush()
        try:
            if os.nice(0) < 10:
                os.nice(10)
        except PermissionError:
            print("Priority change blocked. Keeping the lock at current priority.", file=sys.stderr)
        return lock
    except BaseException:
        lock.close()
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--loopback", action="store_true", help="check local HTTP server access")
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    command = args.command
    if command[:1] == ["--"]:
        command = command[1:]
    if not command or os.name != "posix":
        parser.error("use a POSIX host and supply a foreground command after --")
    try:
        with acquire(Path(command[0]).name, loopback=args.loopback) as lock:
            os.set_inheritable(lock.fileno(), True)
            os.environ["TAPPS_CHECK_FD"] = str(lock.fileno())
            os.execvp(command[0], command)
    except CheckBlocked as exc:
        print(exc, file=sys.stderr)
        return exc.code
    except OSError as exc:
        print(f"Cannot start check: {exc}", file=sys.stderr)
        return 127 if isinstance(exc, FileNotFoundError) else 126


if __name__ == "__main__":
    sys.exit(main())
