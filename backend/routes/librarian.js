/*
=========================================================
librarian.js

תיאור הקובץ:
Routes עבור דשבורד הספרנית.

הקובץ אחראי על:
- שליפת סטטיסטיקות מרכזיות ממסד הנתונים (דרך שכבת השאלתות).
- חישוב זמני היום לפי חלונות זמן.
- חישוב מספר המקומות הזמינים בכל חלון.
- החזרת פעילות יומית אחרונה.
- הגבלת הגישה למשתמשת בעלת הרשאה ספרנית.
=========================================================
*/

const express = require("express");
const { requireLibrarian } = require("../middleware/auth");

const {
  getTodayReservationsCount,
  getHourlyReservationsForToday,
} = require("../database/queries/reservationQueries");
const {
  getOverdueLoansCount,
  getAllLoansListForLibrarian,
  getActiveLoansListForLibrarian,
  returnBookByLibrarian,
} = require("../database/queries/loanQueries");
const {
  getBlockedSeatsCount,
  getMapSeatsByTimeSlot,
} = require("../database/queries/seatQueries");

const { getLibraryDateTime } = require("../utils/formatters");

const { getReservationTimeSlots } = require("../utils/libraryHours");
const {
  getUnreadLibrarianMessagesCount,
  getRecentTodayMessages,
} = require("../database/queries/messageQueries");

const { getTodayActivity } = require("../database/queries/systemLogQueries");
const router = express.Router();

// חישוב הזמנות וזמינות לפי חלונות הפעילות של הספרייה.
async function buildDashboardTimeSlots(libraryNow, hourlyReservationsResult) {
  const slots = getReservationTimeSlots(libraryNow.date);
  const currentTime = libraryNow.time.slice(0, 5);

  return Promise.all(
    slots.map(async (slot) => {
      const [startTime, endTime] = slot.split(" - ");

      const matchingResult = hourlyReservationsResult.find(
        (reservationSlot) =>
          reservationSlot.startTime === startTime &&
          reservationSlot.endTime === endTime,
      );

      const booked = Number(matchingResult?.booked) || 0;

      const status =
        endTime <= currentTime
          ? "ended"
          : startTime <= currentTime
            ? "in-progress"
            : "upcoming";

      if (status === "ended") {
        return {
          startTime,
          endTime,
          booked,
          available: null,
          status,
        };
      }

      const mapResult = await getMapSeatsByTimeSlot(
        libraryNow.date,
        startTime,
        endTime,
      );

      if (!mapResult.success) {
        throw new Error("Failed to calculate seat availability");
      }

      const available = mapResult.map.filter(
        (seat) =>
          ["seat", "single-seat", "computer-seat"].includes(seat.type) &&
          seat.status === "available",
      ).length;

      return {
        startTime,
        endTime,
        booked,
        available,
        status,
      };
    }),
  );
}

/*
---------------------------------------------------------
Route: GET /api/librarian/dashboard-stats

תפקיד:
מחזיר את כל נתוני דשבורד הספרנית ממקור אחד.

הנתונים כוללים:
- מספר הזמנות היום.
- הזמנות לפי חלון זמן.
- מספר מקומות זמינים בכל חלון.
- השאלות פעילות (כלליות) וספרים באיחור.
- הודעות שלא נקראו.
- כיסאות חסומים.
- פעילות היום.
---------------------------------------------------------
*/
router.get("/dashboard-stats", requireLibrarian, async (req, res) => {
  try {
    const libraryNow = getLibraryDateTime();
    /*
      כל השאילתות שאינן תלויות זו בזו מופעלות
      במקביל כדי לקצר את זמן טעינת הדשבורד.
      */
    const [
      todayReservations,
      activeLoansList,
      overdueBooks,
      unreadMessages,
      blockedSeats,
      hourlyReservationsResult,
      todayReservationsActivity,
      todayMessagesActivity,
    ] = await Promise.all([
      getTodayReservationsCount(libraryNow.date),
      getActiveLoansListForLibrarian(),
      getOverdueLoansCount(),
      getUnreadLibrarianMessagesCount(),
      getBlockedSeatsCount(),
      getHourlyReservationsForToday(libraryNow.date),
      getTodayActivity(libraryNow.date),
      getRecentTodayMessages(libraryNow.date),
    ]);

    const activeLoans = activeLoansList.length;

    /*
      ---------------------------------------------------
      hourlyReservations

      תפקיד:
      בונה את כל חלונות הזמן, גם אם אין בהם הזמנות,
      ומחשב את מספר המקומות הפנויים בכל חלון.
      ---------------------------------------------------
      */
    const hourlyReservations = await buildDashboardTimeSlots(
      libraryNow,
      hourlyReservationsResult,
    );

    /*
      ---------------------------------------------------
      todayActivity

      תפקיד:
      מאחדת את ההזמנות וההודעות האחרונות
      לרשימת פעילות אחת.
      ---------------------------------------------------
      */
    const todayActivity = [
      ...todayReservationsActivity,
      ...todayMessagesActivity,
    ]
      .sort(
        (a, b) =>
          Number(b.eventTime) - Number(a.eventTime) ||
          b.id.localeCompare(a.id, undefined, { numeric: true }),
      )
      .slice(0, 5);

    return res.status(200).json({
      success: true,
      stats: {
        activeLoans,
        activeLoansList,
        overdueBooks,
        unreadMessages,
        blockedSeats,
        todayReservations,
        hourlyReservations,
        todayActivity,
      },
    });
  } catch (error) {
    console.error("Failed to load librarian dashboard stats:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to load librarian dashboard stats",
    });
  }
});

/*
---------------------------------------------------------
Route: PATCH /api/librarian/loans/:loanId/return

תפקיד:
מעדכן את סטטוס ההשאלה ל-'returned' ומחזיר את הספר למלאי באופן דינמי.
---------------------------------------------------------
*/
router.patch("/loans/:loanId/return", requireLibrarian, async (req, res) => {
  try {
    const { loanId } = req.params;
    const result = await returnBookByLibrarian(loanId);

    return res.status(result.statusCode).json(result);
  } catch (error) {
    console.error("Error in return route:", error);
    return res
      .status(500)
      .json({ success: false, message: "Internal server error" });
  }
});

/*
---------------------------------------------------------
Route: GET /api/librarian/all-loans

תפקיד:
מחזיר את כל ההשאלות במערכת עבור דף ניהול ההשאלות,
כולל תמיכה בסינון אופציונלי לפי תאריך ושעה.
---------------------------------------------------------
*/
router.get("/all-loans", requireLibrarian, async (req, res) => {
  try {
    const { date, time } = req.query;
    const allLoans = await getAllLoansListForLibrarian(date, time);

    return res.status(200).json({
      success: true,
      loans: allLoans,
    });
  } catch (error) {
    console.error("Failed to load all loans:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load all loans",
    });
  }
});
module.exports = router;
