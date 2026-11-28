# -*- coding: utf-8 -*-
"""
TerraNova Intelligence (TM) — Standalone PC Desktop Launcher (Zero Host)
Compatible with ALL Python versions: Python 2.7 and Python 3.5 through 3.14+.

Starts the local TerraNova GIS backend strictly on 127.0.0.1 (zero LAN exposure,
zero external web host required) and opens a standalone desktop application window
using PyWebView (if installed), Microsoft Edge App Mode, Google Chrome App Mode,
or the default system browser as fallback.

Note: The primary Inno Setup 6 Windows Installer (TerraNova_Intelligence_4.2.0_Setup_x64.exe)
does NOT require Python at all and works on every Windows 10/11 PC regardless of which
Python version (or none) is installed.
"""
from __future__ import print_function, unicode_literals

import os
import shutil
import socket
import subprocess
import sys
import time
import webbrowser

try:
    from urllib.request import urlopen
except ImportError:
    from urllib2 import urlopen  # Python 2.7 compatibility

LOCAL_HOST = "127.0.0.1"
DEFAULT_PORT = 34510


def ensure_dir(dir_path):
    """Create directory recursively in a way compatible with Python 2.7 and 3.x."""
    if not os.path.isdir(dir_path):
        try:
            os.makedirs(dir_path)
        except OSError:
            if not os.path.isdir(dir_path):
                raise


def find_free_port(preferred=DEFAULT_PORT):
    """Find an available private 127.0.0.1 port (Python 2.7 + 3.x safe)."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        if sock.connect_ex((LOCAL_HOST, preferred)) != 0:
            return preferred
    finally:
        sock.close()

    sock2 = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock2.bind((LOCAL_HOST, 0))
        return int(sock2.getsockname()[1])
    finally:
        sock2.close()


def wait_for_health(url, timeout_s=20.0):
    """Poll local 127.0.0.1 engine until ready."""
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            resp = urlopen(url, timeout=1.5)
            try:
                status = getattr(resp, "status", None)
                if status is None and hasattr(resp, "getcode"):
                    status = resp.getcode()
                if status and 200 <= int(status) < 500:
                    return True
            finally:
                try:
                    resp.close()
                except Exception:
                    pass
        except Exception:
            time.sleep(0.25)
    return False


def find_node_executable():
    """Locate Node.js binary across Windows / Linux / macOS (Python 2.7 + 3.x safe)."""
    which_fn = getattr(shutil, "which", None)
    if which_fn is not None:
        found = which_fn("node")
        if found:
            return found

    candidates = [
        r"C:\Program Files\nodejs\node.exe",
        r"C:\Program Files (x86)\nodejs\node.exe",
        "/usr/local/bin/node",
        "/usr/bin/node",
    ]
    for path_item in candidates:
        if os.path.isfile(path_item):
            return path_item
    return "node"


def find_chromium_app_browser():
    """Find Microsoft Edge or Google Chrome for native standalone --app window mode."""
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    local_app_data = os.environ.get("LOCALAPPDATA", "")
    if local_app_data:
        candidates.append(
            os.path.join(local_app_data, "Google", "Chrome", "Application", "chrome.exe")
        )
    for exe in candidates:
        if os.path.isfile(exe):
            return exe
    return None


def resolve_app_dir():
    """Resolve root workspace directory whether frozen (PyInstaller) or script."""
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        return os.path.abspath(meipass)
    script_dir = os.path.dirname(os.path.abspath(__file__))
    return os.path.abspath(os.path.join(script_dir, os.pardir))


def main():
    app_dir = resolve_app_dir()
    port = find_free_port(DEFAULT_PORT)

    local_app_data = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
    data_dir = os.path.join(local_app_data, "TerraNova Intelligence", "data")
    ensure_dir(data_dir)

    dist_dir = os.path.join(app_dir, "dist")
    bundled_server = os.path.join(app_dir, "dist-desktop", "server.cjs")
    ts_server = os.path.join(app_dir, "server.ts")
    node_exe = find_node_executable()

    env = dict(os.environ)
    env["NODE_ENV"] = "production"
    env["GRMAS_HOST"] = str(LOCAL_HOST)
    env["GRMAS_PORT"] = str(port)
    env["GRMAS_DATA_DIR"] = str(data_dir)
    env["GRMAS_DIST_DIR"] = str(dist_dir)
    env["GRMAS_DESKTOP_MODE"] = "1"

    if os.path.isfile(bundled_server):
        cmd = [node_exe, bundled_server]
    elif os.path.isfile(ts_server):
        cmd = [node_exe, "--import", "tsx", ts_server]
    else:
        raise RuntimeError(
            "TerraNova server entry not found in {0}".format(app_dir)
        )

    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    popen_kwargs = {
        "cwd": app_dir,
        "env": env,
    }
    if os.name == "nt" and creation_flags:
        popen_kwargs["creationflags"] = creation_flags

    proc = subprocess.Popen(cmd, **popen_kwargs)
    base_url = "http://{0}:{1}".format(LOCAL_HOST, port)

    try:
        if not wait_for_health("{0}/api/auth/status".format(base_url), timeout_s=22.0):
            raise RuntimeError(
                "TerraNova local GIS engine failed to respond on {0}.".format(base_url)
            )

        try:
            import webview  # type: ignore

            webview.create_window(
                "TerraNova Intelligence - Standalone Desktop GIS",
                base_url,
                width=1440,
                height=900,
                min_size=(1024, 700),
            )
            webview.start()
        except ImportError:
            browser_exe = find_chromium_app_browser()
            if browser_exe:
                profile_dir = os.path.join(
                    local_app_data, "TerraNova Intelligence", "desktop-profile"
                )
                ensure_dir(profile_dir)
                subprocess.call([
                    browser_exe,
                    "--app={0}".format(base_url),
                    "--window-size=1440,900",
                    "--user-data-dir={0}".format(profile_dir),
                ])
            else:
                webbrowser.open(base_url)
                print(
                    "TerraNova Intelligence running locally at {0} (press Ctrl+C to quit).".format(
                        base_url
                    )
                )
                proc.wait()
    finally:
        if proc.poll() is None:
            try:
                proc.terminate()
            except Exception:
                pass


if __name__ == "__main__":
    main()
