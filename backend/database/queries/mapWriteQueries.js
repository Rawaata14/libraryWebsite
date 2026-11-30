const { doQuery, withTransaction } = require("../query");
const capacities = { "table-4": 4, "table-8": 8 };
const types = new Set([
  "seat",
  "single-seat",
  "computer-seat",
  "table-4",
  "table-8",
  "reception",
]);
const fail = (message, statusCode = 400) => {
  throw Object.assign(new Error(message), { statusCode });
};
const isTemp = (id) => typeof id === "string" && /^temp-[\w-]+$/.test(id);
const validId = (id) => Number.isSafeInteger(id) && id > 0;

// Saves geometry and new items atomically; existing assignments and statuses cannot be overwritten.
async function saveMap(items) {
  if (!Array.isArray(items) || items.length > 2000)
    fail("Invalid map payload.");
  const ids = new Set();
  for (const item of items) {
    if (
      !item ||
      (!validId(item.seatId) && !isTemp(item.seatId)) ||
      ids.has(item.seatId)
    )
      fail("Invalid or duplicate item ID.");
    ids.add(item.seatId);
    if (
      !types.has(item.type) ||
      typeof item.location !== "string" ||
      !item.location ||
      item.location.length > 50 ||
      ![item.x, item.y].every(
        (n) =>
          typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100,
      ) ||
      ![0, 90, 180, 270].includes(item.rotation)
    )
      fail("Invalid map item.");
  }
  return withTransaction(async (connection) => {
    await doQuery(
      "SELECT seatId FROM seat WHERE type IN ('table-4','table-8') ORDER BY seatId FOR UPDATE",
      [],
      connection,
    );
    const rows = await doQuery(
      "SELECT * FROM seat ORDER BY seatId FOR UPDATE",
      [],
      connection,
    );
    const existing = new Map(rows.map((r) => [r.seatId, r]));
    const idMap = {};
    const counts = new Map();
    for (const row of rows)
      if (row.tableId != null)
        counts.set(row.tableId, (counts.get(row.tableId) || 0) + 1);
    for (const item of items.filter((i) => validId(i.seatId))) {
      const row = existing.get(item.seatId);
      if (
        !row ||
        row.type !== item.type ||
        row.location !== item.location ||
        (row.tableId ?? null) !== (item.tableId ?? null)
      )
        fail("Map has changed. Refresh and try again.", 409);
      await doQuery(
        "UPDATE seat SET x=?, y=?, rotation=? WHERE seatId=?",
        [item.x, item.y, item.rotation, item.seatId],
        connection,
      );
    }
    // Insert tables before their temporary child references are resolved.
    const fresh = items.filter((i) => isTemp(i.seatId));
    for (const item of [
      ...fresh.filter((i) => i.type !== "seat"),
      ...fresh.filter((i) => i.type === "seat"),
    ]) {
      let parentId = null;
      if (item.type === "seat") {
        parentId = isTemp(item.tableId) ? idMap[item.tableId] : item.tableId;
        const parent = existing.get(parentId);
        if (
          !parent ||
          !capacities[parent.type] ||
          parent.location !== item.location
        )
          fail("Select a valid table in the same area.", 409);
        const count = counts.get(parentId) || 0;
        if (count >= capacities[parent.type])
          fail("The selected table has reached its maximum capacity.", 409);
        counts.set(parentId, count + 1);
      } else if (item.tableId != null)
        fail("Only chairs may be assigned to a table.");
      const result = await doQuery(
        "INSERT INTO seat (location,status,rotation,x,y,type,tableId) VALUES (?,'available',?,?,?,?,?)",
        [item.location, item.rotation, item.x, item.y, item.type, parentId],
        connection,
      );
      idMap[item.seatId] = result.insertId;
      existing.set(result.insertId, {
        ...item,
        seatId: result.insertId,
        tableId: parentId,
      });
    }
    return idMap;
  });
}

// Interim guard: do not orphan children while permanent removal is not implemented.
async function deleteEmptyItem(seatId) {
  if (!validId(seatId)) fail("Invalid seat ID.");
  return withTransaction(async (connection) => {
    await doQuery(
      "SELECT seatId FROM seat WHERE type IN ('table-4','table-8') ORDER BY seatId FOR UPDATE",
      [],
      connection,
    );
    const rows = await doQuery(
      "SELECT seatId, tableId FROM seat ORDER BY seatId FOR UPDATE",
      [],
      connection,
    );
    if (!rows.some((r) => r.seatId === seatId)) fail("Seat not found.", 404);
    if (rows.some((r) => r.tableId === seatId))
      fail(
        "This table has assigned chairs. Permanent table removal is not yet available.",
        409,
      );
    await doQuery("DELETE FROM seat WHERE seatId=?", [seatId], connection);
  });
}
module.exports = { saveMap, deleteEmptyItem };
