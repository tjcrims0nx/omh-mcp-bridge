"""Loopback-only HTTPS fixture; synthetic credentials, no request logging."""
import hmac
import ssl
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

pending = threading.Event()
release = threading.Event()

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", "0")))
        if not hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer instrumentation-fixture"):
            status = 401
        elif self.path == "/slow":
            pending.set()
            release.wait(20)
            pending.clear()
            status = 200
        elif self.path == "/pending":
            status = 200 if pending.is_set() else 404
        elif self.path == "/release":
            release.set()
            status = 200
        else:
            status = 200 if self.path == "/check" else 404
        try:
            self.send_response(status)
            self.send_header("Content-Length", "2")
            self.end_headers()
            self.wfile.write(b"{}")
        except (BrokenPipeError, ConnectionResetError, ssl.SSLError):
            pass

context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(sys.argv[1], sys.argv[2])
with ThreadingHTTPServer(("127.0.0.1", 18443), Handler) as server:
    server.socket = context.wrap_socket(server.socket, server_side=True)
    server.serve_forever()
