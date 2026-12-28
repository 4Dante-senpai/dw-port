"""Client of the live state channel of dw1 (docs/port/playtest.md, "Canal de estado").

run() launches the binary with a state pipe and, for lockstep, an input pipe; parses the header and
one record per VBlank by field name; calls respond(record) whenever record['want'] is 1 and answers
with its (mask, hold) or a raw line (str). respond returning None closes the input pipe (the binary stops cleanly).
"""
import os
import subprocess
import tempfile

VERSION = '1'


def parse_header(line):
    words = line.split()
    if words[:2] != ['#', 'dw1-state'] or len(words) < 4 or words[2] != VERSION:
        raise ValueError(f'unsupported state channel header: {line!r}')
    return words[3:]


def parse_record(names, line):
    values = line.split()
    if len(values) != len(names):
        raise ValueError(f'record has {len(values)} fields, expected {len(names)}: {line!r}')
    return {name: int(value, 16) if name == 'cond' else int(value) for name, value in zip(names, values)}


def _fd_args(state, reply):
    return ['--state-fd', str(state)] + (['--input-fd', str(reply)] if reply is not None else [])


def drive(state_fd, reply_fd, respond, on_record=None):
    """Read records until EOF, answering those with want=1. Owns and closes both descriptors.

    on_record sees every record, respond only the ones that want an answer.
    """
    try:
        with os.fdopen(state_fd) as state:
            first = state.readline()
            if not first.endswith('\n'):  # the binary exited before or in the middle of the header
                return
            names = parse_header(first)
            for line in state:
                if not line.endswith('\n'):  # the binary died mid-record
                    break
                record = parse_record(names, line)
                if on_record:
                    on_record(record)
                if respond and record['want'] and reply_fd is not None:
                    answer = respond(record)
                    if answer is not None:
                        text = answer if isinstance(answer, str) else f'{answer[0]:x} {answer[1]}'
                        try:
                            os.write(reply_fd, (text + '\n').encode())
                            continue
                        except BrokenPipeError:  # the binary is gone: keep draining records
                            pass
                    os.close(reply_fd)
                    reply_fd = None
    finally:
        if reply_fd is not None:
            os.close(reply_fd)


def run(argv, respond=None, fd_args=_fd_args, timeout=None, **popen):
    """Returns (records, returncode, stdout, stderr). Without respond it only observes."""
    state_r, state_w = os.pipe()
    reply_r, reply_w = (os.pipe() if respond else (None, None))
    cmd = list(argv) + list(fd_args(state_w, reply_r))
    pass_fds = [state_w] + ([reply_r] if respond else [])
    records = []
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        process = subprocess.Popen(cmd, pass_fds=pass_fds, stdout=out, stderr=err, **popen)
        os.close(state_w)
        if respond:
            os.close(reply_r)
        try:
            drive(state_r, reply_w, respond, records.append)
            returncode = process.wait(timeout)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
        out.seek(0)
        err.seek(0)
        return records, returncode, out.read(), err.read()
