/*
=========================================================
emailService.js

תיאור הקובץ:
שכבת השירות האחראית על שליחת הודעות דוא"ל (Emails) במערכת דרך Nodemailer.

אחריות:
- הגדרת ה-Transporter המרכזית לחיבור לשרת הדוא"ל.
- ניקוי והמרת תווי HTML מסוכנים למניעת פגיעויות (פונקציית escapeHtml).
- שליחת מיילים אופציונלית כך שכשל בשליחה אינו מפיל תהליכים ראשיים.
- שליחת מיילי ברכה למשתמשים חדשים שנרשמו למערכת.
- שליחת אישורי הזמנה וביטול עבור מקומות ישיבה בספרייה.
- שליחת אישורי השאלת ספרים למשתמשים.
=========================================================
*/
const nodemailer = require("nodemailer");

// הגדרת ה-Transporter המרכזית למערכת
const transporter = nodemailer.createTransport({
  service: "gmail", // או הגדרות ה-SMTP שלך
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

/*
---------------------------------------------------------
escapeHtml

תפקיד:
ממירה תווים מיוחדים לערכים בטוחים לשילוב בתוך תוכן HTML של מייל.
---------------------------------------------------------
*/
function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

/*
---------------------------------------------------------
sendOptionalEmail

תפקיד:
שולחת מייל באופן אופציונלי כך שכשל בשליחה אינו מפיל את התהליך הראשי.
---------------------------------------------------------
*/
async function sendOptionalEmail(toEmail, subject, htmlMessage, textMessage) {
  if (!toEmail) {
    return {
      success: false,
      skipped: true,
      error: "The user does not have an email address.",
    };
  }

  try {
    const mailOptions = {
      from: `"Library Management System" <${process.env.EMAIL_USER}>`,
      to: toEmail,
      subject: subject,
      html: htmlMessage,
      text: textMessage,
    };

    await transporter.sendMail(mailOptions);
    return { success: true };
  } catch (error) {
    console.error("Email was not sent:", error);
    return { success: false, error: error.message };
  }
}

/*
---------------------------------------------------------
sendWelcomeEmail

תפקיד:
שולחת מייל ברכה רשמי למשתמש שנרשם לאחרונה למערכת.
---------------------------------------------------------
*/
async function sendWelcomeEmail(userEmail, fullName) {
  try {
    const mailOptions = {
      from: `"Library Management System" <${process.env.EMAIL_USER}>`,
      to: userEmail,
      subject: "Welcome to the Library Management System! 📚",
      html: `
        <div dir="ltr" style="font-family: Arial, sans-serif; text-align: left; color: #333;">
          <h2>Hello ${fullName},</h2>
          <p>We are thrilled to have you join our system!</p>
          <p>From now on, you can enjoy a variety of library services: searching for books, reserving study seats, tracking your active loans, and more.</p>
          <br>
          <p>Best regards,</p>
          <p><b>The Library Team</b></p>
        </div>
      `,
    };

    await transporter.sendMail(mailOptions);
    console.log(`Welcome email sent successfully to: ${userEmail}`);
    return true;
  } catch (error) {
    console.error("Error sending welcome email:", error);
    return false;
  }
}

/*
---------------------------------------------------------
sendSeatReservationEmail

תפקיד:
שולחת אישור הזמנת מקום ישיבה עם פרטי ההזמנה.
---------------------------------------------------------
*/

async function sendSeatReservationEmail(userEmail, fullName, reservation) {
  try {
    const isGroupReservation =
      Array.isArray(reservation.seatIds) && reservation.seatIds.length > 0;

    const seatDetails = isGroupReservation
      ? `<li><b>Table ID:</b> ${escapeHtml(reservation.tableId)}</li>
         <li><b>Seats:</b> ${reservation.seatIds
           .map((id) => escapeHtml(id))
           .join(", ")}</li>`
      : `<li><b>Seat ID / Location:</b> ${escapeHtml(
          reservation.seatId ?? reservation.location ?? "N/A",
        )}</li>`;

    const mailOptions = {
      from: `"Library Management System" <${process.env.EMAIL_USER}>`,
      to: userEmail,
      subject: isGroupReservation
        ? "Group Reservation Confirmation"
        : "Seat Reservation Confirmation",
      html: `
        <div dir="ltr" style="font-family: Arial, sans-serif; color: #333;">
          <h2>Hello ${escapeHtml(fullName)},</h2>
          <p>Your ${
            isGroupReservation ? "group reservation has" : "seat has"
          } been successfully reserved!</p>

          <p><b>Reservation Details:</b></p>
          <ul>
            <li><b>Date:</b> ${escapeHtml(reservation.reservationDate)}</li>
            <li><b>Time:</b> ${escapeHtml(reservation.startTime)} -
              ${escapeHtml(reservation.endTime)}</li>
            ${seatDetails}
          </ul>

          <p>Best regards,</p>
          <p><b>The Library Team</b></p>
        </div>
      `,
    };

    await transporter.sendMail(mailOptions);

    console.log(`Reservation email sent successfully to: ${userEmail}`);
    return true;
  } catch (error) {
    console.error("Error sending reservation email:", error);
    return false;
  }
}

/*
---------------------------------------------------------
sendBookLoanEmail

תפקיד:
שולחת אישור השאלת/הזמנת ספר עם פרטי הספר.
---------------------------------------------------------
*/
async function sendBookLoanEmail(userEmail, fullName, bookDetails) {
  try {
    const mailOptions = {
      from: `"Library Management System" <${process.env.EMAIL_USER}>`,
      to: userEmail,
      subject: "Book Loan Confirmation 📚",
      html: `
        <div dir="ltr" style="font-family: Arial, sans-serif; text-align: left; color: #333;">
          <h2>Hello ${fullName},</h2>
          <p>You have successfully borrowed a book!</p>
          <p><b>Book Details:</b></p>
          <ul>
            <li><b>Book Title:</b> ${bookDetails.title || bookDetails.bookTitle || "Library Book"}</li>
            <li><b>Due Date:</b> ${bookDetails.dueDate || "Please check your dashboard for return details"}</li>
          </ul>
          <br>
          <p>Best regards,</p>
          <p><b>The Library Team</b></p>
        </div>
      `,
    };

    await transporter.sendMail(mailOptions);
    console.log(`Book loan email sent successfully to: ${userEmail}`);
    return true;
  } catch (error) {
    console.error("Error sending book loan email:", error);
    return false;
  }
}

/*
---------------------------------------------------------
sendSeatCancellationEmail

תפקיד:
שולחת הודעת אישור על ביטול הזמנת מקום ישיבה (מותאם למבטל).
---------------------------------------------------------
*/
async function sendSeatCancellationEmail(
  userEmail,
  fullName,
  reservation,
  cancelledByLibrarian = false,
  cancellationReason = "",
) {
  try {
    const subject = cancelledByLibrarian
      ? "Seat Reservation Cancelled by Librarian ❌"
      : "Seat Reservation Cancellation ❌";

    const messageText = cancelledByLibrarian
      ? "Your seat reservation has been cancelled by the library administration."
      : "Your seat reservation has been successfully cancelled.";

    const mailOptions = {
      from: `"Library Management System" <${process.env.EMAIL_USER}>`,
      to: userEmail,
      subject: subject,
      html: `
        <div dir="ltr" style="font-family: Arial, sans-serif; text-align: left; color: #333;">
          <h2>Hello ${fullName},</h2>
          <p>${messageText}</p>
          <p><b>Cancelled Reservation Details:</b></p>
          <ul>
            <li><b>Date:</b> ${reservation.reservationDate}</li>
            <li><b>Time:</b> ${reservation.startTime} - ${reservation.endTime}</li>
            <li><b>Seat ID:</b> ${reservation.seatId || "N/A"}</li>
          </ul>
          <br>
          <p>Best regards,</p>
          <p><b>The Library Team</b></p>
        </div>
      `,
    };

    await transporter.sendMail(mailOptions);
    console.log(`Seat cancellation email sent successfully to: ${userEmail}`);
    return true;
  } catch (error) {
    console.error("Error sending seat cancellation email:", error);
    return false;
  }
}

// שולחת מייל על העברה או ביטול הזמנה בעקבות חסימת מקום.
async function sendSeatBlockingUpdateEmail(
  userEmail,
  fullName,
  message,
  isCancelled,
) {
  const subject = isCancelled
    ? "Library Reservation Cancelled"
    : "Library Reservation Updated";

  const htmlMessage = `
    <div dir="ltr" style="font-family: Arial, sans-serif; color: #333;">
      <h2>Hello ${escapeHtml(fullName)},</h2>
      <p>${escapeHtml(message)}</p>
      <p>Please check your account for updated reservation details.</p>
      <p>We apologize for the inconvenience.</p>
      <p>Best regards,</p>
      <p><b>The Library Team</b></p>
    </div>
  `;

  const textMessage = `Hello ${fullName},

${message}

Please check your account for updated reservation details.
We apologize for the inconvenience.

The Library Team`;

  return sendOptionalEmail(userEmail, subject, htmlMessage, textMessage);
}

/*
---------------------------------------------------------
sendSeatWaitingListOfferEmail

תפקיד:
שולחת התראה למשתמש שהתפנה מקום בספרייה וההצעה ממתינה לו.
---------------------------------------------------------
*/
async function sendSeatWaitingListOfferEmail(
  userEmail,
  fullName,
  offerDetails,
) {
  const subject = "A Library Seat is Available for You! 🪑✨";

  const htmlMessage = `
    <div dir="ltr" style="font-family: Arial, sans-serif; text-align: left; color: #333;">
      <h2>Hello ${escapeHtml(fullName)},</h2>
      <p>Good news! A seat has become available for you in the library queue.</p>
      <p><b>Reservation Details:</b></p>
      <ul>
        <li><b>Date:</b> ${escapeHtml(offerDetails.requestedDate)}</li>
        <li><b>Time:</b> ${escapeHtml(offerDetails.requestedStartTime)} - ${escapeHtml(offerDetails.requestedEndTime)}</li>
        <li><b>Expires At:</b> ${escapeHtml(offerDetails.offerExpiresAt || "Please check your dashboard")}</li>
      </ul>
      <p>Please log in to your account and go to your <b>My Waiting Lists</b> page to claim your seat before the offer expires.</p>
      <br>
      <p>Best regards,</p>
      <p><b>The Library Team</b></p>
    </div>
  `;

  const textMessage = `Hello ${fullName}, A library seat is available for you on ${offerDetails.requestedDate} from ${offerDetails.requestedStartTime} to ${offerDetails.requestedEndTime}. Please check your dashboard to claim it.`;

  return sendOptionalEmail(userEmail, subject, htmlMessage, textMessage);
}

/*
---------------------------------------------------------
sendPasswordResetEmail

תפקיד:
שולחת למשתמש קישור זמני לשחזור הסיסמה.
---------------------------------------------------------
*/
async function sendPasswordResetEmail(userEmail, token) {
  /*
בחירת כתובת האתר עבור קישור שחזור הסיסמה.

אם מוגדרת כתובת ייעודית לשחזור סיסמה,
נעשה שימוש בה.

אחרת, נעשה שימוש בכתובת האתר הרגילה.
*/
  const frontendUrl =
    process.env.PASSWORD_RESET_URL || process.env.FRONTEND_URL;

  if (!frontendUrl) {
    throw new Error("Password reset URL is not configured");
  }

  const resetLink = `${frontendUrl.replace(/\/$/, "")}/reset-password?token=${encodeURIComponent(token)}`;

  const mailOptions = {
    from: `"Library Management System" <${process.env.EMAIL_USER}>`,
    to: userEmail,
    subject: "Reset Your Library Account Password",
    text:
      `You requested a password reset.\n\n` +
      `Use this link to set a new password:\n${resetLink}\n\n` +
      `This link expires in 30 minutes.\n` +
      `If you did not request this, you can ignore this email.`,
    html: `
      <div style="font-family: Arial, sans-serif; color: #333;">
        <h2>Password Reset</h2>
        <p>You requested to reset your library account password.</p>
        <p>
          <a href="${escapeHtml(resetLink)}">
            Reset My Password
          </a>
        </p>
        <p>This link expires in 30 minutes.</p>
        <p>If you did not request this, you can ignore this email.</p>
      </div>
    `,
  };

  await transporter.sendMail(mailOptions);

  return true;
}

module.exports = {
  escapeHtml,
  sendOptionalEmail,
  sendWelcomeEmail,
  sendSeatReservationEmail,
  sendBookLoanEmail,
  sendSeatCancellationEmail,
  sendSeatWaitingListOfferEmail,
  sendSeatBlockingUpdateEmail,
  sendPasswordResetEmail,
};
