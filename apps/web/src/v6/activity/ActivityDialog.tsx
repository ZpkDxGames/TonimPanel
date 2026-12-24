import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';

// The native modal makes the rest of the workspace inert, including the floating navigation.
export function ActivityDialog({
  title,
  kind,
  close,
  children,
  origin,
}: {
  title: string;
  kind: 'inspector' | 'notifications';
  close: () => void;
  children: ReactNode;
  origin?: HTMLElement | null;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const trigger = useRef(origin);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = trigger.current ?? document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>('.tv-close')?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
      else document.getElementById('content')?.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <dialog
      className={`tv-dialog tv-dialog-${kind}`}
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Tab' || e.defaultPrevented) return;
        const controls = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>(
            'button:enabled,a[href],input:enabled,select:enabled,summary,[tabindex="0"]',
          ),
        ).filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0);
        const first = controls[0],
          last = controls.at(-1);
        if (first && last && document.activeElement === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }}
    >
      <div className="tv-dialog-body">
        <header>
          <h2>{title}</h2>
          <button
            type="button"
            className="square tv-close"
            aria-label={`Close ${title.toLowerCase()}`}
            onClick={close}
          >
            <Icon name="close" size={18} />
          </button>
        </header>
        {children}
      </div>
    </dialog>,
    document.body,
  );
}
