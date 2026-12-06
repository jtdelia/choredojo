import { describe, expect, it } from 'vitest';
import { computeSheetDragOffset, shouldDismissSheet } from './bottom-sheet-drag';

describe('bottom-sheet-drag', () => {
  it('clamps upward drags to zero and tracks downward drags linearly', () => {
    expect(computeSheetDragOffset(-50)).toBe(0);
    expect(computeSheetDragOffset(0)).toBe(0);
    expect(computeSheetDragOffset(72)).toBe(72);
    expect(computeSheetDragOffset(Number.NaN)).toBe(0);
  });

  it('dismisses when dragged past threshold or flicked downward with enough travel', () => {
    expect(shouldDismissSheet(40, 0.1)).toBe(false);
    expect(shouldDismissSheet(96, 0)).toBe(true);
    expect(shouldDismissSheet(120, -0.1)).toBe(true);
    expect(shouldDismissSheet(32, 0.65)).toBe(true);
    expect(shouldDismissSheet(10, 1.2)).toBe(false);
  });
});
