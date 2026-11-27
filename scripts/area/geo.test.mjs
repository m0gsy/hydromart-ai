// Parity with hydromart-digital packages/platform geo.spec.ts and service-area.spec.ts (940818f0e),
// plus phone-number.spec.ts for the phone rule.
import { describe, expect, it } from 'vitest';
import { depotServes, haversineKm, pointInServiceArea, servingDepot } from './geo.mjs';
import { gridCell1km, gridCellCenter } from './grid.mjs';
import { firstPhone, normalizePhone } from './phone.mjs';

const p = (lat, lng) => ({ lat, lng });
const SQUARE = [[p(-6.2, 106.8), p(-6.2, 107.0), p(-6.0, 107.0), p(-6.0, 106.8)]];
const L_SHAPE = [
  [p(-6.2, 106.8), p(-6.2, 107.0), p(-6.1, 107.0), p(-6.1, 106.9), p(-6.0, 106.9), p(-6.0, 106.8)],
];
const TWO_RINGS = [
  [p(-6.2, 106.8), p(-6.2, 106.9), p(-6.1, 106.9), p(-6.1, 106.8)],
  [p(-6.2, 107.1), p(-6.2, 107.2), p(-6.1, 107.2), p(-6.1, 107.1)],
];

describe('haversineKm', () => {
  it('matches the platform vectors', () => {
    expect(haversineKm(-6.9, 107.6, -6.9, 107.6)).toBe(0);
    expect(haversineKm(-6.9, 107.6, -6.89, 107.6)).toBeCloseTo(1.11, 2);
    expect(haversineKm(-6.9175, 107.6191, -7.2575, 112.7521)).toBeCloseTo(570, -1);
    expect(haversineKm(60, 0, 60, 1) / haversineKm(0, 0, 0, 1)).toBeCloseTo(0.5, 2);
  });
});

describe('pointInServiceArea', () => {
  it.each([
    ['square centre', SQUARE, p(-6.1, 106.9), true],
    ['square outside', SQUARE, p(-5.9, 106.9), false],
    ['square edge', SQUARE, p(-6.2, 106.9), true],
    ['square corner', SQUARE, p(-6.0, 107.0), true],
    ['square just outside the edge', SQUARE, p(-6.2000001, 106.9), false],
    ['L body', L_SHAPE, p(-6.15, 106.95), true],
    ['L arm', L_SHAPE, p(-6.05, 106.85), true],
    ['L notch', L_SHAPE, p(-6.05, 106.95), false],
    ['ring one', TWO_RINGS, p(-6.15, 106.85), true],
    ['ring two', TWO_RINGS, p(-6.15, 107.15), true],
    ['gap between rings', TWO_RINGS, p(-6.15, 107.0), false],
  ])('%s', (_n, area, point, inside) => {
    expect(pointInServiceArea(point, area)).toBe(inside);
  });
  it('is the same either way round and empty contains nothing', () => {
    expect(pointInServiceArea(p(-6.1, 106.9), [[...SQUARE[0]].reverse()])).toBe(true);
    expect(pointInServiceArea(p(0, 0), [])).toBe(false);
  });
});

const dep = (id, lat, lng, r, area) => ({ id, lat, lng, serviceRadiusKm: r, serviceArea: area });

