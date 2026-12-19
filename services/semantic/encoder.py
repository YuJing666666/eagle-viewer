"""Stateless inference endpoint. Bind only to a Tailscale address and allow one peer."""

import logging
import os
import zlib
from http.server import BaseHTTPRequestHandler, HTTPServer
from ipaddress import ip_address, ip_network

import numpy as np

from worker import Encoder

FRAME = 224 * 224 * 3


class PrivateServer(HTTPServer):
    def verify_request(self, request, client_address):
        request.settimeout(20)
        return client_address[0] == os.environ["CLIP_CLIENT"]


class Inference(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= FRAME * 4 + 4096:
                raise ValueError
            body = self.rfile.read(size)
            if self.path == "/text" and size <= 2048:
                result = encoder.encode_text(body.decode())
            elif self.path == "/frames":
                decoder = zlib.decompressobj()
                raw = decoder.decompress(body, FRAME * 4 + 1)
                if not decoder.eof or not raw or len(raw) % FRAME:
                    raise ValueError
                result = encoder.images(np.frombuffer(raw, dtype=np.uint8).reshape(-1, 224, 224, 3))
            else:
                raise ValueError
        except (ValueError, zlib.error):
            self.send_error(400)
            return
        data = result.astype("<f4").tobytes()
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    host = os.environ["CLIP_BIND"]
    for addr in (host, os.environ["CLIP_CLIENT"]):
        if ip_address(addr) not in ip_network("100.64.0.0/10"):
            raise ValueError("Expected Tailscale IPv4")
    encoder = Encoder()
    with PrivateServer((host, 18428), Inference) as server:
        logging.info("Encoder ready")
        server.serve_forever()
