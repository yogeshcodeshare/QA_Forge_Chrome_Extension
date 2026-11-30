import { describeStep, needsReview, type Step } from '../../core/steps';
import { useShot } from '../hooks';

export function Thumb({ id, big }: { id?: string; big?: boolean }) {
  const url = useShot(id);
  if (!url) return big ? null : <div className="thumb empty" aria-hidden />;
  return <img className={big ? 'shot' : 'thumb'} src={url} alt="" loading="lazy" />;
}

export function StepRow({ s, onDelete }: { s: Step; onDelete?: () => void }) {
  const warn = needsReview(s);
  return (
    <div className={`li ${warn ? 'warnrow' : ''}`} data-testid="step">
      <div className={`num ${s.type === 'assert' ? 'ok' : s.type === 'manual' ? 'warn' : ''}`}>{s.idx}</div>
      <Thumb id={s.screenshotId} />
      <div className="t">
        <b title={describeStep(s)}>{describeStep(s)}</b>
        {s.note && <small>🎙 {s.note}</small>}
        {warn && <small className="warntext">⚠ No unique, stable locator: review before saving</small>}
      </div>
      {onDelete && (
        <button className="btn sm" onClick={onDelete} aria-label={`Delete step ${s.idx}`} title="Delete step">✕</button>
      )}
    </div>
  );
}
