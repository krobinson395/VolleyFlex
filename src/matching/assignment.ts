const ZERO = BigInt(0);

/**
 * Gives every row its own column at the lowest total cost, and returns each
 * row's column. `costs[row][column]` can be negative. There must be at least as
 * many columns as rows.
 *
 * This is the Hungarian algorithm. It adds one row at a time, moving earlier
 * rows to other columns along the cheapest path that ends at a free column.
 * `rowPrice` and `columnPrice` track how much each row and column has added to
 * the total so far, which keeps every step exact.
 */
export function cheapestAssignment(
  costs: readonly (readonly bigint[])[],
): number[] {
  const columnCount = costs[0]?.length ?? 0;
  // The extra last column is where each new row starts its search.
  const start = columnCount;
  const rowPrice = costs.map(() => ZERO);
  const columnPrice = Array.from({ length: columnCount + 1 }, () => ZERO);
  const rowIn = new Array<number | null>(columnCount + 1).fill(null);

  for (let newRow = 0; newRow < costs.length; newRow++) {
    // The cheapest known way to reach each column, and the column before it.
    const distance = new Array<bigint | null>(columnCount).fill(null);
    const previous = new Array<number>(columnCount).fill(start);
    const visited = new Set<number>();

    rowIn[start] = newRow;
    let column = start;
    for (let row = rowIn[column]; row !== null; row = rowIn[column]) {
      visited.add(column);
      let nearest = -1;
      let step: bigint | null = null;
      for (let next = 0; next < columnCount; next++) {
        if (visited.has(next)) continue;
        const cost = costs[row][next] - rowPrice[row] - columnPrice[next];
        let best = distance[next];
        if (best === null || cost < best) {
          best = distance[next] = cost;
          previous[next] = column;
        }
        if (step === null || best < step) {
          step = best;
          nearest = next;
        }
      }
      if (step === null) throw new RangeError("There are more rows than columns");

      for (const seen of visited) {
        rowPrice[rowIn[seen]!] += step;
        columnPrice[seen] -= step;
      }
      for (let next = 0; next < columnCount; next++) {
        const reached = distance[next];
        if (!visited.has(next) && reached !== null) distance[next] = reached - step;
      }
      column = nearest;
    }

    // Move each row on the path along by one, which frees the start column.
    while (column !== start) {
      rowIn[column] = rowIn[previous[column]];
      column = previous[column];
    }
  }

  const columnOf = new Array<number>(costs.length);
  for (let column = 0; column < columnCount; column++) {
    const row = rowIn[column];
    if (row !== null) columnOf[row] = column;
  }
  return columnOf;
}
