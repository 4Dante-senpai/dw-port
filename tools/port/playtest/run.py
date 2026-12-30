#!/usr/bin/env python3
"""Run deterministic playtests, detect failures, and keep private reproductions."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import importlib.util
import itertools
import json
import math
import os
from pathlib import Path
import re
import shlex
import shutil
import signal
import subprocess
import sys
import threading
import time

_spec = importlib.util.spec_from_file_location('playtest_bot', Path(__file__).with_name('bot.py'))
bot = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bot)
ROOT = Path(__file__).resolve().parents[3]
RATE = 60.0087172527
SYMBOLIZER = 'llvm-symbolizer-18'
SYMBOLIZER_TIMEOUT = 120
COVERAGE_COUNTS = ('battles_started', 'battles_finished', 'stuck_switches')
QUIT_GRACE = 5  # seconds between SIGQUIT (death dump) and SIGKILL on a hang
DIGEST_LINE = re.compile(r'^(\d+) (\d+) (off|[0-9a-f]{64}) ([0-9a-f]{64})$')


def digest_rows(path):
    rows = []
    if Path(path).exists():
        for line in Path(path).read_text().splitlines():
            match = DIGEST_LINE.fullmatch(line)
            if match:
                rows.append((int(match[1]), int(match[2]), match[3], match[4]))
    return rows


def classify(code, stderr, hung=False):
    for kind, pattern in [('sanitizer', r'.*(?:ERROR: AddressSanitizer|runtime error:).*'),
                          ('assert', r'.*PORT_ASSERT.*')]:
        match = re.search(pattern, stderr)
        if match:
            return kind, match[0]
    if hung:
        return 'hang', 'digest stopped advancing'
    if code == 2:
        return 'usage', 'host rejected its arguments or inputs'
    if code:
        return 'crash', f'signal {-code}' if code < 0 else f'exit {code}'
    return None, None


def parse_death(path):
    """The dump written by dw1 --death-file (docs/port/playtest.md), or None when absent or empty."""
    channel = _channel()
    try:
        lines = Path(path).read_text().splitlines()
    except OSError:
        return None
    if not lines or lines[0] != 'dw1-death 1':
        return None
    death = dict(inputs=[], frames=[], state={})
    names = None
    for line in lines[1:]:
        key, _, rest = line.partition(' ')
        try:  # a truncated dump keeps what parsed
            if key == '#':
                names = channel.parse_header(line)
            elif key in ('reason', 'signal', 'fault_address', 'vblank'):
                death[key] = int(rest, 0) if key != 'reason' else rest
            elif key == 'input':
                k, mask = rest.split()
                death['inputs'].append([int(k), mask])
            elif key == 'pc':
                death['pc'] = rest
            elif key == 'frame':
                death['frames'].append(rest)
            elif names and not death['state']:
                death['state'] = channel.parse_record(names, line)
        except ValueError:
            continue
    if death.get('reason') is None:
        return None
    return death


def _channel():
    spec = importlib.util.spec_from_file_location('playtest_channel', Path(__file__).with_name('channel.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def symbolize(binary, death):
    """Adds {address, function, file, line} frames. The binary is not PIE: addresses are the ELF's."""
    addresses = death['frames']
    death['symbolized'] = False
    death['frames'] = [dict(address=a, function=None, file=None, line=None) for a in addresses]
    tool = shutil.which(SYMBOLIZER)
    if not tool:
        return death
    # Return addresses point after the call: look up the call itself.
    # The pc a signal interrupted is exact: subtracting 1 could land in the previous function.
    query = [hex(int(a, 16) - (a != death.get('pc'))) for a in addresses]
    try:
        out = subprocess.run([tool, f'--obj={binary}', '--no-inlines', *query], capture_output=True, text=True,
                             timeout=SYMBOLIZER_TIMEOUT)
    except subprocess.TimeoutExpired:
        return death
    blocks = out.stdout.split('\n\n')
    if out.returncode or len(blocks) < len(addresses):
        return death
    for frame, block in zip(death['frames'], blocks):
        function, _, location = block.strip().partition('\n')
        if function == '??' or location.startswith('??'):  # outside the binary (libc, sanitizers)
            continue
        match = re.fullmatch(r'(.*):(\d+):\d+', location.strip())
        frame.update(function=function, file=match[1] if match else None, line=int(match[2]) if match else None)
    death['symbolized'] = True
    return death


