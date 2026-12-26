/** What a page asks of a read: a `resource()` fits, and so does anything shaped like it. */
export interface Read {
  error(): unknown;
  reload(): unknown;
}

export function anyFailed(...reads: readonly Read[]): boolean {
  return reads.some((read) => read.error() !== undefined);
}

export function reloadFailed(...reads: readonly Read[]): void {
  for (const read of reads) {
    if (read.error() !== undefined) read.reload();
  }
}
