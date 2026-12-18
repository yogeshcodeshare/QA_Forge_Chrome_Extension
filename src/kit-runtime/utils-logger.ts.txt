/**
 * Tiny scoped logger with no dependency. Output appears in the list reporter and CI logs, and (GAP-10) every
 * line written during a test is attached to that test in the report as "log" (see src/fixtures/test-base.ts).
 */
const lines: string[] = [];

/** Lines logged since the last call (the fixture takes them after each test). */
export function takeLogLines(): string[] {
  return lines.splice(0, lines.length);
}

export class Logger {
  constructor(private readonly scope: string) {}

  private write(level: 'INFO' | 'WARN' | 'ERROR', message: string): void {
    const line = `${new Date().toISOString()} [${level}] [${this.scope}] ${message}`;
    lines.push(line);
    if (lines.length > 2_000) lines.shift();
    if (level === 'ERROR') console.error(line);
    else if (level === 'WARN') console.warn(line);
    else if (process.env.QA_LOG !== 'off') console.log(line);
  }

  info(message: string): void {
    this.write('INFO', message);
  }
  warn(message: string): void {
    this.write('WARN', message);
  }
  error(message: string): void {
    this.write('ERROR', message);
  }
}
