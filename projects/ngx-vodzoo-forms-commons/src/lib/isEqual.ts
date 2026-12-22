/**
 * Deep equality used as the default comparison of form values.
 *
 * Follows `JSON.stringify` where it matters for values restored from storage: `toJSON` is applied (a `Date` equals its
 * ISO string), prototypes are ignored, a missing key equals `undefined` and `undefined` in an array equals `null`.
 * Unlike `JSON.stringify` it ignores key order, distinguishes `NaN` from `null` and compares objects without own keys
 * that are not plain objects (`File`, `Blob`, `Map`, `Set`) by reference.
 */
export function isEqual(a: any, b: any): boolean {
  if (a === b) {
    return true;
  }
  // skips the costly toISOString() of toJSON; Object.is keeps two invalid dates equal
  if (a instanceof Date && b instanceof Date) {
    return Object.is(a.getTime(), b.getTime());
  }
  const left: any = typeof a?.toJSON === 'function' ? a.toJSON() : a;
  const right: any = typeof b?.toJSON === 'function' ? b.toJSON() : b;
  if (left === right) {
    return true;
  }
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) {
    return Number.isNaN(left) && Number.isNaN(right);
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && areItemsEqual(left, right);
  }
  const keys: string[] = Object.keys(left);
  if (keys.length === 0 && !(isPlainObject(left) && isPlainObject(right))) {
    return false;
  }
  return keys.every(key => isEqual(left[key], right[key]))
    && Object.keys(right).every(key => right[key] === undefined || Object.prototype.hasOwnProperty.call(left, key));
}

function areItemsEqual(left: unknown[], right: unknown[]): boolean {
  for (let i = 0; i < left.length; i++) {
    if (!isEqual(left[i] ?? null, right[i] ?? null)) {
      return false;
    }
  }
  return true;
}

function isPlainObject(value: object): boolean {
  const prototype: object | null = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
