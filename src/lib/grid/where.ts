// ---------------------------------------------------------------------------
// Where a map grid point is from the shop, in words (docs/PROMPT-INTERACTIVE-CHARTS.md): "2.2 mi north-east of the shop (2 mi north,
// 1 mi east)", or "at the shop". Row 0 is the northern edge and column 0 the western, as in geometry.ts.
//
// Pure: the app and the tests load it.
// ---------------------------------------------------------------------------

const DIRS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
const mi = (n: number) => `${Math.round(n * 10) / 10} mi`;

/** The point's offset from the middle point, in miles: positive north and east. */
export function offsetMiles(row: number, col: number, size: number, spacingMiles: number): { north: number; east: number } {
  const mid = (size - 1) / 2;
  return { north: (mid - row) * spacingMiles, east: (col - mid) * spacingMiles };
}

/** "2.2 mi north-east of the shop (2 mi north, 1 mi east)", "1 mi north of the shop", or "at the shop". */
export function whereFromShop(row: number, col: number, size: number, spacingMiles: number): string {
  const { north, east } = offsetMiles(row, col, size, spacingMiles);
  if (!north && !east) return "at the shop";
  const dist = Math.hypot(north, east);
  // Compass bearing: 0 = north, clockwise.
  const deg = (Math.atan2(east, north) * 180) / Math.PI;
  const dir = DIRS[Math.round(((deg + 360) % 360) / 45) % 8];
  const parts = [north ? `${mi(Math.abs(north))} ${north > 0 ? "north" : "south"}` : "", east ? `${mi(Math.abs(east))} ${east > 0 ? "east" : "west"}` : ""].filter(Boolean);
  return parts.length > 1 ? `${mi(dist)} ${dir} of the shop (${parts.join(", ")})` : `${parts[0]} of the shop`;
}