def is_noise(frame):
    """Frames of the dump itself and its handlers; libc and sanitizers do not resolve at all."""
    function, file = frame['function'], frame['file'] or ''
    return (function is None or function.startswith('port_death_') or Path(file).name == 'death.c'
            or function == 'watchdog')


def signature(code, stderr, death, hung):
    """<type>:<f1>|<f2>|<f3> (docs/port/playtest.md); None for a run that did not fail."""
    reason = death['reason'] if death else None
    asan = re.search(r'ERROR: AddressSanitizer: (\S+)', stderr)
    ubsan = re.search(r'SUMMARY: UndefinedBehaviorSanitizer: (\S+)', stderr)
    if asan:
        kind = 'asan-' + asan[1].lower()
    elif ubsan or 'runtime error:' in stderr:
        kind = 'ubsan-' + (ubsan[1].lower() if ubsan else 'undefined-behavior')
    elif 'PORT_ASSERT' in stderr or reason == 'abort':
        kind = 'assert'
    elif reason == 'watchdog' or code == 3:
        kind = 'watchdog'
    elif hung:
        kind = 'hang'
    elif death and death.get('signal'):
        kind = f'crash-sig{death["signal"]}'
    elif code is not None and code < 0:
        kind = f'crash-sig{-code}'
    elif code:
        kind = f'exit-{code}'
    else:
        return None
    if not death:
        return kind
    if death['symbolized']:
        names = [f['function'] for f in death['frames'] if not is_noise(f)]
    else:
        names = [f['address'] for f in death['frames']]
    return kind + (':' + '|'.join(names[:3]) if names[:3] else '')


def execute(binary, pack, inputs, work, vblanks, card=None, hang_seconds=60, frozen_vblanks=600, seed=None,
            rand_seed=None, digest_sparse=False, card2=None, policy=None):
    """Replay `inputs`; with a bot.Policy, play in lockstep instead and record to work/inputs.txt."""
    work = Path(work).resolve()
    work.mkdir(parents=True, exist_ok=True)
    replay = work / 'inputs.txt'
    if policy:
        replay.unlink(missing_ok=True)
    else:
        inputs = Path(inputs).resolve()
        bot.read_inputs(inputs, options=True)  # fail before starting the game
        shutil.copyfile(inputs, replay)
    cmd = [str(Path(binary).resolve()), '--headless', '--pack', str(Path(pack).resolve()), '--inputs', str(replay),
           '--inputs-from', 'frame0', '--vblanks', str(vblanks), '--digest', str(work / 'digest.txt'),
           '--digest-every', '60']
    if rand_seed is not None:
        cmd += ['--seed', str(rand_seed)]
    if digest_sparse:
        cmd += ['--digest-sparse']
    if card:
        shutil.copyfile(card, work / 'input.mcd')
        shutil.copyfile(work / 'input.mcd', work / 'working.mcd')
        cmd += ['--card1', str(work / 'working.mcd')]
    if card2:
        shutil.copyfile(card2, work / 'input2.mcd')
        shutil.copyfile(work / 'input2.mcd', work / 'working2.mcd')
        cmd += ['--card2', str(work / 'working2.mcd')]
    return observe(cmd, work, vblanks, hang_seconds, frozen_vblanks, seed, replay, policy)


class Lockstep(threading.Thread):
    """Answers the state channel with a bot.Policy while observe() watches the process."""

    def __init__(self, policy):
        super().__init__(daemon=True)
        self.policy, self.error, self.progress = policy, None, time.monotonic()
        state_r, state_w = os.pipe()
        reply_r, reply_w = os.pipe()
        self.ours, self.theirs = (state_r, reply_w), (state_w, reply_r)
        self.args = ['--state-fd', str(state_w), '--input-fd', str(reply_r)]
        self.answer = None

    def launched(self):
        for fd in self.theirs:
            os.close(fd)
        self.progress = time.monotonic()
        self.start()

    def record(self, record):
        self.progress = time.monotonic()
        self.answer = self.policy.step(record)

    def run(self):
        channel = _channel()
        try:
            channel.drive(*self.ours, lambda record: self.answer, self.record)
        except Exception as error:  # surfaced by observe()
            self.error = error


