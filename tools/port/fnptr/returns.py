#!/usr/bin/env python3
"""Fails when a unit declares a wider return type than the definition of an 8 or 16-bit function in another unit.

On x86 and wasm the upper bits of that result are garbage and depend on -O, unlike on the PS1 (triage rows 17, 18 and 44).
Parameters are not checked: a wider declaration only matters if a caller passes a value out of range.

  returns.py <build directory with compile_commands.json>"""
import json
import re
import shlex
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

NARROW = {'int8_t', 'signed char', 'char', 'uint8_t', 'unsigned char', 'u_char', 'int16_t', 'short', 'uint16_t', 'unsigned short', 'u_short'}
WIDE = {'int32_t', 'uint32_t', 'int', 'unsigned int', 'long', 'unsigned long', 'u_long', 'u_int'}
FUNCTION = re.compile(r"^[|`]-FunctionDecl 0x\w+ .*? (\w+) '([\w ]+?) \(.*'(?: static| extern| inline)*$")


def functions(dump):
    """(name, return type, has a body, is static) of each function of an -ast-dump."""
    lines = dump.split('\n')
    for i, line in enumerate(lines):
        if found := FUNCTION.match(line):
            body = False
            for child in lines[i + 1:]:
                if re.match(r'[|`]-', child):
                    break
                if re.match(r'[| ] [|`]-CompoundStmt', child):
                    body = True
                    break
            yield found[1], found[2], body, line.endswith(' static')


def mismatches(units):
    rows = [(unit, *row) for unit, dump in units for row in functions(dump) if not row[3]]
    defined = {name: kind for _, name, kind, body, _ in rows if body and kind in NARROW}
    return sorted({(unit, name, kind, defined[name]) for unit, name, kind, body, _ in rows if not body and name in defined and kind in WIDE}), len(rows)


def dump(entry):
    arguments = entry.get('arguments') or shlex.split(entry['command'])
    output = arguments.index('-o')
    del arguments[output:output + 2]
    arguments = [a for a in arguments if a != '-c' and not a.startswith('-finstrument')]
    result = subprocess.run([*arguments, '-fsyntax-only', '-w', '-Xclang', '-ast-dump', '-fno-color-diagnostics'],
                            cwd=entry['directory'], capture_output=True, text=True, check=True)
    return Path(entry['file']).name, result.stdout


def self_test():
    declared = "|-FunctionDecl 0x1 <a.c:1:1, col:20> col:9 used f 'int32_t (void)'\n"
    defined = "`-FunctionDecl 0x2 <b.c:1:1, line:3:1> line:1:9 f 'uint8_t (void)'\n  `-CompoundStmt 0x3 <line:2:1, line:3:1>\n"
    assert mismatches([('a.c', declared), ('b.c', defined)])[0] == [('a.c', 'f', 'int32_t', 'uint8_t')]
    assert mismatches([('a.c', declared.replace('int32_t', 'uint8_t')), ('b.c', defined)])[0] == []


if __name__ == '__main__':
    self_test()
    entries = [e for e in json.loads((Path(sys.argv[1]) / 'compile_commands.json').read_text()) if '/src/' in e['file'] or '/units/' in e['file']]
    with ThreadPoolExecutor() as pool:
        found, total = mismatches(pool.map(dump, entries))
    if len(entries) < 100 or total < 2000:
        sys.exit(f'returns: only {len(entries)} units and {total} functions read')
    for unit, name, kind, real in found:
        print(f'{unit}: {name} declared {kind}, defined {real}')
    print(f'returns: {len(found)} mismatches in {len(entries)} units')
    sys.exit(bool(found))
