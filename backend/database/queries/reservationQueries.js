/*
=========================================================
reservationQueries.js

תיאור הקובץ:
שאילתות לניהול הזמנות מקומות בספרייה.

כללי זמן:
- חישובי "היום" ו-"עכשיו" נעשים לפי שעון ישראל.
- לא ניתן ליצור הזמנה בעבר.
- הזמנה להיום חייבת להתחיל בעתיד.
- משתמש יכול לבטל רק לפני שעת ההתחלה.
- ספרנית יכולה לבצע ביטול חריג בכל שלב.
=========================================================
*/

const { doQuery, withTransaction } = require("../query");
const { addSystemLog } = require("./systemLogQueries");
const { getConnection } = require("../dbSingleton");
const {
  sendSeatReservationEmail,
  sendSeatCancellationEmail,
} = require("../../utils/emailService");
const {
  isValidDate,
  normalizeDate,
  normalizeTime,
  getLibraryDateTime,
} = require("../../utils/formatters");
const {
  getReservationTimeSlots,
  validateReservationTime,
} = require("../../utils/libraryHours");
const {
  createSeatOfferInTransaction,
  notifySeatOffer,
} = require("../../services/seatWaitingListService");
const { completeSeatOffer } = require("./waitingListMaintenanceQueries");
const { getSeatForUpdate } = require("./seatWaitingListQueries");

/*
---------------------------------------------------------
checkReservationOverlap

תפקיד:
בודקת אם קיימת הזמנה פעילה חופפת עבור אותו כיסא.
---------------------------------------------------------
*/
async function checkReservationOverlap(
  seatId,
  reservationDate,
  startTime,
  endTime,
) {
  try {
    const sql = `
      SELECT reservationId
      FROM seat_reservation
      WHERE seatId = ?
        AND reservationDate = ?
        AND LOWER(status) NOT IN (
          'cancelled',
          'canceled'
        )
        AND startTime < ?
        AND endTime > ?
      LIMIT 1
    `;

    const reservations = await doQuery(sql, [
      seatId,
      reservationDate,
      endTime,
      startTime,
    ]);

    return {
      success: true,
      hasOverlap: reservations.length > 0,
    };
  } catch (error) {
    console.error("Error while checking reservation overlap:", error);

    return {
      success: false,
      message: "Failed to check reservation availability",
    };
  }
}

/*
---------------------------------------------------------
reserveSeat

תפקיד:
יוצרת הזמנה לאחר אימות הזמן, בדיקת חפיפה לכיסא, 
ובדיקה שהמשתמש עצמו אינו מחזיק בהזמנה חופפת אחרת.
---------------------------------------------------------
*/

async function reserveSeat(reservationDetails) {
  const {
    userId,
    seatId,
    reservationDate,
    startTime,
    endTime,
    status = "occupied",
  } = reservationDetails;

  // 1. אימות תאריך ושעות
  const validation = validateReservationTime(
    reservationDate,
    startTime,
    endTime,
  );

  if (!validation.success) {
    return validation;
  }

  try {
    const transactionResult = await withTransaction(async (connection) => {
      // 2. נעילת המשתמש למניעת הזמנות חופפות
      const [users] = await connection.query(
        `SELECT userId, email, fullName
       FROM user
       WHERE userId = ?
       FOR UPDATE`,
        [userId],
      );

      if (users.length === 0) {
        const error = new Error("User not found");
        error.conflict = true;
        throw error;
      }

      // איתור שולחן האב לפני נעילת הכיסא.
      const [initialSeats] = await connection.query(
        `SELECT tableId
   FROM seat
   WHERE seatId = ?`,
        [seatId],
      );

      if (initialSeats.length === 0) {
        const error = new Error("Seat not found");
        error.conflict = true;
        throw error;
      }

      const tableId = initialSeats[0].tableId;

      // נעילת שולחן האב ובדיקת חסימתו.
      if (tableId != null) {
        const [tables] = await connection.query(
          `SELECT seatId, type, status
          FROM seat
          WHERE seatId = ?
          FOR UPDATE`,
          [tableId],
        );

        if (
          tables.length !== 1 ||
          !["table-4", "table-8"].includes(tables[0].type)
        ) {
          const error = new Error("Invalid parent table");
          error.conflict = true;
          throw error;
        }

        if (String(tables[0].status).toLowerCase() === "blocked") {
          const error = new Error("This table is blocked");
          error.conflict = true;
          throw error;
        }
      }

      // נעילת הכיסא המבוקש.
      const [seats] = await connection.query(
        `SELECT seatId, tableId, type, status
        FROM seat
        WHERE seatId = ?
        FOR UPDATE`,
        [seatId],
      );

      if (seats.length === 0) {
        const error = new Error("Seat not found");
        error.conflict = true;
        throw error;
      }

      if (String(seats[0].tableId) !== String(tableId)) {
        const error = new Error(
          "Seat assignment has changed. Please try again.",
        );
        error.conflict = true;
        throw error;
      }

      // אימות סוג מקום הישיבה המותר להזמנה רגילה
      if (!["seat", "single-seat", "computer-seat"].includes(seats[0].type)) {
        const error = new Error("Invalid seat type for individual reservation");
        error.conflict = true;
        throw error;
      }

      if (String(seats[0].status).toLowerCase() === "blocked") {
        const error = new Error("This seat is blocked");
        error.conflict = true;
        throw error;
      }

      // 4. בדיקת הזמנות חופפות של המשתמש
      const [userReservations] = await connection.query(
        `SELECT reservationId
       FROM seat_reservation
       WHERE userId = ?
         AND reservationDate = ?
         AND LOWER(status) NOT IN ('cancelled', 'canceled')
         AND startTime < ?
         AND endTime > ?
       LIMIT 1
       FOR UPDATE`,
        [
          userId,
          validation.reservationDate,
          validation.endTime,
          validation.startTime,
        ],
      );

      if (userReservations.length > 0) {
        const error = new Error(
          "You already have an active seat reservation during this time slot.",
        );
        error.conflict = true;
        throw error;
      }

      // 5. בדיקת הזמנות חופפות של הכיסא
      const [seatReservations] = await connection.query(
        `SELECT reservationId
       FROM seat_reservation
       WHERE seatId = ?
         AND reservationDate = ?
         AND LOWER(status) NOT IN ('cancelled', 'canceled')
         AND startTime < ?
         AND endTime > ?
       LIMIT 1
       FOR UPDATE`,
        [
          seatId,
          validation.reservationDate,
          validation.endTime,
          validation.startTime,
        ],
      );

      if (seatReservations.length > 0) {
        const error = new Error(
          "This seat is already reserved during the selected time.",
        );
        error.conflict = true;
        throw error;
      }

      // בדיקה האם קיימת הצעה פעילה עבור משתמש אחר
      const [activeOffers] = await connection.query(
        `SELECT queueSeatId
          FROM waiting_list_seat
          WHERE seatId = ?
            AND reservationDate_placeholder = ?
            AND requestedStartTime < ?
            AND requestedEndTime > ?
            AND status = 'offered'
            AND offerExpiresAt > ?
            AND userId <> ?
          LIMIT 1
          FOR UPDATE`.replace("reservationDate_placeholder", "requestedDate"),
        [
          seatId,
          validation.reservationDate,
          validation.endTime,
          validation.startTime,
          getLibraryDateTime().sqlDateTime,
          userId,
        ],
      );

      if (activeOffers.length > 0) {
        const error = new Error(
          "This seat is temporarily held for another user with an active waiting list offer.",
        );
        error.conflict = true;
        throw error;
      }

      // איתור ונעילת הצעה פעילה השייכת למשתמש הנוכחי
      const [ownOffers] = await connection.query(
        `SELECT queueSeatId
   FROM waiting_list_seat
   WHERE seatId = ?
     AND userId = ?
     AND requestedDate = ?
     AND requestedStartTime = ?
     AND requestedEndTime = ?
     AND status = 'offered'
     AND offerExpiresAt > ?
   ORDER BY queueSeatId ASC
   FOR UPDATE`,
        [
          seatId,
          userId,
          validation.reservationDate,
          validation.startTime,
          validation.endTime,
          getLibraryDateTime().sqlDateTime,
        ],
      );

      // 6. שמירת ההזמנה
      const [result] = await connection.query(
        `INSERT INTO seat_reservation
        (userId, seatId, reservationDate,
         startTime, endTime, status)
       VALUES (?, ?, ?, ?, ?, ?)`,
        [
          userId,
          seatId,
          validation.reservationDate,
          validation.startTime,
          validation.endTime,
          status,
        ],
      );

      // השלמת ההצעות הפעילות באותה טרנזקציה
      for (const offer of ownOffers) {
        const completionResult = await completeSeatOffer(
          offer.queueSeatId,
          getLibraryDateTime().sqlDateTime,
          connection,
        );

        if (completionResult.affectedRows !== 1) {
          const error = new Error("Failed to complete the waiting list offer.");

          error.conflict = true;
          throw error;
        }
      }

      await addSystemLog(
        userId,
        "SEAT_RESERVED",
        `Seat ${seatId} · ${validation.reservationDate} · ${validation.startTime.slice(0, 5)}–${validation.endTime.slice(0, 5)}`,
        connection,
      );

      return {
        result,
        user: users[0],
      };
    });

    const { result, user } = transactionResult;

    // 7. שליחת מייל רק לאחר שמירה מוצלחת
    try {
      await sendSeatReservationEmail(user.email, user.fullName, {
        reservationDate: validation.reservationDate,
        startTime: validation.startTime,
        endTime: validation.endTime,
        seatId,
      });
    } catch (emailError) {
      console.error("Reservation saved, but email failed:", emailError);
    }

    return {
      success: true,
      data: result,
    };
  } catch (error) {
    console.error("Error in reserving seat:", error);

    return {
      success: false,
      conflict: error.conflict === true,
      message: error.conflict ? error.message : "Failed to reserve seat",
    };
  }
}

