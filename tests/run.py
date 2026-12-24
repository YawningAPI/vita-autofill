"""Run browser tests in parallel: python3 tests/run.py [name ...]"""
import glob
import os
import signal
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
MAX_PARALLEL = 4
CAP_SECONDS = 60


def main():
    wanted = sys.argv[1:]
    files = sorted(glob.glob(os.path.join(HERE, 'test_*.py')))
    if wanted:
        files = [f for f in files if os.path.basename(f)[5:-3] in wanted]
    if not files:
        sys.exit('No matching tests.')
    queue, running, bad = list(files), [], []
    while queue or running:
        while queue and len(running) < MAX_PARALLEL:
            path = queue.pop(0)
            out = tempfile.TemporaryFile('w+')
            proc = subprocess.Popen([sys.executable, '-u', path], stdout=out,
                                    stderr=subprocess.STDOUT, start_new_session=True)
            running.append((path, proc, out, time.time()))
        for item in list(running):
            path, proc, out, began = item
            timed_out = proc.poll() is None and time.time() - began > CAP_SECONDS
            if timed_out:
                os.killpg(proc.pid, signal.SIGKILL)  # only this child and its own browser
                proc.wait()
            if proc.poll() is None:
                continue
            running.remove(item)
            out.seek(0)
            print(f'== {os.path.basename(path)} ({time.time() - began:.0f}s)\n{out.read().rstrip()}')
            if timed_out:
                print(f'TIMEOUT after {CAP_SECONDS}s')
            if timed_out or proc.returncode:
                bad.append(os.path.basename(path))
        time.sleep(0.1)
    print('\nFAILED: ' + ', '.join(bad) if bad else '\nALL PASSED')
    sys.exit(1 if bad else 0)


main()
