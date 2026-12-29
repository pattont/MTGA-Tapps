"""Loopback validation page and restricted new-parser Live Feed, Game Detail and Replay."""

from __future__ import annotations

import json
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from mtga_tracker.dashboard import DashboardHandler, _send_bytes

READS = {
    "/api/live",
    "/api/version",
    "/api/game",
    "/api/game/share",
    "/api/replay",
    "/api/replay-bookmarks",
    "/api/games",
    "/api/snapshot",
    "/api/replay/warm",
}
BOOKMARKS = {
    "/api/replay-bookmarks",
    "/api/replay-bookmarks/live",
    "/api/replay-bookmarks/remove",
    "/api/replay-bookmarks/review",
    "/api/replay-bookmarks/note",
}


def serve(port, shadow, dist, state):
    if not (dist / "index.html").is_file():
        raise ValueError("Build the branch dashboard in ui with npm run build first.")

    class Handler(DashboardHandler):
        db_path = shadow
        static_dir = dist

        def log_message(self, *args):
            pass

        def _local(self):
            if self.headers.get("Host") not in (
                f"127.0.0.1:{self.server.server_port}",
                f"localhost:{self.server.server_port}",
            ):
                self.send_error(403)
                return False
            return True

        def do_GET(self):
            if not self._local():
                return
            path = urlparse(self.path).path
            if path in ("/validation", "/validation/"):
                body = Path(__file__).with_name("validation.html").read_bytes()
                return _send_bytes(
                    self,
                    200,
                    body,
                    "text/html; charset=utf-8",
                    {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"},
                )
            if path in ("/", "/index.html"):
                # Visually distinguish test tabs, including a collapsed sidebar.
                marker = b"""<style>
                .brand-wordmark{font-size:0!important}
                .brand-wordmark::after{content:'Test parser';font-size:18px;color:var(--accent)}
                .sidebar{box-shadow:inset 3px 0 #42bba0!important}
                </style>"""
                body = (dist / "index.html").read_bytes().replace(b"</head>", marker + b"</head>")
                return _send_bytes(
                    self, 200, body, "text/html; charset=utf-8", {"Cache-Control": "no-store"}
                )
            if path in ("/api/update", "/api/ai-review/status"):
                # Some pages always ask. Never initialize the updater or a provider.
                body = (
                    {}
                    if path == "/api/update"
                    else {
                        "enabled": False,
                        "features": {"game": False, "losses": False, "sideboard": False},
                    }
                )
                return _send_bytes(
                    self,
                    200,
                    json.dumps(body).encode(),
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
            if path == "/api/validation":
                report = state["report"]
                games = report["games"]

                detail = parse_qs(urlparse(self.path).query).get("game", [""])[0]
                items = []
                for game in games:
                    key = game["key"]
                    if key == detail:
                        items.append(game)
                    else:
                        items.append(
                            {k: v for k, v in game.items() if k not in ("rows", "changes")}
                        )
                data = dict(report, games=items, primary_port=state["primary_port"])
                return _send_bytes(
                    self,
                    200,
                    json.dumps(data).encode(),
                    "application/json",
                    {"Cache-Control": "no-store"},
                )
            if path.startswith("/api/") and path not in READS:
                return self.send_error(404)
            super().do_GET()

        def do_POST(self):
            if not self._local():
                return
            if urlparse(self.path).path not in BOOKMARKS:
                return self.send_error(403)
            super().do_POST()

        def do_OPTIONS(self):
            self.send_error(403)

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)
