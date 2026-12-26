import type { ApiProblem } from './api/api-error';

export type AlertSource<Model> = readonly [model: Model, listVersion: unknown];

export function alertAfterChange<Model>(
  source: AlertSource<Model>,
  previous: { source: AlertSource<Model>; value: ApiProblem | undefined } | undefined,
): ApiProblem | undefined {
  // The record may be saved already; a reload must not hide that warning before it is read.
  const onlyListReloaded = previous !== undefined && previous.source[0] === source[0];
  return onlyListReloaded && previous.value?.code === 'network' ? previous.value : undefined;
}
