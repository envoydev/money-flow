import { Injector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { RecordsChanged, injectReloadOnChange } from './records-changed';

describe('injectReloadOnChange', () => {
  function watch() {
    const resource = { reload: vi.fn(() => true) };
    runInInjectionContext(TestBed.inject(Injector), () => injectReloadOnChange(resource));
    TestBed.tick();
    return resource;
  }

  it('reloads after a save, once for each', () => {
    const resource = watch();
    const changed = TestBed.inject(RecordsChanged);

    changed.notify();
    TestBed.tick();
    changed.notify();
    TestBed.tick();

    expect(resource.reload).toHaveBeenCalledTimes(2);
  });

  it('does not reload a page opened after an earlier save', () => {
    TestBed.inject(RecordsChanged).notify();

    expect(watch().reload).not.toHaveBeenCalled();
  });
});
