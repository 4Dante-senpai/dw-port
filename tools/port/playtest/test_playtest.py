#!/usr/bin/env python3
"""L1: fake processes exercise each detector without copyrighted data."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('runner', HERE / 'run.py')
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)
bot = runner.bot
channel_spec = importlib.util.spec_from_file_location('channel', HERE / 'channel.py')
channel = importlib.util.module_from_spec(channel_spec)
channel_spec.loader.exec_module(channel)
H = 'a' * 64
HOST = Path(sys.argv[1]) if len(sys.argv) > 1 else None
RUNTIME = Path(sys.argv[2]) if len(sys.argv) > 2 else None
del sys.argv[1:]


class PlaytestTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.inputs = self.root / 'input.txt'
        self.inputs.write_text('0 0000\n10 4000\n')
        self.card = self.root / 'card.mcd'
        self.card.write_bytes(b'pristine')

    def fake(self, body):
        path = self.root / 'fake'
        path.write_text('#!' + sys.executable + '\nimport sys, time, signal, os\nfrom pathlib import Path\n'
                        'args = sys.argv\ndigest = Path(args[args.index("--digest")+1])\n'
                        + body)
        path.chmod(0o700)
        return path

    def execute(self, body, **kw):
        return runner.execute(self.fake(body), self.root / 'pack', self.inputs,
                              self.root / 'run', 120, hang_seconds=2, **kw)

    def test_clean_frozen_and_off_are_warnings(self):
        result = self.execute(f'digest.write_text("0 2 {H} {H}\\n120 2 {H} {H}\\n")\n', frozen_vblanks=60)
        self.assertEqual(result['status'], 'ok')
        self.assertEqual(result['overlays'], [2])
        self.assertIn('frozen display', result['warnings'])
        result = self.execute(f'digest.write_text("120 0 off {H}\\n")\n')
        self.assertEqual(result['status'], 'ok')
        self.assertIn('display disabled', result['warnings'])

    def test_crash_signal_assert_sanitizer_and_usage(self):
        for body, expected in [
                ('sys.exit(3)\n', 'crash'),
                ('os.kill(os.getpid(), signal.SIGTERM)\n', 'crash'),
                ('print("PORT_ASSERT file.c:42", file=sys.stderr)\nsys.exit(1)\n', 'assert'),
                ('print("ERROR: AddressSanitizer: bad", file=sys.stderr)\nsys.exit(1)\n', 'sanitizer'),
                ('print("file.c:42: runtime error: overflow", file=sys.stderr)\nsys.exit(1)\n', 'sanitizer'),
                ('sys.exit(2)\n', 'usage')]:
            with self.subTest(expected=expected, body=body):
                result = self.execute(body)
                self.assertEqual(result['status'], expected)
                self.assertTrue(Path(result['reproduction']).is_file())
                repeated = subprocess.run([result['reproduction']], capture_output=True)
                self.assertEqual(repeated.returncode, result['exit_code'])
                self.assertEqual((self.root / 'run/inputs.txt').read_bytes(), self.inputs.read_bytes())

    def test_hang_ignores_rewritten_identical_vblank(self):
        result = self.execute(f'digest.write_text("60 0 {H} {H}\\n")\nwhile True:\n time.sleep(.02)\n with digest.open("a") as f: f.write("60 0 {H} {H}\\n")\n')
        self.assertEqual(result['status'], 'hang')
        self.assertEqual(result['vblanks'], 60)

    def test_success_without_final_is_failure(self):
        self.assertEqual(self.execute('pass\n')['status'], 'crash')

    def test_card_copy_and_reproduction_restore(self):
        body = f'Path(args[args.index("--card1")+1]).write_bytes(b"changed")\ndigest.write_text("120 0 {H} {H}\\n")\n'
        self.assertEqual(self.execute(body, card=self.card)['status'], 'ok')
        self.assertEqual(self.card.read_bytes(), b'pristine')
        self.assertEqual((self.root / 'run/input.mcd').read_bytes(), b'pristine')
        subprocess.run([self.root / 'run/reproduce.sh'], check=True)
        self.assertEqual(self.card.read_bytes(), b'pristine')

    def test_invalid_inputs(self):
        for text in ['2 0000\n1 0001\n', '0 10000\n', '-1 0000\n', '0 0000 extra\n']:
            self.inputs.write_text(text)
            with self.assertRaises(ValueError):
                bot.read_inputs(self.inputs)

    def test_bot_determinism_and_prefix(self):
        prefix = [(0, 0), (30, 8), (40, 0)]
        first = bot.generate(42, 5000, prefix, 100)
        self.assertEqual(first, bot.generate(42, 5000, prefix, 100))
        self.assertNotEqual(first, bot.generate(43, 5000, prefix, 100))
        self.assertEqual(first[:3], prefix)
        outputs = []
        for n in range(2):
            path = self.root / f'bot-{n}.txt'
            subprocess.run([sys.executable, '-I', '-B', HERE / 'bot.py', '--seed', '42', '--vblanks', '5000', '--output', path], check=True)
            outputs.append(path.read_bytes())
        self.assertEqual(*outputs)

    def test_compare_different_digest(self):
        results = [dict(status='ok', vblanks=120, digest=H), dict(status='ok', vblanks=120, digest='b'*64)]
        self.assertFalse(runner.compare(results))
        results[1]['digest'] = H
        self.assertTrue(runner.compare(results))

    def test_first_differing_interval(self):
        results = []
        for n in range(2):
            work = self.root / str(n)
            work.mkdir()
            final = H if n == 0 else 'b' * 64
            (work / 'digest.txt').write_text(f'0 0 off {H}\n60 0 off {H}\n120 0 off {final}\n')
            results.append(dict(status='ok', build=str(n), reproduction=str(work / 'reproduce.sh')))
        self.assertEqual(runner.first_difference(results),
                         dict(after_vblank=60, through_vblank=120, builds=['0', '1']))
        (self.root / '1/digest.txt').write_bytes((self.root / '0/digest.txt').read_bytes())
        self.assertIsNone(runner.first_difference(results))
        (self.root / '1/digest.txt').write_text(f'0 0 off {H}\n')
        self.assertEqual(runner.first_difference(results)['through_vblank'], 60)

    def test_smoke_compares_available_standard_pair(self):
        with mock.patch.object(runner, 'ROOT', self.root):
            for name in ('native-headless', 'native-headless-release'):
                binary = self.root / 'build/port' / name / 'dw1'
                binary.parent.mkdir(parents=True)
                if name == 'native-headless':
                    binary.touch()
            self.assertEqual(runner.smoke_builds(['native-headless']), ['native-headless'])
            binary.touch()
            builds = runner.smoke_builds(['native-headless-release'])
            self.assertEqual(len(builds), 2)
            self.assertEqual(runner.smoke_builds(builds), builds)
            self.assertEqual(len(runner.smoke_builds(['native-asan'])), 3)
            self.assertEqual(runner.smoke_builds(['/tmp/custom-dw1']), ['/tmp/custom-dw1'])

    def test_mixed_sources_only_inputs_is_verbatim(self):
        binary = self.fake(f'digest.write_text("120 0 {H} {H}\\n")\n')
        out = self.root / 'mixed'
        self.assertEqual(runner.main(['--build', str(binary), '--inputs', str(self.inputs),
                                     '--session', str(self.inputs), '--prefix', str(self.inputs),
                                     '--vblanks', '120', '--output', str(out)]), 0)
        self.assertEqual((out / 'trial-0000/generated.txt').read_bytes(), self.inputs.read_bytes())
        for n in (1, 2):
            events = bot.read_inputs(out / f'trial-{n:04d}/generated.txt')
            self.assertEqual(events[:2], bot.read_inputs(self.inputs))
            self.assertTrue(any(k > 10 for k, _ in events))

    def test_nonfinite_timeout_and_stale_reports(self):
        out = self.root / 'reports'
        out.mkdir()
        for value in ('nan', 'inf', '-inf'):
            for name in ('report.json', 'summary.json'):
                (out / name).write_text('{"status":"ok"}')
            with self.assertRaises(SystemExit) as error:
                runner.main([f'--hang-seconds={value}', '--output', str(out)])
            self.assertEqual(error.exception.code, 2)
            self.assertFalse((out / 'summary.json').exists())
            self.assertFalse((out / 'report.json').exists())
        (out / 'summary.json').write_text('{"status":"ok"}')
        self.assertEqual(runner.main(['--inputs', str(self.root / 'missing'), '--output', str(out)]), 2)
        self.assertEqual(json.loads((out / 'report.json').read_text())['status'], 'usage')
        self.assertFalse((out / 'summary.json').exists())

    def test_mark_prefix_defaults_and_capture_end(self):
        for checkpoints in ('', 'checkpoints=["entry"]\n'):
            scene = self.root / 'scene.toml'
            scene.write_text('mark="entry"\ncapture_vblank=60\n' + checkpoints)
            def launch(cmd, work, inputs):
                self.assertEqual('--checkpoints' in cmd, bool(checkpoints))
                Path(cmd[cmd.index('--record-inputs') + 1]).write_text('0 0000\n')
                Path(cmd[cmd.index('--digest') + 1]).write_text(f'7734 0 {H} {H}\n')
            events, end = bot.resolve_prefix(scene, 'host', 'pack', self.root / 'prefix', launch=launch)
            self.assertEqual(end, 7734)
            self.assertEqual(events, [(0, 0)])
            self.assertTrue(all(k > end for k, _ in bot.generate(1, 8000, (), end)))
        scene.write_text('mark="entry"\ninputs_from="mark"\ncapture_vblank=60\n'
                         'inputs=[{vblank=1,buttons=[3]}]\n')
        def launch(cmd, work, inputs):
            self.assertNotIn('--checkpoints', cmd)
            self.assertEqual(inputs.read_text(), '1 0008\n')
            self.assertEqual(cmd[cmd.index('--inputs-from') + 1], 'mark')
            Path(cmd[cmd.index('--record-inputs') + 1]).write_text('100 0008\n')
            Path(cmd[cmd.index('--digest') + 1]).write_text(f'160 0 {H} {H}\n')
        self.assertEqual(bot.resolve_prefix(scene, 'host', 'pack', self.root / 'prefix', launch=launch)[1], 160)

    def test_web_smoke_uses_web_pack(self):
        import runpy
        class Captured(Exception):
            pass
        def capture(cmd):
            self.assertEqual(Path(cmd[cmd.index('--pack') + 1]), self.root / 'us.pack')
            raise Captured
        with mock.patch.object(sys, 'argv', ['run.py', str(self.root), 'playtest']), \
             mock.patch.dict(os.environ, {'DW1_DISC_DIR': str(self.root)}), \
             mock.patch('subprocess.run', side_effect=capture), self.assertRaises(Captured):
            runpy.run_path(str(runner.ROOT / 'port/web/tests/run.py'), run_name='__main__')

    def test_soak_creates_pack_and_rejects_missing_pack(self):
        import shlex
        script = (HERE / 'soak.sh').read_text().split('exec tools/port/remote_run.sh ', 1)[1]
        inner = shlex.split(script)[2]
        bindir = self.root / 'bin'
        bindir.mkdir()
        for name, body in [('cmake', ':'), ('ctest', 'test -n "$DW1_DISC_DIR"\necho pack >> order\n'
                            'if [ "$CREATE_PACK" = 1 ]; then mkdir -p build/port/native-headless-release; touch build/port/native-headless-release/us.pack; fi'),
                           ('python3', 'test -f build/port/native-headless-release/us.pack\necho run >> order\necho "$@" > args')]:
            path = bindir / name
            path.write_text('#!/bin/sh\nset -eu\n' + body + '\n')
            path.chmod(0o700)
        regress = self.root / 'tools/port/playtest/regress'
        regress.mkdir(parents=True)
        for name in ('b.inputs.txt', 'a.inputs.txt'):
            (regress / name).write_text('0 0000\n')
        env = dict(os.environ, PATH=str(bindir) + ':' + os.environ['PATH'], CREATE_PACK='0')
        result = subprocess.run(['sh', '-c', inner, 'sh', 'output'], cwd=self.root, env=env, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b'us.pack missing', result.stderr)
        (self.root / 'order').unlink()
        result = subprocess.run(['sh', '-c', inner, 'sh', 'output'], cwd=self.root,
                                env=dict(env, CREATE_PACK='1'), capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.root / 'order').read_text(), 'pack\nrun\n')
        self.assertIn('--prefix tools/port/scenes/newgame.toml --prefix tools/port/playtest/regress/a.inputs.txt '
                      '--prefix tools/port/playtest/regress/b.inputs.txt ', (self.root / 'args').read_text())

    def test_soak_jobs_reports_and_build_mismatch(self):
        import json
        binary = self.fake(f'digest.write_text("120 2 {H} {H}\\n")\n')
        out = self.root / 'soak'
        command = [sys.executable, '-I', '-B', HERE / 'run.py', '--soak', '--jobs', '2',
                   '--seed', '7', '--seed', '8', '--inputs', self.inputs, '--vblanks', '120',
                   '--build', binary, '--output', out]
        result = subprocess.run(command, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads((out / 'report.json').read_text())
        public = json.loads((out / 'summary.json').read_text())
        self.assertEqual(len(report['trials']), 2)
        self.assertAlmostEqual(report['virtual_hours'], 240 / runner.RATE / 3600)
        self.assertNotIn(str(self.root), json.dumps(public))
        other = self.root / 'other'
        other.write_bytes(binary.read_bytes().replace(H.encode(), b'b' * 64))
        other.chmod(0o700)
        result = subprocess.run(command + ['--build', other], capture_output=True)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn(b'digest mismatch', result.stdout)
        mismatch = json.loads((out / 'report.json').read_text())
        self.assertEqual(mismatch['failures'], 2)
        for trial in mismatch['trials']:
            self.assertIsNone(trial['first_difference']['after_vblank'])
            self.assertEqual(trial['first_difference']['through_vblank'], 120)
            for run in trial['runs']:
                self.assertTrue(Path(run['reproduction']).is_file())

    def test_rand_seed_and_sparse_propagation_cwd_and_keys(self):
        body = (f'Path(os.environ.get("ARGS_LOG", "/dev/null")).open("a").write(" ".join(args[1:]) + "\\n")\n'
                f'Path("relative.core").write_text("x")\n'
                f'Path("args.log").write_text(" ".join(args[1:]))\n'
                f'digest.write_text("0 2 {H} {H}\\n120 2 {H} {H}\\n")\n')
        binary = self.fake(body)
        out = self.root / 'seeded'
        base = [sys.executable, '-I', '-B', HERE / 'run.py', '--inputs', self.inputs, '--vblanks', '120',
                '--build', binary, '--build', binary, '--output', out]
        result = subprocess.run(base + ['--rand-seed', '0x10', '--digest-sparse'], capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        for n in (0, 1):
            run = out / 'trial-0000' / f'build-{n}'
            script = (run / 'reproduce.sh').read_text()
            self.assertIn(f'cd {run}\n', script)
            self.assertIn('--seed 16 --digest-sparse', script)
            self.assertTrue((run / 'relative.core').is_file())
            # Execute the reproduction from another directory: it must cd and repeat the flags.
            (run / 'relative.core').unlink()
            (run / 'args.log').unlink()
            subprocess.run([run / 'reproduce.sh'], cwd='/', check=True)
            self.assertTrue((run / 'relative.core').is_file())
            self.assertIn('--seed 16 --digest-sparse', (run / 'args.log').read_text())
        report = json.loads((out / 'report.json').read_text())
        public = json.loads((out / 'summary.json').read_text())
        for doc in (report, public):
            self.assertEqual((doc['rand_seed'], doc['digest_sparse']), (16, True))
        # Without the new flags the command line is unchanged and the keys are neutral.
        out2 = self.root / 'plain'
        result = subprocess.run(base[:-1] + [out2], capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        script = (out2 / 'trial-0000/build-0/reproduce.sh').read_text()
        self.assertNotIn('--seed', script)
        self.assertNotIn('--digest-sparse', script)
        public = json.loads((out2 / 'summary.json').read_text())
        self.assertEqual((public['rand_seed'], public['digest_sparse']), (None, False))
        self.assertFalse((Path.cwd() / 'relative.core').exists())

    def soak_tasks(self, extra, ends):
        """Run main() with a fake binary and prefixes resolved to `ends`; return [(prefix, seed, limit)]."""
        binary = self.fake(f'digest.write_text("120 2 {H} {H}\\n")\n')
        calls = []
        def resolve(prefix, *args, **kw):
            return [], ends[Path(prefix).name]
        def execute(binary, pack, inputs, work, limit, *args, **kw):
            calls.append((Path(work).parent.name, limit))
            return real(binary, pack, inputs, work, limit, *args, **kw)
        real = runner.execute
        with mock.patch.object(runner.bot, 'resolve_prefix', resolve), mock.patch.object(runner, 'execute', execute), \
                mock.patch.object(runner.bot, 'generate', lambda seed, limit, events, end: calls.append((seed, end)) or []):
            code = runner.main(['--build', str(binary), '--vblanks', '100', '--output', str(self.root / 'o'),
                                *[x for name in ends for x in ('--prefix', str(self.root / name))], *extra])
        return code, calls

    def test_soak_deals_seeds_round_robin_and_ends_at_prefix_plus_vblanks(self):
        ends = {'a.inputs.txt': 10, 'b.inputs.txt': 1000, 'c.toml': 0}
        code, calls = self.soak_tasks(['--soak', *[x for n in range(1, 6) for x in ('--seed', str(n))]], ends)
        self.assertEqual([c for c in calls if len(c) == 2 and c[0] in range(1, 6)],
                         [(1, 10), (2, 1000), (3, 0), (4, 10), (5, 1000)])
        self.assertEqual(sorted(l for t, l in calls if isinstance(t, str)), [100, 110, 110, 1100, 1100])

    def test_soak_single_source_and_non_soak_product(self):
        code, calls = self.soak_tasks(['--soak', '--seed', '1', '--seed', '2', '--seed', '3'], {'a.inputs.txt': 10})
        self.assertEqual([c for c in calls if not isinstance(c[0], str)], [(1, 10), (2, 10), (3, 10)])
        code, calls = self.soak_tasks(['--seed', '1', '--seed', '2'], {'a.inputs.txt': 10, 'b.inputs.txt': 20})
        self.assertEqual([c for c in calls if not isinstance(c[0], str)], [(1, 10), (1, 20), (2, 10), (2, 20)])
        self.assertEqual({l for t, l in calls if isinstance(t, str)}, {100})

    def test_soak_default_seeds_cover_every_source_and_cards_multiply(self):
        ends = {f'{n}.inputs.txt': n for n in range(1, 7)}
        code, calls = self.soak_tasks(['--soak'], ends)
        self.assertEqual([c for c in calls if not isinstance(c[0], str)], [(n, n) for n in range(1, 7)])
        for name in ('x.mcd', 'y.mcd'):
            (self.root / name).write_bytes(b'card')
        code, calls = self.soak_tasks(['--soak', '--seed', '1', '--seed', '2', '--card', str(self.root / 'x.mcd'),
                                       '--card', str(self.root / 'y.mcd')], {'a.inputs.txt': 10, 'b.inputs.txt': 20})
        self.assertEqual([c for c in calls if not isinstance(c[0], str)], [(1, 10), (1, 10), (2, 20), (2, 20)])

    def test_rand_seed_rejected_with_txt_prefix(self):
        recording = self.root / 'r.inputs.txt'
        recording.write_text('0 0000\n')
        result = subprocess.run([sys.executable, '-I', '-B', HERE / 'run.py', '--prefix', recording,
                                 '--rand-seed', '3', '--output', self.root / 'o'], capture_output=True)
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn(b'--rand-seed', result.stderr)

    def test_rand_seed_goes_to_prefix(self):
        seen = []
        def observe(cmd, *args):
            seen.append(cmd)
            raise ValueError('stop after the prefix')
        scene = self.root / 'scene.toml'
        scene.write_text('mark = "m"\ncapture_vblank = 5\n')
        with mock.patch.object(runner, 'observe', side_effect=observe):
            self.assertEqual(runner.main(['--build', str(self.fake('pass\n')), '--prefix', str(scene),
                                          '--rand-seed', '3', '--digest-sparse',
                                          '--output', str(self.root / 'o')]), 2)
        self.assertEqual(seen[0][-2:], ['--seed', '3'])
        self.assertNotIn('--digest-sparse', seen[0])

    @unittest.skipUnless(HOST, 'native host not supplied')
    def test_host_invalid_seed(self):
        for value in ['', 'x', '-1', '1x', '0x', '4294967296', '0x100000000']:
            result = subprocess.run([HOST, '--headless', '--seed', value], capture_output=True)
            self.assertEqual(result.returncode, 2, (value, result.stderr))
        result = subprocess.run([HOST, '--headless', '--seed', '1', '--seed', '2'], capture_output=True)
        self.assertEqual(result.returncode, 2, result.stderr)

    def test_invalid_rand_seed_is_usage_error(self):
        for value in ['', 'x', '-1', '4294967296']:
            result = subprocess.run([sys.executable, '-I', '-B', HERE / 'run.py', '--rand-seed', value], capture_output=True)
            self.assertEqual(result.returncode, 2, (value, result.stderr))

    @unittest.skipUnless(HOST, 'native host not supplied')
    def test_host_invalid_inputs_and_flags(self):
        for text in ['0 0000\n0 0001\n', '90000 10000\n']:
            self.inputs.write_text(text)
            result = subprocess.run([HOST, '--headless', '--inputs', self.inputs], capture_output=True)
            self.assertEqual(result.returncode, 2, result.stderr)
        for value in ['0', '-1', '4294967296', '1x']:
            result = subprocess.run([HOST, '--headless', '--digest-every', value], capture_output=True)
            self.assertEqual(result.returncode, 2, result.stderr)

    @unittest.skipUnless(RUNTIME, 'native runtime probe not supplied')
    def test_live_record_roundtrip_and_purity(self):
        record = self.root / 'record.txt'
        for name, mode, digest, observation in [('live', 'live', 'live.digest', 'on'),
                                               ('replay', 'replay', 'replay.digest', 'on'),
                                               ('plain', 'live', '-', 'off')]:
            result = subprocess.run([RUNTIME, mode, self.root / digest if digest != '-' else '-',
                                     self.root / (name + '.clock'), record, observation], capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(record.read_text(), '0 0008\n2 4000\n5 0000\n')
        self.assertEqual((self.root / 'live.digest').read_bytes(), (self.root / 'replay.digest').read_bytes())
        clocks = [(self.root / (name + '.clock')).read_bytes() for name in ('live', 'replay', 'plain')]
        self.assertEqual(clocks[0], clocks[1])
        self.assertEqual(clocks[0], clocks[2])

    def runtime_channel(self, name, mode, source, state, reply, respond):
        """Runs the synthetic runtime with the live channel; returns (records, rc, stderr)."""
        argv = [RUNTIME, mode, self.root / (name + '.digest'), self.root / (name + '.clock'), source, 'on']
        records, code, _, err = channel.run(argv, respond, fd_args=lambda s, r: [str(s if state else -1), str(r if reply else -1)])
        return records, code, err

    @unittest.skipUnless(RUNTIME, 'native runtime probe not supplied')
    def test_channel_lockstep_matches_replay_and_observation(self):
        record = self.root / 'lock.txt'
        answers = {0: (0x4000, 10), 10: (0x4000, 5)}
        locked, code, err = self.runtime_channel('lock', 'live', record, True, True, lambda r: answers[r['k']])
        self.assertEqual(code, 0, err)
        self.assertEqual([r['k'] for r in locked], list(range(11)))
        self.assertEqual([r['k'] for r in locked if r['want']], [0, 10])
        self.assertEqual(record.read_text(), '0 4000\n')
        for r in locked:
            self.assertEqual((r['screen'], r['money'], r['frame']), (max(r['k'] - 1, 0), -max(r['k'] - 1, 0), 0))  # set before the VBlank
            self.assertEqual([r[n] for n in ('gs', 'ms', 'btl_menu', 'paused', 'menu', 'year', 'day', 'hour', 'minute',
                                             'play_h', 'play_m', 'play_f')], [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22])
            self.assertEqual([r[n] for n in ('tx', 'ty', 'tz', 'px', 'py', 'pz', 'hp', 'mp', 'cond')],
                             [31, 32, 33, 41, 42, 43, 51, 52, 0xabc])
        observed, code, err = self.runtime_channel('obs', 'replay', record, True, False, None)
        self.assertEqual(code, 0, err)
        self.assertEqual([r['want'] for r in observed], [0] * 11)
        self.assertEqual([dict(r, want=0) for r in locked], observed)
        plain = subprocess.run([RUNTIME, 'replay', self.root / 'plain.digest', self.root / 'plain.clock', record, 'on'], capture_output=True)
        self.assertEqual(plain.returncode, 0, plain.stderr)
        for name in ('obs', 'plain'):
            self.assertEqual((self.root / 'lock.digest').read_bytes(), (self.root / (name + '.digest')).read_bytes())
            self.assertEqual((self.root / 'lock.clock').read_bytes(), (self.root / (name + '.clock')).read_bytes())

    @unittest.skipUnless(RUNTIME, 'native runtime probe not supplied')
    def test_channel_close_and_invalid_replies(self):
        records, code, err = self.runtime_channel('eof', 'live', self.root / 'eof.txt', True, True,
                                                  lambda r: (8, 3) if r['k'] == 0 else None)
        self.assertEqual(code, 0, err)
        self.assertEqual(records[-1]['k'], 3)
        self.assertIn(b'port: input channel closed at VBlank 3', err)
        self.assertTrue((self.root / 'eof.digest').read_text().strip())
        for reply in ['zz 1', '10000 1', '4000 0', '4000', '', '4000 1 2', '4000 -1', '4000 1000001']:
            records, code, err = self.runtime_channel('bad', 'live', self.root / 'bad.txt', True, True, lambda r, reply=reply: reply)
            self.assertEqual(code, 2, (reply, err))
            self.assertIn(b'scene: invalid input channel reply', err)

    @unittest.skipUnless(RUNTIME, 'native runtime probe not supplied')
    def test_channel_reader_closed_stops_cleanly(self):
        state_r, state_w = os.pipe()
        os.close(state_r)  # the reader is gone before the first record
        with tempfile.TemporaryFile() as err:
            result = subprocess.run([RUNTIME, 'live', '-', self.root / 'epipe.clock', self.root / 'epipe.txt', 'off',
                                     str(state_w), '-1'], pass_fds=[state_w], stdout=subprocess.PIPE, stderr=err)
            err.seek(0)
            text = err.read()
            self.assertEqual(result.returncode, 0, text)
            self.assertIn(b'port: input channel closed at VBlank', text)
            self.assertNotIn(b'reached VBlank 10 after', result.stdout)  # stopped before the limit
        os.close(state_w)

    @unittest.skipUnless(HOST, 'native host not supplied')
    def test_host_state_fd_header(self):
        r, w = os.pipe()
        result = subprocess.run([HOST, '--headless', '--frames', '1', '--state-fd', str(w)], pass_fds=[w], capture_output=True)
        os.close(w)
        with os.fdopen(r, 'rb') as state:
            header = state.readline()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(header.startswith(b'# dw1-state 1 '), header)

    @unittest.skipUnless(HOST, 'native host not supplied')
    def test_host_invalid_channel_flags(self):
        r, w = os.pipe()
        self.addCleanup(os.close, r)
        self.addCleanup(os.close, w)
        fd, other = str(r), str(w)
        self.inputs.write_text('0 0000\n')
        cases = [['--input-fd', fd], ['--state-fd', other, '--input-fd', fd, '--inputs', self.inputs],
                 ['--state-fd', other, '--input-fd', fd, '--checkpoints', self.inputs],
                 ['--state-fd', 'x'], ['--state-fd', '-1'], ['--state-fd', '1.5'], ['--state-fd', '99'],
                 ['--state-fd', other, '--input-fd', '98'], ['--state-fd', other, '--input-fd', other],
                 ['--state-fd', other, '--state-fd', other]]
        for case in cases:
            result = subprocess.run([HOST, '--headless'] + case, pass_fds=[r, w], capture_output=True)
            self.assertEqual(result.returncode, 2, (case, result.stderr))

    # Story 6.13: death dump, signature and SIGQUIT before SIGKILL.
    def dump_text(self, reason='segv', signal_number=11, frames=('0x08049000', '0x08049100')):
        return ('dw1-death 1\nreason %s\nsignal %d\nfault_address 0x00000000\nvblank 5\n'
                '# dw1-state 1 k overlay screen want\n5 2 7 0\ninput 1 0008\ninput 4 0000\n' % (reason, signal_number)
                + ''.join(f'frame {a}\n' for a in frames))

    def parsed(self, text, **kw):
        path = self.root / 'death.txt'
        path.write_text(text)
        return runner.parse_death(path)

    def test_death_parse_and_empty(self):
        death = self.parsed(self.dump_text())
        self.assertEqual((death['reason'], death['signal'], death['vblank']), ('segv', 11, 5))
        self.assertEqual(death['state'], dict(k=5, overlay=2, screen=7, want=0))
        self.assertEqual(death['inputs'], [[1, '0008'], [4, '0000']])
        self.assertEqual(death['frames'], ['0x08049000', '0x08049100'])
        self.assertIsNone(self.parsed(''))
        partial = self.parsed(self.dump_text().replace('input 4 0000\n', 'input 5\n') + 'frame 0x08049200\ninput x y\nsign')
        self.assertEqual(partial['inputs'], [[1, '0008']])
        self.assertEqual(partial['frames'][-1], '0x08049200')
        self.assertIsNone(self.parsed('dw1-death 1\nsignal 11\ninput 5\n'))
        self.assertIsNone(runner.parse_death(self.root / 'missing'))

    def test_signature_types_and_frame_filter(self):
        def death(names, reason='segv', signal_number=11):
            frames = [dict(address=hex(0x1000 + i), function=n, file=f, line=1) for i, (n, f) in enumerate(names)]
            return dict(reason=reason, signal=signal_number, frames=frames, symbolized=True)
        noise = [('port_death_dump', 'death.c'), ('crash', 'death.c'), (None, None), ('watchdog', 'crt.c')]
        real = [('fa', 'a.c'), ('fb', 'b.c'), ('fc', 'c.c'), ('fd', 'd.c')]
        sig = runner.signature
        self.assertEqual(sig(-11, '', death(noise + real), False), 'crash-sig11:fa|fb|fc')
        self.assertEqual(sig(1, 'ERROR: AddressSanitizer: heap-buffer-overflow on', death(real, 'sanitizer', 0), False),
                         'asan-heap-buffer-overflow:fa|fb|fc')
        self.assertEqual(sig(1, 'x.c:3: runtime error: y\nSUMMARY: UndefinedBehaviorSanitizer: signed-integer-overflow x.c:3',
                             None, False), 'ubsan-signed-integer-overflow')
        self.assertEqual(sig(1, 'x.c:3: runtime error: y', None, False), 'ubsan-undefined-behavior')
        self.assertEqual(sig(-6, 'PORT_ASSERT x.c:1: 0', death(real, 'abort', 6), False), 'assert:fa|fb|fc')
        self.assertEqual(sig(3, '', death(noise + real[:1], 'watchdog', 0), False), 'watchdog:fa')
        self.assertEqual(sig(3, '', None, False), 'watchdog')
        self.assertEqual(sig(131, '', death(real, 'quit', 0), True), 'hang:fa|fb|fc')
        self.assertEqual(sig(None, '', None, True), 'hang')
        self.assertEqual(sig(7, '', None, False), 'exit-7')
        self.assertEqual(sig(-9, '', None, False), 'crash-sig9')
        self.assertEqual(sig(-11, '', death(noise, 'segv', 11), False), 'crash-sig11')
        unresolved = dict(reason='quit', signal=0, symbolized=False,
                          frames=[dict(address=a, function=None) for a in ('0x1', '0x2', '0x3', '0x4')])
        self.assertEqual(sig(None, '', unresolved, True), 'hang:0x1|0x2|0x3')
        self.assertIsNone(sig(0, '', None, False))

    def test_hang_sigquit_dump_then_signature(self):
        body = ('def quit(*a):\n Path(args[args.index("--death-file")+1]).write_text(' + repr(self.dump_text('quit', 0)) + ')\n os._exit(131)\n'
                'signal.signal(signal.SIGQUIT, quit)\n'
                f'digest.write_text("60 0 {H} {H}\\n")\nwhile True: time.sleep(.05)\n')
        with mock.patch.object(runner.shutil, 'which', return_value=None):
            result = self.execute(body)
        self.assertEqual(result['status'], 'hang')
        self.assertEqual(result['death']['reason'], 'quit')
        self.assertFalse(result['death']['symbolized'])
        self.assertEqual(result['signature'], 'hang:0x08049000|0x08049100')
        self.assertIn('--death-file', Path(result['reproduction']).read_text())

    def test_hang_ignoring_sigquit_is_killed_after_grace(self):
        body = f'signal.signal(signal.SIGQUIT, signal.SIG_IGN)\ndigest.write_text("60 0 {H} {H}\\n")\nwhile True: time.sleep(.05)\n'
        start = time.monotonic()
        with mock.patch.object(runner, 'QUIT_GRACE', 0.4):
            result = self.execute(body)
        self.assertGreaterEqual(time.monotonic() - start, 2.4)  # hang_seconds + grace
        self.assertEqual((result['status'], result['exit_code'], result['signature']), ('hang', -9, 'hang'))
        self.assertNotIn('death', result)

    def test_signatures_group_seeds_and_summary_is_private(self):
        binary = self.fake('Path(args[args.index("--death-file")+1]).write_text(' + repr(self.dump_text()) + ')\n'
                           'os.kill(os.getpid(), signal.SIGSEGV)\n')
        frame = lambda n: dict(address='0x1', function=n, file='/secret/' + n + '.c', line=3)
        def fake_symbolize(path, death):
            death.update(symbolized=True, frames=[frame('port_death_dump'), frame('boom'), frame('caller')])
            return death
        out = self.root / 'groups'
        with mock.patch.object(runner, 'symbolize', fake_symbolize):
            code = runner.main(['--build', str(binary), '--inputs', str(self.inputs), '--seed', '9', '--seed', '3',
                                '--vblanks', '120', '--output', str(out)])
        self.assertEqual(code, 1)
        public = json.loads((out / 'summary.json').read_text())
        self.assertEqual(public['signatures'], [dict(signature='crash-sig11:boom|caller', count=2, seeds=[3, 9])])
        text = json.dumps(public)
        for leak in ('death', 'frames', 'inputs"', '/secret', str(self.root)):
            self.assertNotIn(leak, text)
        report = json.loads((out / 'report.json').read_text())
        run = report['trials'][0]['runs'][0]
        self.assertEqual(run['signature'], 'crash-sig11:boom|caller')
        self.assertEqual(run['death']['inputs'], [[1, '0008'], [4, '0000']])

    def test_healthy_run_has_no_death_or_signature(self):
        result = self.execute(f'digest.write_text("120 0 {H} {H}\\n")\n')
        self.assertNotIn('death', result)
        self.assertNotIn('signature', result)

    def runtime_death(self, mode, quit_after=None, with_file=True):
        env = dict(os.environ, DEATH_MODE=mode)
        if with_file:
            env['DEATH_FILE'] = str(self.root / 'runtime-death.txt')
        process = subprocess.Popen([RUNTIME, 'live', '-', self.root / 'd.clock', self.root / 'd.rec', 'on'], env=env,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, start_new_session=True)
        if quit_after:
            time.sleep(quit_after)
            os.kill(process.pid, signal.SIGQUIT)
        err = process.communicate(timeout=60)[1]
        death = runner.parse_death(self.root / 'runtime-death.txt') if with_file else None
        if death:
            runner.symbolize(RUNTIME, death)
        return process.returncode, err, death

    def check_dump(self, death, reason, sig=None, vblank=7):
        self.assertEqual(death['reason'], reason)
        if sig is not None:
            self.assertEqual(death['signal'], sig)
        self.assertEqual(death['vblank'], vblank)
        self.assertEqual(death['state']['k'], vblank)
        self.assertEqual((death['state']['gs'], death['state']['tx']), (11, 31))
        self.assertEqual(death['inputs'], [[0, '0008'], [2, '4000'], [5, '0000']])
        self.assertLessEqual(len(death['inputs']), 32)
        self.assertGreaterEqual(len(death['frames']), 1)

    def names(self, death):
        return [f['function'] for f in death['frames']]

    @unittest.skipUnless(RUNTIME, 'native runtime probe not supplied')
    def test_runtime_segv_assert_watchdog_quit_dumps(self):
        code, err, death = self.runtime_death('segv')
        if death['reason'] == 'segv':  # without ASan
            self.assertEqual(code, -signal.SIGSEGV)
            self.assertIn(b'dw1: signal 11 at address', err)
            self.check_dump(death, 'segv', 11)
        else:  # ASan reports it and keeps its own exit code
            self.assertIn(b'ERROR: AddressSanitizer', err)
            self.check_dump(death, 'sanitizer', 0)
        have_symbolizer = bool(shutil.which(runner.SYMBOLIZER))
        self.assertEqual(bool(death['symbolized']), have_symbolizer)
        if have_symbolizer:
            self.assertIn('death_segv_here', self.names(death))
            self.assertTrue(runner.signature(code, err.decode(), death, False).startswith(('crash-sig11:death_segv_here', 'asan-segv:death_segv_here')))
        code, err, death = self.runtime_death('assert')
        self.assertEqual(code, -signal.SIGABRT)
        self.assertIn(b'PORT_ASSERT', err)
        self.check_dump(death, 'abort', 6)
        if have_symbolizer:
            self.assertIn('death_assert_here', self.names(death))
            self.assertTrue(runner.signature(code, err.decode(), death, False).startswith('assert:death_assert_here'))
        code, err, death = self.runtime_death('watchdog')
        self.assertEqual(code, 3)
        self.check_dump(death, 'watchdog', 0, vblank=death['vblank'])
        self.assertGreater(death['vblank'], 7)
        if have_symbolizer:
            self.assertIn('death_watchdog_here', self.names(death))
        code, err, death = self.runtime_death('spin', quit_after=2)
        self.assertEqual(code, 128 + signal.SIGQUIT)
        self.check_dump(death, 'quit', 3)
        if have_symbolizer:
            self.assertTrue(runner.signature(None, '', death, True).startswith('hang:death_spin_here|'))  # callers vary with inlining
        else:
            self.skipTest('llvm-symbolizer-18 missing: dump checks ran, frame/signature checks did not')

    @unittest.skipUnless(RUNTIME, 'native runtime probe not supplied')
    def test_runtime_fpe_dump(self):
        code, err, death = self.runtime_death('fpe')
        if death['reason'] == 'fpe':  # without ASan
            self.assertEqual(code, -signal.SIGFPE)
            self.check_dump(death, 'fpe', 8)
        else:  # ASan handles SIGFPE itself
            self.check_dump(death, 'sanitizer', 0)

    def test_reproduce_exports_ubsan_options(self):
        result = self.execute(f'digest.write_text("120 0 {H} {H}\\n")\n')
        script = Path(result['reproduction']).read_text()
        self.assertIn('report_error_type=1:print_stacktrace=1', script)
        self.assertIn('UBSAN_OPTIONS', script)

    @unittest.skipUnless(RUNTIME, 'native runtime probe not supplied')
    def test_runtime_without_death_file_is_unchanged(self):
        code, err, death = self.runtime_death('segv', with_file=False)
        self.assertIsNone(death)
        self.assertFalse((self.root / 'runtime-death.txt').exists())
        self.assertIn(code, (-signal.SIGSEGV, 1))  # ASan exits with 1

    @unittest.skipUnless(HOST, 'native host not supplied')
    def test_host_invalid_death_file_flags(self):
        good = self.root / 'ok.txt'
        for case in [['--death-file', ''], ['--death-file', str(good), '--death-file', str(good)],
                     ['--death-file', str(self.root / 'missing/dir/x')], ['--death-file']]:
            result = subprocess.run([HOST, '--headless'] + case, capture_output=True)
            self.assertEqual(result.returncode, 2, (case, result.stderr))
        result = subprocess.run([HOST, '--headless', '--frames', '1', '--death-file', str(good)], capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(good.read_bytes(), b'')  # a healthy run leaves the file empty

    def test_prefix_crash_uses_game_detector(self):
        prefix = self.root / 'scene.toml'
        prefix.write_text('mark="entry"\ninputs_from="mark"\ncapture_vblank=10\ncheckpoints=["entry"]\ninputs=[{after="entry",vblank=1,buttons=[3]}]\n')
        binary = self.fake('print("PORT_ASSERT prefix.c:7", file=sys.stderr)\nsys.exit(1)\n')
        out = self.root / 'prefix-run'
        result = subprocess.run([sys.executable, '-I', '-B', HERE / 'run.py', '--build', binary,
                                 '--prefix', prefix, '--output', out], capture_output=True)
        self.assertEqual(result.returncode, 1, result.stderr)
        import json
        report = json.loads((out / 'report.json').read_text())
        self.assertEqual(report['trials'][0]['runs'][0]['status'], 'assert')

    def test_no_disc(self):
        env = dict(os.environ)
        env.pop('DW1_DISC_DIR', None)
        result = subprocess.run([sys.executable, '-I', '-B', HERE / 'run.py', '--smoke'], env=env, capture_output=True)
        self.assertEqual(result.returncode, 77)

    def test_replay_no_disc(self):
        env = dict(os.environ)
        env.pop('DW1_DISC_DIR', None)
        result = subprocess.run([sys.executable, '-I', '-B', HERE / 'check_replay.py', 'x', 'x', '1', 'x', self.root / 'r'],
                                env=env, capture_output=True)
        self.assertEqual(result.returncode, 77, result.stderr)


if __name__ == '__main__':
    unittest.main()