/*
---------------------------------------------------------
reserveGroupSeats

תפקיד:
שמירת מספר כיסאות של שולחן קבוצתי
ב-Transaction אחת.
---------------------------------------------------------
*/
async function reserveGroupSeats(reservationDetails) {
  const {
    userId,
    tableId,
    seatIds,
    reservationDate,
    startTime,
    endTime,
    status = "occupied",
  } = reservationDetails;

  const validation = validateReservationTime(
    reservationDate,
    startTime,
    endTime,
  );

  if (!validation.success) {
    return validation;
  }

  if (
    !Array.isArray(seatIds) ||
    seatIds.length === 0 ||
    seatIds.length > 8 ||
    new Set(seatIds.map(String)).size !== seatIds.length
  ) {
    return {
      success: false,
      message: "Invalid group seat selection",
    };
  }

  try {
    const transactionResult = await withTransaction(async (connection) => {
      // נעילת המשתמש כדי לסנכרן הזמנות קבוצתיות שלו
      const [users] = await connection.query(
        "SELECT userId, email, fullName FROM user WHERE userId = ? FOR UPDATE",
        [userId],
      );

      if (users.length === 0) {
        throw new Error("User not found");
      }

      const [tables] = await connection.query(
        `SELECT seatId, type, status
          FROM seat
          WHERE seatId = ?
          FOR UPDATE`,
        [tableId],
      );

      if (
        tables.length !== 1 ||
        !["table-4", "table-8"].includes(tables[0].type)
      ) {
        const error = new Error("Invalid table");
        error.conflict = true;
        throw error;
      }
      if (String(tables[0].status).toLowerCase() === "blocked") {
        const error = new Error("This table is blocked");
        error.conflict = true;
        throw error;
      }

      const minSeats = tables[0].type === "table-8" ? 5 : 1;
      const maxSeats = tables[0].type === "table-8" ? 8 : 4;

      if (seatIds.length < minSeats || seatIds.length > maxSeats) {
        const error = new Error(
          `This table requires between ${minSeats} and ${maxSeats} seats`,
        );
        error.conflict = true;
        throw error;
      }

      // נעילת הכיסאות בסדר קבוע
      const orderedSeatIds = [...seatIds].sort((a, b) => Number(a) - Number(b));

      for (const seatId of orderedSeatIds) {
        const [seats] = await connection.query(
          `SELECT seatId, tableId, type, status
        FROM seat
        WHERE seatId = ?
        FOR UPDATE`,
          [seatId],
        );

        if (
          seats.length !== 1 ||
          String(seats[0].tableId) !== String(tableId)
        ) {
          const error = new Error(
            "A selected seat does not belong to this table",
          );
          error.conflict = true;
          throw error;
        }

        if (seats[0].type !== "seat") {
          const error = new Error(`Seat ${seatId} is not a valid chair`);
          error.conflict = true;
          throw error;
        }

        if (String(seats[0].status).toLowerCase() === "blocked") {
          const error = new Error(`Seat ${seatId} is blocked`);
          error.conflict = true;
          throw error;
        }
      }

      // בדיקת חפיפה של המשתמש פעם אחת
      const [userReservations] = await connection.query(
        `SELECT reservationId
       FROM seat_reservation
       WHERE userId = ?
         AND reservationDate = ?
         AND LOWER(status) NOT IN ('cancelled', 'canceled')
         AND startTime < ?
         AND endTime > ?
       LIMIT 1
       FOR UPDATE`,
        [
          userId,
          validation.reservationDate,
          validation.endTime,
          validation.startTime,
        ],
      );

      if (userReservations.length > 0) {
        const error = new Error(
          "You already have an active reservation during this time",
        );
        error.conflict = true;
        throw error;
      }

      // שמירת ההצעות הפעילות של המשתמש
      const groupOwnOffers = [];

      // בדיקה שכל הכיסאות פנויים בחלון הזמן
      for (const seatId of orderedSeatIds) {
        const [overlaps] = await connection.query(
          `SELECT reservationId
         FROM seat_reservation
         WHERE seatId = ?
           AND reservationDate = ?
           AND LOWER(status) NOT IN ('cancelled', 'canceled')
           AND startTime < ?
           AND endTime > ?
         LIMIT 1
         FOR UPDATE`,
          [
            seatId,
            validation.reservationDate,
            validation.endTime,
            validation.startTime,
          ],
        );

        if (overlaps.length > 0) {
          const error = new Error(`Seat ${seatId} is already reserved`);
          error.conflict = true;
          throw error;
        }

        // בדיקת הצעה פעילה עבור משתמש אחר
        const [activeOffers] = await connection.query(
          `SELECT queueSeatId
   FROM waiting_list_seat
   WHERE seatId = ?
     AND requestedDate = ?
     AND requestedStartTime < ?
     AND requestedEndTime > ?
     AND status = 'offered'
     AND offerExpiresAt > ?
     AND userId <> ?
   LIMIT 1
   FOR UPDATE`,
          [
            seatId,
            validation.reservationDate,
            validation.endTime,
            validation.startTime,
            getLibraryDateTime().sqlDateTime,
            userId,
          ],
        );

        if (activeOffers.length > 0) {
          const error = new Error(
            `Seat ${seatId} is temporarily held for another user with an active waiting list offer.`,
          );
          error.conflict = true;
          throw error;
        }
        // איתור ונעילת הצעות המשתמש עבור הכיסא הנוכחי
        const [ownOffers] = await connection.query(
          `SELECT queueSeatId
   FROM waiting_list_seat
   WHERE seatId = ?
     AND userId = ?
     AND requestedDate = ?
     AND requestedStartTime = ?
     AND requestedEndTime = ?
     AND status = 'offered'
     AND offerExpiresAt > ?
   ORDER BY queueSeatId ASC
   FOR UPDATE`,
          [
            seatId,
            userId,
            validation.reservationDate,
            validation.startTime,
            validation.endTime,
            getLibraryDateTime().sqlDateTime,
          ],
        );

        groupOwnOffers.push(...ownOffers);
      }

      // שמירת כל הכיסאות באותה Transaction
      const reservationIds = [];

      for (const seatId of orderedSeatIds) {
        const [result] = await connection.query(
          `INSERT INTO seat_reservation
          (userId, seatId, reservationDate,
           startTime, endTime, status)
         VALUES (?, ?, ?, ?, ?, ?)`,
          [
            userId,
            seatId,
            validation.reservationDate,
            validation.startTime,
            validation.endTime,
            status,
          ],
        );

        reservationIds.push(result.insertId);
      }

      // השלמת ההצעות הפעילות באותה טרנזקציה
      for (const offer of groupOwnOffers) {
        const completionResult = await completeSeatOffer(
          offer.queueSeatId,
          getLibraryDateTime().sqlDateTime,
          connection,
        );

        if (completionResult.affectedRows !== 1) {
          const error = new Error("Failed to complete the waiting list offer.");

          error.conflict = true;
          throw error;
        }
      }

      await addSystemLog(
        userId,
        "GROUP_RESERVED",
        `Seats ${orderedSeatIds.join(", ")} · ${validation.reservationDate} · ${validation.startTime.slice(0, 5)}–${validation.endTime.slice(0, 5)}`,
        connection,
      );

      return {
        reservationIds,
        orderedSeatIds,
        user: users[0],
      };
    });

    const { reservationIds, orderedSeatIds, user } = transactionResult;

    try {
      const emailSent = await sendSeatReservationEmail(
        user.email,
        user.fullName,
        {
          reservationDate: validation.reservationDate,
          startTime: validation.startTime,
          endTime: validation.endTime,
          tableId,
          seatIds: orderedSeatIds,
        },
      );

      if (!emailSent) {
        console.error(
          "Group reservation saved, but confirmation email was not sent",
        );
      }
    } catch (emailError) {
      console.error("Group reservation saved, but email failed:", emailError);
    }

    return {
      success: true,
      data: {
        reservationIds,
        reservedSeatIds: orderedSeatIds,
      },
    };
  } catch (error) {
    console.error("Group reservation failed:", error);

    return {
      success: false,
      conflict: error.conflict === true,
      message: error.conflict ? error.message : "Failed to reserve group seats",
    };
  }
}

