import { linkedSignal, type Resource, type Signal } from '@angular/core';

/** The value of a read, kept through a later read of the same `key` that fails. */
export function lastValue<T>(
  read: Resource<T | undefined>,
  key: () => unknown = () => undefined,
): Signal<T | undefined> {
  return linkedSignal<{ key: unknown; value: T | undefined }, T | undefined>({
    source: () => ({ key: key(), value: read.hasValue() ? read.value() : undefined }),
    computation: (now, before) => {
      if (now.value !== undefined) return now.value;
      return before && before.source.key === now.key ? before.value : undefined;
    },
  }).asReadonly();
}
