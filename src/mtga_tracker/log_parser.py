"""MTGA log file parser.

Parses the MTGA Player.log file to extract game events.
"""

import json
import os
import platform
from pathlib import Path
from typing import Optional, Generator, Dict, Any, List, Tuple

from .log_entry import LineBuffer, LogEntry
from .log_json import parse_json_from_body
from .event_router import EventRouter, RoutedLogEvent
from .client_actions import parse_client_action


def iter_lines_reversed(path, chunk_size: int = 1 << 20, *, end=None):
    """Yield the file's lines last to first, reading it from the end in
    chunks, so a caller that wants the newest match-room line or the last
    few hundred lines never loads a whole Player.log (tens to hundreds of
    MB during a long Arena session). Lines carry a trailing newline like
    readlines(), with Windows' carriage return dropped. The file is opened
    before the first line is asked for, so a missing log raises here, inside
    the caller's try, not from inside its loop.
    """
    handle = open(path, "rb")  # noqa: SIM115 - handed to the generator below
    return _lines_reversed(handle, chunk_size, end)


def _lines_reversed(handle, chunk_size: int, end=None):
    with handle:
        handle.seek(0, 2)
        position = handle.tell() if end is None else min(handle.tell(), end)
        carry = b""
        newest = True
        while position > 0:
            size = min(chunk_size, position)
            position -= size
            handle.seek(position)
            parts = (handle.read(size) + carry).split(b"\n")
            carry = parts[0]
            for part in reversed(parts[1:]):
                if newest:
                    newest = False
                    if not part:  # the file ends with a newline
                        continue
                    yield part.rstrip(b"\r").decode("utf-8", errors="ignore")
                    continue
                yield part.rstrip(b"\r").decode("utf-8", errors="ignore") + "\n"
        if carry:
            line = carry.rstrip(b"\r").decode("utf-8", errors="ignore")
            yield line if newest else line + "\n"


def tail_lines(path, count: int, *, end=None) -> List[str]:
    """The last `count` lines of the file, oldest first (readlines()[-count:])."""
    lines: List[str] = []
    for line in iter_lines_reversed(path, end=end):
        lines.append(line)
        if len(lines) >= count:
            break
    lines.reverse()
    return lines


MAX_ENTRY_BYTES = 16 * 1024 * 1024


