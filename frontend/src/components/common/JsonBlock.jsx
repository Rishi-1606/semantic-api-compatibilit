import { useState } from 'react';
import { CopyIcon, CheckIcon } from './Icons.jsx';

/**
 * JsonBlock
 * Pretty-prints a JSON string (or raw object) in a styled <pre> block with copy button.
 *
 * @param {string|object} value  JSON string or object to display
 * @param {string}        label  Optional label above the block
 */
export default function JsonBlock({ value, label }) {
  const [copied, setCopied] = useState(false);

  let display;
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    display = JSON.stringify(parsed, null, 2);
  } catch {
    display = typeof value === 'string' ? value : String(value);
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(display);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  };

  return (
    <div className="json-block">
      <div className="json-block-header">
        {label ? <span className="label">{label}</span> : <span />}
        <button type="button" className="copy-btn" onClick={handleCopy} title="Copy JSON">
          {copied ? <><CheckIcon size={12} /> Copied</> : <><CopyIcon size={12} /> Copy</>}
        </button>
      </div>
      <pre className="json-pre">{display}</pre>
    </div>
  );
}
