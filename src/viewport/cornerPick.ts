/**
 * When a corner (vertex) wins a click over what else is under the pointer, as in Onshape: only when the pointer is
 * really on it. Off the parts its reach is a little less than an edge's; over a face (or an edge) its dot must be
 * within a few pixels, so a thin face (a box's 2 mm rim) or a small part at normal zoom picks the face, not a corner
 * of it. Pure, so it's tested without a view.
 */

/** How near (screen pixels) the pointer must be to a corner with no part under it (edges reach 6). */
export const CORNER_PICK_PIXELS = 5;
/** How near (screen pixels) the pointer must be to a corner for it to win over the face or edge under the pointer. */
export const CORNER_ON_PART_PIXELS = 3;

/** Whether a corner `pixels` from the pointer is picked; `overPart` = a face or edge of a part is under the pointer; `reach` widens it for fingers. */
export function cornerWins(pixels: number, overPart: boolean, reach = 1): boolean {
  return pixels <= (overPart ? CORNER_ON_PART_PIXELS : CORNER_PICK_PIXELS) * reach;
}
