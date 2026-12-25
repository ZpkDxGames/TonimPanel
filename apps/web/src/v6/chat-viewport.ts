import { useEffect, type RefObject } from 'react';

export function keyboardGeometry(baseline: number, layout: number, visible: number, scale: number) {
  // Pinch zoom or ordinary browser toolbar movement is not a keyboard.
  const open = scale === 1 && baseline - visible > 100;
  return { open, inset: open ? Math.max(0, layout - visible) : 0 };
}

/** Keep the composer in the visual viewport on mobile Safari/Chromium.
 * Do not pin the whole conversation or move a desktop layout. */
export function useChatViewport(composer: RefObject<HTMLTextAreaElement | null>) {
  useEffect(() => {
    const input = composer.current;
    if (!input) return;
    const root = document.documentElement;
    const mobile = window.matchMedia('(max-width: 768px)');
    const viewport = window.visualViewport;
    let baseline = viewport?.height ?? window.innerHeight;
    let frame = 0;
    let focused = false;
    function clear() {
      cancelAnimationFrame(frame);
      delete root.dataset.chatKeyboard;
      root.style.removeProperty('--chat-keyboard-inset');
    }
    function update() {
      if (!focused || !mobile.matches) {
        baseline = viewport?.height ?? window.innerHeight;
        clear();
        return;
      }
      const height = viewport?.height ?? window.innerHeight;
      const geometry = keyboardGeometry(baseline, window.innerHeight, height, viewport?.scale ?? 1);
      if (!geometry.open) {
        clear();
        return;
      }
      root.dataset.chatKeyboard = 'true';
      root.style.setProperty('--chat-keyboard-inset', `${geometry.inset}px`);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const pill = input?.closest<HTMLElement>('.chat-send');
        if (!pill || document.activeElement !== input) return;
        const rect = pill.getBoundingClientRect();
        const top = viewport?.offsetTop ?? 0;
        const bottom = top + height;
        if (rect.bottom > bottom - 12)
          window.scrollBy({ top: rect.bottom - bottom + 12, behavior: 'instant' });
        else if (rect.top < top + 64)
          window.scrollBy({ top: rect.top - top - 64, behavior: 'instant' });
      });
    }
    function focus() {
      focused = true;
      baseline = Math.max(baseline, viewport?.height ?? window.innerHeight);
      update();
    }
    function blur() {
      focused = false;
      clear();
    }
    input.addEventListener('focus', focus);
    input.addEventListener('blur', blur);
    window.addEventListener('resize', update);
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    mobile.addEventListener('change', update);
    return () => {
      clear();
      input.removeEventListener('focus', focus);
      input.removeEventListener('blur', blur);
      window.removeEventListener('resize', update);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      mobile.removeEventListener('change', update);
    };
  }, [composer]);
}
