import type { PageFacts } from '../core/facts';
import type { CheckKind, Step } from '../core/steps';

/** Typed messages between side panel, service worker and the in-page recorder. */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// panel → service worker
export type PanelToSw =
  | { type: 'REC_START'; projectId: string; page: string; feature: string; tabId: number; screenshots: boolean; mode: 'case' | 'feature' }
  | { type: 'REC_STOP' }
  | { type: 'REC_CHECK_MODE'; on: boolean }
  | { type: 'REC_MANUAL'; instruction: string }
  | { type: 'REC_NOTE'; note: string; spokenAt?: number }
  | { type: 'REC_SHOT' }
  | { type: 'REC_STATUS' };

// recorder (content script) → service worker
export type ContentToSw =
  | { type: 'REC_EVENT'; step: Omit<Step, 'id' | 'idx' | 'ts' | 'screenshotId'>; rect?: Rect }
  | { type: 'REC_READY'; url: string; page?: { kind: string; heading: string; title: string; facts?: PageFacts } }
  | { type: 'REC_CHECK_EXIT' };

// service worker → recorder
export type SwToContent =
  | { type: 'REC_STOP' }
  | { type: 'REC_CHECK_MODE'; on: boolean }
  | { type: 'REC_PING' }
  | { type: 'REC_FACTS' }
  /** Phase 1.2: cover the secret fields before a screenshot (on) and remove the covers after it (off). */
  | { type: 'REC_MASK'; on: boolean };

// service worker → panel (broadcast)
export type SwToPanel =
  | { type: 'DRAFT_UPDATED'; draftId: string }
  | { type: 'REC_STATE'; state: RecState | null }
  | { type: 'REC_ERROR'; message: string };

export interface RecState {
  draftId: string;
  tabId: number;
  windowId: number;
  projectId: string;
  checkMode: boolean;
  startedAt: number;
  /** False when the user declined the all-sites access Chrome requires for screenshots. */
  screenshots: boolean;
}

export type { CheckKind };
