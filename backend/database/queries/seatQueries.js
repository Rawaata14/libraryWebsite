/*
=========================================================
seatQueries.js

תיאור הקובץ:
שכבת השאילתות של מערכת הכיסאות והמפה.

אחריות:
- הוספת כיסא חדש למערכת.
- שליפת מצב הכיסאות במפה לפי תאריך וטווח שעות (חישוב דינמי).
- עדכון פרטי כיסא קיים.
- מחיקת כיסא מהמערכת.
- שליפת סטטיסטיקות על כמות הכיסאות החסומים והניתנים להזמנה.
=========================================================
*/

const { doQuery, withTransaction } = require("../query");
const { addSystemLog } = require("./systemLogQueries");
const getLibraryDateTime = require("../../utils/formatters").getLibraryDateTime;

const {
  createSeatOfferInTransaction,
  notifySeatOffer,
  notifyRequeuedSeatOffer,
} = require("../../services/seatWaitingListService");

const { requeueActiveSeatOffers } = require("./seatWaitingListQueries");
const {
  getAffectedSeatReservations,
  getRelatedSeatReservations,
  relocateAffectedReservation,
  offerReleasedSeatsAfterBlocking,
} = require("./reservationQueries");
const { addNotification } = require("./notificationQueries");

const { sendSeatBlockingUpdateEmail } = require("../../utils/emailService");
/*
---------------------------------------------------------
addSeat

תפקיד:
מוסיפה כיסא חדש למסד הנתונים עם ערכי ברירת מחדל
לסטטוס וסוג הכיסא במידת הצורך.
---------------------------------------------------------
*/
async function addSeat(seatDetails) {
  const { location, status, rotation, x, y, type, tableId } = seatDetails;
  const normalizedStatus = status || "available"; // Default status is "available"
  const normalizedType = type || "single-seat"; // Default type is "single-seat"

  try {
    const insertSeatSQL =
      "INSERT INTO seat (location, status, rotation, x, y, type, tableId) VALUES (?, ?, ?, ?, ?, ?, ?)";
    const result = await doQuery(insertSeatSQL, [
      location,
      normalizedStatus,
      rotation,
      x,
      y,
      normalizedType,
      tableId ?? null, // Use null if tableId is undefined
    ]);
    return { success: true, data: result };
  } catch (error) {
    console.error("Error in adding seat:", error);
    return { success: false, message: "Failed to add seat" };
  }
}

/*
---------------------------------------------------------
getMapSeatsByTimeSlot

תפקיד:
שולפת את כל הכיסאות ומחשבת את הסטטוס הדינמי שלהם
רק עבור מפת הכיסאות, לפי תאריך וטווח שעות.
---------------------------------------------------------
*/
async function getMapSeatsByTimeSlot(
  reservationDate,
  startTime,
  endTime,
  userId = null,
) {
  try {
    const getMapSQL = `
      SELECT
        s.*,
        s.status AS ownStatus,
        CASE
          WHEN s.status = 'blocked' OR t.status = 'blocked'
            THEN 'blocked'

          WHEN EXISTS (
            SELECT 1
            FROM seat_reservation sr
            WHERE sr.seatId = s.seatId
              AND sr.reservationDate = ?
              AND LOWER(sr.status) NOT IN ('cancelled', 'canceled')
              AND sr.startTime < ?
              AND sr.endTime > ?
          ) THEN 'occupied'

          WHEN EXISTS (
            SELECT 1
            FROM waiting_list_seat wl
            WHERE wl.seatId = s.seatId
              AND wl.requestedDate = ?
              AND wl.requestedStartTime < ?
              AND wl.requestedEndTime > ?
              AND wl.status = 'offered'
              AND wl.offerExpiresAt > ?
              AND (? IS NULL OR wl.userId <> ?)
          ) THEN 'held'
            ELSE 'available'
            END AS status,

            EXISTS (
              SELECT 1
              FROM seat_reservation sr
              WHERE sr.seatId = s.seatId
                AND sr.userId = ?
                AND sr.reservationDate = ?
                AND LOWER(sr.status) NOT IN ('cancelled', 'canceled')
                AND sr.startTime < ?
                AND sr.endTime > ?
            ) AS isReservedByCurrentUser

            FROM seat s
            LEFT JOIN seat t ON s.tableId = t.seatId
            WHERE s.deletedAt IS NULL
    `;

    const mapSeats = await doQuery(getMapSQL, [
      reservationDate,
      endTime,
      startTime,
      reservationDate,
      endTime,
      startTime,
      getLibraryDateTime().sqlDateTime,
      userId,
      userId,
      userId,
      reservationDate,
      endTime,
      startTime,
    ]);

    return {
      success: true,
      map: mapSeats.map((seat) => ({
        ...seat,
        isReservedByCurrentUser: Number(seat.isReservedByCurrentUser) === 1,
      })),
    };
  } catch (error) {
    console.error("Error fetching map seats by time slot:", error);
    return { success: false, message: "Failed to fetch map seats" };
  }
}

