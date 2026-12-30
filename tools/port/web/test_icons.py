#!/usr/bin/env python3
"""The icons are whole PNGs with the four colours of the egg, inside the circle that Android may cut."""
import importlib.util
from pathlib import Path
import struct
import unittest
import zlib

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location('icons', Path(__file__).with_name('icons.py'))
icons = importlib.util.module_from_spec(spec)
spec.loader.exec_module(icons)


class IconsTest(unittest.TestCase):
    def test_egg(self):
        page = (ROOT / 'port/web/dev/index.html').read_text()
        for size, step in ((192, 1), (512, 4)):
            png = icons.draw(page, size)
            self.assertEqual(struct.unpack('>II', png[16:24]), (size, size))
            length = struct.unpack('>I', png[33:37])[0]
            data = zlib.decompress(png[41:41 + length])
            background, colors = bytes.fromhex(icons.BACKGROUND[1:]), set()
            for y in range(0, size, step):
                for x in range(0, size, step):
                    pixel = data[y * (3 * size + 1) + 1 + 3 * x:][:3]
                    if pixel != background:
                        colors.add(pixel)
                        self.assertLess(((x - size / 2) ** 2 + (y - size / 2) ** 2) ** .5, size * .4)
            self.assertEqual(len(colors), 4)


if __name__ == '__main__':
    unittest.main()