def observe(cmd, work, vblanks, hang_seconds, frozen_vblanks, seed, replay, policy=None):
    """Monitor scene-prefix resolution, ordinary frame0 replay and the lockstep bot.

    With a policy, cmd still names --inputs REPLAY: that is what reproduce.sh runs, while the game
    launched here records REPLAY through the channel.
    """
    card = '--card1' in cmd
    cmd = [*cmd, '--death-file', str(work / 'death.txt')]
    (work / 'death.txt').unlink(missing_ok=True)
    ubsan = ':'.join(filter(None, [os.environ.get('UBSAN_OPTIONS', ''), 'report_error_type=1', 'print_stacktrace=1']))
    # Reproductions always restore the pristine card, even after repeated runs.
    script = '#!/bin/sh\nset -eu\ncd ' + shlex.quote(str(work)) + '\n'
    if card:
        script += 'cp ' + shlex.quote(str(work / 'input.mcd')) + ' ' + shlex.quote(str(work / 'working.mcd')) + '\n'
    if '--card2' in cmd:
        script += 'cp ' + shlex.quote(str(work / 'input2.mcd')) + ' ' + shlex.quote(str(work / 'working2.mcd')) + '\n'
    script += 'export ASAN_OPTIONS=' + shlex.quote(os.environ.get('ASAN_OPTIONS', '') + ':detect_stack_use_after_return=0') + '\n'
    script += 'export UBSAN_OPTIONS=' + shlex.quote(ubsan) + '\n'
    script += 'export DW1_TRACE=' + shlex.quote(str(work / 'host.trace')) + '\n'
    script += 'export DW1_TIMING_TRACE=' + shlex.quote(str(work / 'timing.jsonl')) + '\n'
    script += 'exec ' + shlex.join(cmd) + '\n'
    lockstep = None
    if policy:
        lockstep = Lockstep(policy)
        at = cmd.index('--inputs')  # '--inputs FILE --inputs-from frame0'
        cmd = [*cmd[:at], '--record-inputs', str(replay), *cmd[at + 4:], *lockstep.args]
    (work / 'reproduce.sh').write_text(script)
    (work / 'reproduce.sh').chmod(0o700)
    start = last_progress = time.monotonic()
    last_k = -1
    hung = False
    digest = work / 'digest.txt'
    digest.unlink(missing_ok=True)
    with (work / 'stdout.txt').open('wb') as stdout, (work / 'stderr.txt').open('wb') as stderr:
        env = dict(os.environ, DW1_TRACE=str(work / 'host.trace'), DW1_TIMING_TRACE=str(work / 'timing.jsonl'))
        env['ASAN_OPTIONS'] = env.get('ASAN_OPTIONS', '') + ':detect_stack_use_after_return=0'
        env['UBSAN_OPTIONS'] = ubsan
        process = subprocess.Popen(cmd, stdout=stdout, stderr=stderr, start_new_session=True, env=env, cwd=work,
                                   pass_fds=lockstep.theirs if lockstep else ())
        if lockstep:
            lockstep.launched()
        # Read each digest line once, including for multi-hour soaks.
        offset, partial, rows = 0, '', []
        while True:
            if digest.exists():
                with digest.open() as stream:
                    stream.seek(offset)
                    chunk = stream.read()
                    offset = stream.tell()
                lines = (partial + chunk).split('\n')
                partial = lines.pop()
                for line in lines:
                    match = DIGEST_LINE.fullmatch(line)
                    if match:
                        row = (int(match[1]), int(match[2]), match[3], match[4])
                        rows.append(row)
                        if row[0] > last_k and not lockstep:
                            last_k, last_progress = row[0], time.monotonic()
            code = process.poll()
            if code is not None:
                # The process may have flushed its last line between the read and poll.
                rows = digest_rows(digest)
                break
            if time.monotonic() - (lockstep.progress if lockstep else last_progress) > hang_seconds:
                hung = True
                # SIGQUIT first: the game thread writes its death dump; SIGKILL if it cannot.
                os.kill(process.pid, signal.SIGQUIT)
                try:
                    code = process.wait(QUIT_GRACE)
                except subprocess.TimeoutExpired:
                    code = None
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                code = process.wait() if code is None else code
                rows = digest_rows(digest)
                break
            time.sleep(min(0.05, hang_seconds / 10))
    if lockstep:
        lockstep.join()
        replay.touch()  # a game that died before recording anything
    with (work / 'stderr.txt').open('rb') as stream:
        stream.seek(max(0, stream.seek(0, 2) - 8192))
        tail = stream.read().decode(errors='replace')
    # Search the full stream for the first diagnostic, keeping reports bounded.
    first = ''
    overlays = set()
    with (work / 'stderr.txt').open(errors='replace') as stream:
        for line in stream:
            visit = re.search(r'playtest: overlay (\d+) at VBlank', line)
            if visit:
                overlays.add(int(visit[1]))
            if not first and re.search(r'ERROR: AddressSanitizer|runtime error:|PORT_ASSERT', line):
                first = line.strip()
    kind, detail = classify(code, first or tail, hung)
    death = parse_death(work / 'death.txt')
    if death:
        symbolize(cmd[0], death)
    with (work / 'stderr.txt').open(errors='replace') as stream:
        text = stream.read()
    final = rows[-1] if rows else None
    if not kind and (not final or (vblanks is not None and final[0] != vblanks)):
        kind, detail = 'crash', 'successful exit without the requested final digest'
    warnings = []
    unchanged = 0
    previous = None
    for k, _, display, _ in rows:
        if display == 'off':
            if 'display disabled' not in warnings:
                warnings.append('display disabled')
        if previous and display == previous[2]:
            unchanged += k - previous[0]
            if unchanged > frozen_vblanks and 'frozen display' not in warnings:
                warnings.append('frozen display')
        else:
            unchanged = 0
        previous = (k, 0, display)
    elapsed = time.monotonic() - start
    # A failure of the bot or of the channel parser is this run's failure, unless the game failed by itself.
    bot_error = lockstep.error if lockstep and code == 0 and not hung else None
    if bot_error:
        kind, detail = 'bot', f'{type(bot_error).__name__}: {bot_error}'
    result = dict(seed=seed, status=kind or 'ok', detail=detail, exit_code=code,
                  vblanks=final[0] if final else 0, digest=final[3] if final else None,
                  overlays=sorted(overlays | {r[1] for r in rows if r[1]}), warnings=warnings,
                  virtual_hours=(final[0] if final else 0) / RATE / 3600,
                  wall_seconds=elapsed, vblanks_per_second=(final[0] if final else 0) / elapsed,
                  reproduction=str(work / 'reproduce.sh'),
                  inputs_sha256=hashlib.sha256(replay.read_bytes()).hexdigest())
    if policy:
        result.update(policy.coverage())
    if kind:
        result['stderr_tail'] = tail
        if death:
            result['death'] = death
        if kind != 'usage':
            result['signature'] = (f'bot-{type(bot_error).__name__}' if bot_error
                                   else signature(code, text, death, hung))
        print(f'{kind}: {detail}; VBlank {result["vblanks"]}; reproduce: {work / "reproduce.sh"}', flush=True)
    return result


