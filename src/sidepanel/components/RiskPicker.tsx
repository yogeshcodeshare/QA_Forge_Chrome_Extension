import { RISK_LABEL, type Risk } from '../../core/risk';

/** G1: the tester confirms what a test does to a live site. Payment tests never run on production. */
export function RiskPicker({ value, suggested, why, by, onChange, disabled }: { value: Risk | 'none'; suggested?: Risk | null; why?: string; by?: 'rules' | 'ai' | 'tester'; onChange: (r: Risk | 'none') => void; disabled?: boolean }) {
  return (
    <div className="f" aria-label="Production safety">
      <span>On the live site (production)</span>
      <div className="seg" role="group" aria-label="Risk">
        {(['none', 'destructive', 'payment'] as const).map((r) => (
          <button key={r} type="button" aria-pressed={value === r} disabled={disabled} onClick={() => onChange(r)}>
            {r === 'none' ? '✓ Safe' : r === 'destructive' ? '✎ Changes data' : '💳 Pays / orders'}
          </button>
        ))}
      </div>
      <div className="muted">
        {RISK_LABEL[value]}
        {value === 'payment' && ': left out of every production run, nightly and after-deployment run.'}
        {value === 'destructive' && ': left out on production unless you tick "also run tests that change real data".'}
        {by && by !== 'tester' && value !== 'none' && ` Suggested by ${by === 'ai' ? 'the AI' : 'QA Forge'}${why ? ` (${why})` : ''}: please confirm.`}
        {by === 'tester' && suggested && value === 'none' && ` QA Forge thought it ${suggested === 'payment' ? 'pays or orders' : 'changes data'}${why ? ` (${why})` : ''}; you marked it safe.`}
      </div>
    </div>
  );
}
