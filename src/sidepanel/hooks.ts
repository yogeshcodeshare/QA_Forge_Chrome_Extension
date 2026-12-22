import { useCallback, useEffect, useRef, useState } from 'react';
import type { Draft } from '../core/steps';
import { db } from '../shared/db';
import type { SwToPanel } from '../shared/messages';

/** Live draft: reloads whenever the service worker reports a change. */
export function useDraft(id: string | null | undefined): [Draft | null, (d: Draft) => Promise<void>] {
  const [draft, setDraft] = useState<Draft | null>(null);
  useEffect(() => {
    if (!id) return setDraft(null);
    let alive = true;
    const load = (): void => void db.getDraft(id).then((d) => alive && setDraft(d ?? null));
    load();
    const onMsg = (m: SwToPanel): void => {
      if (m.type === 'DRAFT_UPDATED' && m.draftId === id) load();
    };
    chrome.runtime.onMessage.addListener(onMsg);
    return () => {
      alive = false;
      chrome.runtime.onMessage.removeListener(onMsg);
    };
  }, [id]);
  const save = useCallback(async (d: Draft) => {
    await db.putDraft(d);
    setDraft({ ...d, updatedAt: Date.now() });
  }, []);
  return [draft, save];
}

export function useShot(id: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return setUrl(null);
    let alive = true;
    void db.getShot(id).then((s) => alive && setUrl(s?.dataUrl ?? null));
    return () => {
      alive = false;
    };
  }, [id]);
  return url;
}

export function useDrafts(projectId: string | undefined): Draft[] {
  const [list, setList] = useState<Draft[]>([]);
  useEffect(() => {
    if (!projectId) return;
    const load = (): void => void db.listDrafts(projectId).then(setList);
    load();
    const onMsg = (m: SwToPanel): void => {
      if (m.type === 'DRAFT_UPDATED' || m.type === 'REC_STATE') load();
    };
    chrome.runtime.onMessage.addListener(onMsg);
    return () => chrome.runtime.onMessage.removeListener(onMsg);
  }, [projectId]);
  return list;
}

/**
 * Voice notes with Chrome's built-in speech recognition (free).
 * Note: Chrome sends the audio to Google's speech service to transcribe it; QA Forge keeps only the text.
 * The side panel cannot show the microphone prompt itself, so the first time we open a small
 * extension page (mic.html) where Chrome asks; after that the panel can listen.
 */
type Rec = { start(): void; stop(): void; continuous: boolean; interimResults: boolean; lang: string; onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };

export function useSpeech(onFinal: (text: string, startedAt: number) => void): { supported: boolean; listening: boolean; interim: string; error: string | null; toggle: () => void; stop: () => void } {
  const Ctor = (window as unknown as { webkitSpeechRecognition?: new () => Rec; SpeechRecognition?: new () => Rec }).webkitSpeechRecognition ??
    (window as unknown as { SpeechRecognition?: new () => Rec }).SpeechRecognition;
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<Rec | null>(null);
  const want = useRef(false);
  const cb = useRef(onFinal);
  cb.current = onFinal;

  const stop = useCallback(() => {
    want.current = false;
    recRef.current?.stop();
    setListening(false);
    setInterim('');
  }, []);

  const start = useCallback(() => {
    // looked up when the mic is pressed (not only when the screen first drew)
    const Rec = (window as unknown as { webkitSpeechRecognition?: new () => Rec }).webkitSpeechRecognition ?? (window as unknown as { SpeechRecognition?: new () => Rec }).SpeechRecognition;
    if (!Rec) return;
    setError(null);
    const r = new Rec();
    r.continuous = true;
    r.interimResults = true;
    r.lang = navigator.language || 'en-US';
    // when the current sentence started (its first words arrive while still being spoken)
    let sentenceStart: number | null = null;
    r.onresult = (e) => {
      let live = '';
      sentenceStart ??= Date.now() - 500; // the first words arrive about half a second after they are said
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) {
          cb.current(res[0].transcript, sentenceStart ?? Date.now() - 500);
          sentenceStart = null;
        } else live += res[0].transcript;
      }
      if (live) sentenceStart ??= Date.now() - 500;
      setInterim(live);
    };
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        want.current = false;
        setError('mic-permission');
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') setError(e.error);
    };
    r.onend = () => {
      // Chrome stops after silence: keep listening while the toggle is on (only the current listener, never an old one)
      if (want.current && recRef.current === r) r.start();
      else if (recRef.current === r || !want.current) setListening(false);
    };
    recRef.current = r;
    want.current = true;
    r.start();
    setListening(true);
  }, []);

  useEffect(() => () => stop(), [stop]);

  return { supported: !!Ctor, listening, interim, error, toggle: () => (listening ? stop() : start()), stop };
}
