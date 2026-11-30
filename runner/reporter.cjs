/**
 * Playwright reporter used by the QA Forge Runner: prints one line per event to stdout,
 * prefixed "QAFORGE ", which the runner forwards to the side panel as live progress.
 * Only `test.step` steps are reported (those are the visualStep steps users see).
 */
class QaForgeReporter {
  out(obj) {
    process.stdout.write(`QAFORGE ${JSON.stringify(obj)}\n`);
  }
  onBegin(_config, suite) {
    this.out({ ev: 'begin', total: suite.allTests().length });
  }
  onTestBegin(test, result) {
    this.out({ ev: 'testBegin', title: test.title, retry: result.retry });
  }
  onStepBegin(test, _result, step) {
    if (step.category === 'test.step') this.out({ ev: 'step', title: test.title, step: step.title });
  }
  onTestEnd(test, result) {
    const msg = result.error?.message ? String(result.error.message).replace(/\u001b\[[0-9;]*m/g, '').split('\n').slice(0, 6).join('\n') : undefined;
    this.out({ ev: 'testEnd', title: test.title, status: result.status, outcome: test.outcome(), retry: result.retry, durationMs: result.duration, error: msg });
  }
  onEnd(result) {
    this.out({ ev: 'end', status: result.status });
  }
  printsToStdio() {
    return true;
  }
}
module.exports = QaForgeReporter;
