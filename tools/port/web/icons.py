#!/usr/bin/env python3
"""Draw the icons of the installed page from the egg of port/web/dev/index.html: the port's own art, nothing from the disc."""
from pathlib import Path
import re
import struct
import sys
import zlib

ROOT = Path(__file__).resolve().parents[3]
BACKGROUND = '#153a40'


def draw(html, size):
    """A PNG of the 16x16 egg on a full background; it stays inside the circle that Android may cut (80 %)."""
    svg = re.search(r'<svg id="egg".*?</svg>', html, re.S)[0]
    rgb = lambda color: bytes.fromhex(color[1:])
    scale = size * 11 // 16 // 16
    margin = (size - 16 * scale) // 2
    rows = [[rgb(BACKGROUND)] * size for _ in range(size)]
    for color, path in re.findall(r'<path fill="(#\w{6})" d="([^"]+)"', svg):
        for x, y, width in re.findall(r'M(\d+) (\d+)h(\d+)v1h-\d+z', path):
            left = margin + int(x) * scale
            for row in rows[margin + int(y) * scale:margin + (int(y) + 1) * scale]:
                row[left:left + int(width) * scale] = [rgb(color)] * (int(width) * scale)
    data = zlib.compress(b''.join(b'\0' + b''.join(row) for row in rows), 9)
    chunk = lambda name, body: struct.pack('>I', len(body)) + name + body + struct.pack('>I', zlib.crc32(name + body))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', data) + chunk(b'IEND', b''))


if __name__ == '__main__':
    page = (ROOT / 'port/web/dev/index.html').read_text()
    for pixels in (192, 512):
        (Path(sys.argv[1]) / f'icon-{pixels}.png').write_bytes(draw(page, pixels))
