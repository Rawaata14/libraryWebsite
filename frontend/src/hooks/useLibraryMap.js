import { useFeedback } from "../context/FeedbackContext";
/*
=========================================================
useLibraryMap.js

תיאור הקובץ:
Custom Hook המרכז את מצב ולוגיקת עריכת מפת הספרייה.

ה-Hook אחראי על:
- בחירת סוג ומיקום של פריט חדש.
- הוספה ומחיקה של פריטים.
- חסימה וסיבוב של פריטים.
- שמירת המפה ורענונה מהשרת.
- ביטול שינויים וחזרה למצב הקודם.

פעולות הגרירה מנוהלות דרך useMapDragging.
=========================================================
*/

import { useState, useEffect } from "react";

import useMapDragging from "./useMapDragging";

import {
  deleteMapItem,
  updateSeatStatus,
  saveLibraryMap,
  getAffectedReservations,
} from "../services/mapService";

import { getAvailablePositionInZone, mapZones } from "../utils/mapUtils";

/*
---------------------------------------------------------
useLibraryMap

תפקיד:
מספק לקומפוננטת LibraryMap את הנתונים
והפעולות הדרושים להצגה ולעריכת המפה.
---------------------------------------------------------
*/
export default function useLibraryMap({
  items,
  setItems,
  selectedSeatId,
  onSeatSelect,
  fetchLatestSeats,
}) {
  const { notify, requestConfirmation } = useFeedback();
  const [newItemType, setNewItemType] = useState("seat");
  const [newItemPlacement, setNewItemPlacement] = useState(mapZones[0].id);

  // שמירת עותק גיבוי של המצב המקורי לצורך ביטול שינויים
  const [initialItems, setInitialItems] = useState([]);
  const [blockingPreview, setBlockingPreview] = useState(null);
  const [blockingLoading, setBlockingLoading] = useState(false);
  const [blockingError, setBlockingError] = useState("");
  const [blockingResult, setBlockingResult] = useState(null);

  // בכל פעם שהפריטים נטענים מחדש מהשרת, נעעדכן גם את הגיבוי המקורי
  useEffect(() => {
    if (items.length > 0 && initialItems.length === 0) {
      setInitialItems(JSON.parse(JSON.stringify(items)));
    }
  }, [items, initialItems.length]);

  const selectedItem = items.find((item) => item.seatId === selectedSeatId);

  const {
    mapRef,
    hoveredZoneId,
    setDraggingItemId,
    handleMapPointerMove,
    stopDragging,
    handleMapPointerLeave,
    updateItemPosition,
  } = useMapDragging({
    items,
    setItems,
  });

  /*
  ---------------------------------------------------------
  cancelChanges

  תפקיד:
  מחזיר את פריטי המפה למצבם המקורי שהיה לפני
  השינויים הלא שמורים.
  ---------------------------------------------------------
  */
  const cancelChanges = async () => {
    const userConfirmed = await requestConfirmation(
      "Discard all unsaved map changes?",
    );

    if (!userConfirmed) {
      return;
    }

    setItems(JSON.parse(JSON.stringify(initialItems)));
    onSeatSelect(null);
  };

  /*
  ---------------------------------------------------------
  addItem
  ---------------------------------------------------------
  */
  const addItem = () => {
    const zone = mapZones.find(
      (currentZone) => currentZone.id === newItemPlacement,
    );

    if (!zone) {
      return;
    }

    const generatedId = `temp-${Date.now()}`;
    const availablePosition = getAvailablePositionInZone(zone, items);

    const newItem = {
      seatId: generatedId,
      type: newItemType,
      x: availablePosition.x,
      y: availablePosition.y,
      rotation: 0,
      status: "available",
      ownStatus: "available",
      reservable: ["seat-to-add", "single-seat", "computer-seat"].includes(
        newItemType,
      ),
      location: zone.id,
    };

    setItems((previousItems) => [...previousItems, newItem]);

    onSeatSelect({
      id: generatedId,
      status: newItem.status,
      location: newItem.location,
    });
  };

  /*
  ---------------------------------------------------------
  deleteItem
  ---------------------------------------------------------
  */
  const deleteItem = async () => {
    if (!selectedSeatId) {
      return;
    }

    if (String(selectedSeatId).startsWith("temp-")) {
      setItems((previousItems) =>
        previousItems.filter((item) => item.seatId !== selectedSeatId),
      );

      onSeatSelect(null);
      return;
    }

    const userConfirmed = await requestConfirmation(
      "Permanently delete this item from the database?",
    );

    if (!userConfirmed) {
      return;
    }

    try {
      const response = await deleteMapItem(selectedSeatId);

      if (response.status === 200 || response.status === 204) {
        setItems((previousItems) =>
          previousItems.filter((item) => item.seatId !== selectedSeatId),
        );

        onSeatSelect(null);
        notify.success("Item deleted successfully.");
      } else {
        notify.error("Failed to delete the item.");
      }
    } catch (error) {
      console.error("Error deleting map item:", error);
      notify.error("An error occurred while deleting the item.");
    }
  };

  // מעדכנת את סטטוס המקום לאחר אישור השרת.
  const applySeatStatus = async (seatId, newStatus) => {
    const response = await updateSeatStatus(seatId, newStatus);

    if (response.status !== 200 || response.data.success !== true) {
      throw new Error("Failed to update seat status.");
    }

    const updateItems = (previousItems) =>
      previousItems.map((item) =>
        item.seatId === seatId
          ? {
              ...item,
              status: newStatus,
              ownStatus: newStatus,
            }
          : item,
      );

    setItems(updateItems);
    setInitialItems(updateItems);

    return response.data;
  };

  // מציגה את ההזמנות המושפעות לפני אישור החסימה.
  const toggleBlockItem = async () => {
    if (!selectedSeatId || blockingLoading || blockingPreview) {
      return;
    }

    if (String(selectedSeatId).startsWith("temp-")) {
      notify.warning("Please save the seat before changing its status.");
      return;
    }

    const currentItem = items.find((item) => item.seatId === selectedSeatId);

    if (!currentItem) return;

    document.activeElement?.blur();
    setBlockingLoading(true);
    setBlockingError("");
    setBlockingResult(null);

    try {
      if ((currentItem.ownStatus ?? currentItem.status) === "blocked") {
        await applySeatStatus(currentItem.seatId, "available");

        setBlockingResult({
          status: "available",
        });

        return;
      }

      const response = await getAffectedReservations(currentItem.seatId);

      if (response.data.success !== true) {
        throw new Error("Failed to fetch affected reservations.");
      }

      setBlockingPreview({
        seatId: currentItem.seatId,
        type: currentItem.type,
        location: currentItem.location,
        reservations: response.data.reservations ?? [],
      });
    } catch (error) {
      setBlockingError(
        error.response?.data?.message ||
          "Failed to check or update seat status.",
      );
    } finally {
      setBlockingLoading(false);
    }
  };

  // מבצעת חסימה רק לאחר אישור הספרנית.
  const confirmBlocking = async () => {
    if (!blockingPreview || blockingLoading) return;

    document.activeElement?.blur();

    setBlockingLoading(true);
    setBlockingError("");

    try {
      const result = await applySeatStatus(blockingPreview.seatId, "blocked");

      setBlockingPreview(null);

      setBlockingResult({
        ...result,
        status: "blocked",
      });
    } catch (error) {
      setBlockingError(
        error.response?.data?.message || "Failed to block the seat.",
      );

      if (error.response?.status === 409) {
        setBlockingPreview(null);
      }
    } finally {
      setBlockingLoading(false);
    }
  };

  const cancelBlocking = () => {
    if (blockingLoading) return;

    setBlockingPreview(null);
    setBlockingError("");
  };

  const closeBlockingResult = () => {
    setBlockingResult(null);
  };

  const clearBlockingError = () => {
    setBlockingError("");
  };

  /*
  ---------------------------------------------------------
  rotateSelectedItem
  ---------------------------------------------------------
  */
  const rotateSelectedItem = () => {
    if (!selectedSeatId) {
      return;
    }

    setItems((previousItems) =>
      previousItems.map((item) =>
        item.seatId === selectedSeatId
          ? {
              ...item,
              rotation: ((item.rotation || 0) + 90) % 360,
            }
          : item,
      ),
    );
  };

  /*
  ---------------------------------------------------------
  handleItemSelect
  ---------------------------------------------------------
  */
  const handleItemSelect = (seatId) => {
    const clickedItem = items.find((item) => item.seatId === seatId);

    if (!clickedItem) {
      return;
    }

    onSeatSelect({
      id: clickedItem.seatId,
      status: clickedItem.status,
      location: clickedItem.location,
      type: clickedItem.type,
      tableId: clickedItem.tableId,
      isReservedByCurrentUser: clickedItem.isReservedByCurrentUser === true,
    });
  };

  /*
  ---------------------------------------------------------
  saveMap

  תפקיד:
  שומרת את מבנה המפה בשרת, מעדכנת את הגיבוי המקומי
  ומרעננת את הפריטים לאחר שמירה מוצלחת.
  ---------------------------------------------------------
  */
  const saveMap = async () => {
    try {
      const response = await saveLibraryMap(items);

      if (response.status !== 200 && response.status !== 201) {
        notify.error("Failed to save map. Please try again.");
        return;
      }

      notify.success("Map saved successfully!");

      // לאחר שמירה מוצלחת, מעדכנים את הגיבוי כך שהמצב החדש יהפוך למצב המקורי החדש
      setInitialItems(JSON.parse(JSON.stringify(items)));

      onSeatSelect(null);

      if (fetchLatestSeats) {
        await fetchLatestSeats();
      }
    } catch (error) {
      console.error("Error saving library map:", error);
      notify.error("An error occurred while saving the map. Please try again.");
    }
  };

  return {
    mapRef,
    selectedItem,
    newItemType,
    setNewItemType,
    newItemPlacement,
    setNewItemPlacement,
    hoveredZoneId,
    setDraggingItemId,
    addItem,
    deleteItem,
    toggleBlockItem,
    blockingPreview,
    blockingLoading,
    blockingError,
    blockingResult,
    confirmBlocking,
    cancelBlocking,
    closeBlockingResult,
    clearBlockingError,
    rotateSelectedItem,
    handleItemSelect,
    handleMapPointerMove,
    stopDragging,
    handleMapPointerLeave,
    updateItemPosition,
    saveMap,
    cancelChanges,
  };
}
