import { useEffect, useState } from 'react';
import { isShotRef, resolveShot } from '../../shared/runShots';

/** A run screenshot: a data URL, or a reference to the screenshots store (Phase 3.1), loaded when shown. */
export function RunShot({ src, alt, lazy }: { src: string; alt: string; lazy?: boolean }) {
  const [url, setUrl] = useState<string | undefined>(isShotRef(src) ? undefined : src);
  useEffect(() => {
    let alive = true;
    if (isShotRef(src)) void resolveShot(src).then((u) => alive && setUrl(u));
    else setUrl(src);
    return () => {
      alive = false;
    };
  }, [src]);
  if (!url) return <div className="muted">{isShotRef(src) ? 'Loading the screenshot…' : ''}</div>;
  return <img className="shot" src={url} alt={alt} loading={lazy ? 'lazy' : undefined} />;
}
