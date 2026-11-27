/**
 * A metric id as the answer trail holds it: the trail's shape (`^[a-z][a-z0-9_.]{0,63}$`) has no
 * dash and no capital, so `U-04` is written `u04`, and `L-07.prev` is `l07.prev`.
 */
export function trailKey(key: string): string {
  if (!/^[A-Z]-\d{2}(\.[a-z]{1,20})?$/.test(key)) throw new Error(`not a metric key: ${JSON.stringify(key)}`);
  return key.toLowerCase().replace('-', '');
}