// שולפת הזמנות שלא הסתיימו עבור כיסא או שולחן המיועד לחסימה.
async function getAffectedSeatReservations(seatId, connection = null) {
  const sql = `
    SELECT
      sr.reservationId,
      sr.userId,
      sr.seatId,
      s.tableId,
      s.type AS seatType,
      s.location,
      DATE_FORMAT(sr.reservationDate, '%Y-%m-%d') AS reservationDate,
      TIME_FORMAT(sr.startTime, '%H:%i:%s') AS startTime,
      TIME_FORMAT(sr.endTime, '%H:%i:%s') AS endTime,
      sr.status
    FROM seat_reservation sr
    JOIN seat s ON sr.seatId = s.seatId
    WHERE (sr.seatId = ? OR s.tableId = ?)
      AND LOWER(sr.status) NOT IN ('cancelled', 'canceled')
      AND TIMESTAMP(sr.reservationDate, sr.endTime) > ?
    ORDER BY sr.reservationDate, sr.startTime, sr.reservationId
    ${connection ? "FOR UPDATE" : ""}
  `;

  return await doQuery(
    sql,
    [seatId, seatId, getLibraryDateTime().sqlDateTime],
    connection,
  );
}

// שולפת את כל הכיסאות השייכים לאותה הזמנה לפי המשתמש, השולחן והמועד.
async function getRelatedSeatReservations(reservation, connection = null) {
  const {
    reservationId,
    userId,
    tableId,
    reservationDate,
    startTime,
    endTime,
  } = reservation;

  const sql = `
    SELECT
      sr.reservationId,
      sr.userId,
      sr.seatId,
      s.tableId,
      s.location,
      s.type AS seatType,
      sr.status
    FROM seat_reservation sr
    JOIN seat s ON sr.seatId = s.seatId
    WHERE sr.userId = ?
      AND sr.reservationDate = ?
      AND sr.startTime = ?
      AND sr.endTime = ?
      AND LOWER(sr.status) NOT IN ('cancelled', 'canceled')
      AND (
        sr.reservationId = ?
        OR s.tableId = ?
      )
    ORDER BY sr.seatId
    ${connection ? "FOR UPDATE" : ""}
  `;

  return await doQuery(
    sql,
    [userId, reservationDate, startTime, endTime, reservationId, tableId],
    connection,
  );
}

// שולפת כיסאות פנויים באותו שולחן ובמועד ההזמנה.
async function getAvailableAlternativeSeats(reservation, connection = null) {
  const { seatId, tableId, reservationDate, startTime, endTime } = reservation;

  if (tableId == null) {
    return [];
  }

  const sql = `
    SELECT s.seatId, s.tableId, s.location, s.x, s.y
    FROM seat s
    JOIN seat t ON s.tableId = t.seatId
    WHERE s.tableId = ?
      AND s.seatId <> ?
      AND s.type = 'seat'
      AND s.status = 'available' AND s.deletedAt IS NULL
      AND t.status = 'available' AND t.deletedAt IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM seat_reservation sr
        WHERE sr.seatId = s.seatId
          AND sr.reservationDate = ?
          AND LOWER(sr.status) NOT IN ('cancelled', 'canceled')
          AND sr.startTime < ?
          AND sr.endTime > ?
      )
      AND NOT EXISTS (
        SELECT 1
        FROM waiting_list_seat wl
        WHERE wl.seatId = s.seatId
          AND wl.requestedDate = ?
          AND wl.requestedStartTime < ?
          AND wl.requestedEndTime > ?
          AND wl.status = 'offered'
          AND wl.offerExpiresAt > ?
      )
    ORDER BY s.seatId
  `;

  return await doQuery(
    sql,
    [
      tableId,
      seatId,
      reservationDate,
      endTime,
      startTime,
      reservationDate,
      endTime,
      startTime,
      getLibraryDateTime().sqlDateTime,
    ],
    connection,
  );
}

