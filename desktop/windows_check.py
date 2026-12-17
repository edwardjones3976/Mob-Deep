"""Build evidence for actual Windows binaries. Run on a clean GitHub-hosted runner."""
import ctypes
from ctypes import wintypes as wt
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import sqlite3
import struct
import subprocess
import sys
import tempfile
import time
import zipfile
import zlib

HERE = Path(__file__).resolve().parent
BINARY = HERE / "target/release"
EVIDENCE = HERE / "evidence"
DIST = HERE / "distribution"


def digest(path):
    with path.open("rb") as reader:
        return hashlib.file_digest(reader, "sha256").hexdigest()


def win_pe(path, subsystem):
    with path.open("rb") as reader:
        assert reader.read(2) == b"MZ", "missing DOS header"
        reader.seek(0x3c)
        offset, = struct.unpack("<I", reader.read(4))
        reader.seek(offset)
        assert reader.read(6) == b"PE\0\0\x64\x86", "requires Windows x64"
        reader.seek(offset + 24)
        assert reader.read(2) == b"\x0b\x02", "requires PE32+"
        reader.seek(offset + 24 + 68)
        assert int.from_bytes(reader.read(2), "little") == subsystem, "wrong subsystem"
    print("PE x64", path.name, path.stat().st_size, digest(path), flush=True)
    return {"sha256": digest(path), "bytes": path.stat().st_size, "subsystem": subsystem}


def close_desktop(pid):
    """Ask only the running test binary's main window to close normally."""
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    u = ctypes.WinDLL("user32", use_last_error=True)
    k.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
    k.OpenProcess.restype = wt.HANDLE
    k.QueryFullProcessImageNameW.argtypes = [wt.HANDLE, wt.DWORD, wt.LPWSTR, ctypes.POINTER(wt.DWORD)]
    k.CloseHandle.argtypes = [wt.HANDLE]
    handle = k.OpenProcess(0x1000, False, pid)
    if not handle:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        text = ctypes.create_unicode_buffer(32768)
        n = wt.DWORD(len(text))
        if not k.QueryFullProcessImageNameW(handle, 0, text, ctypes.byref(n)):
            raise ctypes.WinError(ctypes.get_last_error())
        if not (BINARY / "mob-deep.exe").samefile(text.value):
            raise RuntimeError("Unexpected process image")
        callback = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
        u.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
        u.GetWindowTextW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
        u.EnumWindows.argtypes = [callback, wt.LPARAM]
        u.PostMessageW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
        matches = []

        @callback
        def consider(hwnd, unused):
            owner = wt.DWORD()
            u.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
            if owner.value == pid:
                title = ctypes.create_unicode_buffer(256)
                u.GetWindowTextW(hwnd, title, 256)
                if title.value.startswith("Mob-Deep Desktop"):
                    matches.append(hwnd)
            return True

        u.EnumWindows(consider, 0)
        if len(matches) != 1 or not u.PostMessageW(matches[0], 0x0010, 0, 0):
            raise RuntimeError("Cannot close unique test window")
    finally:
        k.CloseHandle(handle)


def image(width, rgb):
    def chunk(tag, data):
        return (len(data).to_bytes(4, "big") + tag + data
                + zlib.crc32(tag + data).to_bytes(4, "big"))
    header = struct.pack(">IIBBBBB", width, 80, 8, 2, 0, 0, 0)
    rows = b"".join(b"\0" + bytes(rgb) * width for _ in range(80))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


def verify_library(folder):
    db = sqlite3.connect((folder / "library.sqlite3").as_uri() + "?mode=ro", uri=True)
    try:
        def one(sql):
            return db.execute(sql).fetchone()[0]
        assert one("PRAGMA integrity_check") == "ok"
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        assert one("select count(*) from refs where builtin=1") == 36
        assert one("select count(*) from refs where builtin=0") == 1
        assert one("select count(*) from pictures where original is null") == 32
        assert one("select count(*) from pictures where original is not null") == 2
        assert one("select count(*) from refs where shared=1") == 0
        assert one("select count(*) from terms") == 37
        prefs = json.loads(one("select prefs from library where singleton=1"))
        uid = one("select id from refs where builtin=0")
        assert prefs["saved"] == [uid] and prefs["notes"][uid] == "Personal note"
        assert prefs["shared"] == [] and prefs["boards"][-1]["ids"] == [uid]
        result = {"integrity": "ok", "references": 37, "previews": 34, "shared": 0,
                  "revision": one("select rev from library where singleton=1")}
        print("PASS SQL after restart and restore", result)
        return result
    finally:
        db.close()


