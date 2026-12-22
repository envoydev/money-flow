import { describe, expect, it, vi } from 'vitest';
import { anyFailed, reloadFailed } from './failed-reads';

const aRead = (error?: Error) => ({ error: () => error, reload: vi.fn() });
const broken = () => aRead(new Error('ZZ-down'));

describe('failed reads', () => {
  it('finds the failed read and reloads that one only', () => {
    const good = aRead();
    const bad = broken();

    expect(anyFailed(good, bad)).toBe(true);
    reloadFailed(good, bad);

    expect(bad.reload).toHaveBeenCalledOnce();
    expect(good.reload).not.toHaveBeenCalled();
  });

  it('reloads nothing when no read failed', () => {
    const first = aRead();
    const second = aRead();

    expect(anyFailed(first, second)).toBe(false);
    reloadFailed(first, second);

    expect(first.reload).not.toHaveBeenCalled();
    expect(second.reload).not.toHaveBeenCalled();
  });

  it('reloads every read that failed', () => {
    const first = broken();
    const second = broken();

    reloadFailed(first, second);

    expect(first.reload).toHaveBeenCalledOnce();
    expect(second.reload).toHaveBeenCalledOnce();
  });
});