describe('depotServes and servingDepot', () => {
  const here = p(-6.1, 106.9);
  it('radius edge, drawn area wins, empty area falls back, radius 0', () => {
    const km = haversineKm(here.lat, here.lng, -6.1, 106.95);
    expect(depotServes(here, dep('a', -6.1, 106.95, km))).toBe(true);
    expect(depotServes(here, dep('a', -6.1, 106.95, km - 0.001))).toBe(false);
    expect(depotServes(p(-6.2, 106.9), dep('a', -6.1, 106.9, 0.1, SQUARE))).toBe(true);
    expect(depotServes(p(-5.9, 106.9), dep('a', -6.1, 106.9, 999, SQUARE))).toBe(false);
    expect(depotServes(here, dep('a', -6.1, 106.9, 1, []))).toBe(true);
    expect(depotServes(here, dep('a', here.lat, here.lng, 0))).toBe(true);
    expect(depotServes(here, dep('a', -6.1, 106.91, 0))).toBe(false);
  });
  it.each([
    ['null radius', dep('a', -6.1, 106.9, null)],
    ['NaN radius', dep('a', -6.1, 106.9, NaN)],
    ['NaN lat', dep('a', NaN, 106.9, 50)],
    ['NaN lat with an area', dep('a', NaN, 106.9, 50, SQUARE)],
    ['Infinity lng with an area', dep('a', -6.1, Infinity, 50, SQUARE)],
  ])('%s never serves', (_n, d) => {
    expect(depotServes(here, d)).toBe(false);
  });
  it('picks the nearest, ignores garbage, breaks ties by id', () => {
    const far = dep('far', -6.1, 106.95, 50);
    const near = dep('near', -6.1, 106.91, 50);
    expect(servingDepot(here, [far, near])).toBe(near);
    expect(servingDepot(here, [dep('bad', NaN, NaN, NaN), dep('out', -6.1, 107.5, 1)])).toBeNull();
    expect(servingDepot(here, [])).toBeNull();
    const a = dep('a', -6.1, 106.95, 50);
    const b = dep('b', -6.1, 106.95, 50);
    expect(servingDepot(here, [b, a])).toBe(a);
    expect(servingDepot(here, [a, b])).toBe(a);
  });
});

describe('gridCell1km', () => {
  it('matches the platform vectors', () => {
    expect(gridCell1km(-6.1754, 106.8272)).toBe('-687:11869');
    expect(gridCell1km(1, 1)).toBe('111:111');
    expect(gridCell1km(0.009 * 3, 0)).toBe('3:0');
    expect(gridCell1km(0.027, 0)).toBe('3:0');
    expect(gridCell1km(-0.0001, -0.0001)).toBe('-1:-1');
    expect(gridCell1km(-6.1754, 106.8272)).toBe(gridCell1km(-6.1756, 106.8274));
    expect(gridCell1km(-6.1754, 106.8272)).not.toBe(gridCell1km(-6.1754, 106.8372));
  });
  it('the centre of a cell is in that cell', () => {
    for (const cell of ['-687:11869', '3:0', '-1:-1']) {
      const c = gridCellCenter(cell);
      expect(gridCell1km(c.lat, c.lng)).toBe(cell);
    }
    expect(gridCellCenter('0:0')).toEqual({ lat: 0.0045, lng: 0.0045 });
  });
});

describe('phone rule (auth-service PhoneNumber)', () => {
  it.each([
    ['081234567890', '+6281234567890'],
    ['6281234567890', '+6281234567890'],
    ['+6281234567890', '+6281234567890'],
    ['8123456789', '+628123456789'],
    ['0812-3456-7890', '+6281234567890'],
    ['0812 3456 7890', '+6281234567890'],
    ['08123456789', '+628123456789'],
    ['628123456789', '+628123456789'],
  ])('normalizes %s to %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });
  it.each(['12345', '02112345678', '+1202555010', 'not-a-phone', '+6271234567', '', '021 1234 5678'])(
    'rejects %s',
    (input) => {
      expect(normalizePhone(input)).toBeNull();
    },
  );
  it('rejects non-string input', () => {
    expect(normalizePhone(undefined)).toBeNull();
    expect(normalizePhone(81234567890)).toBeNull();
  });
  it('takes the first valid number and flags a list with none', () => {
    expect(firstPhone(['021 1234 5678', '0811 1111 111'])).toEqual({ phone: '+628111111111', rejected: false });
    expect(firstPhone(['021 1234 5678'])).toEqual({ phone: '', rejected: true });
    expect(firstPhone([])).toEqual({ phone: '', rejected: false });
    expect(firstPhone([' '])).toEqual({ phone: '', rejected: false });
  });
});