// מרכזת עדכוני הזמנות כדי למנוע התראות כפולות לקבוצה.
async function notifyAffectedReservations(
  movedReservations,
  cancelledReservations,
  removal = false,
) {
  const groups = new Map();

  const changes = [
    ...movedReservations.map((reservation) => ({
      ...reservation,
      action: "moved",
    })),
    ...cancelledReservations.map((reservation) => ({
      ...reservation,
      action: "cancelled",
    })),
  ];

  for (const reservation of changes) {
    const key = [
      reservation.userId,
      reservation.reservationDate,
      reservation.startTime,
      reservation.endTime,
      reservation.action,
    ].join("|");

    if (!groups.has(key)) {
      groups.set(key, []);
    }

    groups.get(key).push(reservation);
  }

  for (const reservations of groups.values()) {
    try {
      const first = reservations[0];
      const isCancelled = first.action === "cancelled";

      const date = first.reservationDate;
      const startTime = first.startTime.slice(0, 5);
      const endTime = first.endTime.slice(0, 5);

      const previousSeats = reservations
        .map((reservation) =>
          isCancelled ? reservation.seatId : reservation.previousSeatId,
        )
        .join(", ");

      const newSeats = reservations
        .map((reservation) => reservation.newSeatId)
        .join(", ");

      const message = isCancelled
        ? `Your reservation for ${date}, ${startTime}–${endTime}, ` +
          `for seat(s) ${previousSeats} has been cancelled due to ` +
          `${removal ? "permanent removal of the seat" : "maintenance or a technical issue"}. No suitable alternative was available.`
        : `Your reservation for ${date}, ${startTime}–${endTime}, ` +
          `has been updated due to ${removal ? "permanent removal of the seat" : "maintenance or a technical issue"}. ` +
          `Seat(s) ${previousSeats} have been replaced with seat(s) ${newSeats}. ` +
          `Your reservation date and time remain unchanged.`;

      const notificationResult = await addNotification(
        first.userId,
        message,
        isCancelled ? "seat_reservation_cancelled" : "seat_reservation_moved",
      );

      if (!notificationResult.success) {
        console.error("Failed to create reservation update notification.");
      }

      const users = await doQuery(
        "SELECT fullName, email FROM user WHERE userId = ?",
        [first.userId],
      );

      if (users.length > 0 && users[0].email) {
        const emailResult = await sendSeatBlockingUpdateEmail(
          users[0].email,
          users[0].fullName,
          message,
          isCancelled,
        );

        if (!emailResult.success) {
          console.error("Failed to send reservation update email.");
        }
      }
    } catch (error) {
      console.error("Failed to notify affected reservation:", error);
    }
  }
}

