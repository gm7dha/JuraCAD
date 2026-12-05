/** Words for the base board JuraCUT makes for a printed puzzle (pure). */

/** The base's details line: where the puzzle's middle is, its highest ground and its scale, as Island in slices words it. */
export function baseDetails(lat: number, lon: number, high: number, k: number): string {
  const part = (x: number, pos: string, neg: string) => {
    const a = Math.abs(x);
    let d = Math.floor(a);
    let m = Math.round((a - d) * 60);
    if (m === 60) [d, m] = [d + 1, 0];
    return `${d}°${String(m).padStart(2, "0")}' ${x >= 0 ? pos : neg}`;
  };
  const scale = 1000 / k;
  const nice = Number(scale.toPrecision(2));
  return `${part(lat, "N", "S")}  ${part(lon, "E", "W")} · Highest point ${Math.round(high).toLocaleString("en-GB")} m · Scale 1:${nice.toLocaleString("en-GB")}`;
}
