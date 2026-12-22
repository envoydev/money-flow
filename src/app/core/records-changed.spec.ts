import { Injector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { RecordsChanged, injectQueuedReload, injectReloadOnChange } from './records-changed';

describe('injectReloadOnChange', () => {
  function watch(loading = false) {
    const resource = { reload: vi.fn(() => true), isLoading: signal(loading) };
    runInInjectionContext(TestBed.inject(Injector), () => injectReloadOnChange(resource));
    TestBed.tick();
    return resource;
  }

  function save(): void {
    TestBed.inject(RecordsChanged).notify();
    TestBed.tick();
  }

  it('reloads after a save, once for each', () => {
    const resource = watch();

    save();
    save();

    expect(resource.reload).toHaveBeenCalledTimes(2);
  });

  it('does not reload a page opened after an earlier save', () => {
    TestBed.inject(RecordsChanged).notify();

    expect(watch().reload).not.toHaveBeenCalled();
  });

  it('reads once after the running load ends, for every save made during it', () => {
    const resource = watch(true);

    save();
    save();
    expect(resource.reload).not.toHaveBeenCalled();
    resource.isLoading.set(false);
    TestBed.tick();

    expect(resource.reload).toHaveBeenCalledTimes(1);
  });

  it('does not keep a save that came between two loads for the second one', () => {
    const resource = watch();
    save();

    resource.isLoading.set(true);
    TestBed.tick();
    resource.isLoading.set(false);
    TestBed.tick();

    expect(resource.reload).toHaveBeenCalledTimes(1);
  });

  it('reads once more for a request made while a load runs', () => {
    const resource = { reload: vi.fn(() => true), isLoading: signal(true) };
    const request = runInInjectionContext(TestBed.inject(Injector), () =>
      injectQueuedReload(resource),
    );
    TestBed.tick();

    request();
    request();
    TestBed.tick();
    expect(resource.reload).not.toHaveBeenCalled();
    resource.isLoading.set(false);
    TestBed.tick();

    expect(resource.reload).toHaveBeenCalledTimes(1);
  });

  it('reads at each request while idle', () => {
    const resource = { reload: vi.fn(() => true), isLoading: signal(false) };
    const request = runInInjectionContext(TestBed.inject(Injector), () =>
      injectQueuedReload(resource),
    );

    request();
    TestBed.tick();
    request();
    TestBed.tick();

    expect(resource.reload).toHaveBeenCalledTimes(2);
  });
});
