import { describe, expect, it } from 'vitest';
import { keyboardGeometry } from './chat-viewport';

describe('chat keyboard geometry', () => {
  it('distinguishes overlay and content-resizing keyboards', () => {
    expect(keyboardGeometry(800, 800, 460, 1)).toEqual({ open: true, inset: 340 });
    expect(keyboardGeometry(800, 460, 460, 1)).toEqual({ open: true, inset: 0 });
  });
  it('does not treat toolbar or pinch zoom movement as a keyboard', () => {
    expect(keyboardGeometry(800, 760, 760, 1)).toEqual({ open: false, inset: 0 });
    expect(keyboardGeometry(800, 800, 400, 2)).toEqual({ open: false, inset: 0 });
  });
});