/*
---------------------------------------------------------
updateSeat

תפקיד:
מעדכנת את פרטי הכיסא הקיים (מיקום, סטטוס, זוית, קואורדינטות וסוג).
---------------------------------------------------------
*/
async function updateSeat(
  seatId,
  seatDetails,
  removal = false,
  expectedPreview = null,
) {
  try {
    const isBlockingRequest =
      String(seatDetails.status).toLowerCase() === "blocked";

    const initialAffectedReservations = isBlockingRequest
      ? await getAffectedSeatReservations(seatId)
      : [];

    const affectedUserIds = [
      ...new Set(
        initialAffectedReservations.map((reservation) =>
          Number(reservation.userId),
        ),
      ),
    ].sort((a, b) => a - b);

    const transactionResult = await withTransaction(async (connection) => {
      if (isBlockingRequest) {
        // נעילת משתמשים, שולחנות ומקומות בסדר קבוע.
        for (const userId of affectedUserIds) {
          await connection.query(
            "SELECT userId FROM user WHERE userId = ? FOR UPDATE",
            [userId],
          );
        }

        await connection.query(
          `SELECT seatId
           FROM seat
           WHERE type IN ('table-4', 'table-8')
           ORDER BY seatId
           FOR UPDATE`,
        );

        await connection.query(
          `SELECT seatId
           FROM seat
           ORDER BY seatId
           FOR UPDATE`,
        );
      }
      const [initialSeats] = await connection.query(
        "SELECT tableId FROM seat WHERE seatId = ?",
        [seatId],
      );

      if (initialSeats.length === 0) {
        return {
          success: false,
          message: "Seat not found",
        };
      }

      const previousTableId = initialSeats[0].tableId;

      const parentIds = [
        ...new Set(
          [previousTableId, seatDetails.tableId]
            .filter((id) => id != null)
            .map(Number),
        ),
      ].sort((a, b) => a - b);

      // נעילת שולחנות האב לפני נעילת הכיסא.
      for (const parentId of parentIds) {
        await connection.query(
          "SELECT seatId FROM seat WHERE seatId = ? FOR UPDATE",
          [parentId],
        );
      }

      const [existingSeats] = await connection.query(
        `SELECT seatId, location, status, rotation, x, y, type, tableId, deletedAt
   FROM seat
   WHERE seatId = ?
   FOR UPDATE`,
        [seatId],
      );
      if (existingSeats.length === 0 || existingSeats[0].deletedAt != null) {
        return {
          success: false,
          message: "Seat not found",
        };
      }

      const existingSeat = existingSeats[0];

      if (String(existingSeat.tableId) !== String(previousTableId)) {
        throw new Error("Seat assignment has changed. Please try again.");
      }

      const previousStatus = String(existingSeat.status).toLowerCase();

      // שומרת על הערכים הקיימים כאשר שדות לא נשלחו לעדכון.
      const {
        location = existingSeat.location,
        status = existingSeat.status,
        rotation = existingSeat.rotation,
        x = existingSeat.x,
        y = existingSeat.y,
        type = existingSeat.type,
        tableId = existingSeat.tableId,
      } = seatDetails;

      const normalizedStatus = status;
      const normalizedType = type;

      const affectedReservations = isBlockingRequest
        ? await getAffectedSeatReservations(seatId, connection)
        : [];

      const lockedUserIds = new Set(affectedUserIds);

      if (
        affectedReservations.some(
          (reservation) => !lockedUserIds.has(Number(reservation.userId)),
        )
      ) {
        const error = new Error(
          "Affected reservations have changed. Please try again.",
        );

        error.conflict = true;
        throw error;
      }

      if (removal) {
        const current = await getRemovalPreview(seatId, connection);
        if (!expectedPreview || current.token !== expectedPreview) {
          throw Object.assign(
            new Error("Removal details changed. Please confirm again."),
            { conflict: true },
          );
        }
      }
      // 2. עדכון פרטי הכיסא
      const updateSeatSQL = `
          UPDATE seat
          SET location = ?,
              status = ?,
              rotation = ?,
              x = ?,
              y = ?,
              type = ?,
              tableId = COALESCE(?, tableId)
          WHERE seatId = ?
        `;

      const [result] = await connection.query(updateSeatSQL, [
        location,
        normalizedStatus,
        rotation,
        x,
        y,
        normalizedType,
        tableId,
        seatId,
      ]);

      const offers = [];
      const requeuedOffers = [];
      const movedReservations = [];
      const cancelledReservations = [];
      const cancelledBookEntries = [];

      const wasBlocked = isBlockingRequest;
      if (wasBlocked) {
        let blockedSeatIds = [seatId];

        // איתור הכיסאות המשויכים לשולחן שנחסם.
        if (["table-4", "table-8"].includes(normalizedType)) {
          const [children] = await connection.query(
            `SELECT seatId
       FROM seat
       WHERE tableId = ?
         AND type = 'seat' AND deletedAt IS NULL
       ORDER BY seatId
       FOR UPDATE`,
            [seatId],
          );

          blockedSeatIds = children.map((seat) => seat.seatId);
        }

        const now = getLibraryDateTime().sqlDateTime;
        if (removal) {
          // Exclude every removed item from all availability checks before relocation.
          const ids = [...new Set([seatId, ...blockedSeatIds])];
          for (const id of ids) {
            await connection.query(
              "UPDATE seat SET deletedAt = ?, status = 'blocked' WHERE seatId = ?",
              [now, id],
            );
          }
        }

        for (const blockedSeatId of blockedSeatIds) {
          const entries = removal
            ? await generalizeRemovedSeatWaiting(blockedSeatId, now, connection)
            : await requeueActiveSeatOffers(blockedSeatId, now, connection);

          requeuedOffers.push(...entries);
        }
        const processedReservationIds = new Set();

        for (const reservation of affectedReservations) {
          if (processedReservationIds.has(Number(reservation.reservationId))) {
            continue;
          }

          const relatedReservations = await getRelatedSeatReservations(
            reservation,
            connection,
          );

          for (const related of relatedReservations) {
            processedReservationIds.add(Number(related.reservationId));
          }

          const relocationResult = await relocateAffectedReservation(
            reservation,
            seatId,
            connection,
          );

          if (relocationResult.action === "moved") {
            movedReservations.push(...relocationResult.movedReservations);
          } else if (relocationResult.action === "cancelled") {
            cancelledReservations.push(
              ...relocationResult.cancelledReservations,
            );
          } else {
            throw new Error("Unexpected reservation relocation result.");
          }
          const moved = relocationResult.action === "moved";
          const changes = moved
            ? relocationResult.movedReservations
            : relocationResult.cancelledReservations;
          const seats = changes
            .map((r) =>
              moved ? `${r.previousSeatId} → ${r.newSeatId}` : r.seatId,
            )
            .join(", ");
          await addSystemLog(
            reservation.userId,
            moved ? "RESERVATION_MOVED" : "RESERVATION_CANCELLED",
            `Seats ${seats} · ${reservation.reservationDate} · ${reservation.startTime.slice(0, 5)}–${reservation.endTime.slice(0, 5)} · ${removal ? "Removal" : "Maintenance"}`,
            connection,
          );
        }

        if (removal) {
          for (const reservation of cancelledReservations) {
            const [entries] = await connection.query(
              `SELECT queueBookId, bookId, userId FROM waiting_list_book WHERE seatReservationId = ? AND status IN ('waiting','offered') FOR UPDATE`,
              [reservation.reservationId],
            );
            cancelledBookEntries.push(...entries);
            await connection.query(
              `UPDATE waiting_list_book SET status = 'cancelled', cancelledAt = CURRENT_TIMESTAMP WHERE seatReservationId = ? AND status IN ('waiting','offered')`,
              [reservation.reservationId],
            );
          }
        }
        const releasedSeatOffers = await offerReleasedSeatsAfterBlocking(
          movedReservations,
          cancelledReservations,
          connection,
        );

        offers.push(...releasedSeatOffers);
        if (removal && requeuedOffers.length) {
          const [available] = await connection.query(
            "SELECT s.seatId FROM seat s LEFT JOIN seat t ON t.seatId=s.tableId WHERE s.deletedAt IS NULL AND s.status='available' AND s.type IN ('seat','single-seat','computer-seat') AND (s.tableId IS NULL OR (t.deletedAt IS NULL AND t.status='available')) ORDER BY s.seatId",
          );
          const slots = new Map(
            requeuedOffers.map((entry) => [
              [
                entry.requestedDate,
                entry.requestedStartTime,
                entry.requestedEndTime,
              ].join("|"),
              entry,
            ]),
          );
          for (const slot of slots.values()) {
            for (const seat of available) {
              const offer = await createSeatOfferInTransaction(
                connection,
                seat.seatId,
                slot.requestedDate,
                slot.requestedStartTime,
                slot.requestedEndTime,
              );
              if (offer) offers.push(offer);
            }
          }
        }
      }

      const wasUnblocked =
        previousStatus === "blocked" &&
        String(normalizedStatus).toLowerCase() === "available";

      if (wasUnblocked) {
        let reopenedSeatIds = [seatId];

        // פתיחת שולחן מאפשרת להציע את הכיסאות שאינם חסומים בנפרד.
        if (["table-4", "table-8"].includes(normalizedType)) {
          const [children] = await connection.query(
            `SELECT seatId
       FROM seat
       WHERE tableId = ?
         AND type = 'seat'
         AND status = 'available'
       ORDER BY seatId
       FOR UPDATE`,
            [seatId],
          );

          reopenedSeatIds = children.map((seat) => seat.seatId);
        }

        for (const reopenedSeatId of reopenedSeatIds) {
          const [waitingSlots] = await connection.query(
            `SELECT DISTINCT
         DATE_FORMAT(requestedDate, '%Y-%m-%d') AS requestedDate,
         TIME_FORMAT(requestedStartTime, '%H:%i:%s') AS requestedStartTime,
         TIME_FORMAT(requestedEndTime, '%H:%i:%s') AS requestedEndTime
       FROM waiting_list_seat
       WHERE (seatId IS NULL OR seatId = ?)
         AND status = 'waiting'
       ORDER BY
         requestedDate,
         requestedStartTime,
         requestedEndTime
       FOR UPDATE`,
            [reopenedSeatId],
          );

          for (const slot of waitingSlots) {
            const offer = await createSeatOfferInTransaction(
              connection,
              reopenedSeatId,
              slot.requestedDate,
              slot.requestedStartTime,
              slot.requestedEndTime,
            );

            if (offer) {
              offers.push(offer);
            }
          }
        }
      }

      return {
        success: true,
        data: result,
        offers,
        requeuedOffers,
        cancelledBookEntries,
        movedReservations,
        cancelledReservations,
      };
    });

    if (!transactionResult.success) {
      return transactionResult;
    }

    await notifyAffectedReservations(
      transactionResult.movedReservations,
      transactionResult.cancelledReservations,
      removal,
    );

    // התראה למשתמשים שהוחזרו לתור לאחר חסימת מקום.
    for (const entry of transactionResult.requeuedOffers) {
      try {
        if (removal)
          await addNotification(
            entry.userId,
            "Your requested seat was removed. Your waiting request is now general and retains its original waiting time.",
            "seat_waiting_requeued",
          );
        else await notifyRequeuedSeatOffer(entry);
      } catch (notificationError) {
        console.error(
          "Failed to notify requeued seat offer:",
          notificationError,
        );
      }
    }

    // Notify cancelled book waiters and offer available books without returning loans.
    if (removal) {
      for (const entry of transactionResult.cancelledBookEntries) {
        try {
          await addNotification(
            entry.userId,
            "Your book waiting request was cancelled because your seat reservation was cancelled.",
            "book_waiting_cancelled",
          );
        } catch (error) {
          console.error("Book waiting notification failed:", error);
        }
      }
      const {
        offerNextBook,
      } = require("../../services/bookWaitingListService");
      for (const bookId of new Set(
        transactionResult.cancelledBookEntries.map((entry) => entry.bookId),
      )) {
        try {
          await offerNextBook(bookId);
        } catch (error) {
          console.error("Book offer failed:", error);
        }
      }
    }
    // 5. שליחת התראות ומיילים לאחר COMMIT
    for (const offer of transactionResult.offers) {
      try {
        await notifySeatOffer(offer);
      } catch (notificationError) {
        console.error(
          "Seat updated, but waiting list notification failed:",
          notificationError,
        );
      }
    }

    return {
      success: true,
      data: transactionResult.data,
      movedReservations: transactionResult.movedReservations,
      cancelledReservations: transactionResult.cancelledReservations,
      requeuedOffers: transactionResult.requeuedOffers,
      cancelledBookEntries: transactionResult.cancelledBookEntries,
    };
  } catch (error) {
    console.error("Error in updating seat:", error);

    const isConflict =
      error.conflict === true ||
      ["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes(error.code);

    return {
      success: false,
      conflict: isConflict,
      message: isConflict
        ? "Seat availability has changed. Please try again."
        : "Failed to update seat",
    };
  }
}

/*
---------------------------------------------------------
deleteSeat

תפקיד:
מוחקת כיסא מהמערכת על פי מזהה הכיסא.
---------------------------------------------------------
*/
// Preserve queue timestamps while removing the specific-seat restriction.
async function generalizeRemovedSeatWaiting(seatId, now, connection) {
  const [entries] = await connection.query(
    `SELECT queueSeatId, userId, DATE_FORMAT(requestedDate, '%Y-%m-%d') AS requestedDate, TIME_FORMAT(requestedStartTime, '%H:%i:%s') AS requestedStartTime, TIME_FORMAT(requestedEndTime, '%H:%i:%s') AS requestedEndTime FROM waiting_list_seat WHERE seatId = ? AND status IN ('waiting','offered') AND TIMESTAMP(requestedDate, requestedStartTime) > ? FOR UPDATE`,
    [seatId, now],
  );
  for (const entry of entries)
    await connection.query(
      `UPDATE waiting_list_seat SET seatId = NULL, status = 'waiting', offeredAt = NULL, offerExpiresAt = NULL WHERE queueSeatId = ?`,
      [entry.queueSeatId],
    );
  return entries;
}

// Preview the exact affected records; the same fingerprint is checked under transaction locks.
async function getRemovalPreview(seatId, connection = null) {
  const lock = connection ? " FOR UPDATE" : "";
  const items = await doQuery(
    `SELECT seatId, tableId, type FROM seat WHERE deletedAt IS NULL AND (seatId = ? OR tableId = ?) ORDER BY seatId${lock}`,
    [seatId, seatId],
    connection,
  );
  if (!items.some((item) => Number(item.seatId) === seatId))
    throw new Error("Seat not found");
  const reservations = await getAffectedSeatReservations(seatId, connection);
  const groups = new Map();
  for (const reservation of reservations) {
    const related = await getRelatedSeatReservations(reservation, connection);
    groups.set(
      related
        .map((r) => r.reservationId)
        .sort((a, b) => a - b)
        .join(","),
      related,
    );
  }
  const ids = items.map((item) => item.seatId);
  const waiting = await doQuery(
    `SELECT queueSeatId, userId, seatId, status FROM waiting_list_seat WHERE seatId IN (?) AND status IN ('waiting','offered') AND TIMESTAMP(requestedDate, requestedStartTime) > ? ORDER BY queueSeatId${lock}`,
    [ids, getLibraryDateTime().sqlDateTime],
    connection,
  );
  const reservationIds = [
    ...new Set([...groups.values()].flat().map((r) => r.reservationId)),
  ].sort((a, b) => a - b);
  const books = reservationIds.length
    ? await doQuery(
        `SELECT queueBookId, seatReservationId, status FROM waiting_list_book WHERE seatReservationId IN (?) AND status IN ('waiting','offered') ORDER BY queueBookId${lock}`,
        [reservationIds],
        connection,
      )
    : [];
  const token = require("crypto")
    .createHash("sha256")
    .update(
      JSON.stringify([items, reservations, reservationIds, waiting, books]),
    )
    .digest("hex");
  return {
    token,
    count: groups.size,
    children: items.length - 1,
    waitingCount: waiting.length,
    bookWaitingCount: books.length,
  };
}

async function deleteSeat(seatId, token) {
  return updateSeat(seatId, { status: "blocked" }, true, token);
}

// ספירת מקומות ישיבה חסומים, כולל חסימה שמקורה בשולחן האב.
async function getBlockedSeatsCount() {
  const sql = `
    SELECT COUNT(*) AS count
    FROM seat s
    LEFT JOIN seat t ON s.tableId = t.seatId
    WHERE s.deletedAt IS NULL AND s.type IN ('seat', 'single-seat', 'computer-seat')
      AND (
        LOWER(s.status) = 'blocked'
        OR LOWER(t.status) = 'blocked'
      )
  `;

  const result = await doQuery(sql);
  return Number(result[0]?.count) || 0;
}

/*
---------------------------------------------------------
getReservableSeatsCount

תפקיד:
מחזירה את סך כל הכיסאות והעמדות שניתן להזמין בפועל (לא חסומים).
---------------------------------------------------------
*/
async function getReservableSeatsCount() {
  const sql = `
    SELECT COUNT(*) AS count
    FROM seat s
    LEFT JOIN seat t ON s.tableId = t.seatId
    WHERE s.deletedAt IS NULL AND LOWER(s.status) <> 'blocked'
      AND (s.tableId IS NULL OR LOWER(t.status) <> 'blocked')
      AND s.type IN (
        'seat',
        'seat-to-add',
        'single-seat',
        'computer-seat'
      )
  `;

  const result = await doQuery(sql);
  return Number(result[0]?.count) || 0;
}

/*
---------------------------------------------------------
ייצוא הפונקציות
---------------------------------------------------------
*/
module.exports = {
  addSeat,
  getMapSeatsByTimeSlot,
  updateSeat,
  deleteSeat,
  getRemovalPreview,
  getBlockedSeatsCount,
  getReservableSeatsCount,
};
