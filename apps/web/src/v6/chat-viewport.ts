import { useEffect, type RefObject } from 'react';

export function keyboardGeometry(baseline: number, layout: number, visible: number, scale: number) {
  // Pinch zoom or ordinary browser toolbar movement is not a keyboard.
  const open = scale === 1 && baseline - visible > 100;
  return { open, inset: open ? Math.max(0, layout - visible) : 0 };
}

/** Reveal only a pill actually obscured by the fixed mobile navigation. */
export function composerDockOffset(pillBottom: number, dockTop: number, margin = 12) {
  return pillBottom > dockTop ? pillBottom - dockTop + margin : 0;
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
    let dockFrame = 0;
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
      // Without a soft keyboard, native focus scrolling can leave the SEND
      // pill under the fixed mobile dock. Reveal it once after focus; never
      // follow deliberate page scrolls.
      cancelAnimationFrame(dockFrame);
      dockFrame = requestAnimationFrame(() => {
        if (document.activeElement !== input || root.dataset.chatKeyboard === 'true' ||
            !window.matchMedia('(max-width: 640px)').matches || (viewport?.scale ?? 1) !== 1) return;
        const dock = document.querySelector<HTMLElement>('.navigation');
        const pill = input?.closest<HTMLElement>('.chat-send');
        if (!dock || !pill) return;
        const style = getComputedStyle(dock);
        if (style.position !== 'fixed' || style.visibility !== 'visible' || style.display === 'none') return;
        const dockRect = dock.getBoundingClientRect();
        const pillRect = pill.getBoundingClientRect();
        if (dockRect.height <= 0 || dockRect.top < window.innerHeight / 2 ||
            pillRect.right <= dockRect.left || pillRect.left >= dockRect.right) return;
        const offset = composerDockOffset(pillRect.bottom, dockRect.top);
        if (offset > 0) window.scrollBy({ top: offset, behavior: 'instant' });
      });
    }
    function blur() {
      focused = false;
      cancelAnimationFrame(dockFrame);
      clear();
    }
    input.addEventListener('focus', focus);
    input.addEventListener('blur', blur);
    window.addEventListener('resize', update);
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    mobile.addEventListener('change', update);
    return () => {
      cancelAnimationFrame(dockFrame);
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