// שולפת שולחנות חלופיים מאותו סוג, תוך העדפת האזור המקורי.
async function getAlternativeTables(reservation, groupSize, connection = null) {
  const { tableId } = reservation;

  if (tableId == null) {
    return [];
  }

  const sql = `
    SELECT
      t.seatId AS tableId,
      t.type AS tableType,
      t.location
    FROM seat t
    JOIN seat originalTable ON originalTable.seatId = ?
    WHERE t.seatId <> originalTable.seatId
      AND t.type = originalTable.type
      AND t.type IN ('table-4', 'table-8')
      AND t.status = 'available' AND t.deletedAt IS NULL
    ORDER BY
      CASE
        WHEN t.location = originalTable.location THEN 0
        ELSE 1
      END,
      t.seatId
  `;

  const tables = await doQuery(sql, [tableId], connection);

  for (const table of tables) {
    const availableSeats = await getAvailableAlternativeSeats(
      {
        ...reservation,
        tableId: table.tableId,
      },
      connection,
    );

    table.availableSeats = availableSeats;
    table.availableSeatCount = availableSeats.length;
  }

  return tables.filter((table) => table.availableSeatCount >= groupSize);
}

// מחפשת מקום אישי חלופי מאותו סוג, תוך העדפת האזור המקורי.
async function getAlternativeIndividualSeats(
  reservation,
  connection = null,
  excludedTableId = null,
) {
  const { seatId, seatType, location, reservationDate, startTime, endTime } =
    reservation;

  const sql = `
    SELECT
      s.seatId,
      s.tableId,
      s.type AS seatType,
      s.location,
      s.x,
      s.y
    FROM seat s
    LEFT JOIN seat t ON s.tableId = t.seatId
    WHERE s.seatId <> ?
      AND (? IS NULL OR s.tableId IS NULL OR s.tableId <> ?)
      AND s.type = ?
      AND s.type IN ('seat', 'single-seat', 'computer-seat')
      AND s.status = 'available' AND s.deletedAt IS NULL
      AND (s.tableId IS NULL OR (t.status = 'available' AND t.deletedAt IS NULL))
      AND NOT EXISTS (
        SELECT 1
        FROM seat_reservation sr
        WHERE sr.seatId = s.seatId
          AND sr.reservationDate = ?
          AND LOWER(sr.status) NOT IN ('cancelled', 'canceled')
          AND sr.startTime < ?
          AND sr.endTime > ?
      )
      AND NOT EXISTS (
        SELECT 1
        FROM waiting_list_seat wl
        WHERE wl.seatId = s.seatId
          AND wl.requestedDate = ?
          AND wl.requestedStartTime < ?
          AND wl.requestedEndTime > ?
          AND wl.status = 'offered'
          AND wl.offerExpiresAt > ?
      )
    ORDER BY
      CASE WHEN s.location = ? THEN 0 ELSE 1 END,
      s.seatId
  `;

  return await doQuery(
    sql,
    [
      seatId,
      excludedTableId,
      excludedTableId,
      seatType,
      reservationDate,
      endTime,
      startTime,
      reservationDate,
      endTime,
      startTime,
      getLibraryDateTime().sqlDateTime,
      location,
    ],
    connection,
  );
}

// בודקת ונועלת מקום חלופי לפני העברת הזמנה.
async function validateAlternativeSeat(
  reservation,
  alternativeSeatId,
  connection,
  expectedTableId = null,
) {
  if (!connection) {
    throw new Error("A transaction connection is required.");
  }

  const seat = await getSeatForUpdate(alternativeSeatId, connection);

  if (
    !seat ||
    String(seat.status).toLowerCase() !== "available" ||
    seat.type !== reservation.seatType ||
    Number(alternativeSeatId) === Number(reservation.seatId)
  ) {
    return false;
  }

  if (
    expectedTableId != null &&
    Number(seat.tableId) !== Number(expectedTableId)
  ) {
    return false;
  }

  const overlaps = await doQuery(
    `SELECT reservationId
     FROM seat_reservation
     WHERE seatId = ?
       AND reservationDate = ?
       AND LOWER(status) NOT IN ('cancelled', 'canceled')
       AND startTime < ?
       AND endTime > ?
     LIMIT 1
     FOR UPDATE`,
    [
      alternativeSeatId,
      reservation.reservationDate,
      reservation.endTime,
      reservation.startTime,
    ],
    connection,
  );

  if (overlaps.length > 0) {
    return false;
  }

  const activeOffers = await doQuery(
    `SELECT queueSeatId
     FROM waiting_list_seat
     WHERE seatId = ?
       AND requestedDate = ?
       AND requestedStartTime < ?
       AND requestedEndTime > ?
       AND status = 'offered'
       AND offerExpiresAt > ?
     LIMIT 1
     FOR UPDATE`,
    [
      alternativeSeatId,
      reservation.reservationDate,
      reservation.endTime,
      reservation.startTime,
      getLibraryDateTime().sqlDateTime,
    ],
    connection,
  );

  return activeOffers.length === 0;
}

// מעבירה הזמנה למקום חלופי תוך שמירה על פרטי ההזמנה.
async function moveReservationToSeat(
  reservation,
  alternativeSeatId,
  connection,
  expectedTableId = null,
) {
  if (!connection) {
    throw new Error("A transaction connection is required.");
  }

  const isAvailable = await validateAlternativeSeat(
    reservation,
    alternativeSeatId,
    connection,
    expectedTableId,
  );

  if (!isAvailable) {
    throw new Error("The alternative seat is no longer available.");
  }

  const result = await doQuery(
    `UPDATE seat_reservation
     SET seatId = ?
     WHERE reservationId = ?
       AND userId = ?
       AND seatId = ?
       AND reservationDate = ?
       AND startTime = ?
       AND endTime = ?
       AND LOWER(status) NOT IN ('cancelled', 'canceled')
       AND TIMESTAMP(reservationDate, endTime) > ?`,
    [
      alternativeSeatId,
      reservation.reservationId,
      reservation.userId,
      reservation.seatId,
      reservation.reservationDate,
      reservation.startTime,
      reservation.endTime,
      getLibraryDateTime().sqlDateTime,
    ],
    connection,
  );

  if (result.affectedRows !== 1) {
    throw new Error("Failed to move reservation.");
  }

  return {
    reservationId: reservation.reservationId,
    userId: reservation.userId,
    previousSeatId: reservation.seatId,
    newSeatId: alternativeSeatId,
    reservationDate: reservation.reservationDate,
    startTime: reservation.startTime,
    endTime: reservation.endTime,
  };
}

