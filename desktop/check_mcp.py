"""Exercise the actual Python stdio process with a synthetic, disposable export."""
import base64
import json
import struct
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path

root = Path(__file__).resolve().parent.parent
server = root/"mob_deep_mcp.py"
page = (root/"Mob-Deep Portable.html").read_text(encoding="utf-8")
catalog = json.loads(page.split('<script id="catalog" type="application/json">')[1].split('</script>')[0])


def run(*paths):
    hello = {"jsonrpc":"2.0", "method":"initialize", "id":0,
             "params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}
    requests = [hello, {"jsonrpc":"2.0","method":"notifications/initialized"},
                {"jsonrpc":"2.0","method":"tools/list","id":1}]
    for tool, args in [("search", {"query":"show me the onboarding","kind":"flow"}), ("boards", {}),
                       *(("view", {"id":"trek","step":step}) for step in range(1,6))]:
        requests.append({"jsonrpc":"2.0","id":len(requests)-1,"method":"tools/call",
                         "params":{"name":"mob_deep_"+tool,"arguments":args}})
    body = "".join(json.dumps(r)+"\n" for r in requests).encode()
    return subprocess.run([sys.executable, "-I", str(server), *paths], input=body,
                          timeout=15, capture_output=True)


def check(proc):
    assert proc.returncode == 0, proc.stderr
    rows = [json.loads(line) for line in proc.stdout.splitlines()]
    assert [r["id"] for r in rows] == list(range(9))
    result = [r["result"] for r in rows]
    assert len(result[1]["tools"]) == 3
    assert json.loads(result[2]["content"][0]["text"])["total"] == 2
    assert len(json.loads(result[3]["content"][0]["text"])) == 2
    assert result[-1]["isError"]
    return [row["content"] for row in result[4:-1]]


def chunk(tag, content):
    return struct.pack(">I", len(content)) + tag + content + struct.pack(">I", zlib.crc32(tag + content))


def url(raw):
    return "data:image/png;base64,"+base64.b64encode(raw).decode()


def pixel(n):
    header = struct.pack(">IIBBBBB", 2, 1, 8, 2, 0, 0, 0)
    return url(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR",header) +
               chunk(b"IDAT", zlib.compress(bytes([0,n,2,3,4,5,6]))) + chunk(b"IEND",b""))


def smoke():
    assert all(len(c) == 1 for c in check(run()))
    with tempfile.TemporaryDirectory() as folder:
        snapshot = Path(folder)/"example.json"
        for item in catalog["items"]:
            for i, frame in enumerate(item["frames"], 1):
                frame.pop("key", None)
                frame["image"] = pixel(i)
        snapshot.write_text(json.dumps(catalog), encoding="utf-8")
        frames = check(run(snapshot))
        assert all("data:image/png;base64,"+c[1]["data"] == pixel(i) for i,c in enumerate(frames, 1))
        for invalid in [url(b"\x89PNG\r\n\x1a\nIEND0000"), pixel(1)[:-6]+"AAAAAA",
                        "data:image/jpeg;base64,/9j//9k="]:
            catalog["items"][0]["frames"][0]["image"] = invalid
            snapshot.write_text(json.dumps(catalog), encoding="utf-8")
            rejected = run(snapshot)
            assert rejected.returncode != 0 and not rejected.stdout and b"Cannot load" in rejected.stderr
    print("PASS | 18 JSON-RPC replies, 4 ordered images, 3 corrupt inputs rejected")


if __name__ == "__main__":
    smoke()