class MTGALogParser:
    """Parser for MTGA Player.log files."""

    def __init__(self, log_path: Optional[str] = None):
        """Initialize the log parser.

        Args:
            log_path: Optional path to the MTGA log file. If not provided,
                      will attempt to find it automatically.
        """
        self.log_path = log_path or self._find_log_path()
        self.last_position = 0
        self.entry_end = None
        self._line_buffer = LineBuffer()
        self._identity = None
        self._partial = bytearray()
        self._pending_size = 0
        self._discard_line = False
        self.incomplete_reads = 0
        self.event_router = EventRouter()

    def route_entry(self, entry: LogEntry) -> RoutedLogEvent:
        """Classify a complete log entry and update parser health counters."""
        return self.event_router.route(entry)

    @staticmethod
    def _find_log_path() -> str:
        """Find the MTGA log file path based on the operating system.

        Returns:
            Path to the Player.log file.

        Raises:
            FileNotFoundError: If the log file cannot be found.
        """
        system = platform.system()

        if system == "Windows":
            # Windows: %APPDATA%\LocalLow\Wizards Of The Coast\MTGA\Player.log
            appdata = os.getenv("APPDATA")
            if appdata:
                # LocalLow is a sibling of Roaming (APPDATA)
                local_low = Path(appdata).parent / "LocalLow"
                log_path = local_low / "Wizards Of The Coast" / "MTGA" / "Player.log"
            else:
                raise FileNotFoundError("Could not find APPDATA environment variable")
        elif system == "Darwin":
            # macOS: ~/Library/Logs/Wizards Of The Coast/MTGA/Player.log
            log_path = (
                Path.home() / "Library" / "Logs" / "Wizards Of The Coast" / "MTGA" / "Player.log"
            )
        else:
            raise FileNotFoundError(f"Unsupported operating system: {system}")

        if not log_path.exists():
            raise FileNotFoundError(
                f"MTGA log file not found at {log_path}. "
                f"Make sure MTGA is installed and has been run at least once."
            )

        return str(log_path)

    def read_new_entries(self) -> Generator[LogEntry, None, None]:
        """Read complete log entries from the log file since last read."""
        yield from self._read_new_entries()

    def read_new_lines(self) -> Generator[str, None, None]:
        """Read new complete-entry strings from the log file since last read.

        Yields:
            New complete log entries rendered as strings.
        """
        for entry in self._read_new_entries():
            yield self._entry_to_legacy_line(entry)

    def _read_new_entries(self) -> Generator[LogEntry, None, None]:
        """Read complete entries from the log file since last read."""
        try:
            stat = os.stat(self.log_path)
            if self._identity == (stat.st_dev, stat.st_ino) and stat.st_size == self.last_position:
                return
            with open(self.log_path, "rb") as f:
                stat = os.fstat(f.fileno())
                identity = (stat.st_dev, stat.st_ino)
                if stat.st_size < self.last_position or self._identity not in (None, identity):
                    self._reset_tail()
                    self.last_position = 0
                self._identity = identity
                f.seek(self.last_position)
                while True:
                    chunk = f.readline(65536)
                    if not chunk:
                        break
                    self.last_position = f.tell()
                    if not self._discard_line:
                        self._partial.extend(chunk)
                        if len(self._partial) > MAX_ENTRY_BYTES:
                            self.incomplete_reads += 1
                            self._partial.clear()
                            self._discard_line = True
                    if not chunk.endswith(b"\n"):
                        continue
                    if self._discard_line:
                        self._discard_line = False
                        self._pending_size = 0
                        self._line_buffer.reset()
                        continue
                    size = len(self._partial)
                    line = self._partial.decode("utf-8", "replace")
                    self._partial.clear()
                    if self._line_buffer.detect_header(line):
                        self._pending_size = 0
                    self._pending_size += size
                    if self._pending_size > MAX_ENTRY_BYTES:
                        self.incomplete_reads += 1
                        self._line_buffer.reset()
                        self._pending_size = 0
                        continue
                    # Metadata backfills must see only the log through this
                    # entry. The next header can release two entries at once.
                    pending = self._line_buffer.pending
                    for index, entry in enumerate(self._line_buffer.push_line(line)):
                        self.entry_end = (
                            self.last_position - size
                            if pending and index == 0
                            else self.last_position
                        )
                        yield entry
                for entry in self._line_buffer.drain_ready():
                    self.entry_end = self.last_position - len(self._partial)
                    yield entry
        except FileNotFoundError:
            print(f"Warning: Log file not found at {self.log_path}")
        except Exception as e:
            self.incomplete_reads += 1
            print(f"Error reading log file: {e}")

    @staticmethod
    def _try_parse_json_blob(lines: List[str]) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """Return parsed JSON object and compact string when buffered lines form valid JSON."""
        blob = "\n".join(lines).strip()
        if not blob:
            return None, None
        try:
            data = json.loads(blob)
        except json.JSONDecodeError:
            return None, None
        if not isinstance(data, dict):
            return None, None
        return data, json.dumps(data, separators=(",", ":"))

    @classmethod
    def _entry_to_legacy_line(cls, entry: LogEntry) -> str:
        """Return an entry body in the compact line shape existing callers expect."""
        lines = entry.body.splitlines()
        if len(lines) <= 1:
            return entry.body
        for index, line in enumerate(lines):
            if line.strip().startswith("{"):
                parsed, compact = cls._try_parse_json_blob(lines[index:])
                if parsed is not None and compact is not None:
                    prefix = " ".join(part.strip() for part in lines[:index] if part.strip())
                    return f"{prefix} {compact}".strip()
                break
        return entry.body

    @staticmethod
    def _looks_like_json_prefix(line: str) -> bool:
        """Return True when a non-JSON line is a prefix for a following JSON block."""
        lower = line.lower()
        return any(
            token in lower
            for token in (
                "gretoclientevent",
                "clienttogremessage",
                "clienttogreuimessage",
                "gamestatemessage",
            )
        )

    def parse_json_from_line(self, line: str) -> Optional[Dict[str, Any]]:
        """Extract and parse JSON data from a log line.

        MTGA log lines often contain JSON data. This method extracts and parses it.

        Args:
            line: A line from the log file.

        Returns:
            Parsed JSON data as a dictionary, or None if no valid JSON found.
        """
        data = parse_json_from_body(line)
        return data if isinstance(data, dict) else None

    def extract_game_state_events(self, line: str) -> List[Dict[str, Any]]:
        """Extract ordered game-state events from one log line.

        Args:
            line: A line from the log file.

        Returns:
            Ordered event dictionaries, one per game-state payload found in the line.
        """
        # Look for common card event indicators in MTGA logs (case-insensitive)
        line_lower = line.lower()
        card_event_patterns = [
            "gamestatemessage",
            "gretoclientevent",
            "clienttogremessage",
            "greto",
        ]

        # Check if this line contains a card event indicator
        has_pattern = any(pattern in line_lower for pattern in card_event_patterns)

        # Also check if line starts with JSON (might be a JSON-only line)
        line_stripped = line.strip()
        is_json_line = line_stripped.startswith("{") and line_stripped.endswith("}")

        if not has_pattern and not is_json_line:
            return []

        # Parse JSON from line
        data = self.parse_json_from_line(line)
        if not data:
            return []
        events: List[Dict[str, Any]] = []

        # Check for game state messages
        if "gameStateMessage" in data:
            game_state = data["gameStateMessage"]
            if isinstance(game_state, dict):
                events.append({"type": "game_state", "data": game_state})
            return events

        # Check for GRE (Game Rules Engine) events. Preserve per-message ordering.
        if "greToClientEvent" in data:
            gre_event = data["greToClientEvent"]
            if "greToClientMessages" in gre_event:
                for message in gre_event["greToClientMessages"]:
                    msg_type = message.get("type", "")
                    if msg_type not in ("GREMessageType_GameStateMessage", "GREMessageType_QueuedGameStateMessage"):
                        continue
                    game_state = (
                        message.get("gameStateMessage")
                        or message.get("queuedGameStateMessage")
                        or {}
                    )
                    if isinstance(game_state, dict) and game_state:
                        events.append(
                            {
                                "type": "game_state",
                                "data": game_state,
                                "message_type": msg_type,
                            }
                        )

        return events

    def extract_client_gre_payloads(self, line: str) -> List[Dict[str, Any]]:
        """Extract ordered client-to-GRE payloads from one log line."""
        line_lower = line.lower()
        if not any(token in line_lower for token in ("clienttogremessage", "clienttogreuimessage")):
            data = self.parse_json_from_line(line)
        else:
            data = self.parse_json_from_line(line)
        if not isinstance(data, dict):
            return []

        payloads: List[Dict[str, Any]] = []
        normalized = parse_client_action(data)
        if normalized is not None:
            raw_payload = normalized.get("raw")
            if isinstance(raw_payload, dict):
                payloads.append(
                    {
                        "type": "client_gre_message",
                        "data": raw_payload,
                        "normalized": normalized,
                        "service_type": data.get("clientToMatchServiceMessageType"),
                    }
                )
        return payloads

    def extract_card_events(self, line: str) -> Optional[Dict[str, Any]]:
        """Backward-compatible first game-state event extractor."""
        events = self.extract_game_state_events(line)
        return events[0] if events else None

    def _reset_tail(self):
        self.entry_end = None
        if self._partial or self._line_buffer.pending:
            self.incomplete_reads += 1
        self._line_buffer.reset()
        self._partial.clear()
        self._pending_size = 0
        self._discard_line = False

    def reset_position(self):
        """Reset the read position to the end of the file.

        Useful for starting fresh and only tracking new events.
        """
        try:
            with open(self.log_path, "r", encoding="utf-8") as f:
                self._reset_tail()
                stat = os.fstat(f.fileno())
                self._identity = (stat.st_dev, stat.st_ino)
                f.seek(0, 2)  # Seek to end
                self.last_position = f.tell()
        except Exception as e:
            print(f"Error resetting position: {e}")