def run():
    if os.environ.get("GITHUB_ACTIONS") != "true" or sys.platform != "win32" or not __debug__:
        raise SystemExit("Use a fresh Windows Actions runner with assertions enabled")
    EVIDENCE.mkdir(exist_ok=True)
    apps = {BINARY/"mob-deep.exe": 2, BINARY/"mob-deep-mcp.exe": 3}
    hashes = {path.name: win_pe(path, sub) for path, sub in apps.items()}
    root = Path(tempfile.mkdtemp(prefix="mobdeep-", dir=os.environ["RUNNER_TEMP"])).resolve()
    clean = False
    try:
        (root/"first.png").write_bytes(image(96, (230, 108, 74)))
        (root/"second.png").write_bytes(image(160, (25, 101, 82)))
        subprocess.run(["node", "windows_e2e.mjs", sys.executable, root, BINARY, EVIDENCE],
                       cwd=HERE, timeout=330, check=True)
        report = json.loads((EVIDENCE/"journey.json").read_text(encoding="utf-8"))
        assert report["complete"] and not report["exceptions"]
        assert len(report["screenshots"]) == 3 and len(report["webviews"]) == 2
        result = verify_library(root)
    finally:
        for i in range(15):
            try:
                shutil.rmtree(root)
                clean = not root.exists()
                break
            except OSError:
                time.sleep(1)
        print("Fixture cleanup", "PASS" if clean else "FAILED", flush=True)
    assert clean
    receipt = {"commit": os.environ["GITHUB_SHA"], "run": os.environ["GITHUB_RUN_ID"],
               "platform": platform.platform(), "node": subprocess.check_output(["node","-v"],text=True).strip(),
               "rustc": subprocess.check_output(["rustc","-V"],text=True).strip(),
               "files": hashes, "lockfile": digest(HERE/"Cargo.lock"), "database": result,
               "journey": report, "fixture_removed": clean}
    DIST.mkdir(exist_ok=False)
    for path in apps:
        dest = DIST/path.name
        shutil.copyfile(path,dest)
        assert digest(dest) == hashes[path.name]["sha256"]
    (DIST/"verification.json").write_text(json.dumps(receipt, indent=2), encoding="utf-8")
    (DIST/"Read me.txt").write_text(
        "Mob-Deep for Windows x64\r\n\r\nOpen mob-deep.exe. Microsoft Edge WebView2 is required.\r\n"
        "The companion mob-deep-mcp.exe is optional and runs through an MCP client over stdio.\r\n"
        "Open the app first. Imports are private until you enable live access for that item.\r\n"
        "Use Backup & restore before moving your library. This preview is unsigned.\r\n",encoding="utf-8")
    packed = DIST/"Mob-Deep-Windows-x64.zip"
    with zipfile.ZipFile(packed, "w", zipfile.ZIP_DEFLATED) as out:
        for path in [*apps, DIST/"Read me.txt", DIST/"verification.json"]:
            out.write(path, "Mob-Deep/"+path.name)
    with zipfile.ZipFile(packed) as out:
        assert out.testzip() is None
        for name, meta in hashes.items():
            assert hashlib.sha256(out.read("Mob-Deep/"+name)).hexdigest() == meta["sha256"]
    (DIST/"SHA256SUMS.txt").write_text("".join(
        f"{digest(p)}  {p.name}\n" for p in sorted(DIST.iterdir()) if p.is_file()),encoding="ascii")
    print("PASS verified package",digest(packed),packed.stat().st_size,flush=True)


if __name__ == "__main__":
    if len(sys.argv)==3 and sys.argv[1]=="close":
        close_desktop(int(sys.argv[2]))
    else:
        run()
