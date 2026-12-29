"""Memory a save state copies: the writable data of the game, the PsyQ libraries and the backends (story 9.3).

usage: ranges.py LINK_MAP PROGRAM OUTPUT [LOADER_JS]

Writes "build SHA256" of the program, so a state never loads in another build, and one "ADDRESS SIZE" line (hex) per
merged range. The web Shell gets the same text from the first line of the loader, as globalThis.dw1State.

Left out: host objects, the runtime (its few fields go through port_state_visit), the C library, and the
objects whose data points to the heap or to an open file.
"""
import hashlib, json, re, sys
from pathlib import Path

# Pack handle, boot copies of the overlays, trace FILE, the Memory cards (they belong to the host), and the positions
# only the image uses.
LEFT_OUT = ('cdrom.c', 'overlay.c', 'stub.c', 'card_image.c', 'precise.c')
# "ADDRESS OFFSET SIZE OBJECT:(SECTION)" from wasm-ld, " SECTION ADDRESS SIZE OBJECT" from GNU ld.
GNU = re.compile(r' (\S+)\s+0x([0-9a-f]+)\s+0x([0-9a-f]+) (\S.*)$')
INPUT = re.compile(r'\s*([0-9a-f]+)\s+([0-9a-f]+)\s+([0-9a-f]+)\s+(\S+):\(([^)]+)\)$')


def ranges(lines):
    found = []
    for line in lines:
        if match := GNU.match(line):
            section, address, size, obj = match.groups()
        elif match := INPUT.match(line):
            address, _, size, obj, section = match.groups()
        else:
            continue
        if not int(size, 16) or not re.match(r'\.(dyn)?bss|\.data|dw1ovl_|COMMON', section):
            continue
        name = re.split(r'[/(]', obj.rstrip(')'))[-1].removesuffix('.o')
        ours = 'dw1_game_objs.dir/' in obj or 'libdw1_psyq.a' in obj or 'libdw1_backend.a' in obj
        found.append((int(address, 16), int(size, 16),
                      ours and name not in LEFT_OUT and not section.startswith('.data.rel.ro')))
    merged, open_range = [], False
    for start, size, wanted in sorted(found):
        if wanted and open_range:  # nothing else in between: the gap is alignment padding
            merged[-1][1] = start + size - merged[-1][0]
        elif wanted:
            merged.append([start, size])
        open_range = wanted
    return merged


if __name__ == '__main__':
    result = ranges(open(sys.argv[1]))
    if not result:
        sys.exit('ranges: no game data in the map')
    with open(sys.argv[2], 'rb') as program:
        build = hashlib.file_digest(program, 'sha256').hexdigest()
    text = f'build {build}\n' + ''.join(f'{start:x} {size:x}\n' for start, size in result)
    Path(sys.argv[3]).write_text(text)
    if len(sys.argv) > 4:
        loader = Path(sys.argv[4])
        script = re.sub(r'\AglobalThis\.dw1State = .*\n', '', loader.read_text())
        loader.write_text(f'globalThis.dw1State = {json.dumps(text)};\n{script}')
    print(f'ranges: {len(result)} ranges, {sum(s for _, s in result)} bytes')
