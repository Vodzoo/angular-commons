import {describe, expect, it} from 'vitest';
import {isEqual} from './isEqual';

describe('isEqual', () => {
  it('treats a value restored from JSON storage as equal to the original, in both directions', () => {
    class Item {
      constructor(public id: number) {}
    }
    const value = {date: new Date(0), item: new Item(1), list: [undefined], missing: undefined};

    expect(isEqual(value, JSON.parse(JSON.stringify(value)))).toBe(true);
    expect(isEqual(JSON.parse(JSON.stringify(value)), value)).toBe(true);
  });

  it('ignores key order', () => {
    expect(isEqual({a: 1, b: {c: 2}}, {b: {c: 2}, a: 1})).toBe(true);
  });

  const file = new Blob(['a']);

  it.each([
    [NaN, NaN],
    [new Date(1), new Date(1)],
    [new Date(''), new Date('')],
    [{}, {}],
    [Object.create(null), {}],
    [{file}, {file}],
  ])('treats %o and %o as equal', (a, b) => {
    expect(isEqual(a, b)).toBe(true);
    expect(isEqual(b, a)).toBe(true);
  });

  it.each([
    [{a: [1]}, {a: [2]}],
    [{a: 1}, {a: 1, b: 2}],
    [{a: undefined}, {b: 1}],
    [{a: undefined}, 5],
    [[1], [1, 2]],
    [[1], {0: 1, length: 1}],
    [new Date(1), new Date(2)],
    [NaN, null],
    [null, {}],
    [new Blob(['a']), new Blob(['b'])],
    [new Map([[1, 1]]), {}],
    [new Set([1]), {}],
  ])('distinguishes %o from %o', (a, b) => {
    expect(isEqual(a, b)).toBe(false);
    expect(isEqual(b, a)).toBe(false);
  });
});
