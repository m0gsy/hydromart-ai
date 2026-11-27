import { describe, expect, it } from 'vitest';

import { gridCell1km as mjsCell, gridCellCenter as mjsCenter } from '../../../scripts/area/grid.mjs';
import { gridCell1km, gridCellCenter } from './grid';

const POINTS: [number, number][] = [[-6.1754, 106.8272], [-6.2, 106.9], [0.001, -0.001], [-7, 107], [-6.35, 106.99]];

describe('grid', () => {
  it('names the AREA-T parity cell', () => {
    expect(gridCell1km(-6.1754, 106.8272)).toBe('-687:11869');
  });
  it('matches scripts/area/grid.mjs for every point and cell', () => {
    for (const [lat, lng] of POINTS) {
      expect(gridCell1km(lat, lng)).toBe(mjsCell(lat, lng));
      expect(gridCellCenter(mjsCell(lat, lng))).toEqual(mjsCenter(mjsCell(lat, lng)));
    }
  });
  it('puts the centre inside its own cell', () => {
    const c = gridCellCenter('-687:11869');
    expect(gridCell1km(c.lat, c.lng)).toBe('-687:11869');
  });
});
