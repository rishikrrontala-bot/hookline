import { useState, useRef, useEffect } from 'react';

/** A value with a copy control. The whole point of the tool is getting text out. */
export function CopyField({
  label, value, meta, multiline, tone = 'default',
}: {
  label: string;
  value: string;
  meta?: string;
  multiline?: boolean;
  tone?: 'default' | 'heat' | 'code';
}) {
  const [status, setStatus] = useState<'ready' | 'copied' | 'selected'>('ready');
  const timer = useRef<number>();
  const field = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    setStatus('ready');
    return () => window.clearTimeout(timer.current);
  }, [value]);

  const copy = async () => {
    window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(value);
      setStatus('copied');
      timer.current = window.setTimeout(() => setStatus('ready'), 2200);
    } catch {
      // Clipboard is blocked in some embedded contexts; select the text instead
      // so the copy is still one keystroke away.
      const node = field.current;
      const selection = window.getSelection();
      if (node && selection) {
        const range = document.createRange();
        range.selectNodeContents(node);
        selection.removeAllRanges();
        selection.addRange(range);
        setStatus('selected');
      }
    }
  };

  return (
    <div className={`field field--${tone}${multiline ? ' field--multi' : ''}`}>
      <div className="field__head">
        <span className="label">{label}</span>
        <div className="field__meta">
          {meta && <span className="field__count num">{meta}</span>}
          <button type="button" className="field__copy" onClick={copy} aria-label={`Copy ${label}`}>
            {status === 'copied' ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
      <p className="field__value" ref={field}>{value}</p>
      <span role="status" className={status === 'selected' ? 'field__status' : 'visually-hidden'}>
        {status === 'copied' ? `${label} copied.` : status === 'selected' ? 'Text selected. Use your system copy command.' : ''}
      </span>
    </div>
  );
}
