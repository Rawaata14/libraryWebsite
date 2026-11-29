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

// Route for saving the seat map
router.post("/save-map", requireLibrarian, async (req, res) => {
  try {
    console.log("Received seat map data:", req.body);

    const seatsArray = req.body;
    const results = [];
    for (const seatDetails of seatsArray) {
      let result;
      if (!seatDetails.seatId) {
        result = await seatQueries.addSeat(seatDetails);
      } else {
        // שמירת פרטי המקום ללא שינוי סטטוס החסימה.
        const { status, ...mapDetails } = seatDetails;

        result = await seatQueries.updateSeat(seatDetails.seatId, mapDetails);
      }
      results.push(result);
    }
    if (results.every((r) => r.success)) {
      res.status(201).json({
        message: "Map saved successfully",
        data: results.map((r) => r.data),
      });
    } else {
      res.status(500).json({ message: "Failed to save some seats" });
    }
  } catch (error) {
    console.error("Error in saving seat map:", error);
    res.status(500).json({ message: "Internal server error" });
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

// Route for deleting a seat
router.delete("/delete-seat/:seatId", requireLibrarian, async (req, res) => {
  try {
    const seatId = req.params.seatId;
    const result = await seatQueries.deleteSeat(seatId);
    if (result.success) {
      res.status(200).json({ message: "Seat deleted successfully" });
    } else {
      res.status(500).json({ message: "Failed to delete seat" });
    }
  } catch (error) {
    console.error("Error in deleting seat:", error);
    res.status(500).json({ message: "Internal server error" });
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