def compare(results):
    return len({(r['vblanks'], r['digest']) for r in results if r['status'] == 'ok'}) <= 1


def first_difference(results):
    """Locate the first sampled interval that differs, keeping traces private."""
    successful = [r for r in results if r['status'] == 'ok']
    if len(successful) < 2:
        return None
    traces = [dict((row[0], row[3]) for row in
                   digest_rows(Path(r['reproduction']).parent / 'digest.txt'))
              for r in successful]
    previous = None
    for vblank in sorted(set().union(*traces)):
        if len({trace.get(vblank) for trace in traces}) != 1:
            return dict(after_vblank=previous, through_vblank=vblank,
                        builds=[r['build'] for r in successful])
        previous = vblank
    return None


def coverage(runs):
    """Aggregate of the runs the bot played (the replays would count the same game again)."""
    played = [r for r in runs if 'mode_vblanks' in r]
    modes = {}
    for r in played:
        for mode, vblanks in r['mode_vblanks'].items():
            modes[mode] = modes.get(mode, 0) + vblanks
    return dict(screens=sorted({x for r in played for x in r['screens']}),
                mode_vblanks=dict(sorted(modes.items())),
                **{key: sum(r[key] for r in played) for key in COVERAGE_COUNTS})


def smoke_builds(builds):
    """Compare the standard Debug/optimized pair when both binaries exist."""
    pair = [ROOT / 'build/port' / name / 'dw1'
            for name in ('native-headless', 'native-headless-release')]
    resolved = [Path(b).resolve() if '/' in b else ROOT / 'build/port' / b / 'dw1'
                for b in builds]
    standard = [*pair, ROOT / 'build/port/native-asan/dw1']
    if all(binary.is_file() for binary in pair) and any(binary in standard for binary in resolved):
        for binary in pair:
            if binary not in resolved:
                builds = [*builds, str(binary)]
    return builds


