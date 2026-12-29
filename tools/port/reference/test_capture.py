#!/usr/bin/env python3
"""Class A reference adapter checks; no BIOS or game data required."""
import contextlib
import ctypes
import hashlib
import importlib.util
import io
import json
import os
import re
from pathlib import Path
import struct
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace
import wave

spec = importlib.util.spec_from_file_location("capture", Path(__file__).with_name("capture.py"))
capture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(capture)
audio_spec = importlib.util.spec_from_file_location("reference_audio", Path(__file__).with_name("audio.py"))
reference_audio = importlib.util.module_from_spec(audio_spec)
audio_spec.loader.exec_module(reference_audio)


class HardwareSummaryTests(unittest.TestCase):
    def test_malformed_timing_cache_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            frame = dict(event="frame0", label="frame0", cycle=0, vblank=0,
                         costs=dict.fromkeys(capture._runner.timing.SOURCES, 0))
            for index in (1, 2):
                (output / f"run-{index}.timing.jsonl").write_text(json.dumps(frame) + "\n")
                (output / f"run-{index}.hardware.jsonl").write_text(json.dumps(
                    dict(cycle=0, device="checkpoint", event="frame0", label="frame0")) + "\n")
            self.assertTrue(capture.valid_timing_pair(output))
            for row in (dict(cycle=0, device="checkpoint", event="checkpoint"),
                        dict(cycle=0, device="checkpoint", event="function_span",
                             label=[], start=0, elapsed=0)):
                with self.subTest(row=row):
                    (output / "run-1.hardware.jsonl").write_text(json.dumps(
                        dict(cycle=0, device="checkpoint", event="frame0", label="frame0")) +
                        "\n" + json.dumps(row) + "\n")
                    self.assertFalse(capture.valid_timing_pair(output))

    def test_checkpoint_breakdown_excludes_boot_and_resets_each_segment(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "hardware.jsonl"
            rows = [dict(cycle=1, device="cd", event="command", command=10, parameters=[]),
                    dict(cycle=100, device="checkpoint", event="frame0", label="frame0"),
                    dict(cycle=110, device="cd", event="command", command=6, parameters=[]),
                    dict(cycle=120, device="gpu", event="gp0", command=96, words=3),
                    dict(cycle=130, device="checkpoint", event="checkpoint", label="first"),
                    dict(cycle=140, device="checkpoint", event="function_span", label="decode",
                         start=120, elapsed=20, own=12),
                    dict(cycle=150, device="checkpoint", event="checkpoint", label="second")]
            path.write_text("\n".join(map(json.dumps, rows))+"\n")
            first, second = capture.hardware.summarize(path)["segments"]
            self.assertEqual((first["start_cycle"], first["end_cycle"]), (0, 30))
            self.assertEqual(first["operations"], {"cd_commands": {"06": 1}, "gp0": {"60": 1}})
            self.assertEqual(second["operations"], {})
            self.assertEqual(second["api"]["decode"], dict(count=1, inclusive_cycles=20,
                own_cycles=12, crosses_start=1))

    def test_bounds_and_invalid_observations(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "hardware.jsonl"
            rows = [dict(cycle=100, device="checkpoint", event="frame0", label="frame0"),
                    dict(cycle=110, device="mdec", event="dma", channel=1, words=2112,
                         bcr=4325408, control=0x1000200, command=0x32000740),
                    dict(cycle=18000, device="mdec", event="dma_done", channel=1,
                         previous_busy=8744, elapsed=17890),
                    dict(cycle=18001, device="checkpoint", event="function_span", label="decode",
                         start=110, elapsed=17891)]
            def write(values):
                path.write_text("\n".join(map(json.dumps, values))+"\n")
            write(rows)
            result = capture.hardware.summarize(path)
            self.assertEqual(result["dma"]["1"][0]["observed_done"], 17890)
            self.assertEqual(result["functions"]["decode"]["inclusive_total"], 17891)
            self.assertEqual(result["sha256"], hashlib.sha256(path.read_bytes()).hexdigest())
            for values, message in ((rows[1:], "frame 0"),
                                    (rows+[rows[0]], "backwards"),
                                    (rows[:1]*2, "duplicate"),
                                    (rows[:2]+[dict(rows[2], previous_busy=20000)], "bounds"),
                                    (rows[:3]+[dict(rows[3], elapsed=2)], "span")):
                write(values)
                with self.assertRaisesRegex(ValueError, message):
                    capture.hardware.summarize(path)


class AudioCaptureTests(unittest.TestCase):
    def test_mixer_tap_conversion_and_discontinuities(self):
        with tempfile.TemporaryDirectory() as directory:
            raw, wav = Path(directory) / "mixer.pcm", Path(directory) / "segment.wav"
            def chunk(first, values):
                return struct.pack("<QI", first, len(values)//2) + struct.pack("<"+"h"*len(values), *values)
            first = chunk(100, [-32768, 32767, -1, 0])
            second = chunk(102, [1, 12345, -12345, 0])
            raw.write_bytes(b"DW1PCM1\n" + first + second)
            reference_audio.tap_to_wav(raw, wav, 101, 103)
            with wave.open(str(wav)) as stream:
                self.assertEqual(stream.getparams()[:3], (2, 2, 44100))
                self.assertEqual(struct.unpack("<4h", stream.readframes(2)), (-1, 0, 1, 12345))
            for bounds in ((-1, 1), (1, 1), (0.5, 1)):
                with self.assertRaisesRegex(ValueError, "bounds"):
                    reference_audio.tap_to_wav(raw, wav, *bounds)
            for data, message in (
                (b"unpatched", "header"),
                (b"DW1PCM1\n"+first+second[:-1], "truncated"),
                (b"DW1PCM1\n"+first+b"x", "header"),
                (b"DW1PCM1\n"+first, "interval"),
                (b"DW1PCM1\n"+first+chunk(103, [1,2]), "discontinuous"),
                (b"DW1PCM1\n"+first+chunk(101, [1,2]), "discontinuous"),
                (b"DW1PCM1\n"+struct.pack("<QI", 0, 0), "size"),
            ):
                raw.write_bytes(data)
                with self.assertRaisesRegex(ValueError, message):
                    reference_audio.tap_to_wav(raw, wav, 100, 104)

    def test_determinism_reuse_and_invalidation(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            root, output = base / "repo", base / "audio"
            for name in ("tools/port/reference/capture.py", "tools/port/reference/capture.lua", "tools/port/reference/hardware.lua",
                         "tools/port/reference/audio.py", "tools/port/scenes/audio.py",
                         "tools/port/reference/pcsx-redux-pcm-tap.patch", "bios", "emulator"):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(name)
            scene = dict(mark="start", checkpoints=["start", "finish", "music"], inputs=[],
                         audio=[dict(start="start", finish="finish"), dict(start="music", stop_on=["game_event"])])
            symbol_file = root / "config/us/symbols.txt"
            symbol_file.parent.mkdir(parents=True)
            symbol_file.write_text("VSync = 0x80010000;\nstart = 0x80010004;\nfinish = 0x80010008;\nmusic = 0x8001000c;\ngame_event = 0x80010010;\n")
            args = SimpleNamespace(id="title_audio", out=output, reuse=False, timeout=1, max_vblanks=40000)
            calls = []
            changed = None
            def run_once(emulator, cue, bios, scene, symbols, output, index, timeout, max_vblanks):
                (output / f"run-{index}.timing.jsonl").write_text(json.dumps(dict(event="frame0", label="frame0", vblank=0, cycle=0, costs=dict.fromkeys(reference_audio.timing.SOURCES, 0))) + "\n")
                (output / f"run-{index}.hardware.jsonl").write_text(json.dumps(dict(cycle=0, device="checkpoint", event="frame0", label="frame0")) + "\n")
                calls.append(index)
                (output / f"run-{index}.log").write_text("unpatched emulator" if changed == "unpatched" else
                    "DW1 PCM tap: PCM16LE stereo 44100 Hz, indexed mixer samples")
                level = 1234 if changed == "wav" and index == 2 else 5678
                (output / f"run-{index}.pcm").write_bytes(
                    b"DW1PCM1\n" + struct.pack("<QI10h", 0, 5, *([level] * 10)))
                for segment in (1, 2):
                    (output / f"run-{index}-{segment}.spu").write_text(
                        "# dw1-spu-trace-v1\n0 0 180 " + ("0002" if changed == "spu" and index == 2 else "0001") + "\n")
                    (output / f"run-{index}-{segment}.json").write_text(json.dumps(
                        dict(start_cycle=0, end_cycle=3072)))
            adapter = SimpleNamespace(ROOT=root, run_once=run_once, hardware=capture.hardware)
            def run():
                return reference_audio.capture_audio(args, scene, {}, root / "emulator", base / "disc",
                                                     root / "bios", adapter)
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(run(), 0)
                self.assertEqual(calls, [1, 2])
                args.reuse = True
                calls.clear()
                self.assertEqual(run(), 0)
                self.assertEqual(calls, [])
                for dependency in (output / "run-2-1.wav", root / "bios", root / "emulator",
                                   root / "tools/port/reference/capture.lua", root / "tools/port/reference/hardware.lua",
                                   root / "tools/port/reference/pcsx-redux-pcm-tap.patch"):
                    dependency.write_bytes(b"modified")
                    calls.clear()
                    self.assertEqual(run(), 0)
                    self.assertEqual(calls, [1, 2])
                for symbol in ("VSync", "start", "finish", "music", "game_event"):
                    source = symbol_file.read_text()
                    address = re.search(rf"{symbol} = (0x[0-9a-f]+);", source)[1]
                    symbol_file.write_text(source.replace(f"{symbol} = {address};", f"{symbol} = {hex(int(address,16)+32)};"))
                    calls.clear()
                    self.assertEqual(run(), 0)
                    self.assertEqual(calls, [1, 2])
                for changed in ("spu", "wav"):
                    args.reuse = False
                    with self.assertRaisesRegex(ValueError, "non-deterministic reference segment 1 " + changed):
                        run()
                    self.assertFalse((root / "build/reference/title_audio/audio.json").exists())
                changed = "unpatched"
                with self.assertRaisesRegex(ValueError, "PCM tap unavailable"):
                    run()
                self.assertFalse((root / "build/reference/title_audio/audio.json").exists())


class ConversionTests(unittest.TestCase):
    def test_rgb555(self):
        # Independently tabulated PS1 DAC expansion, including MSB ignored.
        levels = [0, 8, 16, 24, 33, 41, 49, 57, 66, 74, 82, 90, 99, 107,
                  115, 123, 132, 140, 148, 156, 165, 173, 181, 189, 198, 206,
                  214, 222, 231, 239, 247, 255]
        for shift, channel in ((0, 0), (5, 1), (10, 2)):
            for value, expected in enumerate(levels):
                rgb = [0, 0, 0]
                rgb[channel] = expected
                self.assertEqual(capture.to_ppm(struct.pack("<H", 0x8000 | value << shift),
                                                1, 1, 16), b"P6\n1 1\n255\n" + bytes(rgb))

    def test_rgb24(self):
        self.assertEqual(capture.to_ppm(bytes([1, 127, 255, 45, 16, 89]), 2, 1, 24),
                         b"P6\n2 1\n255\n" + bytes([1, 127, 255, 45, 16, 89]))

    def test_bad_display(self):
        for raw, w, h, bpp in ((b"", 1, 1, 16), (b"", 0, 1, 24), (b"", 641, 1, 16),
                               (b"", 1, 481, 16), (b"", 1, 1, 32)):
            with self.assertRaises(ValueError):
                capture.to_ppm(raw, w, h, bpp)


class PortDisplayTests(unittest.TestCase):
    def test_conversion_matches_production_display(self):
        # Compile the production display reader, independent of the Python converter.
        # Exhaust all 15-bit colors, plus the ignored high bit, in two displays.
        with tempfile.TemporaryDirectory() as directory:
            library = Path(directory) / "gpu.so"
            subprocess.run(["cc", *(["-m32"] if ctypes.sizeof(ctypes.c_void_p) == 4 else []),
                            "-shared", "-fPIC", "-O2", "-o", str(library),
                            str(capture.ROOT / "port/backend/gpu_soft/gpu_soft.c"),
                            str(capture.ROOT / "port/backend/precise.c")], check=True,
                           capture_output=True)
            gpu = ctypes.CDLL(str(library))
            class Work(ctypes.Structure):
                _fields_ = [("words", ctypes.c_uint64), ("pixels", ctypes.c_uint64)]
            gpu.gpu_load.restype = Work
            gpu.gpu_reset(1)
            gpu.gpu_set_display_enable(1)
            for high in (0, 0x8000):
                words = (ctypes.c_uint16 * 32768)(*(n | high for n in range(32768)))
                gpu.gpu_load(0, 0, 256, 128, words)
                gpu.gpu_set_display(0, 0, 256, 128, 0)
                output = (ctypes.c_uint32 * 32768)()
                w, h = ctypes.c_int(), ctypes.c_int()
                self.assertEqual(gpu.gpu_read_display(output, ctypes.byref(w), ctypes.byref(h)), 1)
                expected = bytes(channel for pixel in output
                                 for channel in (pixel >> 16, (pixel >> 8) & 255, pixel & 255))
                ppm = capture.to_ppm(bytes(words), w.value, h.value, 16)
                self.assertEqual(ppm.split(b"255\n", 1)[1], expected)


class AdapterTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("pcsx-redux") and shutil.which("xvfb-run"), "PCSX-Redux Lua runtime unavailable")
    def test_hardware_commands_dma_and_map_return(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            script = work / "hardware-test.lua"
            script.write_text("local work=" + json.dumps(str(work)) + "\n" + r'''
local quit=PCSX.quit
local bit=require('bit')
local callbacks,ram,mem={},{},{}
local cycle=9000000000
local r={rawPC=0xbfc00000,GPR={r={[5]=0,[6]=0},n={ra=0x80010000,v0=3,a0=1,a1=2,a2=3,a3=4}}}
PCSX={getCPUCycles=function() return cycle end,getRegisters=function() return r end,
 getMemPtr=function() return ram end,
 getMemoryAsFile=function() return {readU32At=function(_,a) return mem[a] or 0 end} end,
 addBreakpoint=function(address,kind,width,name,callback)
  local b={callback=callback};function b:disable() self.disabled=true end
  callbacks[tostring(address)..kind]=b;return b
 end}
local handles={}
''' + "local point=dofile(" + json.dumps(str(capture.ROOT / "tools/port/reference/hardware.lua")) + ")" + r'''
 (work..'/hardware.jsonl',handles,function(fn) return fn end,function() return 'cpu' end,0x80020000)
local function fire(address,kind,...)
 return callbacks[tostring(address)..kind].callback(...)
end
local function write(base,address,width,value)
 r.GPR.r[5]=address;r.GPR.r[6]=value
 local op=width==1 and 0x28 or width==2 and 0x29 or 0x2b
 mem[r.rawPC]=bit.bor(bit.lshift(op,26),bit.lshift(5,21),bit.lshift(6,16))
 fire(base,'Write',address,width)
end
point('frame0','frame0')
write(0x1f801800,0x1f801800,1,0)
write(0x1f801800,0x1f801802,1,12)
write(0x1f801800,0x1f801801,1,2)
write(0x1f801800,0x1f801800,1,1)
write(0x1f801800,0x1f801803,1,7)
fire(0x800b060c,'Exec')
write(0x1f801810,0x1f801810,4,0x60000000)
write(0x1f801810,0x1f801810,4,0)
write(0x1f801810,0x1f801810,4,480+480*65536)
mem[0x1f8010a0]=0x10000;mem[0x1f8010a4]=2*65536+4
for i=0,31 do ram[0x10000+i]=0 end
write(0x1f8010a8,0x1f8010a8,4,0x01000201)
mem[0x1f8010a8]=0x01000201;cycle=cycle+3;fire(0x1f8010a8,'Read')
mem[0x1f8010a8]=0;cycle=cycle+15;fire(0x1f8010a8,'Read')
local function ramword(a,v)
 for i=0,3 do ram[a+i]=bit.band(bit.rshift(v,8*i),255) end
end
-- Two packets: two and three payload words, plus two excluded headers.
ramword(0x11000,0x02012000);ramword(0x11004,0);ramword(0x11008,0)
ramword(0x12000,0x03ffffff)
for i=1,3 do ramword(0x12000+4*i,0) end
mem[0x1f8010a0]=0x11000;mem[0x1f8010a4]=99*65536+77
write(0x1f8010a8,0x1f8010a8,4,0x01000401)
mem[0x1f8010a8]=0;cycle=cycle+7;fire(0x1f8010a8,'Read')
point('checkpoint','dma_end')
write(0x1f801820,0x1f801820,4,0x38000000)
mem[0x1f801080]=0x10000;mem[0x1f801084]=65536+16
write(0x1f801088,0x1f801088,4,0x01000201)
fire(0x80020000,'Exec');cycle=cycle+10;fire(0x80010000,'Exec')
assert(handles['hardware_map load return'].disabled)
mem[r.rawPC]=0
assert(not pcall(function() fire(0x1f801800,'Write',0x1f801800,1) end))
quit(0)
''')
            process = subprocess.run(["xvfb-run", "-a", "pcsx-redux", "-no-ui", "-portable", str(work),
                                      "-noupdate", "-no-webserver", "-no-gdb", "-dofile", str(script)],
                                     cwd=work, capture_output=True, timeout=30)
            self.assertEqual(process.returncode, 0, (process.stdout, process.stderr))
            rows = [json.loads(line) for line in (work / "hardware.jsonl").read_text().splitlines()]
            command = next(r for r in rows if r["device"] == "cd" and r["event"] == "command")
            self.assertEqual((command["cycle"], command["command"], command["parameters"]), (9000000000, 2, [12]))
            tile = next(r for r in rows if r.get("command") == 0x60)
            self.assertEqual((tile["width"], tile["height"]), (480, 480))
            dma = next(r for r in rows if r["event"] == "dma" and r["device"] == "gpu")
            self.assertEqual(dma["words"], 8)
            linked = [r for r in rows if r["event"] == "dma" and r["device"] == "gpu"][1]
            self.assertEqual((linked["words"], linked["bcr"]), (5, 99*65536+77))
            summary = capture.hardware.summarize(work / "hardware.jsonl")
            self.assertEqual(summary["segments"][0]["operations"]["dma2"],
                             dict(requests=2, words=13))
            self.assertEqual([r["words"] for r in summary["dma"]["2"]], [8, 5])
            done = next(r for r in rows if r["event"] == "dma_done")
            self.assertEqual((done["elapsed"], done["previous_busy"]), (18, 3))
            mdec = next(r for r in rows if r["event"] == "dma" and r["device"] == "mdec")
            self.assertEqual((mdec["words"], mdec["command"]), (16, 0x38000000))
            self.assertEqual(rows[-1]["event"], "loadMap_return")

    def test_lua_audio_segments_and_store_decode(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            script = work / "audio.lua"
            script.write_text("local work = " + json.dumps(str(work)) + "\n" + r'''
local quit=PCSX.quit
local bit=require('bit')
local callbacks, onVsync, held={},nil,{}
local quits=0
local ram, cycles={},9000000000 -- exceeds uint32; do not truncate the clock
local r={rawPC=0x80010000,GPR={r={[5]=0x1f801c00,[6]=0x12345678},n={ra=700}}}
for i=0,31 do r.GPR.r[i]=r.GPR.r[i] or 0 end
local pad={clearOverride=function(b) held[b]=nil end,
 setOverride=function(b) held[b]=true end,getButton=function(b) return held[b]==true end}
PCSX={SIO0={slots={{pads={pad}}}},
 getRegisters=function() return r end,getMemPtr=function() return ram end,
 getCPUCycles=function() return cycles end,
 addBreakpoint=function(address,kind,width,name,callback)
   local b={callback=callback,active=true};function b:disable() self.active=false end
   callbacks[address]=b;return b
 end,
 Events={createEventListener=function(name,callback) onVsync=callback;return {} end},
 GPU={takeScreenShot=function() error('audio must not capture an image') end},
 quit=function(code) assert(code==0);quits=quits+1 end}
DW1_CAPTURE={mark=100,vsync=200,inputs={},inputs_from='mark',progress=work..'/progress',
 max_vblanks=30,audio_drain_vblanks=2,checkpoints={{label='start',address=100,occurrence=1,window=0},
 {label='stop',address=300,occurrence=1,window=0},{label='music',address=400,occurrence=1,window=0}},
 audio={{start='start',finish='stop',trace=work..'/1.spu',meta=work..'/1.json'},
 {start='music',vblanks=2,trace=work..'/2.spu',meta=work..'/2.json'}}}
''' + "\ndofile(" + json.dumps(str(capture.ROOT / "tools/port/reference/capture.lua")) + ")\n" + r'''
local function enter(address) callbacks[address].callback() end
local function instruction(word)
 for i=0,3 do ram[0x10000+i]=bit.band(bit.rshift(word,i*8),255) end
 for i=4,7 do ram[0x10000+i]=0 end
end
enter(200);enter(700);enter(100)
instruction(0xa4a60000) -- sh a2,0(a1): first register value is 0x5678
cycles=cycles+767;callbacks[0x1f801c00].callback(0x1f801c00,2)
onVsync();cycles=cycles+1;r.rawPC=0x80010004 -- core exposes next PC
instruction(0xaca60000) -- sw: two independently ordered halfword writes
callbacks[0x1f801c00].callback(0x1f801c00,4)
enter(300)
cycles=cycles+100;enter(400);cycles=cycles+768
r.rawPC=0x80010000;instruction(0xa4a60000)
callbacks[0x1f801c00].callback(0x1f801c00,2)
onVsync();onVsync()
assert(quits==0, 'must drain after closing the final interval')
callbacks[0x1f801c00].callback(0x1f801c00,2) -- closed trace must ignore drain writes
onVsync();assert(quits==0)
onVsync();assert(quits==1, 'must quit after exactly two drain VBlanks')
quit(0)
''')
            process = subprocess.run(["xvfb-run", "-a", "pcsx-redux", "-no-ui", "-portable", str(work),
                                      "-noupdate", "-no-webserver", "-no-gdb", "-dofile", str(script)],
                                     cwd=work, capture_output=True, timeout=30)
            self.assertEqual(process.returncode, 0, (process.stdout, process.stderr))
            self.assertEqual((work / "1.spu").read_text(),
                             "# dw1-spu-trace-v1\n0 0 000 5678\n1 1 000 5678\n1 1 002 1234\n# end 1 checkpoint\n")
            self.assertEqual((work / "2.spu").read_text(), "# dw1-spu-trace-v1\n0 1 000 5678\n# end 1 vblanks\n")
            self.assertEqual(json.loads((work / "1.json").read_text())["start_cycle"], 9000000000)
            self.assertEqual(json.loads((work / "2.json").read_text())["vblanks"], 2)
            late_script = script.read_text().replace(
                "{label='music',address=400,occurrence=1,window=0}",
                "{label='music',address=400,occurrence=1,window=0},"
                "{label='landing',address=500,occurrence=1,window=0}")
            late_script = late_script.replace(
                "onVsync();assert(quits==1, 'must quit after exactly two drain VBlanks')",
                "onVsync();assert(quits==0, 'must wait for the final checkpoint');"
                "enter(500);onVsync();assert(quits==1)")
            script.write_text(late_script)
            process = subprocess.run(["xvfb-run", "-a", "pcsx-redux", "-no-ui", "-portable", str(work),
                                      "-noupdate", "-no-webserver", "-no-gdb", "-dofile", str(script)],
                                     cwd=work, capture_output=True, timeout=30)
            self.assertEqual(process.returncode, 0, (process.stdout, process.stderr))
            script.write_text(late_script.replace(
                "{label='music',address=400,occurrence=1,window=0},"
                "{label='landing',address=500,occurrence=1,window=0}",
                "{label='music',address=400,occurrence=1,window=0}").replace(
                "onVsync();assert(quits==0, 'must wait for the final checkpoint');"
                "enter(500);onVsync();assert(quits==1)",
                "onVsync();assert(quits==1, 'must quit after exactly two drain VBlanks')"))
            # The same address dispatches an armed anchor and a stop condition.
            # Early calls are ignored; opening the anchor must not close it.
            event_script = script.read_text().replace(
                "{label='music',address=400,occurrence=1,window=0}",
                "{label='music',address=400,occurrence=1,window=0,after='stop'}")
            event_script = event_script.replace("{start='music',vblanks=2,trace=",
                "{start='music',stop_addresses={{label='music',address=400},{label='game',address=500}},trace=")
            event_script = event_script.replace("enter(300)\ncycles", "enter(400);enter(300)\ncycles")
            event_script = event_script.replace("onVsync();onVsync()\nassert(quits", "onVsync();onVsync();enter(500)\nassert(quits")
            script.write_text(event_script)
            process = subprocess.run(["xvfb-run", "-a", "pcsx-redux", "-no-ui", "-portable", str(work),
                                      "-noupdate", "-no-webserver", "-no-gdb", "-dofile", str(script)],
                                     cwd=work, capture_output=True, timeout=30)
            self.assertEqual(process.returncode, 0, (process.stdout, process.stderr))
            self.assertEqual((work/"2.spu").read_text(),
                             "# dw1-spu-trace-v1\n0 1 000 5678\n# end 1 event:game\n")
            note_script = event_script.replace("{start='music',stop_addresses=",
                                               "{start='music',anchor='note_on',stop_addresses=")
            note_script = note_script.replace("cycles=cycles+768\nr.rawPC=0x80010000;instruction(0xa4a60000)\ncallbacks[0x1f801c00].callback(0x1f801c00,2)", r'''
local function store(off,value)
 r.rawPC=0x80010000;r.GPR.r[6]=value;instruction(0xa4a60000+off)
 callbacks[0x1f801c00].callback(0x1f801c00+off,2)
end
cycles=cycles+768
store(0,0xdead);store(0x188,0);store(0x18a,0)
store(0x16,0x1234);store(0x188,1);store(0x18a,0)
cycles=cycles+53
store(4,0x400);cycles=cycles+800
store(0,0x123);store(2,0x234);store(6,0x345);store(8,0x456);store(10,0x567)
store(0x188,1);store(0x18a,0)
''')
            script.write_text(note_script)
            process = subprocess.run(["xvfb-run", "-a", "pcsx-redux", "-no-ui", "-portable", str(work),
                                      "-noupdate", "-no-webserver", "-no-gdb", "-dofile", str(script)],
                                     cwd=work, capture_output=True, timeout=30)
            self.assertEqual(process.returncode, 0, (process.stdout, process.stderr))
            self.assertEqual((work/"2.spu").read_text(),
                "# dw1-spu-trace-v1\n0 0 004 0400\n0 1 000 0123\n0 1 002 0234\n"
                "0 1 006 0345\n0 1 008 0456\n0 1 00a 0567\n0 1 188 0001\n0 1 18a 0000\n# end 1 event:game\n")
            self.assertEqual(json.loads((work/"2.json").read_text())["start_cycle"], 9000001689)
            high_script = note_script.replace("store(4,0x400)", "store(0x114,0x400)").replace(
                "store(0,0x123);store(2,0x234);store(6,0x345);store(8,0x456);store(10,0x567)",
                "store(0x110,0x123);store(0x112,0x234);store(0x116,0x345);store(0x118,0x456);store(0x11a,0x567)").replace(
                "store(0x188,1);store(0x18a,0)\n\nonVsync", "store(0x188,0);store(0x18a,2)\n\nonVsync")
            script.write_text(high_script)
            process = subprocess.run(["xvfb-run", "-a", "pcsx-redux", "-no-ui", "-portable", str(work),
                                      "-noupdate", "-no-webserver", "-no-gdb", "-dofile", str(script)],
                                     cwd=work, capture_output=True, timeout=30)
            self.assertEqual(process.returncode, 0, (process.stdout, process.stderr))
            rows = (work/"2.spu").read_text().splitlines()
            self.assertEqual(rows[1], "0 0 114 0400")
            self.assertEqual(rows[-2], "0 1 18a 0002")

    @unittest.skipUnless(shutil.which("pcsx-redux") and shutil.which("xvfb-run"), "PCSX-Redux Lua runtime unavailable")
    def test_real_lua_checkpoint_callbacks_without_disc(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            script = work / "mock.lua"
            script.write_text("local work = " + json.dumps(str(work)) + "\n" + r'''
local quit = PCSX.quit
local callbacks, vsync, buttons = {}, nil, {}
local created, removed = 0, 0
local cycles = 9000000000
local registers = {GPR={n={ra=700,v0=123}}}
local pad = {
 clearOverride=function(b) buttons[b]=nil end,
 setOverride=function(b) buttons[b]=true end,
 getButton=function(b) return buttons[b] == true end,
}
PCSX = {
 SIO0={slots={{pads={pad}}}},
 addBreakpoint=function(address, kind, size, name, callback)
   local bp={active=true,callback=callback}
   function bp:disable() self.active=false end
   function bp:enable() self.active=true end
   callbacks[address]=bp
   return bp
 end,
 getRegisters=function() return registers end,
 getCPUCycles=function() return cycles end,
 getMemPtr=function() return {[0x10000]=42} end,
 Events={createEventListener=function(name,callback)
   created=created+1; vsync=callback; return {remove=function() removed=removed+1 end}
 end},
 GPU={takeScreenShot=function() return {data="abc",bpp=1,width=1,height=1} end},
 quit=function(code) assert(code==0); end,
}
DW1_CAPTURE={mark=100,mark_name="mark",vsync=200,rand=300,progress=work.."/progress",state_trace=work.."/state",
 timing_trace=work.."/timing",timing_functions={{address=9000,source="cd"},{address=9004,source="gpu"}},
 raw=work.."/raw",meta=work.."/meta",max_vblanks=20000,capture_vblank=20,inputs_from="mark",
 checkpoints={{label="mark",address=100,occurrence=1,window=1},
              {label="loop#2",address=400,occurrence=2,window=1}},
 inputs={{after="mark",vblank=0,buttons={3}}, {after="loop#2",vblank=0,buttons={14}}},
 state_vars={{name="TEST",type="u8",address=0x80010000,count=1,width=1}},state_symbols={}}
''' + "\ndofile(" + json.dumps(str(capture.ROOT / "tools/port/reference/capture.lua")) + ")\n" + r'''
local function enter(address) local bp=assert(callbacks[address]); if bp.active then bp.callback() end end
enter(200); enter(700) -- frame 0
cycles=cycles+10;registers.GPR.n.ra=9008;enter(9000)
cycles=cycles+20;registers.GPR.n.ra=9012;enter(9004)
cycles=cycles+30;enter(9012)
cycles=cycles+40;registers.GPR.n.ra=9008;enter(9004) -- GPU tail call from CD
cycles=cycles+50;enter(9008) -- closes GPU and CD together
cycles=cycles+60 -- outside either API
registers.GPR.n.ra=700
enter(100) -- mark is itself the first checkpoint
vsync(); assert(buttons[3] and not buttons[14])
enter(300); enter(700) -- actual adapter rand return hook
for i=1,5000 do vsync() end
enter(200) -- renew after the event callback has returned, on guest VSync entry
assert(created==2 and removed==1)
enter(400); vsync(); enter(400)
vsync(); assert(buttons[14] and not buttons[3])
local f=assert(io.open(work.."/state")); local rows=f:read("*a"); f:close()
assert(rows:find("mark 0 0 state TEST%[0%] 42"),rows)
assert(rows:find("mark 1 1 state TEST%[0%] 42"),rows)
assert(rows:find("1 rand 0 123"),rows)
assert(rows:find("loop#2 0 5002 state TEST%[0%] 42"),rows)
assert(rows:find("loop#2 1 5003 state TEST%[0%] 42"),rows)
quit(0)
''')
            command = ["xvfb-run", "-a", "pcsx-redux", "-no-ui", "-portable", str(work),
                       "-noupdate", "-no-webserver", "-no-gdb", "-dofile", str(script)]
            process = subprocess.run(command, capture_output=True, timeout=30, cwd=work)
            self.assertEqual(process.returncode, 0, (process.stdout, process.stderr))
            self.assertTrue((work / "state").is_file())
            points = capture._runner.timing.read(work / "timing")
            self.assertEqual(points[("frame0", "frame0")]["cycle"], 0)
            mark = points[("mark", "mark")]
            self.assertEqual(mark["cycle"], 210)
            self.assertEqual({key: mark["costs"][key] for key in ("cpu", "cd", "gpu")},
                             dict(cpu=70, cd=60, gpu=80))

    @unittest.skipUnless(shutil.which("pcsx-redux") and shutil.which("xvfb-run"), "PCSX-Redux Lua runtime unavailable")
    def test_real_lua_pointer_ram_boundaries(self):
        write = Path.write_text
        for value, expected in ((0, "0"), (0x123, "0x80000123"),
                                (0x80000123, "0x80000123"), (0xa0000123, "0x80000123"),
                                (0x1f800000, None), (0x1f801810, None), (0x80200000, None)):
            with self.subTest(pointer=hex(value)):
                def script_with_pointer(path, text, *args, **kwargs):
                    if path.name == "mock.lua":
                        ram = ",".join(f"[{0x10000+i}]={(value >> (8*i)) & 255}" for i in range(4))
                        text = text.replace("return {[0x10000]=42}", "return {" + ram + "}")
                        text = text.replace('type="u8",address=0x80010000,count=1,width=1',
                                            'type="ptr",address=0x80010000,count=1,width=4')
                        if expected is not None:
                            text = text.replace("TEST%[0%] 42", "TEST%[0%] " + expected)
                        else:
                            text = text.replace("assert(code==0)", "assert(code==1)")
                            text = text[:text.index("enter(100) -- mark")]+"enter(100)\n" + r'''
local f=assert(io.open(work.."/progress")); local error=f:read("*a"); f:close()
assert(error:find("unresolved reference pointer"),error)
quit(0)
'''
                    return write(path, text, *args, **kwargs)
                with patch.object(Path, "write_text", script_with_pointer):
                    self.test_real_lua_checkpoint_callbacks_without_disc()

    @unittest.skipUnless(shutil.which("pcsx-redux") and shutil.which("xvfb-run"), "PCSX-Redux Lua runtime unavailable")
    def test_real_ffi_rand_return_breakpoints_without_disc(self):
        # A tiny synthetic PS1 program calls VSync, mark, then rand sixteen times.
        # Exercise real FFI handles and the pinned event dispatcher beyond its old
        # 21819-event overflow. Run events let the test advance without emulating
        # 30000 video frames; both names use the same createListener binding.
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            script = work / "ffi.lua"
            script.write_text("local work = " + json.dumps(str(work)) + "\n" + r'''
local ffi=require('ffi')
-- This test synchronously reenters Lua through FFI when emitting Run events.
require('jit').off()
local probe=PCSX.Events.createEventListener('GPU::Vsync',function() end)
probe:remove() -- exercise the pinned C++ removal binding outside its callback
local create, add = PCSX.Events.createEventListener, PCSX.addBreakpoint
local renewals, guestVsync = 0, nil
PCSX.Events.createEventListener=function(name, callback)
 assert(name=='GPU::Vsync'); renewals=renewals+1
 return create('ExecutionFlow::Run',callback)
end
PCSX.addBreakpoint=function(address, kind, width, cause, callback, ...)
 if cause=='DW1 first VSync' then guestVsync=callback end
 return add(address,kind,width,cause,callback,...)
end
local ram=ffi.cast('uint32_t*',PCSX.getMemPtr())
local words={0x0c004010,0,0x0c004014,0,0x24080010,0x0c004018,0,0x2508ffff,0x1500fffc,0,0x0800401c,0}
for i,v in ipairs(words) do ram[0x10000/4+i-1]=v end
for _,o in ipairs({0x40,0x50}) do ram[(0x10000+o)/4]=0x03e00008; ram[(0x10004+o)/4]=0 end
ram[0x10060/4]=0x2402007b;ram[0x10064/4]=0x03e00008;ram[0x10068/4]=0
ram[0x10100/4]=42
DW1_CAPTURE={mark=0x80010050,vsync=0x80010040,rand=0x80010060,
 progress=work..'/progress',state_trace=work..'/state',raw=work..'/raw',meta=work..'/meta',
 max_vblanks=100000,capture_vblank=20,inputs_from='mark',inputs={},
 checkpoints={{label='mark',address=0x80010050,occurrence=1,window=0},
              {label='end',address=0x80010070,occurrence=1,window=0}},
 state_vars={{name='TEST',type='u8',address=0x80010100,count=1,width=1}},state_symbols={}}
''' + "\ndofile(" + json.dumps(str(capture.ROOT / "tools/port/reference/capture.lua")) + ")\n" + r'''
DW1_TEST_STRESS=PCSX.addBreakpoint(0x80010010,'Exec',4,'event stress',function()
 for i=1,30000 do PCSX.pauseEmulator();PCSX.resumeEmulator();guestVsync() end
 assert(renewals>5)
 return true
end)
DW1_TEST_END=PCSX.addBreakpoint(0x80010070,'Exec',4,'done',function()
 PCSX.quit(0); return true
end)
PCSX.getRegisters().pc=0x80010000
''')
            process = subprocess.run(["xvfb-run", "-a", "pcsx-redux", "-no-ui", "-portable", str(work),
                                      "-interpreter", "-softgpu", "-debugger", "-noupdate",
                                      "-no-webserver", "-no-gdb", "-dofile", str(script), "-run"],
                                     capture_output=True, timeout=30, cwd=work)
            self.assertEqual(process.returncode, 0, (process.stdout, process.stderr))
            rows = (work / "state").read_text().splitlines()
            self.assertEqual(rows, ["mark 0 0 state TEST[0] 42"] +
                             [f"30000 rand {i} 123" for i in range(16)] + ["end 0 30000 state TEST[0] 42"])


class RunnerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "repo"
        self.scene = self.root / "tools/port/scenes/title.toml"
        self.scene.parent.mkdir(parents=True)
        self.original = 'mark = "titleMark"\ncapture_vblank = 60\ninputs = []\n'
        self.scene.write_text(self.original)
        symbols = self.root / "config/us/symbols.txt"
        symbols.parent.mkdir(parents=True)
        symbols.write_text('main = 0x80001000;\nendMain = 0x80001100;\n'
                           'VSync = 0x80002000;\ntitleMark = 0x80003000;\n')
        self.symbols = symbols
        lua = self.root / "tools/port/reference/capture.lua"
        lua.parent.mkdir()
        lua.write_text('-- adapter fixture')
        lua.with_name('hardware.lua').write_text('-- hardware fixture')
        lua.with_suffix('.py').write_text('# adapter fixture')
        (self.scene.parent / 'run.py').write_text('# runner fixture')
        self.disc = Path(self.temp.name) / "disc"
        self.disc.mkdir()
        (self.disc / "fixture.cue").touch()
        self.bios = Path(self.temp.name) / "openbios.bin"
        self.bios.touch()
        self.bin = Path(self.temp.name) / "bin"
        self.bin.mkdir()
        xvfb = self.bin / "xvfb-run"
        xvfb.write_text('#!/bin/sh\n[ "$1" = -a ] && [ "$2" = -n ] || exit 2\n'
                        'case "$3:$PWD" in 199:*/work-1|299:*/work-2) ;; *) exit 2 ;; esac\n'
                        'shift 3\nexec "$@"\n')
        xvfb.chmod(0o755)
        emulator = self.bin / "pcsx-redux"
        emulator.write_text('''#!/usr/bin/python3
import json, os, pathlib, sys, time
assert "-interpreter" in sys.argv and "-softgpu" in sys.argv and "-debugger" in sys.argv
work = pathlib.Path.cwd()
mode = os.environ.get("FAKE_MODE", "ok")
(work / "progress.txt").write_text("frame 0")
if mode == "timeout": time.sleep(30)
if mode == "fail": sys.exit(1)
if mode in ("sequential", "fail-first", "fail-second", "timeout-second"):
    (work / "started").touch()
    other = work.parent / ("work-2" if work.name == "work-1" else "work-1")
    if work.name == "work-2": assert (other / "finished").is_file()
    else: assert not (other / "started").exists()
    failing = "work-1" if mode == "fail-first" else "work-2"
    if mode != "sequential" and work.name == failing:
        if mode == "timeout-second": time.sleep(30)
        sys.exit(1)
(work / "finished").touch()
pixels = bytes(range(96))
if mode == "different" and work.name == "work-2": pixels = pixels[::-1]
if mode == "black": pixels = bytes(96)
(work / "display.raw").write_bytes(pixels)
(work / "display.json").write_text(json.dumps(dict(width=32, height=1, bpp=24)))
if "--state" not in sys.argv:
    import re
    script = (work / "capture.lua").read_text()
    hardware_match = re.search(r'\\["hardware_trace"\\]="([^"]+)"', script)
    if hardware_match:
        pathlib.Path(hardware_match[1]).write_text(json.dumps(dict(cycle=0,device="checkpoint",event="frame0",scope="cpu",label="frame0"))+"\\n")
    timing_match = re.search(r'\\["timing_trace"\\]="([^"]+)"', script)
    if timing_match and mode != "timing-missing":
        costs = dict.fromkeys(("cd", "gpu", "mdec", "card", "psyq", "wait", "cpu", "spu"), 0)
        cycle = 1 if mode == "timing-different" and work.name == "work-2" else 0
        rows = [dict(event="frame0",label="frame0",vblank=0,cycle=0,costs=costs.copy())]
        costs["cpu"] = cycle
        rows.append(dict(event="mark",label="titleMark",vblank=0,cycle=cycle,costs=costs))
        pathlib.Path(timing_match[1]).write_text("\\n".join(map(json.dumps, rows)) + "\\n")
    match = re.search(r'\\["state_trace"\\]="([^"]+)"', script)
    if match:
        text = "".join(f"{k} state TEST[0] -32768\\n{k} state POINTER[0] TABLE+4\\n" for k in range(1, 61))
        if mode in ("checkpoint", "state-time-different"):
            text = "".join(f"{cp} {k} {origin+k} state TEST[0] -32768\\n{cp} {k} {origin+k} state POINTER[0] TABLE+4\\n"
                           for cp, origin in (("titleMark", 0), ("titleMark#2", 10)) for k in range(2))
        if mode == "state-time-different" and work.name == "work-2": text = text.replace("titleMark#2 0 10", "titleMark#2 0 11").replace("titleMark#2 1 11", "titleMark#2 1 12")
        if mode == "state-different" and work.name == "work-2": text = text.replace("-32768", "0", 1)
        if mode != "state-missing": pathlib.Path(match[1]).write_text(text)
''')
        emulator.chmod(0o755)
        self.env = patch.dict(os.environ, {"DW1_DISC_DIR": str(self.disc),
            "PATH": str(self.bin), "FAKE_MODE": "ok"}, clear=True)
        self.env.start()
        self.addCleanup(self.env.stop)
        self.bios_patch = patch.object(capture, "OPENBIOS", self.bios)
        self.bios_patch.start()
        self.addCleanup(self.bios_patch.stop)
        runner_bios_patch = patch.object(capture._runner, "OPENBIOS", self.bios)
        runner_bios_patch.start()
        self.addCleanup(runner_bios_patch.stop)
        self.root_patch = patch.object(capture, "ROOT", self.root)
        self.root_patch.start()
        self.addCleanup(self.root_patch.stop)
        runner_root_patch = patch.object(capture._runner, "ROOT", self.root)
        runner_root_patch.start()
        self.addCleanup(runner_root_patch.stop)
        self.stdout = contextlib.redirect_stdout(io.StringIO())
        self.stdout.__enter__()
        self.addCleanup(self.stdout.__exit__, None, None, None)

    def run_capture(self, *args):
        return capture.main(["title", *args])

    def test_symbols(self):
        self.assertEqual(capture.resolve_symbols(self.symbols, "titleMark"),
                         dict(vsync=0x80002000, mark=0x80003000))
        with self.assertRaisesRegex(ValueError, "missing symbol"):
            capture.resolve_symbols(self.symbols, "missing")

    def test_no_disc(self):
        os.environ.pop("DW1_DISC_DIR")
        self.assertEqual(self.run_capture(), 77)
        os.environ["DW1_DISC_DIR"] = str(self.bin)
        self.assertEqual(self.run_capture(), 77)

    def test_no_emulator(self):
        (self.bin / "pcsx-redux").unlink()
        self.assertEqual(self.run_capture(), 77)

    def test_capture_and_update(self):
        self.assertEqual(self.run_capture("--update"), 0)
        expected = hashlib.sha256(b"P6\n32 1\n255\n" + bytes(range(96))).hexdigest()
        self.assertEqual(capture.tomllib.loads(self.scene.read_text())["reference_sha256"], expected)
        self.assertEqual(self.run_capture(), 0)
        self.assertEqual(self.run_capture("--update"), 0)
        self.assertEqual(self.scene.read_text().count("reference_sha256"), 1)

    def test_pinned_mismatch(self):
        self.scene.write_text(self.original + 'reference_sha256 = "' + '0' * 64 + '"\n')
        with self.assertRaisesRegex(ValueError, "actual=[0-9a-f]{64} expected=0{64}"):
            self.run_capture()

    def test_non_determinism_preserves_evidence(self):
        os.environ["FAKE_MODE"] = "different"
        with self.assertRaisesRegex(ValueError, "[0-9a-f]{64} != [0-9a-f]{64}"):
            self.run_capture("--update")
        self.assertEqual(self.scene.read_text(), self.original)
        self.assertTrue((self.root / "build/reference/title/run-1.ppm").exists())
        self.assertTrue((self.root / "build/reference/title/run-2.ppm").exists())

    def test_timeout_and_failure_progress(self):
        for mode in ("timeout", "fail"):
            os.environ["FAKE_MODE"] = mode
            with self.assertRaisesRegex(ValueError, "last point: frame 0; log:"):
                self.run_capture("--timeout", "1")
            self.assertTrue((self.root / "build/reference/title/run-1.log").is_file())

    def test_timing_evidence(self):
        os.environ["FAKE_MODE"] = "timing-different"
        with self.assertRaisesRegex(ValueError, "non-deterministic reference checkpoint timing"):
            self.run_capture()
        os.environ["FAKE_MODE"] = "timing-missing"
        with self.assertRaises(FileNotFoundError):
            self.run_capture()

    def test_black(self):
        os.environ["FAKE_MODE"] = "black"
        with self.assertRaisesRegex(ValueError, "only 1 colors"):
            self.run_capture()

    def test_bios(self):
        self.assertEqual(self.run_capture("--bios", str(self.bios)), 0)
        self.assertEqual(self.scene.read_text(), self.original)
        with self.assertRaisesRegex(ValueError, "cannot be combined"):
            self.run_capture("--bios", str(self.bios), "--update")
        with self.assertRaisesRegex(ValueError, "existing file outside"):
            self.run_capture("--bios", str(self.bios) + "missing")
        with self.assertRaisesRegex(ValueError, "existing file outside"):
            self.run_capture("--bios", str(self.scene))

    def test_output_policy(self):
        with self.assertRaisesRegex(ValueError, "output must"):
            self.run_capture("--out", str(self.root / "assets"))
        external = Path(self.temp.name) / "private"
        os.environ["DW1_REFERENCE_DIR"] = str(external)
        self.assertEqual(self.run_capture(), 0)
        self.assertTrue((external / "title/run-1.ppm").exists())

    def test_input_validation(self):
        capture.validate_scene(dict(capture_vblank=60, inputs=[dict(vblank=0, buttons=[3]),
                                                               dict(vblank=20, buttons=[])]))
        for events in ([dict(vblank=-1, buttons=[])], [dict(vblank=0, buttons=[16])],
                       [dict(vblank=1, buttons=[]), dict(vblank=0, buttons=[])], {}, None):
            with self.assertRaises(ValueError):
                capture.validate_scene(dict(capture_vblank=60, inputs=events))

    def state_fixture(self):
        self.symbols.write_text(self.symbols.read_text() +
            'rand = 0x80004000;\nTEST = 0x80100000;\nPOINTER = 0x80100004;\nTABLE = 0x80100008; // size:0x10\n')
        (self.scene.parent / "state_vars.txt").write_text('TEST s16\nPOINTER ptr\n')
        self.scene.write_text(self.original.replace('inputs = []',
            'inputs_from = "mark"\ninputs = [{vblank = 2, buttons = [3,14]}, {vblank = 4, buttons = []}]'))

    def test_state_capture_and_inputs(self):
        self.state_fixture()
        self.assertEqual(self.run_capture("--state"), 0)
        output = self.root / "build/reference/title"
        self.assertEqual((output / "state.sha256").read_text().strip(),
                         capture._runner.state_fingerprint(capture.tomllib.loads(self.scene.read_text())))
        script = (output / "work-1/capture.lua").read_text()
        self.assertIn('["inputs_from"]="mark"', script)
        self.assertIn('["buttons"]={3,14}', script)
        self.assertIn('["type"]="s16"', script)
        self.assertIn('["rand"]=2147500032', script)
        self.assertNotIn("reference_sha256", self.scene.read_text())

    def test_passes_are_sequential(self):
        self.state_fixture()
        os.environ["FAKE_MODE"] = "sequential"
        self.assertEqual(self.run_capture("--state"), 0)

    def test_failed_pass_stops_without_stamp(self):
        self.state_fixture()
        for mode, failed, code in (("fail-first", 1, "1"), ("fail-second", 2, "1"),
                                   ("timeout-second", 2, "wall timeout")):
            with self.subTest(mode=mode):
                self.assertEqual(self.run_capture("--state"), 0)
                os.environ["FAKE_MODE"] = mode
                with self.assertRaisesRegex(ValueError, f"run {failed}: {code};.*run-{failed}.log"):
                    self.run_capture("--state", "--timeout", "1")
                output = self.root / "build/reference/title"
                other = 3 - failed
                self.assertEqual((output / f"run-{other}.state").is_file(), failed == 2)
                self.assertEqual((output / f"run-{other}.ppm").is_file(), failed == 2)
                self.assertTrue((output / f"run-{failed}.log").is_file())
                self.assertFalse((output / "state.sha256").exists())
                os.environ["FAKE_MODE"] = "ok"

    def test_reuse_hit_without_emulator_launch(self):
        self.state_fixture()
        self.assertEqual(self.run_capture("--state"), 0)
        os.environ["FAKE_MODE"] = "fail"
        self.assertEqual(self.run_capture("--state", "--reuse"), 0)
        self.assertIn("reference_title: cached", self.stdout._new_target.getvalue())
        with self.assertRaisesRegex(ValueError, "run 1: 1"):
            self.run_capture("--state")

    def test_reuse_changed_dependencies_recapture(self):
        self.state_fixture()
        for path, replacement in ((self.scene, lambda text: text.replace("capture_vblank = 60", "capture_vblank = 59")),
                                  (self.bios, lambda text: text + "changed BIOS"),
                                  (self.scene.parent / "run.py", lambda text: text + "\n# changed runner")):
            with self.subTest(path=path):
                self.assertEqual(self.run_capture("--state"), 0)
                original = path.read_text()
                path.write_text(replacement(original))
                os.environ["FAKE_MODE"] = "fail"
                with self.assertRaisesRegex(ValueError, "run 1: 1"):
                    self.run_capture("--state", "--reuse")
                self.assertFalse((self.root / "build/reference/title/state.sha256").exists())
                os.environ["FAKE_MODE"] = "ok"
                path.write_text(original)

    def test_reuse_missing_files_recapture(self):
        self.state_fixture()
        for name in ("state.sha256", "run-1.state", "run-2.state", "run-1.ppm"):
            with self.subTest(name=name):
                self.assertEqual(self.run_capture("--state"), 0)
                (self.root / "build/reference/title" / name).unlink()
                os.environ["FAKE_MODE"] = "fail"
                with self.assertRaisesRegex(ValueError, "run 1: 1"):
                    self.run_capture("--state", "--reuse")
                os.environ["FAKE_MODE"] = "ok"

    def test_reuse_damaged_timing_recaptures(self):
        self.state_fixture()
        for payload in ('invalid JSON',
                        '{"event":"frame0","label":"frame0","cycle":0,"vblank":0,"costs":{}}',
                        json.dumps(dict(event="frame0", label="different", cycle=0, vblank=0,
                                        costs=dict.fromkeys(capture._runner.timing.SOURCES, 0)))):
            self.assertEqual(self.run_capture("--state"), 0)
            (self.root / "build/reference/title/run-2.timing.jsonl").write_text(payload)
            os.environ["FAKE_MODE"] = "fail"
            with self.assertRaisesRegex(ValueError, "run 1: 1"):
                self.run_capture("--state", "--reuse")
            os.environ["FAKE_MODE"] = "ok"

    def test_reuse_changed_pin_recaptures_and_validates(self):
        self.state_fixture()
        self.assertEqual(self.run_capture("--state"), 0)
        self.scene.write_text(self.scene.read_text() + 'reference_sha256 = "' + '0' * 64 + '"\n')
        os.environ["FAKE_MODE"] = "fail"
        with self.assertRaisesRegex(ValueError, "run 1: 1"):
            self.run_capture("--state", "--reuse")
        os.environ["FAKE_MODE"] = "ok"
        with self.assertRaisesRegex(ValueError, "reference hash mismatch"):
            self.run_capture("--state", "--reuse")
        self.assertFalse((self.root / "build/reference/title/state.sha256").exists())

    def test_reuse_matching_pin(self):
        self.state_fixture()
        self.assertEqual(self.run_capture("--state"), 0)
        ppm = self.root / "build/reference/title/run-1.ppm"
        digest = hashlib.sha256(ppm.read_bytes()).hexdigest()
        self.scene.write_text(self.scene.read_text() + f'reference_sha256 = "{digest}"\n')
        os.environ["FAKE_MODE"] = "fail"
        self.assertEqual(self.run_capture("--state", "--reuse"), 0)
        ppm.write_bytes(b"damaged capture")
        with self.assertRaisesRegex(ValueError, "run 1: 1"):
            self.run_capture("--state", "--reuse")

    def test_reuse_invalid_usage(self):
        for args in (("--reuse",), ("--reuse", "--state", "--update")):
            with self.assertRaisesRegex(ValueError, "--reuse requires --state.*--update"):
                self.run_capture(*args)

    def test_reuse_preflight_still_requires_disc_emulator_and_bios(self):
        self.state_fixture()
        self.assertEqual(self.run_capture("--state"), 0)
        os.environ.pop("DW1_DISC_DIR")
        self.assertEqual(self.run_capture("--state", "--reuse"), 77)
        os.environ["DW1_DISC_DIR"] = str(self.disc)
        self.bios.unlink()
        with self.assertRaisesRegex(ValueError, "OpenBIOS missing"):
            self.run_capture("--state", "--reuse")
        (self.bin / "pcsx-redux").unlink()
        self.assertEqual(self.run_capture("--state", "--reuse"), 77)

    def test_reuse_owner_bios_identity(self):
        self.state_fixture()
        self.assertEqual(self.run_capture("--state", "--bios", str(self.bios)), 0)
        os.environ["FAKE_MODE"] = "fail"
        self.assertEqual(self.run_capture("--state", "--reuse", "--bios", str(self.bios)), 0)
        # The OpenBIOS pin does not apply to owner BIOS captures, reused or not.
        self.scene.write_text(self.scene.read_text() + 'reference_sha256 = "' + '0' * 64 + '"\n')
        self.assertEqual(self.run_capture("--state", "--reuse", "--bios", str(self.bios)), 0)

    def test_state_failure_preserves_traces_and_invalidates_cache(self):
        self.state_fixture()
        for mode, message in (("state-different", "non-deterministic state traces"),
                              ("state-missing", "run-1.state")):
            os.environ["FAKE_MODE"] = mode
            with self.assertRaises((ValueError, FileNotFoundError)) as error:
                self.run_capture("--state")
            self.assertIn(message, str(error.exception))
            self.assertFalse((self.root / "build/reference/title/state.sha256").exists())

    def test_state_stamp_requires_pinned_image_validation(self):
        self.state_fixture()
        self.scene.write_text(self.scene.read_text() + 'reference_sha256 = "' + '0' * 64 + '"\n')
        with self.assertRaisesRegex(ValueError, "reference hash mismatch"):
            self.run_capture("--state")
        self.assertFalse((self.root / "build/reference/title/state.sha256").exists())
        self.assertTrue((self.root / "build/reference/title/run-2.state").exists())

    def test_state_bios_and_runner_invalidate_fingerprint(self):
        self.state_fixture()
        scene = capture.tomllib.loads(self.scene.read_text())
        baseline = capture._runner.state_fingerprint(scene)
        owner_bios = Path(self.temp.name) / "owner-bios.bin"
        owner_bios.write_bytes(b"different owner BIOS fixture")
        self.assertEqual(self.run_capture("--state", "--bios", str(owner_bios)), 0)
        stamp = self.root / "build/reference/title/state.sha256"
        self.assertNotEqual(stamp.read_text().strip(), baseline)
        self.assertEqual(stamp.read_text().strip(), capture._runner.state_fingerprint(
            scene, hashlib.sha256(owner_bios.read_bytes()).hexdigest()))
        (self.scene.parent / "run.py").write_text('# changed runner')
        self.assertNotEqual(capture._runner.state_fingerprint(scene), baseline)

    def test_openbios_binary_invalidates_state_cache(self):
        self.state_fixture()
        scene = capture.tomllib.loads(self.scene.read_text())
        identity = hashlib.sha256(self.bios.read_bytes()).hexdigest()
        baseline = capture._runner.state_fingerprint(scene)
        self.assertEqual(baseline, capture._runner.state_fingerprint(scene, identity))
        self.assertNotEqual(baseline, capture._runner.state_fingerprint(scene, "openbios"))
        self.assertEqual(self.run_capture("--state"), 0)
        stamp = self.root / "build/reference/title/state.sha256"
        self.assertEqual(stamp.read_text().strip(), baseline)
        self.bios.write_bytes(b"patched OpenBIOS seed")
        changed = capture._runner.state_fingerprint(scene)
        self.assertNotEqual(changed, baseline)
        self.assertEqual(self.run_capture("--state"), 0)
        self.assertEqual(stamp.read_text().strip(), changed)
        self.bios.unlink()
        self.assertEqual(capture._runner.bios_fingerprint(), "openbios")
        self.assertEqual(capture._runner.state_fingerprint(scene),
                         capture._runner.state_fingerprint(scene, "openbios"))

    def test_state_preflight_without_disc(self):
        self.state_fixture()
        os.environ.pop("DW1_DISC_DIR")
        for declaration, message in (("MISSING u8", "missing reference symbol: MISSING"),
                                     ("TEST float", "invalid state variable"),
                                     ("TEST u8[0]", "invalid state variable count")):
            (self.scene.parent / "state_vars.txt").write_text(declaration)
            with self.assertRaisesRegex(ValueError, message):
                self.run_capture("--state")

    def test_state_requires_rand_when_declared(self):
        self.state_fixture()
        self.scene.write_text(self.scene.read_text() + 'expect_rand = true\n')
        with self.assertRaisesRegex(ValueError, "at least 16 rand calls, got 0"):
            self.run_capture("--state")

    def test_checkpoint_capture_and_preflight(self):
        self.state_fixture()
        self.scene.write_text('mark = "titleMark"\ncapture_vblank = 60\ninputs_from = "mark"\n'
            'checkpoints = ["titleMark", "titleMark#2"]\nwindow = 1\n'
            'inputs = [{after = "titleMark#2", vblank = 0, buttons = [3]}]\n')
        os.environ["FAKE_MODE"] = "checkpoint"
        self.assertEqual(self.run_capture("--state"), 0)
        output = self.root / "build/reference/title"
        script = (output / "work-1/capture.lua").read_text()
        self.assertIn('["label"]="titleMark#2"', script)
        self.assertIn('["occurrence"]=2', script)
        self.assertIn('["window"]=1', script)
        self.assertIn('["after"]="titleMark#2"', script)
        stamp = (output / "state.sha256").read_text().strip()
        scene = capture.tomllib.loads(self.scene.read_text())
        scene["window"] = 2
        self.assertNotEqual(stamp, capture._runner.state_fingerprint(scene))
        os.environ["FAKE_MODE"] = "state-time-different"
        with self.assertRaisesRegex(ValueError, "non-deterministic state traces"):
            self.run_capture("--state")
        self.assertFalse((output / "state.sha256").exists())
        os.environ.pop("DW1_DISC_DIR")
        self.scene.write_text(self.scene.read_text().replace('"titleMark#2"', '"missing#2"'))
        with self.assertRaisesRegex(ValueError, "missing reference checkpoint symbol: missing"):
            self.run_capture("--state")

    def test_pointer_symbol_extents(self):
        self.assertEqual(capture.pointer_symbols('A = 0x80100000; // size:0x4\n'
            'B = 0x80100008;\nC = 0x80100010; // type:func\n'),
            [dict(name="A", address=0x80100000, size=4), dict(name="B", address=0x80100008, size=8)])


class ShopProbeTests(unittest.TestCase):
    def test_shop_trace_pair_validation(self):
        rows = [dict(event="read_file"),
                dict(event="cd_read", destination=0x80080800, sectors=16),
                dict(event="summary", kind="Exec"), dict(event="summary", kind="Read")]
        cases = [("valid", rows, rows, None)]
        for index in (0, 1):
            for name, changed, error in (
                ("missing cd_read", rows[:1] + rows[2:], "missing SHOP CD read"),
                ("wrong destination", [rows[0], dict(rows[1], destination=0x80080804)] + rows[2:],
                 "missing SHOP CD read"),
                ("wrong sectors", [rows[0], dict(rows[1], sectors=15)] + rows[2:],
                 "missing SHOP CD read"),
                ("missing summary", rows[:-1], "incomplete SHOP access observation"),
            ):
                pair = [rows, rows]
                pair[index] = changed
                cases.append((f"{name} run {index+1}", *pair, error))
        cases.append(("non-identical", rows, [dict(rows[0], frame=1)] + rows[1:],
                      "non-deterministic SHOP probe"))
        with tempfile.TemporaryDirectory() as directory:
            paths = [Path(directory) / f"run-{index}.shop.jsonl" for index in (1, 2)]
            for name, first, second, error in cases:
                with self.subTest(case=name):
                    for path, trace in zip(paths, (first, second)):
                        path.write_text("".join(json.dumps(row) + "\n" for row in trace))
                    if error:
                        with self.assertRaisesRegex(ValueError, error):
                            capture.validate_shop_pair(paths)
                    else:
                        capture.validate_shop_pair(paths)

    def test_missing_disc_skips(self):
        with patch.dict(os.environ, {"DW1_DISC_DIR": ""}):
            self.assertEqual(capture.main(["map_load", "--shop-probe", "--out", "/tmp/shop-test"]), 77)

    def test_probe_requires_map_load_and_external_output(self):
        for args in (["title", "--shop-probe"], ["map_load", "--shop-probe"],
                     ["map_load", "--shop-probe", "--out", str(capture.ROOT / "build/shop")]):
            with self.subTest(args=args), self.assertRaises(ValueError):
                capture.main(args)

    @unittest.skipUnless(shutil.which("pcsx-redux") and shutil.which("xvfb-run"), "Redux Lua unavailable")
    def test_load_stack_skip_and_region_counts(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            script = work / "shop-test.lua"
            script.write_text("local work=" + json.dumps(str(work)) + "\n" + r'''
local quit=PCSX.quit
local callbacks, watches, r = {}, {}, {GPR={n={}},rawPC=0x80100000}
PCSX={getRegisters=function() return r end,
 getMemoryAsFile=function() return {readU32At=function() return 0x504f4853 end} end,
 addBreakpoint=function(address,kind,width,name,fn)
   callbacks[kind..address]=fn
   watches[kind..address]={address=address,width=width}
   return {}
 end}
local config={trace=work..'/trace',functions={newGameScene=100,checkShopMap=200,
 loadDynamicLibrary=300,readFile=400,isTriggerSet=500,CdRead=600}}
local finish=dofile(''' + json.dumps(str(capture.ROOT / "tools/port/reference/shop.lua")) + r''')(config,{},function(fn) return fn end,function() return 10,12345 end)
for _,kind in ipairs({'Exec','Read'}) do
 local watch=watches[kind..0x80080840]
 assert(watch and watch.address==0x80080840 and watch.width==0x7dd0)
end
local function enter(pc,ra,a0,a1,a2)
 r.GPR.n={ra=ra,a0=a0,a1=a1,a2=a2}
 assert(callbacks['Exec'..pc])()
end
callbacks['Read'..0x80080840]() -- Ignore the region before SHOP load.
enter(100,1000,0)
enter(200,1100,0xda)
enter(500,1200,0x29);r.GPR.n.v0=0;callbacks['Exec1200']()
enter(300,1300,11,0,0)
enter(400,1400,0,0x80080800)
enter(600,1500,16,0x80080800)
callbacks['Exec1500']();callbacks['Exec1400']();callbacks['Exec1300']()
callbacks['Exec1100']();callbacks['Exec1000']()
enter(200,1600,0xda)
enter(500,1700,0x29);r.GPR.n.v0=1;callbacks['Exec1700']();callbacks['Exec1600']()
callbacks['Read'..0x80080840]();callbacks['Read'..0x80080840]()
finish();quit(0)
''')
            result = subprocess.run(["xvfb-run", "-a", "pcsx-redux", "-no-ui", "-portable", str(work),
                "-noupdate", "-no-webserver", "-no-gdb", "-dofile", str(script)],
                cwd=work, capture_output=True, timeout=30)
            self.assertEqual(result.returncode, 0, (result.stdout, result.stderr))
            rows = [json.loads(line) for line in (work / "trace").read_text().splitlines()]
            load = next(row for row in rows if row["event"] == "load")
            self.assertEqual([entry["function"] for entry in load["stack"]],
                             ["newGameScene", "checkShopMap", "loadDynamicLibrary"])
            self.assertEqual(load["destination"], 0x80080800)
            self.assertTrue(any(row["event"] == "skip" and row["trigger_0x29"] == 1 for row in rows))
            self.assertEqual([(row["kind"], row["count"]) for row in rows if row["event"] == "summary"],
                             [("Exec", 0), ("Read", 2)])


if __name__ == "__main__":
    unittest.main()
