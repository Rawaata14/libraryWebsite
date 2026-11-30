/*
=========================================================
mapService.js

תיאור הקובץ:
מרכז את בקשות ה-API הקשורות לעריכת מפת הספרייה.

השירות אחראי על:
- מחיקת פריט קיים מהמפה.
- שמירת כל מבנה המפה בשרת.

הקובץ מפריד את תקשורת השרת מלוגיקת React
ומשתמש בכתובת ה-API המרכזית של הפרויקט.
=========================================================
*/

import axios from "axios";

import { buildApiUrl } from "../config/api";

/*
---------------------------------------------------------
deleteMapItem

תפקיד:
מוחקת מהשרת פריט מפה קיים לפי מזהה המושב.
---------------------------------------------------------
*/
export const deleteMapItem = async (seatId, token) => {
  return axios.delete(buildApiUrl(`/seats/delete-seat/${seatId}`), {
    data: { token },
    withCredentials: true,
  });
};

/*
---------------------------------------------------------
updateSeatStatus

תפקיד:
מעדכן את הסטטוס של כיסא מסוים (למשל blocked או available) בשרת.
---------------------------------------------------------
*/
export const updateSeatStatus = async (seatId, status) => {
  return axios.put(
    buildApiUrl(`/seats/status/${seatId}`),
    { status },
    {
      headers: {
        "Content-Type": "application/json",
      },
      withCredentials: true,
    },
  );
};

// שולפת את ההזמנות שיושפעו מחסימת המקום.
export const getAffectedReservations = async (seatId) => {
  return axios.get(buildApiUrl(`/seats/affected-reservations/${seatId}`), {
    withCredentials: true,
  });
};

/*
---------------------------------------------------------
saveLibraryMap

תפקיד:
שולחת לשרת את כל פריטי המפה לשמירה.

פריטים זמניים נשלחים ללא seatId כדי שהשרת
יוכל ליצור עבורם מזהה קבוע.
---------------------------------------------------------
*/
export const saveLibraryMap = async (items) => {
  const itemsToSave = items.map(
    ({ seatId, type, location, x, y, rotation, tableId }) => ({
      seatId,
      type,
      location,
      x: Number(x),
      y: Number(y),
      rotation: Number(rotation || 0),
      tableId: tableId ?? null,
    }),
  );

  return axios.post(buildApiUrl("/seats/save-map"), itemsToSave, {
    headers: {
      "Content-Type": "application/json",
    },
    withCredentials: true,
  });
};

// Fetch the current removal impact for confirmation.
export const getRemovalPreview = (seatId) =>
  axios.get(buildApiUrl(`/seats/removal-preview/${seatId}`), {
    withCredentials: true,
  });
