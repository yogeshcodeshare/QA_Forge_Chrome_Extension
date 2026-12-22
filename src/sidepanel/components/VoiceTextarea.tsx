import { Mic, MicOff } from 'lucide-react';
import { useRef } from 'react';
import { useSpeech } from '../hooks';
import { openTab } from '../tabs';

/** Only one box listens at a time: starting the mic on another box stops this one. */
let stopActive: (() => void) | null = null;

/** Adds spoken text after what is already typed, with one space or a new sentence between. */
export function appendSpoken(current: string, spoken: string): string {
  const said = spoken.trim();
  if (!said) return current;
  // a capital letter only where a sentence starts (empty box, or after . ! ?)
  const newSentence = !current.trim() || /[.!?]\s*$/.test(current);
  const text = newSentence ? said.charAt(0).toUpperCase() + said.slice(1) : said;
  if (!current.trim()) return text;
  return /\s$/.test(current) ? current + text : `${current} ${text}`;
}

/**
 * A text box with a mic button: speak, and what you say is written into the box (Chrome's free speech
 * recognition, the same as voice notes while recording). Typing and editing still work as usual.
 */
export function VoiceTextarea({ value, onChange, label, rows = 2 }: { value: string; onChange: (v: string) => void; label: string; rows?: number }) {
  const latest = useRef(value);
  latest.current = value;
  const speech = useSpeech((t) => {
    const next = appendSpoken(latest.current, t);
    latest.current = next;
    onChange(next);
  });
  const toggle = (): void => {
    if (!speech.listening) {
      stopActive?.();
      stopActive = speech.stop;
    } else if (stopActive === speech.stop) stopActive = null;
    speech.toggle();
  };

  return (
    <div className="voicebox">
      <textarea rows={rows} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
      {speech.supported && (
        <button type="button" className={`btn sm icon voicebtn ${speech.listening ? 'primary' : ''}`} onClick={toggle} aria-pressed={speech.listening}
          aria-label={speech.listening ? `Stop speaking into ${label}` : `Speak into ${label}`} title={speech.listening ? 'Listening… press to stop' : 'Speak your answer'}>
          {speech.listening ? <MicOff size={14} /> : <Mic size={14} />}
        </button>
      )}
      {speech.listening && <div className="muted" role="status">🎙 {speech.interim ? `${speech.interim}…` : 'Listening… speak now'}</div>}
      {speech.error === 'mic-permission' && (
        <div className="alert warn row" style={{ gap: 6 }}>
          Chrome needs your OK to use the microphone (once).
          <button type="button" className="btn sm" onClick={() => void openTab(chrome.runtime.getURL('mic.html'))}>Allow microphone</button>
        </div>
      )}
      {speech.error && speech.error !== 'mic-permission' && <div className="alert warn">Voice: {speech.error}</div>}
    </div>
  );
}