// מעבירה את כל חברי הקבוצה לשולחן חלופי באותה טרנזקציה.
async function moveGroupReservationToTable(
  reservation,
  relatedReservations,
  alternativeTable,
  connection,
) {
  if (!connection) {
    throw new Error("A transaction connection is required.");
  }

  const groupSize = relatedReservations.length;

  if (
    groupSize < 2 ||
    !alternativeTable ||
    Number(alternativeTable.tableId) === Number(reservation.tableId) ||
    alternativeTable.availableSeats.length < groupSize
  ) {
    throw new Error("Invalid alternative table.");
  }

  const tables = await doQuery(
    `SELECT seatId, type, status
     FROM seat
     WHERE seatId IN (?, ?)
     ORDER BY seatId
     FOR UPDATE`,
    [reservation.tableId, alternativeTable.tableId],
    connection,
  );

  const originalTable = tables.find(
    (table) => Number(table.seatId) === Number(reservation.tableId),
  );

  const targetTable = tables.find(
    (table) => Number(table.seatId) === Number(alternativeTable.tableId),
  );

  if (
    !originalTable ||
    !targetTable ||
    !["table-4", "table-8"].includes(targetTable.type) ||
    originalTable.type !== targetTable.type ||
    String(targetTable.status).toLowerCase() !== "available"
  ) {
    throw new Error("The alternative table is no longer available.");
  }

  const targetSeats = [...alternativeTable.availableSeats]
    .sort((a, b) => Number(a.seatId) - Number(b.seatId))
    .slice(0, groupSize);

  if (
    new Set(targetSeats.map((seat) => Number(seat.seatId))).size !== groupSize
  ) {
    throw new Error("Duplicate alternative seats.");
  }

  const orderedReservations = [...relatedReservations].sort(
    (a, b) => Number(a.seatId) - Number(b.seatId),
  );

  const movedReservations = [];

  for (let i = 0; i < groupSize; i++) {
    const currentReservation = {
      ...reservation,
      ...orderedReservations[i],
    };

    const moved = await moveReservationToSeat(
      currentReservation,
      targetSeats[i].seatId,
      connection,
      alternativeTable.tableId,
    );

    movedReservations.push(moved);
  }

  return movedReservations;
}

// בוחרת ומבצעת העברה בהתאם לסוג ההזמנה והמקומות הזמינים.
async function relocateAffectedReservation(
  reservation,
  blockedSeatId,
  connection,
) {
  if (!connection) {
    throw new Error("A transaction connection is required.");
  }

  const relatedReservations = await getRelatedSeatReservations(
    reservation,
    connection,
  );

  if (relatedReservations.length === 0) {
    throw new Error("Reservation details have changed.");
  }

  const isGroupReservation = relatedReservations.length > 1;

  const isTableBlocking =
    reservation.tableId != null &&
    Number(reservation.tableId) === Number(blockedSeatId);

  // העדפת כיסא חלופי באותו שולחן.
  if (!isTableBlocking) {
    const alternativeSeats = await getAvailableAlternativeSeats(
      reservation,
      connection,
    );

    for (const seat of alternativeSeats) {
      const isAvailable = await validateAlternativeSeat(
        reservation,
        seat.seatId,
        connection,
        reservation.tableId,
      );

      if (isAvailable) {
        const moved = await moveReservationToSeat(
          reservation,
          seat.seatId,
          connection,
          reservation.tableId,
        );

        return {
          action: "moved",
          movedReservations: [moved],
        };
      }

      throw new Error("Seat availability has changed. Please try again.");
    }
  }

  // העברת קבוצה בשלמותה לשולחן חלופי.
  if (isGroupReservation) {
    const alternativeTables = await getAlternativeTables(
      reservation,
      relatedReservations.length,
      connection,
    );

    if (alternativeTables.length > 0) {
      const movedReservations = await moveGroupReservationToTable(
        reservation,
        relatedReservations,
        alternativeTables[0],
        connection,
      );

      return {
        action: "moved",
        movedReservations,
      };
    }
  } else {
    // העברת הזמנה אישית למקום אחר מאותו סוג.
    const alternativeSeats = await getAlternativeIndividualSeats(
      reservation,
      connection,
      isTableBlocking ? blockedSeatId : null,
    );

    for (const seat of alternativeSeats) {
      const isAvailable = await validateAlternativeSeat(
        reservation,
        seat.seatId,
        connection,
        seat.tableId,
      );

      if (isAvailable) {
        const moved = await moveReservationToSeat(
          reservation,
          seat.seatId,
          connection,
          seat.tableId,
        );

        return {
          action: "moved",
          movedReservations: [moved],
        };
      }

      throw new Error("Seat availability has changed. Please try again.");
    }
  }

  const cancelledReservations = await cancelAffectedReservations(
    reservation,
    relatedReservations,
    connection,
  );

  return {
    action: "cancelled",
    cancelledReservations,
  };
}

// מבטלת הזמנות מושפעות מחסימה כאשר אין חלופה מתאימה.
async function cancelAffectedReservations(
  reservation,
  relatedReservations,
  connection,
) {
  if (!connection) {
    throw new Error("A transaction connection is required.");
  }

  if (!relatedReservations.length) {
    throw new Error("No reservations found for cancellation.");
  }

  const cancelledReservations = [];

  const orderedReservations = [...relatedReservations].sort(
    (a, b) => Number(a.reservationId) - Number(b.reservationId),
  );

  for (const related of orderedReservations) {
    const result = await doQuery(
      `UPDATE seat_reservation
       SET status = 'cancelled'
       WHERE reservationId = ?
         AND userId = ?
         AND seatId = ?
         AND reservationDate = ?
         AND startTime = ?
         AND endTime = ?
         AND LOWER(status) NOT IN ('cancelled', 'canceled')
         AND TIMESTAMP(reservationDate, endTime) > ?`,
      [
        related.reservationId,
        related.userId,
        related.seatId,
        reservation.reservationDate,
        reservation.startTime,
        reservation.endTime,
        getLibraryDateTime().sqlDateTime,
      ],
      connection,
    );

    if (result.affectedRows !== 1) {
      throw new Error("Failed to cancel affected reservation.");
    }

    cancelledReservations.push({
      reservationId: related.reservationId,
      userId: related.userId,
      seatId: related.seatId,
      reservationDate: reservation.reservationDate,
      startTime: reservation.startTime,
      endTime: reservation.endTime,
      cancellationReason:
        "The reserved seat was blocked due to maintenance or a technical issue, and no suitable alternative was available.",
    });
  }

  return cancelledReservations;
}

// יוצרת הצעות לממתינים עבור מקומות שהתפנו בעקבות חסימה.
async function offerReleasedSeatsAfterBlocking(
  movedReservations,
  cancelledReservations,
  connection,
) {
  if (!connection) {
    throw new Error("A transaction connection is required.");
  }

  const releasedSeats = [
    ...movedReservations.map((reservation) => ({
      ...reservation,
      seatId: reservation.previousSeatId,
    })),
    ...cancelledReservations,
  ];

  const offers = [];

  for (const reservation of releasedSeats) {
    const offer = await createSeatOfferInTransaction(
      connection,
      reservation.seatId,
      reservation.reservationDate,
      reservation.startTime,
      reservation.endTime,
    );

    if (offer) {
      offers.push(offer);
    }
  }

  return offers;
}

