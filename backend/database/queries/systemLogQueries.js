const { doQuery } = require("../query");

// תיעוד פעולה מוצלחת באותה טרנזקציה.
async function addSystemLog(userId, actionType, description, connection) {
  if (!connection) throw new Error("Transaction required for activity log");
  return doQuery(
    `INSERT INTO system_log (userId, actionType, description, module, status)
     VALUES (?, ?, ?, 'reservation', 'success')`,
    [userId, actionType, description],
    connection,
  );
}

// סינון לפי יום ישראל באמצעות גבולות זמן מוחלטים.
function getActivityBounds(date) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const day = (ms) => {
    const parts = Object.fromEntries(
      fmt.formatToParts(new Date(ms)).map((p) => [p.type, p.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const midnight = (target) => {
    const base = Date.parse(`${target}T00:00:00Z`);
    let lo = base - 86400000,
      hi = base + 86400000;
    while (hi - lo > 1000) {
      const mid = Math.floor((lo + hi) / 2000) * 1000;
      if (day(mid) < target) lo = mid;
      else hi = mid;
    }
    return hi / 1000;
  };
  const next = new Date(Date.parse(`${date}T00:00:00Z`) + 86400000)
    .toISOString()
    .slice(0, 10);
  return [midnight(date), midnight(next)];
}

async function getTodayActivity(date) {
  return doQuery(
    `SELECT CONCAT('log-', logId) AS id, actionType AS type,
    description, UNIX_TIMESTAMP(timestamp) AS eventTime
    FROM system_log WHERE module = 'reservation' AND status = 'success'
    AND timestamp >= FROM_UNIXTIME(?) AND timestamp < FROM_UNIXTIME(?)
    ORDER BY timestamp DESC, logId DESC LIMIT 10`,
    getActivityBounds(date),
  );
}
module.exports = { addSystemLog, getTodayActivity, getActivityBounds };
