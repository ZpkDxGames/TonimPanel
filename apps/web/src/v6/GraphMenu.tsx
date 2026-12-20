import type { Ref } from 'react';
import { Icon } from './Icon';
import { original, type GraphColors, type GraphTarget } from './graph-colors';

const palette = [
  ['Blue', '#508bff'], ['Violet', '#9867ed'], ['Rose', '#f05285'],
  ['Amber', '#e99b26'], ['Emerald', '#19b785'], ['Cyan', '#11b5d7'],
] as const;

export function GraphMenu({ ref, target, colors, update, dismiss }: {
  ref: Ref<HTMLDivElement>;
  target: GraphTarget;
  colors: GraphColors;
  update: (next: GraphColors) => void;
  dismiss: () => void;
}) {
  const { key, token, label, threshold } = target;
  const { color, dynamic } = colors[key] ?? original;
  const defaultColor = getComputedStyle(document.documentElement).getPropertyValue('--' + token).trim();
  const current = color ?? defaultColor;
  function set(next: string | null, enabled = dynamic) {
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
        {palette.map(([name, hex]) => (
          <button type="button" key={hex} aria-label={name} title={name}
            aria-pressed={color === hex} onClick={() => set(hex)}>
            <i style={{background: hex}} />
          </button>
        ))}
      </div>
      <label className="graph-custom">
        <i style={{background: current}} />
        {color ? 'Custom color' : 'Default color'}
        <code>{current.toUpperCase()}</code>
        <input type="color" aria-label="Custom graph color" value={current}
          onChange={e => set(e.currentTarget.value)} />
      </label>
      {threshold ? (
        <button type="button" role="switch" aria-checked={dynamic} className="switch-row"
          aria-label="Dynamic colors" onClick={() => set(color, !dynamic)}>
          <span>Dynamic colors<small>{dynamic ? 'Usage warnings change the line.' : 'The line keeps your color.'}</small></span>
          <i />
        </button>
      ) : <small className="graph-note">This metric has no usage thresholds.</small>}
      <button type="button" className="graph-reset" onClick={() => set(null, true)}>
        <Icon name="restart" size={15} />Reset graph defaults
      </button>
    </div>
  );
}