// עדכון הזמנות שהגיעו לשעת הסיום לסטטוס completed.
async function completeFinishedReservations() {
  return withTransaction(async (connection) => {
    const now = getLibraryDateTime().sqlDateTime;
    const rows = await doQuery(
      `SELECT reservationId, userId, seatId,
      (SELECT s.tableId FROM seat s WHERE s.seatId = seat_reservation.seatId) AS tableId,
      DATE_FORMAT(reservationDate, '%Y-%m-%d') AS reservationDate, startTime, endTime
      FROM seat_reservation WHERE LOWER(status) IN ('occupied', 'confirmed', 'active')
      AND TIMESTAMP(reservationDate, endTime) <= ? ORDER BY reservationId FOR UPDATE`,
      [now],
      connection,
    );
    const result = await doQuery(
      `UPDATE seat_reservation SET status = 'completed'
      WHERE LOWER(status) IN ('occupied', 'confirmed', 'active')
      AND TIMESTAMP(reservationDate, endTime) <= ?`,
      [now],
      connection,
    );
    if (result.affectedRows !== rows.length)
      throw new Error("Completion count changed");
    // איחוד סיום הזמנות לפי המשתמש, השולחן וחלון הזמן.
    const groups = new Map();
    for (const row of rows) {
      const key =
        row.tableId != null && row.userId != null
          ? JSON.stringify([
              row.userId,
              row.tableId,
              row.reservationDate,
              row.startTime,
              row.endTime,
            ])
          : `reservation-${row.reservationId}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    for (const group of groups.values()) {
      const row = group[0];
      const seats = group
        .map((item) => Number(item.seatId))
        .sort((a, b) => a - b);
      await addSystemLog(
        row.userId,
        "RESERVATION_COMPLETED",
        `${seats.length > 1 ? "Seats" : "Seat"} ${seats.join(", ")} · ${row.reservationDate} · ${row.startTime.slice(0, 5)}–${row.endTime.slice(0, 5)}`,
        connection,
      );
    }
    return result;
  });
}

// שליפת כלל ההזמנות או הזמנות לתאריך מסוים עבור הספרנית.
async function getAllReservations(reservationDate = null) {
  try {
    const sql = `
      SELECT
        sr.reservationId,
        sr.userId,
        sr.seatId,
        DATE_FORMAT(
          sr.reservationDate,
          '%Y-%m-%d'
        ) AS reservationDate,
        TIME_FORMAT(
          sr.startTime,
          '%H:%i:%s'
        ) AS startTime,
        TIME_FORMAT(
          sr.endTime,
          '%H:%i:%s'
        ) AS endTime,
        CASE
          WHEN LOWER(sr.status) IN ('occupied', 'confirmed', 'active')
            AND TIMESTAMP(sr.reservationDate, sr.endTime) <= ?
          THEN 'completed'
          ELSE sr.status
        END AS status,
        u.fullName,
        u.email,
        u.phone,
        s.location,
        s.type AS seatType,
        s.tableId
      FROM seat_reservation AS sr
      LEFT JOIN user AS u
        ON sr.userId = u.userId
      LEFT JOIN seat AS s
        ON sr.seatId = s.seatId
      ${reservationDate ? "WHERE sr.reservationDate = ?" : ""}
      ORDER BY
        sr.reservationDate DESC,
        sr.startTime ASC,
        sr.reservationId ASC
    `;

    const reservations = await doQuery(sql, [
      getLibraryDateTime().sqlDateTime,
      ...(reservationDate ? [reservationDate] : []),
    ]);

    return {
      success: true,
      data: reservations,
    };
  } catch (error) {
    console.error("Error fetching all reservations:", error);

    return {
      success: false,
      message: "Failed to fetch all reservations",
    };
  }
}
/*
---------------------------------------------------------
getReservationsByUser

תפקיד:
מחזירה רק את הזמנות המשתמש המחובר.
---------------------------------------------------------
*/
async function getReservationsByUser(userId) {
  try {
    const sql = `
  SELECT
    sr.reservationId,
    sr.userId,
    sr.seatId,
    DATE_FORMAT(sr.reservationDate, '%Y-%m-%d') AS reservationDate,
    TIME_FORMAT(sr.startTime, '%H:%i:%s') AS startTime,
    TIME_FORMAT(sr.endTime, '%H:%i:%s') AS endTime,
    CASE
      WHEN LOWER(sr.status) IN ('occupied', 'confirmed', 'active')
        AND TIMESTAMP(sr.reservationDate, sr.endTime) <= ?
      THEN 'completed'
      ELSE sr.status
    END AS status,
    s.location
  FROM seat_reservation AS sr
  LEFT JOIN seat AS s
    ON sr.seatId = s.seatId
  WHERE sr.userId = ?
  ORDER BY
    sr.reservationDate DESC,
    sr.startTime ASC
`;

    const reservations = await doQuery(sql, [
      getLibraryDateTime().sqlDateTime,
      userId,
    ]);

    return {
      success: true,
      data: reservations,
    };
  } catch (error) {
    console.error("Error fetching user reservations:", error);

    return {
      success: false,
      message: "Failed to fetch user reservations",
    };
  }
}

/*
---------------------------------------------------------
cancelReservation

תפקיד:
מבטלת הזמנה של משתמש רק אם שעת ההתחלה
עדיין לא הגיעה לפי שעון ישראל.
---------------------------------------------------------
*/
async function cancelReservation(reservationId, userId) {
  try {
    const transactionResult = await withTransaction(async (connection) => {
      // 1. נעילת המשתמש
      await connection.query(
        `SELECT userId
           FROM user
           WHERE userId = ?
           FOR UPDATE`,
        [userId],
      );

      // 2. איתור הכיסא המשויך להזמנה
      const [initialReservations] = await connection.query(
        `SELECT seatId
           FROM seat_reservation
           WHERE reservationId = ?
             AND userId = ?
           LIMIT 1`,
        [reservationId, userId],
      );

      if (initialReservations.length === 0) {
        return {
          success: false,
          notFound: true,
          message: "Reservation not found",
        };
      }

      const seatId = initialReservations[0].seatId;

      // נעילת שולחן האב והכיסא לפני הביטול.
      await getSeatForUpdate(seatId, connection);

      // 4. שליפה ונעילה של ההזמנה
      const [reservations] = await connection.query(
        `SELECT
             reservationId,
             seatId,
             DATE_FORMAT(
               reservationDate, '%Y-%m-%d'
             ) AS reservationDate,
             TIME_FORMAT(
               startTime, '%H:%i:%s'
             ) AS startTime,
             TIME_FORMAT(
               endTime, '%H:%i:%s'
             ) AS endTime,
             status
           FROM seat_reservation
           WHERE reservationId = ?
             AND userId = ?
           LIMIT 1
           FOR UPDATE`,
        [reservationId, userId],
      );

      if (reservations.length === 0) {
        return {
          success: false,
          notFound: true,
          message: "Reservation not found",
        };
      }

      const reservation = reservations[0];

      // 5. בדיקה שההזמנה לא בוטלה בעבר
      if (
        ["cancelled", "canceled"].includes(
          String(reservation.status).toLowerCase(),
        )
      ) {
        return {
          success: false,
          alreadyCancelled: true,
          message: "Reservation is already cancelled",
        };
      }

      const reservationDate = normalizeDate(reservation.reservationDate);

      const reservationStartTime = normalizeTime(reservation.startTime);

      const reservationEndTime = normalizeTime(reservation.endTime);

      const libraryNow = getLibraryDateTime();

      const reservationStartKey = `${reservationDate}T${reservationStartTime?.slice(0, 5)}`;

      // 6. מניעת ביטול לאחר שעת ההתחלה
      if (
        !reservationDate ||
        !reservationStartTime ||
        String(reservation.status).toLowerCase() === "completed" ||
        reservationStartKey <= libraryNow.dateTimeKey
      ) {
        return {
          success: false,
          cancellationClosed: true,
          message:
            "This reservation can no longer be cancelled because its start time has arrived",
        };
      }

      // 7. ביטול ההזמנה
      const [result] = await connection.query(
        `UPDATE seat_reservation
     SET status = 'cancelled'
     WHERE reservationId = ?
       AND userId = ?
       AND LOWER(status) NOT IN (
         'cancelled', 'canceled', 'completed'
       )
       AND TIMESTAMP(reservationDate, startTime) > ?`,
        [reservationId, userId, getLibraryDateTime().sqlDateTime],
      );

      if (result.affectedRows !== 1) {
        return {
          success: false,
          cancellationClosed: true,
          message: "This reservation can no longer be cancelled.",
        };
      }

      // 8. יצירת הצעה באותה טרנזקציה
      const offer = await createSeatOfferInTransaction(
        connection,
        reservation.seatId,
        reservationDate,
        reservationStartTime,
        reservationEndTime,
      );

      await addSystemLog(
        userId,
        "RESERVATION_CANCELLED",
        `Seat ${reservation.seatId} · ${reservationDate} · ${reservationStartTime.slice(0, 5)}–${reservationEndTime.slice(0, 5)}`,
        connection,
      );

      return {
        success: true,
        offer,
        data: {
          reservationId,
          seatId: reservation.seatId,
          reservationDate,
          startTime: reservationStartTime,
          endTime: reservationEndTime,
          isToday: reservationDate === libraryNow.date,
        },
      };
    });

    if (!transactionResult.success) {
      return transactionResult;
    }

    // בשלב זה הטרנזקציה כבר הסתיימה בהצלחה
    const { data, offer } = transactionResult;

    // 9. שליחת התראה לממתין לאחר COMMIT
    if (offer) {
      try {
        await notifySeatOffer(offer);
      } catch (notificationError) {
        console.error(
          "Offer saved, but notification failed:",
          notificationError,
        );
      }
    }

    // 10. שליחת מייל ביטול למשתמש לאחר COMMIT
    try {
      const users = await doQuery(
        `SELECT email, fullName
         FROM user
         WHERE userId = ?`,
        [userId],
      );

      if (users.length > 0) {
        const user = users[0];

        await sendSeatCancellationEmail(
          user.email,
          user.fullName,
          {
            reservationDate: data.reservationDate,
            startTime: data.startTime,
            endTime: data.endTime,
            seatId: data.seatId,
          },
          false,
        );
      }
    } catch (emailError) {
      console.error("Reservation cancelled, but email failed:", emailError);
    }

    return {
      success: true,
      data,
    };
  } catch (error) {
    console.error("Error while cancelling reservation:", error);

    return {
      success: false,
      message: "Failed to cancel reservation",
    };
  }
}
/*
---------------------------------------------------------
cancelReservationByLibrarian

תפקיד:
מאפשרת לספרנית לבצע ביטול חריג בכל שלב,
כולל העברת סיבת ביטול אופציונלית.
---------------------------------------------------------
*/
async function cancelReservationByLibrarian(
  reservationId,
  cancellationReason = "",
) {
  try {
    const transactionResult = await withTransaction(async (connection) => {
      // 1. איתור המשתמש והכיסא המשויכים להזמנה
      const [initialReservations] = await connection.query(
        `SELECT userId, seatId
           FROM seat_reservation
           WHERE reservationId = ?
           LIMIT 1`,
        [reservationId],
      );

      if (initialReservations.length === 0) {
        return {
          success: false,
          notFound: true,
          message: "Reservation not found",
        };
      }

      const { userId, seatId } = initialReservations[0];

      // 2. נעילת המשתמש בעל ההזמנה
      await connection.query(
        `SELECT userId
           FROM user
           WHERE userId = ?
           FOR UPDATE`,
        [userId],
      );

      // נעילת שולחן האב והכיסא לפני הביטול.
      await getSeatForUpdate(seatId, connection);

      // 4. שליפה ונעילה של ההזמנה
      const [reservations] = await connection.query(
        `SELECT
             reservationId,
             userId,
             seatId,
             DATE_FORMAT(
               reservationDate, '%Y-%m-%d'
             ) AS reservationDate,
             TIME_FORMAT(
               startTime, '%H:%i:%s'
             ) AS startTime,
             TIME_FORMAT(
               endTime, '%H:%i:%s'
             ) AS endTime,
             status
           FROM seat_reservation
           WHERE reservationId = ?
           LIMIT 1
           FOR UPDATE`,
        [reservationId],
      );

      if (reservations.length === 0) {
        return {
          success: false,
          notFound: true,
          message: "Reservation not found",
        };
      }

      const reservation = reservations[0];

      // אימות שפרטי ההזמנה לא השתנו לפני נעילתה.
      if (
        Number(reservation.seatId) !== Number(seatId) ||
        Number(reservation.userId) !== Number(userId)
      ) {
        throw new Error("Reservation details have changed. Please try again.");
      }

      // 5. בדיקה שההזמנה לא בוטלה בעבר
      if (
        ["cancelled", "canceled"].includes(
          String(reservation.status).toLowerCase(),
        )
      ) {
        return {
          success: false,
          alreadyCancelled: true,
          message: "Reservation is already cancelled",
        };
      }

      const reservationDate = normalizeDate(reservation.reservationDate);

      const reservationStartTime = normalizeTime(reservation.startTime);

      const reservationEndTime = normalizeTime(reservation.endTime);

      const libraryNow = getLibraryDateTime();

      const reservationEndKey = `${reservationDate}T${reservationEndTime?.slice(0, 5)}`;

      // מניעת ביטול הזמנה שהסתיימה.
      if (
        !reservationDate ||
        !reservationEndTime ||
        String(reservation.status).toLowerCase() === "completed" ||
        reservationEndKey <= libraryNow.dateTimeKey
      ) {
        return {
          success: false,
          cancellationClosed: true,
          message: "Completed reservations cannot be cancelled.",
        };
      }

      // ביטול חריג מותר עד שעת סיום ההזמנה.
      const [result] = await connection.query(
        `UPDATE seat_reservation
     SET status = 'cancelled'
     WHERE reservationId = ?
       AND LOWER(status) NOT IN (
         'cancelled', 'canceled', 'completed'
       )
       AND TIMESTAMP(reservationDate, endTime) > ?`,
        [reservationId, getLibraryDateTime().sqlDateTime],
      );

      if (result.affectedRows !== 1) {
        return {
          success: false,
          cancellationClosed: true,
          message: "This reservation can no longer be cancelled.",
        };
      }

      // 7. יצירת הצעה לממתין באותה טרנזקציה
      const offer = await createSeatOfferInTransaction(
        connection,
        reservation.seatId,
        reservationDate,
        reservationStartTime,
        reservationEndTime,
      );

      await addSystemLog(
        userId,
        "RESERVATION_CANCELLED",
        `Seat ${reservation.seatId} · ${reservationDate} · ${reservationStartTime.slice(0, 5)}–${reservationEndTime.slice(0, 5)}`,
        connection,
      );

      return {
        success: true,
        offer,
        data: {
          reservationId,
          userId: reservation.userId,
          seatId: reservation.seatId,
          reservationDate,
          startTime: reservationStartTime,
          endTime: reservationEndTime,
          cancellationReason,
        },
      };
    });

    if (!transactionResult.success) {
      return transactionResult;
    }

    // הטרנזקציה הסתיימה בהצלחה
    const { data, offer } = transactionResult;

    // 8. שליחת התראה לממתין לאחר COMMIT
    if (offer) {
      try {
        await notifySeatOffer(offer);
      } catch (notificationError) {
        console.error(
          "Offer saved, but notification failed:",
          notificationError,
        );
      }
    }

    // 9. שליחת מייל ביטול לבעל ההזמנה
    try {
      const users = await doQuery(
        `SELECT email, fullName
         FROM user
         WHERE userId = ?`,
        [data.userId],
      );

      if (users.length > 0) {
        const user = users[0];

        await sendSeatCancellationEmail(
          user.email,
          user.fullName,
          {
            reservationDate: data.reservationDate,
            startTime: data.startTime,
            endTime: data.endTime,
            seatId: data.seatId,
          },
          true,
          cancellationReason,
        );
      }
    } catch (emailError) {
      console.error("Reservation cancelled, but email failed:", emailError);
    }

    return {
      success: true,
      data,
    };
  } catch (error) {
    console.error("Error while librarian cancels reservation:", error);

    return {
      success: false,
      message: "Failed to cancel reservation",
    };
  }
}

/*
---------------------------------------------------------
getReservationById

תפקיד:
שולפת הזמנה אחת לפי המזהה שלה.
---------------------------------------------------------
*/
async function getReservationById(reservationId) {
  try {
    const sql = `
      SELECT
        sr.reservationId,
        sr.userId,
        sr.seatId,
        DATE_FORMAT(
          sr.reservationDate,
          '%Y-%m-%d'
        ) AS reservationDate,
        TIME_FORMAT(
          sr.startTime,
          '%H:%i:%s'
        ) AS startTime,
        TIME_FORMAT(
          sr.endTime,
          '%H:%i:%s'
        ) AS endTime,
        sr.status,
        u.email AS userEmail,
        u.fullName AS userFullName
      FROM seat_reservation AS sr
      LEFT JOIN user AS u
        ON sr.userId = u.userId
      WHERE sr.reservationId = ?
      LIMIT 1
    `;

    const reservations = await doQuery(sql, [reservationId]);

    if (reservations.length === 0) {
      return {
        success: false,
        notFound: true,
        message: "Reservation not found",
      };
    }

    return {
      success: true,
      data: reservations[0],
    };
  } catch (error) {
    console.error("Error fetching reservation by ID:", error);

    return {
      success: false,
      message: "Failed to fetch reservation",
    };
  }
}

/**
 * שולף את כל ההזמנות הפעילות שהשעה שלהן מסתיימת בעוד 15 דקות בדיוק
 */
const getReservationsEndingIn15Minutes = async () => {
  try {
    const sql = `
      SELECT 
        r.reservationId,
        r.userId,
        r.seatId,
        u.email AS userEmail,
        u.fullName
      FROM seat_reservation r
      JOIN user u ON r.userId = u.userId
      WHERE r.status = 'occupied'
        AND r.reservationDate = CURDATE()
        AND TIME_FORMAT(r.endTime, '%H:%i') = TIME_FORMAT(DATE_ADD(NOW(), INTERVAL 15 MINUTE), '%H:%i')
    `;

    const rows = await doQuery(sql);
    return { success: true, data: rows };
  } catch (error) {
    console.error("Error fetching reservations ending soon:", error);
    return { success: false, error: error.message };
  }
};

/*
---------------------------------------------------------
getAllTimeSlotsAvailability

תפקיד:
מחזירה את כל חלונות הזמן העתידיים שעדיין ניתן
לבחור עבור התאריך המבוקש.
---------------------------------------------------------
*/
async function getAllTimeSlotsAvailability(date) {
  try {
    if (!isValidDate(date)) {
      return {
        success: false,
        invalidDate: true,
        message: "Invalid reservation date",
      };
    }

    const libraryNow = getLibraryDateTime();

    // מניעת הצגת חלונות זמן בתאריכים שעברו
    if (date < libraryNow.date) {
      return {
        success: true,
        data: [],
      };
    }

    // קבלת חלונות הזמן בהתאם ליום בשבוע
    const availableSlots = getReservationTimeSlots(date);

    // סינון חלונות זמן ששעת ההתחלה שלהם כבר הגיעה
    const validSlots = availableSlots.filter((slot) => {
      const startTime = slot.split(" - ")[0];

      if (
        date === libraryNow.date &&
        normalizeTime(startTime) <= normalizeTime(libraryNow.time)
      ) {
        return false;
      }

      return true;
    });

    return {
      success: true,
      data: validSlots,
    };
  } catch (error) {
    console.error("Error fetching reservation time slots:", error);

    return {
      success: false,
      message: "Failed to fetch reservation time slots",
    };
  }
}

/*
getTodayReservationsCount

תפקיד:
מחזירה את סך כל הזמנות הכיסאות הפעילות להיום (שלא בוטלו).
*/
async function getTodayReservationsCount(date = getLibraryDateTime().date) {
  const sql = `
    SELECT COUNT(*) AS count
    FROM seat_reservation
    WHERE reservationDate = ?
      AND LOWER(status) NOT IN ('cancelled', 'canceled')
  `;

  const result = await doQuery(sql, [date]);
  return Number(result[0]?.count) || 0;
}

/*
getHourlyReservationsForToday

תפקיד:
מחזירה את כמות ההזמנות המרכזת לפי חלונות זמן להיום.
*/
async function getHourlyReservationsForToday(date = getLibraryDateTime().date) {
  const sql = `
    SELECT
      TIME_FORMAT(startTime, '%H:%i') AS startTime,
      TIME_FORMAT(endTime, '%H:%i') AS endTime,
      COUNT(*) AS booked
    FROM seat_reservation
    WHERE reservationDate = ?
      AND LOWER(status) NOT IN ('cancelled', 'canceled')
    GROUP BY startTime, endTime
    ORDER BY startTime ASC
  `;

  return await doQuery(sql, [date]);
}
/*
getRecentTodayReservations

תפקיד:
מחזירה את רשימת ההזמנות האחרונות שבוצעו להיום לצורך הצגת פעילות.
*/
async function getRecentTodayReservations() {
  const sql = `
    SELECT
      reservationId,
      seatId,
      startTime,
      endTime,
      status
    FROM seat_reservation
    WHERE reservationDate = CURDATE()
    ORDER BY startTime ASC
    LIMIT 5
  `;
  return await doQuery(sql);
}

module.exports = {
  reserveSeat,
  reserveGroupSeats,
  getAffectedSeatReservations,
  getRelatedSeatReservations,
  getAvailableAlternativeSeats,
  getAlternativeTables,
  getAlternativeIndividualSeats,
  relocateAffectedReservation,
  offerReleasedSeatsAfterBlocking,
  completeFinishedReservations,
  getAllReservations,
  getReservationsByUser,
  getReservationById,
  cancelReservation,
  cancelReservationByLibrarian,
  getAllTimeSlotsAvailability,
  getReservationsEndingIn15Minutes,
  getRecentTodayReservations,
  getTodayReservationsCount,
  getHourlyReservationsForToday,
};