def rand_seed_arg(text):
    try:
        value = int(text, 16 if text[:2].lower() == '0x' else 10) if text.strip() == text and text[:1].isdigit() else -1
    except ValueError:
        value = -1
    if not 0 <= value <= 0xFFFFFFFF:
        raise argparse.ArgumentTypeError('expected 0..0xFFFFFFFF, decimal or 0x hex')
    return value


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--build', action='append', default=[])
    p.add_argument('--pack', type=Path)
    p.add_argument('--inputs', type=Path)
    p.add_argument('--session', type=Path, action='append', default=[])
    p.add_argument('--prefix', type=Path, action='append', default=[])
    p.add_argument('--card', type=Path, action='append', default=[])
    p.add_argument('--card2', type=Path, help='slot 2 card for every case (copied, never written)')
    p.add_argument('--seed', type=int, action='append', default=[])
    p.add_argument('--rand-seed', type=rand_seed_arg, default=None, help='initial BIOS rand() state (dw1 --seed)')
    p.add_argument('--digest-sparse', action='store_true', help='hash the screen only every 60 VBlanks (all builds)')
    p.add_argument('--bot-mode', choices=bot.MODES, help='keep the bot in one mode (default: seed %% 6, then weighted)')
    p.add_argument('--vblanks', type=int, default=15000)
    p.add_argument('--jobs', type=int, default=1)
    p.add_argument('--hang-seconds', type=float, default=60)
    p.add_argument('--frozen-vblanks', type=int, default=600)
    p.add_argument('--output', type=Path, default=ROOT / 'build/port/playtest/latest')
    p.add_argument('--smoke', action='store_true')
    p.add_argument('--soak', action='store_true')
    a = p.parse_args(argv)
    out = a.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    for name in ('report.json', 'summary.json'):
        (out / name).unlink(missing_ok=True)
    if a.smoke and not os.environ.get('DW1_DISC_DIR'):
        print('playtest_smoke: DW1_DISC_DIR not set; skipped')
        return 77
    if a.vblanks <= 0 or a.jobs <= 0 or not math.isfinite(a.hang_seconds) or a.hang_seconds <= 0 or a.frozen_vblanks < 0:
        p.error('limits must be positive')
    builds = a.build or ['native-headless']
    if a.smoke:
        builds = smoke_builds(builds)
    binaries = [Path(b).resolve() if '/' in b else ROOT / 'build/port' / b / 'dw1' for b in builds]
    pack = (a.pack or binaries[0].parent / 'us.pack').resolve()
    sources = ([(a.inputs, True)] if a.inputs else []) + [(path, False) for path in a.session + a.prefix]
    if not sources:
        sources = [(ROOT / 'tools/port/scenes/newgame.toml' if a.smoke else None, False)]
    # round-robin soak: by default one seed per source, so no start point is left out
    seeds = a.seed or (list(range(1, max(4, len(sources)) + 1)) if a.soak else [1])
    if a.soak and len(seeds) < len(sources):
        print(f'playtest: {len(seeds)} seeds for {len(sources)} sources; the last {len(sources) - len(seeds)} will not run',
              file=sys.stderr)
    if a.rand_seed is not None and any(path.suffix != '.toml' for path in a.prefix):
        p.error('--rand-seed cannot be combined with a recorded prefix (recorded with the default rand() state)')
    cards = a.card or [None]
    if a.soak:
        # one task per seed and card; the sources are dealt round-robin instead of multiplied
        tasks = [(seed, sources[i % len(sources)], card) for i, seed in enumerate(seeds) for card in cards]
    else:
        tasks = list(itertools.product(seeds, sources, cards))

    def trial(index_task):
        index, (seed, (prefix, verbatim), card) = index_task
        work = out / f'trial-{index:04d}'
        work.mkdir(parents=True, exist_ok=True)
        pristine = None
        if card:
            pristine = work / 'prefix-input.mcd'
            shutil.copyfile(card, pristine)
        class PrefixFailure(Exception):
            def __init__(self, result):
                self.result = result

        def launch_prefix(cmd, directory, record):
            if a.rand_seed is not None:
                cmd = [*cmd, '--seed', str(a.rand_seed)]
            result = observe(cmd, directory, None, a.hang_seconds, a.frozen_vblanks, seed, record)
            if result['status'] != 'ok':
                result['build'] = builds[0]
                raise PrefixFailure(result)
        try:
            # An exact replay goes as it is: a player's recording may carry game options, which the bot does not know.
            exact = verbatim and Path(prefix).suffix != '.toml'
            events, end = bot.resolve_prefix(prefix, binaries[0], pack, work / 'prefix', pristine,
                                             launch=launch_prefix) if prefix and not exact else ([], 0)
        except PrefixFailure as error:
            return dict(seed=seed, runs=[error.result], digests_match=True)
        limit = max(a.vblanks, end + 600) if a.smoke else end + a.vblanks if a.soak and not verbatim else a.vblanks
        # --inputs replays the exact session. Otherwise the first build plays with the bot and records;
        # the others replay that recording.
        generated = work / 'generated.txt'
        if exact:
            shutil.copyfile(prefix, generated)
        elif verbatim:
            bot.write_inputs(generated, events)
        results = []
        for n, binary in enumerate(binaries):
            policy = None if verbatim or n else bot.Policy(seed, limit, events, end, a.bot_mode)
            result = execute(binary, pack, generated, work / f'build-{n}', limit, pristine,
                             a.hang_seconds, a.frozen_vblanks, seed, a.rand_seed, a.digest_sparse, a.card2,
                             policy=policy)
            if policy:
                shutil.copyfile(work / f'build-{n}' / 'inputs.txt', generated)
            result['build'] = builds[n]
            results.append(result)
        matches = compare(results)
        difference = first_difference(results) if not matches else None
        if not matches:
            print(f'digest mismatch in interval {difference}; final VBlank {limit}; reproduce: ' +
                  ' ; '.join(r['reproduction'] for r in results), flush=True)
        return dict(seed=seed, runs=results, digests_match=matches, first_difference=difference)

    try:
        with ThreadPoolExecutor(max_workers=a.jobs) as pool:
            trials = list(pool.map(trial, enumerate(tasks)))
    except (ValueError, OSError, subprocess.TimeoutExpired) as error:
        (out / 'report.json').write_text(json.dumps({'status': 'usage', 'detail': str(error)}, indent=2) + '\n')
        print(f'playtest: {error}', file=sys.stderr)
        return 2
    runs = [run for trial in trials for run in trial['runs']]
    failures = sum(r['status'] != 'ok' for r in runs) + sum(not t['digests_match'] for t in trials)
    report = dict(status='failed' if failures else 'ok', failures=failures,
                  rand_seed=a.rand_seed, digest_sparse=a.digest_sparse,
                  virtual_hours=sum(r['virtual_hours'] for r in runs),
                  overlays=sorted({o for r in runs for o in r['overlays']}), **coverage(runs), trials=trials)
    (out / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
    public = {k: report[k] for k in ('status', 'failures', 'virtual_hours', 'overlays', 'rand_seed', 'digest_sparse',
                                     'screens', 'mode_vblanks', *COVERAGE_COUNTS)}
    groups = {}
    for r in runs:
        if r.get('signature'):
            groups.setdefault(r['signature'], []).append(r['seed'])
    public['signatures'] = [dict(signature=name, count=len(seeds), seeds=sorted({x for x in seeds if x is not None}))
                            for name, seeds in sorted(groups.items())]
    public['runs'] = [{k: r[k] for k in ('seed', 'digest', 'vblanks', 'virtual_hours', 'overlays', 'inputs_sha256')} |
                      {k: r[k] for k in ('screens', 'mode_vblanks', *COVERAGE_COUNTS) if k in r} for r in runs]
    (out / 'summary.json').write_text(json.dumps(public, indent=2) + '\n')
    print(f'playtest: {len(runs)} runs, {failures} failures, {report["virtual_hours"]:.6f} virtual hours; {out / "report.json"}')
    return 2 if any(r['status'] == 'usage' for r in runs) else int(bool(failures))


if __name__ == '__main__':
    sys.exit(main())
