// Port of hydromart-digital packages/platform/src/domain/geo.ts gridCell1km / gridCellCenter
// (HD-20b, commit 940818f0e). The id is what AREA-5 joins on, so it must stay identical.
const GRID_DEG = 0.009;

/** `<floor(lat/0.009)>:<floor(lng/0.009)>` */
export function gridCell1km(lat, lng) {
  return `${Math.floor(lat / GRID_DEG)}:${Math.floor(lng / GRID_DEG)}`;
}

/** The centre of a cell made by `gridCell1km`. */
export function gridCellCenter(cell) {
  const [i, j] = cell.split(':').map(Number);
  return { lat: (i + 0.5) * GRID_DEG, lng: (j + 0.5) * GRID_DEG };
}
