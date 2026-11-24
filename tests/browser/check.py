"""Minimal check counter shared by the browser suites."""
import sys
import time


class Check:
    def __init__(self, label):
        self.label, self.passed, self.failed, self.failures = label, 0, 0, []
        self.t0 = time.time()

    def ok(self, cond, msg):
        if cond:
            self.passed += 1
        else:
            self.failed += 1
            self.failures.append(msg)
            print('  FAIL ' + msg, flush=True)
        return bool(cond)

    def eq(self, got, want, msg):
        return self.ok(got == want, f'{msg}: got {got!r}, want {want!r}')

    def section(self, name):
        print('\n== ' + name, flush=True)

    def summary(self):
        print(f'\n{self.label}: {self.passed} passed, {self.failed} failed in {time.time() - self.t0:.0f}s', flush=True)
        return 1 if self.failed else 0
