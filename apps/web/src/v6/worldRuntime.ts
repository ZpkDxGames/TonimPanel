import type { Server } from './fixtures';

type Runtime = NonNullable<Server['worldRuntime']>;
type Dimension = Runtime['worlds'][number];

export function groupWorldRuntime(runtime: Server['worldRuntime']) {
  const folders = new Map<string, Map<string, Dimension | null>>();
  for (const entry of runtime?.worlds ?? []) {
    const dimensions = folders.get(entry.folder) ?? new Map<string, Dimension | null>();
    folders.set(entry.folder, dimensions);
    const prior = dimensions.get(entry.dimension);
    // Repeated identical rows count once. Conflicting rows for a dimension are ambiguous.
    if (prior === undefined) dimensions.set(entry.dimension, entry);
    else if (prior && (prior.players !== entry.players || prior.loadedChunks !== entry.loadedChunks)) {
      dimensions.set(entry.dimension, null);
    }
  }
  return new Map([...folders].map(([folder, dimensions]) => {
    const rows = [...dimensions].map(([dimension, row]) => ({
      dimension,
      players: row?.players ?? null,
      loadedChunks: row?.loadedChunks ?? null,
    }));
    const known = rows.filter((row) => row.players !== null && row.loadedChunks !== null);
    return [folder, {
      dimensions: rows,
      partial: !runtime?.complete || known.length !== rows.length,
      players: known.length ? known.reduce((sum, row) => sum + (row.players ?? 0), 0) : null,
      loadedChunks: known.length ? known.reduce((sum, row) => sum + (row.loadedChunks ?? 0), 0) : null,
    }] as const;
  }));
}
