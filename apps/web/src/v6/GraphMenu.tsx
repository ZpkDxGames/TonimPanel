import { useState, type Ref } from 'react';
import { Icon } from './Icon';
import { original, graphPalette, type GraphColors, type GraphTarget } from './graph-colors';
import { adaptiveGraphColor } from './color-scheme';

export function GraphMenu({ ref, target, colors, update, dismiss }: {
  ref: Ref<HTMLDivElement>;
  target: GraphTarget;
  colors: GraphColors;
  update: (next: GraphColors) => void;
  dismiss: () => void;
}) {
  const { key, token, label, threshold } = target;
  const { color, dynamic } = colors[key] ?? original;
  const defaultColor = getComputedStyle(document.documentElement).getPropertyValue(`--${token}`).trim();
  const current = color ?? defaultColor;
  const [draft, setDraft] = useState<string | null>(null);
  const hex = /^#[0-9a-f]{6}$/i;
  const rgb = hex.test(current) ? [1, 3, 5].map((i) => Number.parseInt(current.slice(i, i + 2), 16)) : [0, 0, 0];
  function set(next: string | null, enabled = dynamic) {
    setDraft(null);
    const copy = { ...colors };
    if (next === null && enabled) delete copy[key];
    else copy[key] = { color: next, dynamic: enabled };
    update(copy);
  }
  return (
    <div className="context-pop graph-menu" role="dialog" aria-label="Graph colors" ref={ref}
      onContextMenu={e => e.preventDefault()}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          dismiss();
        }
      }}>
      <div className="graph-title">
        <div><strong>{label}</strong><small>Graph color</small></div>
        <button type="button" aria-label="Close graph colors" onClick={dismiss}><Icon name="close" size={16} /></button>
      </div>
      <div className="graph-swatches">
        {graphPalette.map(([name, hex]) => (
          <button type="button" key={hex} aria-label={name} title={name}
            aria-pressed={color === hex} onClick={() => set(hex)}>
            <i style={{background: adaptiveGraphColor(hex)}} />
          </button>
        ))}
      </div>
      <div className="graph-custom">
        <i style={{background: color ? adaptiveGraphColor(color) : current}} aria-hidden="true" />
        <label htmlFor="graph-hex">Hex color</label>
        <input id="graph-hex" type="text" aria-label="Custom graph color" value={draft ?? current.toUpperCase()}
          maxLength={7} spellCheck={false} autoComplete="off" aria-invalid={draft !== null && !hex.test(draft)}
          onChange={e => {
            const value = e.currentTarget.value;
            if (hex.test(value)) set(value.toLowerCase());
            else setDraft(value);
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); setDraft(null); }
          }} />
      </div>
      <details className="graph-rgb">
        <summary>Fine-tune RGB</summary>
        {['Red', 'Green', 'Blue'].map((channel, index) => (
          <label key={channel}>
            <span>{channel}</span>
            <input type="range" min={0} max={255} value={rgb[index] ?? 0}
              aria-label={`${channel} channel`} onChange={e => {
                const next = rgb.map((v, i) => i === index ? Number(e.currentTarget.value) : v);
                set(`#${next.map(v => v.toString(16).padStart(2, '0')).join('')}`);
              }} />
            <output>{rgb[index] ?? 0}</output>
          </label>
        ))}
      </details>
      {threshold ? (
        <button type="button" role="switch" aria-checked={dynamic} className="switch-row"
          aria-label="Dynamic colors" onClick={() => set(color, !dynamic)}>
          <span>Dynamic colors<small>{dynamic ? 'Usage warnings change the line.' : 'The line keeps your color.'}</small></span>
          <i />
        </button>
      ) : <small className="graph-note">This metric has no usage thresholds.</small>}
      <small className="graph-note">Custom hues adapt to light and dark contrast.</small>
      <button type="button" className="graph-reset" onClick={() => set(null, true)}>
        <Icon name="restart" size={15} />Reset graph defaults
      </button>
    </div>
  );
}
