// AREA-5: the 1 km grid cell id the AI read API and the market data share. A port of
// scripts/area/grid.mjs (plain node, not importable here); grid.test.ts keeps the two equal.
const GRID_DEG = 0.009;

/** The centre of a cell id `<floor(lat/0.009)>:<floor(lng/0.009)>`. */
export function gridCellCenter(cell: string): { lat: number; lng: number } {
  const [i, j] = cell.split(':').map(Number) as [number, number];
  return { lat: (i + 0.5) * GRID_DEG, lng: (j + 0.5) * GRID_DEG };
}

/** The cell a point is in. */
export const gridCell1km = (lat: number, lng: number): string => `${Math.floor(lat / GRID_DEG)}:${Math.floor(lng / GRID_DEG)}`;
