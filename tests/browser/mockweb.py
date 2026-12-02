"""A local stand-in for the whole web, used as the browsers' proxy.

Every request a browser makes while a test runs ends up here, so a test can say exactly which hosts were
contacted. CONNECT tunnels are answered with a self-signed certificate (the browsers are started with
certificate errors ignored), and every host serves a tiny page whose title is its own host and path.
`down.example` accepts the connection and then drops it, like a dead instance. A test can make any other host behave
differently with MockWeb.behave(host, fn): `fn(path)` returns (status, body) or (status, body, headers), or None to drop the
connection after the TLS handshake. It is how a test plays an instance that answers 502, a bot check page or a redirect.
"""
import socket
import socketserver
import ssl
import subprocess
import tempfile
import threading
import time
from pathlib import Path


def page(host, path):
    title = f'{host}{path}'
    if host == 'news.example' and path.startswith('/links'):
        links = [
            ('yt', 'https://www.youtube.com/watch?v=abc123&si=track'),
            ('maps', 'https://www.google.com/maps/place/Berlin'),
            ('search', 'https://www.google.com/search?q=cats&gclid=zzz'),
            ('reddit', 'https://www.reddit.com/r/privacy/?utm_source=share'),
            ('redirect', 'https://www.youtube.com/redirect?q=https%3A%2F%2Fexample.org%2F'),
        ]
        body = ''.join(f'<p><a id="{i}" href="{u}">{i}</a></p>' for i, u in links)
        return f'<!doctype html><title>{title}</title>{body}'
    if host == 'news.example' and path.startswith('/rules'):
        # a link of a custom redirect, and the same site as a frame and as an image, which are not navigations and are left alone
        links = [('wiki', 'https://fandom.com/wiki/Luke?utm_source=share&x=1'), ('other', 'https://example.org/')]
        body = ''.join(f'<p><a id="{i}" href="{u}">{i}</a></p>' for i, u in links)
        return f'<!doctype html><title>{title}</title>{body}<iframe id="f" src="https://fandom.com/embed"></iframe><img src="https://fandom.com/pic.png">'
    if host == 'news.example' and path.startswith('/frame'):
        return f'<!doctype html><title>{title}</title><iframe id="f" src="https://www.youtube.com/embed/abc123"></iframe>'
    # long enough to count as a page: an answer of a few bytes is called empty by the check that a front end gets before a tab is sent there
    return f'<!doctype html><meta charset="utf-8"><title>{title}</title><h1>{host}</h1><p>{path}</p><p>{"A page of the kind a front end serves. " * 12}</p>'


def _under(host, domains):
    return any(host == d or host.endswith('.' + d) for d in domains)


class _Handler(socketserver.BaseRequestHandler):
    def handle(self):
        srv = self.server.mock
        conn = self.request
        conn.settimeout(10)
        try:
            head = self._read_head(conn)
            if head is None:
                return
            line, headers = head
            method, target, _ = line.split(' ', 2)
            if method == 'CONNECT':
                host, _, port = target.rpartition(':')
                srv._log('connect', host, '', port)
                if host.startswith('down.'):
                    return
                conn.sendall(b'HTTP/1.1 200 Connection established\r\n\r\n')
                try:
                    tls = srv.ctx.wrap_socket(conn, server_side=True)
                except (ssl.SSLError, OSError):
                    return
                tls.settimeout(10)
                while True:
                    inner = self._read_head(tls)
                    if inner is None:
                        break
                    iline, iheaders = inner
                    imethod, ipath, _ = iline.split(' ', 2)
                    srv._log('https', host, ipath, port, imethod, iheaders)
                    self._respond(tls, host, ipath)
                    break
            else:
                from urllib.parse import urlsplit
                u = urlsplit(target)
                host = u.hostname or headers.get('host', '')
                path = (u.path or '/') + ('?' + u.query if u.query else '')
                srv._log('http', host, path, str(u.port or 80), method, headers)
                self._respond(conn, host, path)
        except (OSError, ValueError):
            pass

    @staticmethod
    def _read_head(sock):
        data = b''
        while b'\r\n\r\n' not in data:
            chunk = sock.recv(4096)
            if not chunk:
                return None
            data += chunk
            if len(data) > 65536:
                return None
        text = data.split(b'\r\n\r\n', 1)[0].decode('latin-1')
        lines = text.split('\r\n')
        headers = {}
        for h in lines[1:]:
            k, _, v = h.partition(':')
            headers[k.strip().lower()] = v.strip()
        return lines[0], headers

    REASONS = {200: 'OK', 301: 'Moved Permanently', 403: 'Forbidden', 404: 'Not Found', 429: 'Too Many Requests',
               502: 'Bad Gateway', 503: 'Service Unavailable', 530: 'Origin DNS error'}

    def _respond(self, sock, host, path):
        if host.startswith('down.'):
            return
        behave = self.server.mock.behaviours.get(host)
        if behave is not None:
            answer = behave(path)
            if answer is None:
                return
            status, text = answer[0], answer[1]
            extra = ''.join(f'{k}: {v}\r\n' for k, v in (answer[2] if len(answer) > 2 else {}).items())
        else:
            status, text, extra = 200, page(host, path), ''
        body = text.encode()
        sock.sendall(f'HTTP/1.1 {status} {self.REASONS.get(status, "Status")}\r\nContent-Type: text/html; charset=utf-8\r\n{extra}Connection: close\r\nContent-Length: {len(body)}\r\n\r\n'.encode() + body)


class MockWeb:
    def __init__(self):
        self.entries = []
        self.behaviours = {}
        self._lock = threading.Lock()
        self._tmp = tempfile.TemporaryDirectory(prefix='pp-mockweb-')
        cert, key = Path(self._tmp.name) / 'cert.pem', Path(self._tmp.name) / 'key.pem'
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', str(key), '-out', str(cert),
                        '-subj', '/CN=mock.example', '-days', '2'], check=True, capture_output=True)
        self.ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.ctx.load_cert_chain(str(cert), str(key))
        self.server = socketserver.ThreadingTCPServer(('127.0.0.1', 0), _Handler)
        self.server.daemon_threads = True
        self.server.mock = self
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def _log(self, kind, host, path, port, method='', headers=None):
        with self._lock:
            self.entries.append({'t': time.time(), 'kind': kind, 'host': host, 'path': path, 'port': port, 'method': method, 'headers': dict(headers or {})})

    def clear(self):
        with self._lock:
            self.entries.clear()

    def behave(self, host, fn):
        """Makes `host` answer with fn(path) from now on (see the top of this file); fn=None puts it back to the default page."""
        if fn is None:
            self.behaviours.pop(host, None)
        else:
            self.behaviours[host] = fn

    def reset_behaviours(self):
        self.behaviours.clear()

    def hosts(self, ignore=()):
        """Every distinct host contacted since the last clear(), except hosts under the `ignore` domains."""
        with self._lock:
            return sorted({e['host'] for e in self.entries if not _under(e['host'], ignore)})

    def requests(self, host=None, ignore=()):
        with self._lock:
            return [e for e in self.entries if (host is None or e['host'] == host) and not _under(e['host'], ignore)]

    def stop(self):
        self.server.shutdown()
        self.server.server_close()
        self._tmp.cleanup()
