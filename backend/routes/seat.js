/*
=========================================================
seat.js

תיאור הקובץ:
נתבי (Routes) ה-API האחראים על ניהול מפת הישיבה בספרייה.

אחריות:
- שמירת מפת הכיסאות (הוספה גורפת או עדכון של כיסאות קיימים) – מוגן ע"י הרשאת ספרנית.
- שליפת מפת הכיסאות והסטטוס שלהם לפי תאריך וטווח שעות נבחר.
- מחיקת כיסא ספציפי מהמערכת – מוגן ע"י הרשאת ספרנית.
- עדכון סטטוס או פרטי כיסא (למשל חסימה/שחרור מקומות ישיבה) – מוגן ע"י הרשאת ספרנית.
=========================================================
*/

const express = require("express");

const seatQueries = require("../database/queries/seatQueries");
const reservationQueries = require("../database/queries/reservationQueries");
const { requireLibrarian } = require("../middleware/auth");

const router = express.Router();
const { saveMap } = require("../database/queries/mapWriteQueries");

// Route for saving the seat map
router.post("/save-map", requireLibrarian, async (req, res) => {
  try {
    const idMap = await saveMap(req.body);
    return res.status(201).json({ message: "Map saved successfully", idMap });
  } catch (error) {
    const code =
      error.statusCode ||
      (["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes(error.code)
        ? 409
        : 500);
    if (code === 500) console.error("Error saving map:", error);
    return res.status(code).json({
      message: error.statusCode
        ? error.message
        : code === 409
          ? "Map changed. Please retry."
          : "Failed to save map.",
    });
  }
});

// Route for fetching the seat map by date and time slot
router.get("/get-map", async (req, res) => {
  try {
    // 1. מקבלים את התאריך והשעה מה-Frontend
    const { date, time } = req.query;

    let startTime = null;
    let endTime = null;

    // 2. השרת מפצל את המחרוזת של השעה ל-startTime ו-endTime
    if (time && time.includes(" - ")) {
      const parts = time.split(" - ");
      startTime = parts[0];
      endTime = parts[1];
    }

    // 3. קוראים לפונקציה החדשה ב-Queries עם הנתונים המעובדים
    const result = await seatQueries.getMapSeatsByTimeSlot(
      date,
      startTime,
      endTime,
      req.session?.user?.userId ?? null,
    );

    if (result.success) {
      res.set("Cache-Control", "private, no-store");
      res.status(200).json({ map: result.map });
    } else {
      res.status(500).json({ message: "Failed to fetch seat map" });
    }
  } catch (error) {
    console.error("Error in fetching seat map:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

// Preview removal before the librarian confirms.
router.get("/removal-preview/:seatId", requireLibrarian, async (req, res) => {
  try {
    const id = Number(req.params.seatId);
    if (!Number.isSafeInteger(id) || id <= 0)
      return res.status(400).json({ message: "Invalid seat ID" });
    return res.json({
      success: true,
      ...(await seatQueries.getRemovalPreview(id)),
    });
  } catch (error) {
    return res
      .status(409)
      .json({ message: "Unable to preview removal. Refresh the map." });
  }
});
// Route for deleting a seat
router.delete("/delete-seat/:seatId", requireLibrarian, async (req, res) => {
  try {
    const result = await seatQueries.deleteSeat(
      Number(req.params.seatId),
      req.body?.token,
    );
    if (!result.success)
      return res
        .status(result.conflict ? 409 : 400)
        .json({ message: result.message });
    return res.status(200).json({
      message: "Seat deleted successfully",
      movedCount: result.movedReservations.length,
      cancelledCount: result.cancelledReservations.length,
      generalizedCount: result.requeuedOffers.length,
      cancelledBookCount: result.cancelledBookEntries.length,
    });
  } catch (error) {
    const code =
      error.statusCode ||
      ([
        "ER_ROW_IS_REFERENCED_2",
        "ER_LOCK_DEADLOCK",
        "ER_LOCK_WAIT_TIMEOUT",
      ].includes(error.code)
        ? 409
        : 500);
    return res.status(code).json({
      message: error.statusCode
        ? error.message
        : code === 409
          ? "This item has related records or is being updated."
          : "Failed to delete item.",
    });
  }
});

// שליפת הזמנות שיושפעו מחסימת מקום.
router.get(
  "/affected-reservations/:seatId",
  requireLibrarian,
  async (req, res) => {
    try {
      const seatId = Number(req.params.seatId);

      if (!Number.isSafeInteger(seatId) || seatId <= 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid seat ID",
        });
      }

      const reservations =
        await reservationQueries.getAffectedSeatReservations(seatId);

      // זיהוי יתר הכיסאות בכל הזמנה מושפעת.
      const affectedReservations = [];
      const processedReservationIds = new Set();

      for (const reservation of reservations) {
        if (processedReservationIds.has(reservation.reservationId)) {
          continue;
        }

        const relatedReservations =
          await reservationQueries.getRelatedSeatReservations(reservation);

        // סימון כל רשומות ההזמנה כדי למנוע טיפול כפול.
        for (const related of relatedReservations) {
          processedReservationIds.add(related.reservationId);
        }

        const isTableBlocking =
          reservation.tableId != null && Number(reservation.tableId) === seatId;

        let alternativeSeats = isTableBlocking
          ? []
          : await reservationQueries.getAvailableAlternativeSeats(reservation);

        // חיפוש מקום אישי חלופי כאשר אין כיסא פנוי באותו שולחן.
        if (relatedReservations.length === 1 && alternativeSeats.length === 0) {
          alternativeSeats =
            await reservationQueries.getAlternativeIndividualSeats(
              reservation,
              null,
              isTableBlocking ? seatId : null,
            );
        }

        const alternativeTables =
          relatedReservations.length > 1 && alternativeSeats.length === 0
            ? await reservationQueries.getAlternativeTables(
                reservation,
                relatedReservations.length,
              )
            : [];

        affectedReservations.push({
          ...reservation,
          isGroupReservation: relatedReservations.length > 1,
          groupSize: relatedReservations.length,
          relatedReservations,
          alternativeSeats,
          hasAlternativeSeat: alternativeSeats.length > 0,
          alternativeTables,
          hasAlternativeTable: alternativeTables.length > 0,
        });
      }

      return res.status(200).json({
        success: true,
        count: affectedReservations.length,
        reservations: affectedReservations,
      });
    } catch (error) {
      console.error("Error fetching affected reservations:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to fetch affected reservations",
      });
    }
  },
);

// Route for updating a seat's status (e.g. blocking/unblocking)
router.put("/status/:seatId", requireLibrarian, async (req, res) => {
  try {
    const seatId = Number(req.params.seatId);
    const { status } = req.body ?? {};

    if (!Number.isSafeInteger(seatId) || seatId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid seat ID",
      });
    }

    if (!["blocked", "available"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid seat status",
      });
    }

    const result = await seatQueries.updateSeat(seatId, { status });

    if (result.success) {
      return res.status(200).json({
        success: true,
        message: "Seat status updated successfully",
        movedReservations: result.movedReservations ?? [],
        cancelledReservations: result.cancelledReservations ?? [],
        movedCount: result.movedReservations?.length ?? 0,
        cancelledCount: result.cancelledReservations?.length ?? 0,
        requeuedOffersCount: result.requeuedOffers?.length ?? 0,
      });
    }

    const statusCode =
      result.message === "Seat not found" ? 404 : result.conflict ? 409 : 500;

    return res.status(statusCode).json({
      success: false,
      message: result.message || "Failed to update seat status",
    });
  } catch (error) {
    console.error("Error in updating seat status:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

module.exports = router;
