import { useState } from 'react';
import type { Server, Snapshot } from './fixtures';
import { Icon } from './Icon';
import { Modal } from './UI';
import { fmt, restore, save } from './model';
const templates = {
  survival: 'Tree',
  towny: 'Skyscrapers',
  lobby: 'House',
  velocity: 'Spark',
  paper: 'Paper',
  layers: 'Layers',
  settings: 'Gear',
};
const key = 'tonim-v6-instance-options';
type InstanceOptionsMap = Record<string, Pick<Server,'threshold'|'artwork'> | undefined>;
export function readInstanceOptions(): InstanceOptionsMap {
  const stored: unknown = restore(key);
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as InstanceOptionsMap : {};
}
export function loadOptions(snapshot: Snapshot, settings = readInstanceOptions()): Snapshot {
  return {
    ...snapshot,
    servers: snapshot.servers.map((s) => {
      const v = settings?.[s.id],
        image = v?.artwork;
      return {
        ...s,
        threshold: typeof v?.threshold === 'number' && Number.isFinite(v.threshold) && v.threshold > 0 ? v.threshold : undefined,
        artwork:
          typeof image === 'string' &&
          (Object.hasOwn(templates, image) || /^data:image\/(png|webp|jpeg);base64,/.test(image))
            ? image
            : undefined,
      };
    }),
  };
}
export function saveInstanceOptions(id:string, patch:Pick<Server,'threshold'|'artwork'>){
  const all=readInstanceOptions();
  const next={...all,[id]:{...all[id],...patch}};
  save(key,next);
  return next;
}
export function storeOptions(servers: Server[]) {
  save(
    key,
    Object.fromEntries(servers.map(({ id, threshold, artwork }) => [id, { threshold, artwork }])),
  );
}
export function ServerIcon({ server, size }: { server: Server; size: number }) {
  const name = server.artwork ?? (server.bedrock ? 'layers' : /^(smp|tonimsmp)$/i.test(server.id) ? 'survival' : server.id);
  return name.startsWith('data:') ? (
    <img width={size} height={size} alt="" className="custom-server" src={name} />
  ) : (
    <Icon name={name} size={size} />
  );
}
export type Config = { server: Server; kind: 'icon' | 'disk' };
export function InstanceOptions({
  config: { server, kind },
  apply,
  dismiss,
}: {
  config: Config;
  apply: (patch: Partial<Server>) => void;
  dismiss: () => void;
}) {
  const [artwork, set] = useState(server.artwork ?? (server.bedrock ? 'layers' : /^(smp|tonimsmp)$/i.test(server.id) ? 'survival' : server.id)),
    [amount, edit] = useState(String(server.threshold ?? '')),
    [error, fail] = useState(''),
    [loading, busy] = useState(false);
  async function upload(file?: File) {
    if (!file) return;
    busy(true);
    try {
      if (file.size > 256 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
        throw Error();
      const bitmap = await createImageBitmap(file);
      try {
        if (bitmap.width > 128 || bitmap.height > 128) throw Error();
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context=canvas.getContext('2d');if(!context)throw Error('Canvas is unavailable.');
        context.drawImage(bitmap,0,0);
        set(canvas.toDataURL());
        fail('');
      } finally {
        bitmap.close();
      }
    } catch {
      fail('Choose a valid PNG, JPEG or WebP up to 128 × 128 and 256 KB.');
    } finally {
      busy(false);
    }
  }
  return (
    <Modal title={server.name + (kind === 'disk' ? ' disk warning' : ' icon')} dismiss={dismiss}>
      {(close) => (
        <form
          className="prompt-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (kind === 'disk') {
              const n = Number(amount);
              if (amount.trim() && (!Number.isFinite(n) || n <= 0))
                return fail('Enter a positive number or clear the field.');
              apply({ threshold: n || undefined });
            } else apply({ artwork });
          }}
        >
          {kind === 'disk' ? (
            <>
              <p>
                {Number.isFinite(server.disk) ? `${fmt(server.disk, ' GiB', 2)} used.` : 'Instance disk use is not currently collected.'}
                {' '}The reference is a warning only. At 91% the instance appears in Attention when usage is reported. It never restricts writes.
              </p>
              <label>
                Reference size (GiB)
                <span className="field">
                  <input
                    data-first
                    inputMode="decimal"
                    value={amount}
                    placeholder="Default reference"
                    onChange={(e) => {
                      edit(e.target.value.replace(',', '.'));
                      fail('');
                    }}
                  />
                </span>
              </label>
            </>
          ) : (
            <>
              <div className="art-grid">
                {Object.entries(templates).map(([name, label]) => (
                  <button type="button"
                    key={name}
                    aria-pressed={artwork === name}
                    onClick={() => {
                      set(name);
                      fail('');
                    }}
                  >
                    <Icon name={name} size={24} />
                    {label}
                  </button>
                ))}
              </div>
              <div className="actions">
                <ServerIcon server={{ ...server, artwork }} size={32} />
                <label className="button upload">
                  Custom icon
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => upload(e.target.files?.[0])}
                  />
                </label>
                <small>Up to 128 × 128</small>
              </div>
            </>
          )}
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="button" className="button" onClick={close}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={loading || !!error}>
              Save
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
