"""Check the local Swish HTTP transport against a real ephemeral listener."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import select
import socket
import subprocess


def run(port):
    host = f"127.0.0.1:{port}"
    api = "/api/example"

    def request(path, status=200, body=None, **headers):
        conn = HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            conn.request("GET" if body is None else "POST", path, body, headers)
            response = conn.getresponse()
            content = response.read()
            assert response.status == status, (path, response.status, content[:200])
            assert response.will_close
            assert len(content) == int(response.getheader("Content-Length"))
            return content, response.getheader("Content-Type")
        finally:
            conn.close()

    assert request("/")[0] == b"<html>hello</html>"
    navigation = {"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate"}
    assert request("/", **navigation)[0] == b"<html>hello</html>"
    request(api, 403, **navigation)
    assert request("/app.wasm?v=2") == (bytes(range(256)), "application/wasm")
    assert request("/app.mjs")[1].split(";")[0] in ("application/javascript", "text/javascript")
    for path in ("/no-file", "/never.db", "/../secret.js", "/%2e%2e/secret.js",
                 "/foo/bar.js", "//secret.js", "/redirect.js"):
        request(path, 404)
    assert json.loads(request(api + "?filter=x")[0]) == dict(
        ok=True, method="GET", path=api, body="")
    body = '{"工单":"WO-1"}'
    data = body.encode()
    headers = {"Content-Type": "application/json; charset=utf-8"}
    response = request(api, body=data, Origin=f"http://{host}", **headers)
    assert json.loads(response[0]) == dict(ok=True, method="POST", path=api, body=body)
    request(api, 403, Host="other.test")
    request(api, 403, data, Origin="https://other.test", **headers)
    request(api, 403, data, Origin="null", **headers)
    request(api, 403, data, **headers, **navigation)
    request(api, 415, data)
    request(api, 400, b"\xff", **headers)
    request(api, 413, data, **headers, **{"Content-Length": 1048577})
    request(api, 400, data, **headers, **{"Transfer-Encoding": "chunked"})
    assert b"invalid command" in request("/api/reject", 400)[0]
    assert b"private details" not in request("/api/throw", 500)[0]

    # An incomplete write cannot stall clients that arrive afterwards.
    with socket.create_connection(("127.0.0.1", port), timeout=5) as slow:
        slow.sendall(b"POST /api/example HTTP/1.1\r\n")
        with ThreadPoolExecutor(max_workers=8) as pool:
            responses = list(pool.map(request, ["/app.wasm"] * 64))
            assert all(data == bytes(range(256)) for data, _ in responses)


if __name__ == "__main__":
    with TemporaryDirectory() as tmp:
        root = Path(tmp) / "public"
        root.mkdir()
        (root / "index.html").write_text("<html>hello</html>")
        (root / "app.wasm").write_bytes(bytes(range(256)))
        (root / "app.mjs").touch()
        (root / "never.db").touch()
        (root.parent / "secret.js").touch()
        (root / "redirect.js").symlink_to(root.parent / "secret.js")
        with subprocess.Popen(["./scripts/swish", "tests/fixtures/http.ss", root],
                              stdout=subprocess.PIPE) as server:
            try:
                assert select.select([server.stdout], [], [], 10)[0], "server startup timed out"
                run(json.loads(server.stdout.readline())["port"])
            finally:
                server.terminate()
                try:
                    server.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    server.kill()
    print("http: static assets, API, request limits and concurrent clients passed")
