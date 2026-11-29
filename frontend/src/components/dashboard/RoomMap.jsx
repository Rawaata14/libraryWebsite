/*
=========================================================
RoomMap.jsx

תיאור הקובץ:
קומפוננטת עטיפה למפת הספרייה.

הקומפוננטה אחראית על:
- טעינת פריטי המפה מה-Backend.
- רענון זמינות המושבים לפי תאריך ושעה.
- שמירת פריטי המפה במקור State מרכזי.
- העברת פעולות ונתונים ל-LibraryMap.
=========================================================
*/

import { useCallback, useContext, useEffect, useState, useRef } from "react";
import PropTypes from "prop-types";
import axios from "axios";
import { useLocation } from "react-router-dom";

import { AuthContext } from "../../context/AuthContext";
import { buildApiUrl } from "../../config/api";
import LibraryMap from "../map/LibraryMap";

/*
---------------------------------------------------------
RoomMap

תפקיד:
טוענת את מפת הספרייה ומחברת אותה למצב המשתמש,
לתאריך ולשעת ההזמנה שנבחרו.
---------------------------------------------------------
*/
export default function RoomMap({
  selectedSeatId = null,
  onSeatSelect,
  onItemsChange,
  selectedDate = "",
  selectedTime = "",
  onConnectionErrorChange,
  onMapLoaded,
  readOnly = false,
}) {
  const { isLibrarian } = useContext(AuthContext);
  const location = useLocation();

  const isManagementMapPage =
    location.pathname === "/map" || location.pathname === "/admin/map";

  const canManageMap = isLibrarian && isManagementMapPage;

  const [items, setItems] = useState([]);
  const mapRequestId = useRef(0);
  const [isConnectionError, setIsConnectionError] = useState(false);
  const [internalSelectedSeatId, setInternalSelectedSeatId] =
    useState(selectedSeatId);

  /*
  ---------------------------------------------------------
  סנכרון המושב הנבחר

  תפקיד:
  מעדכן את הבחירה הפנימית כאשר הקומפוננטה האב
  משנה את selectedSeatId.
  ---------------------------------------------------------
  */
  useEffect(() => {
    setInternalSelectedSeatId(selectedSeatId);
  }, [selectedSeatId]);

  /*
  ---------------------------------------------------------
  handleSeatSelect

  תפקיד:
  שומרת את מזהה המושב שנבחר ומעבירה את פרטי
  המושב לקומפוננטה האב.
  ---------------------------------------------------------
  */
  const handleSeatSelect = useCallback(
    (seatData) => {
      if (readOnly) return;
      // טיפול במקרה שבו מתקבל ישירות אובייקט או מזהה (מספר/מחרוזת)
      let targetItem = null;

      if (typeof seatData === "object" && seatData !== null) {
        targetItem = seatData;
      } else if (seatData !== null && seatData !== undefined) {
        targetItem = items.find(
          (item) => String(item.seatId ?? item.id) === String(seatData),
        );
      }

      const newSeatId = targetItem
        ? (targetItem.seatId ?? targetItem.id)
        : null;

      setInternalSelectedSeatId(newSeatId);

      if (onSeatSelect) {
        onSeatSelect(targetItem);
      }
    },
    [onSeatSelect, items, readOnly],
  );

  /*
  ---------------------------------------------------------
  fetchSeats

  תפקיד:
  טוענת מהשרת את פריטי המפה ואת מצב זמינות המושבים
  לפי התאריך והשעה שנבחרו.

  useCallback:
  שומרת על אותה הפניה לפונקציה כל עוד התאריך
  והשעה לא השתנו.
  ---------------------------------------------------------
  */
  const fetchSeats = useCallback(async () => {
    const requestId = ++mapRequestId.current;

    try {
      const response = await axios.get(buildApiUrl("/seats/get-map"), {
        params: {
          date: selectedDate || undefined,
          time: selectedTime || undefined,
        },
        withCredentials: true,
      });

      if (requestId !== mapRequestId.current) return;

      const mapData =
        response.data.map ||
        (Array.isArray(response.data) ? response.data : []);

      setItems(mapData);
      onItemsChange?.(mapData);

      onMapLoaded?.({
        date: selectedDate,
        time: selectedTime,
        items: mapData,
      });

      setIsConnectionError(false);
      onConnectionErrorChange?.(false);
    } catch (error) {
      if (requestId !== mapRequestId.current) return;

      console.error("Error fetching library map:", error);

      onMapLoaded?.(null);

      setIsConnectionError(true);
      onConnectionErrorChange?.(true);
    }
  }, [
    selectedDate,
    selectedTime,
    onItemsChange,
    onConnectionErrorChange,
    onMapLoaded,
  ]);

  /*
  ---------------------------------------------------------
  טעינת המפה

  תפקיד:
  טוענת מחדש את המפה בכל פעם שהתאריך או השעה
  משתנים באמצעות fetchSeats המעודכנת.
  ---------------------------------------------------------
  */
  useEffect(() => {
    onMapLoaded?.(null);

    fetchSeats();

    // רענון אוטומטי רק מחוץ למצב עריכת המפה.
    const intervalId = canManageMap ? null : setInterval(fetchSeats, 10000);

    return () => {
      if (intervalId !== null) {
        clearInterval(intervalId);
      }

      mapRequestId.current += 1;
    };
  }, [fetchSeats, onMapLoaded, canManageMap]);

  return (
    <>
      {isConnectionError && !selectedSeatId && (
        <div
          role="alert"
          style={{
            backgroundColor: "#fff3cd",
            color: "#856404",
            padding: "12px",
            borderRadius: "8px",
            marginBottom: "12px",
            textAlign: "center",
          }}
        >
          Connection lost. Seat availability may be outdated. Please wait for
          the connection to be restored.
        </div>
      )}
      <LibraryMap
        isLibrarian={canManageMap}
        items={items}
        setItems={setItems}
        fetchLatestSeats={fetchSeats}
        selectedSeatId={internalSelectedSeatId}
        onSeatSelect={handleSeatSelect}
        readOnly={readOnly}
      />
    </>
  );
}

RoomMap.propTypes = {
  selectedSeatId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
  onSeatSelect: PropTypes.func,
  onItemsChange: PropTypes.func,
  selectedDate: PropTypes.string,
  selectedTime: PropTypes.string,
  onConnectionErrorChange: PropTypes.func,
  onMapLoaded: PropTypes.func,
  readOnly: PropTypes.bool,
};
