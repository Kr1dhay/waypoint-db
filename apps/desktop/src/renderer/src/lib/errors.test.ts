import { describe, expect, it } from 'vitest';
import { cleanIpcError } from './errors';

describe('cleanIpcError', () => {
  it('strips the IPC wrapper and error-class prefixes', () => {
    const e = new Error("Error invoking remote method 'db:runQuery': Error: relation \"x\" does not exist");
    expect(cleanIpcError(e)).toBe('relation "x" does not exist');
    expect(cleanIpcError("Error invoking remote method 'a:b': TypeError: Error: bad")).toBe('bad');
  });
  it('falls back for empty messages', () => {
    expect(cleanIpcError(new Error(''))).toBe('Something went wrong.');
  });
});
