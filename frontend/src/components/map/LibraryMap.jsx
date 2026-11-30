/*
=========================================================
LibraryMap.jsx

תיאור הקובץ:
רכיב התצוגה של מפת הספרייה האינטראקטיבית.

הקומפוננטה אחראית על:
- הצגת סרגל כלי הניהול לספרנית.
- הצגת רקע המפה ואזורי הספרייה.
- הצגת פריטי המפה והמושבים.
- קביעה אילו פריטים ניתנים לבחירה.
- הצגת פרטי הפריט הנבחר במצב ניהול.

מצב העריכה והפעולות מנוהלים באמצעות:
useLibraryMap
=========================================================
*/

import PropTypes from "prop-types";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Alert,
  CircularProgress,
} from "@mui/material";
import MapItem from "./MapItem";
import MapToolbar from "./MapToolbar";
import useLibraryMap from "../../hooks/useLibraryMap";
import { mapZones } from "../../utils/mapUtils";
import { seatPropType } from "../../propTypes/seatPropTypes";
import receptionImage from "../../assets/icons/reception.png";

/*
---------------------------------------------------------
RESERVABLE_ITEM_TYPES

תפקיד:
מגדיר אילו סוגי פריטים במפה מייצגים מקומות
ישיבה שניתן להזמין.

שולחנות ועמדת הקבלה אינם נכללים ברשימה.
---------------------------------------------------------
*/
const RESERVABLE_ITEM_TYPES = [
  "seat",
  "seat-to-add",
  "single-seat",
  "computer-seat",
  "table-4",
  "table-8",
];

/*
---------------------------------------------------------
LibraryMap

תפקיד:
מחברת בין לוגיקת המפה שב-Hook לבין רכיבי
התצוגה של המפה.
---------------------------------------------------------
*/
export default function LibraryMap({
  isLibrarian = true,
  items = [],
  setItems,
  onSeatSelect,
  fetchLatestSeats,
  selectedSeatId,
  readOnly = false,
}) {
  const {
    mapRef,
    availableTables,
    selectedTableId,
    setSelectedTableId,
    isSaving,
    selectedItem,
    newItemType,
    setNewItemType,
    newItemPlacement,
    setNewItemPlacement,
    hoveredZoneId,
    setDraggingItemId,
    addItem,
    deleteItem,
    removalPreview,
    removalResult,
    removalLoading,
    removalError,
    confirmRemoval,
    cancelRemoval,
    closeRemovalResult,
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
    cancelChanges,
    saveMap,
  } = useLibraryMap({
    items,
    setItems,
    selectedSeatId,
    onSeatSelect,
    fetchLatestSeats,
  });

  const handleMapClick = (event) => {
    if (!isLibrarian) {
      return;
    }

    // אין לבטל בחירה בעת לחיצה על רהיט
    if (event.target.closest(".mapItemHitArea")) {
      return;
    }

    stopDragging();
    onSeatSelect(null);
  };

  // מחשבת חסימה עצמאית וחסימה בירושה מהשולחן.
  const getEffectiveItemStatus = (item) => {
    if (!isLibrarian) {
      return item.status;
    }

    const ownStatus = item.ownStatus ?? item.status;

    const parentTable =
      item.tableId != null
        ? items.find((table) => String(table.seatId) === String(item.tableId))
        : null;

    const parentStatus = parentTable?.ownStatus ?? parentTable?.status;

    if (ownStatus === "blocked" || parentStatus === "blocked") {
      return "blocked";
    }

    return ownStatus;
  };

  return (
    <div className="dynamicMapWrapper">
      {/*
      =====================================================
      סרגל ניהול המפה

      מוצג רק לספרנית שנמצאת בדף ניהול המפה.
      =====================================================
      */}

      {isLibrarian && (
        <MapToolbar
          availableTables={availableTables}
          selectedTableId={selectedTableId}
          onChangeTable={setSelectedTableId}
          isSaving={isSaving}
          newItemType={newItemType}
          onChangeType={setNewItemType}
          newItemPlacement={newItemPlacement}
          onChangePlacement={setNewItemPlacement}
          mapZones={mapZones}
          onAdd={addItem}
          onDelete={deleteItem}
          onToggleBlock={toggleBlockItem}
          onRotate={rotateSelectedItem}
          hasSelectedItem={Boolean(selectedSeatId)}
          cancelChanges={cancelChanges}
          saveMap={saveMap}
        />
      )}

      {/* ===== מקרא סטטוסים של מקומות הישיבה ===== */}

      <div className="mapLegend" aria-label="Seat status legend">
        <div className="mapLegendItem">
          <span className="mapLegendColor available" aria-hidden="true" />
          <span>Available</span>
        </div>

        <div className="mapLegendItem">
          <span className="mapLegendColor occupied" aria-hidden="true" />
          <span>Occupied</span>
        </div>

        {!isLibrarian && (
          <div className="mapLegendItem">
            <span className="mapLegendColor my-reservation" aria-hidden="true">
              ✓
            </span>
            <span>My Reservation</span>
          </div>
        )}

        <div className="mapLegendItem">
          <span className="mapLegendColor blocked" aria-hidden="true" />
          <span>Blocked</span>
        </div>

        <div className="mapLegendItem">
          <span className="mapLegendColor held" aria-hidden="true" />
          <span>Temporarily Held</span>
        </div>
      </div>

      {/*
      =====================================================
      משטח המפה
      =====================================================
      */}
      <div className="mapScrollContainer">
        <div
          className="dynamicMapCanvas"
          ref={mapRef}
          role="region"
          aria-label="Interactive library seating map"
          onPointerMove={handleMapPointerMove}
          onPointerUp={stopDragging}
          onPointerLeave={handleMapPointerLeave}
          onClick={handleMapClick}
        >
          {/*
        תמונת הרקע משמשת לצורכי עיצוב בלבד.
        המושבים האינטראקטיביים מקבלים תיאור נגיש בנפרד.
        */}
          <img
            src="/images/library-map.png"
            alt=""
            aria-hidden="true"
            className="dynamicMapBackground"
          />

          {/* Decorative reception desk */}
          <img
            src={receptionImage}
            alt=""
            aria-hidden="true"
            className="mapReceptionDesk"
          />

          {/*
        ==================================================
        כותרות אזורי המפה
        ==================================================
        */}

          {mapZones.map((zone) => (
            <div
              key={zone.id}
              className={`mapZoneLabel ${
                hoveredZoneId === zone.id ? "hiddenZoneLabel" : ""
              }`}
              style={{
                left: `${zone.labelX}%`,
                top: `${zone.labelY}%`,
              }}
            >
              {zone.label}
            </div>
          ))}

          {/*
        ==================================================
        פריטי המפה

        משתמש רגיל:
        יכול לבחור רק מקום ישיבה פנוי.

        ספרנית:
        יכולה לבחור כל פריט לצורך עריכה וניהול.
        ==================================================
        */}

          {items.map((item) => {
            const isTable = item.type === "table-4" || item.type === "table-8";

            const isReservableItem = RESERVABLE_ITEM_TYPES.includes(item.type);

            /*
            -------------------------------------------------
            בדיקת אפשרות בחירת הפריט

            ספרנית:
            יכולה לבחור כל פריט לצורך עריכה וניהול.

            משתמש:
            יכול לבחור כל פריט שמייצג מקום ישיבה, כל עוד
            המקום אינו חסום מנהלית.

            מצב available:
            פותח תהליך הזמנה רגיל.

            מצב occupied, reserved או unavailable:
            פותח תהליך הצטרפות לרשימת המתנה.

            מצב blocked:
            אינו ניתן להזמנה או להמתנה.
            -------------------------------------------------
            */
            const effectiveStatus = getEffectiveItemStatus(item);

            const normalizedItemStatus = String(
              effectiveStatus || "",
            ).toLowerCase();

            const isItemClickable =
              !readOnly &&
              !isSaving &&
              (isLibrarian ||
                (isReservableItem &&
                  !["blocked", "held"].includes(normalizedItemStatus)));

            return (
              <div
                key={item.seatId}
                style={{
                  position: "absolute",
                  zIndex: isTable ? 2 : 1,
                  left: 0,
                  top: 0,
                  width: "100%",
                  height: "100%",
                  pointerEvents: "none",
                }}
              >
                <MapItem
                  item={{
                    ...item,
                    status: effectiveStatus,
                  }}
                  isSelected={!readOnly && selectedSeatId === item.seatId}
                  onSelect={handleItemSelect}
                  isLibrarian={isLibrarian}
                  setDraggingItemId={setDraggingItemId}
                  isClickable={isItemClickable}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/*
      =====================================================
      פרטי הפריט הנבחר

      מוצגים רק במצב ניהול מפה.
      =====================================================
      */}

      {isLibrarian && selectedItem && (
        <div className="mapEditPanel">
          <strong>Selected:</strong> {selectedItem.type}
          <p>
            X: {Math.round(selectedItem.x)}%{" | "}
            Y: {Math.round(selectedItem.y)}%{" | "}
            Rotation: {selectedItem.rotation || 0}°{" | "}
            Status: {getEffectiveItemStatus(selectedItem)}
          </p>
          {selectedItem.tableId != null && (
            <p>
              Own status: {selectedItem.ownStatus ?? selectedItem.status}
              {" | "}
              Parent table: #{selectedItem.tableId}
            </p>
          )}
          <p>Drag the item with the mouse to reposition it.</p>
        </div>
      )}
      {isLibrarian && (
        <>
          <Dialog
            open={Boolean(removalPreview)}
            onClose={cancelRemoval}
            disableEscapeKeyDown={removalLoading}
            fullWidth
            maxWidth="sm"
            className="seatBlockingDialog seatRemovalDialog"
            aria-labelledby="seat-removal-title"
          >
            <DialogTitle id="seat-removal-title">Confirm Deletion</DialogTitle>

            <DialogContent dividers>
              {removalPreview && (
                <>
                  <div className="blockingSeatDetails">
                    <strong>
                      {removalPreview.type.startsWith("table")
                        ? "Table"
                        : "Seat"}{" "}
                      #{removalPreview.seatId}
                    </strong>

                    <span>{removalPreview.location}</span>
                  </div>

                  <div className="blockingStatistics">
                    <div>
                      <strong>{removalPreview.reservations.length}</strong>
                      <span>Affected Reservations</span>
                    </div>

                    <div>
                      <strong>
                        {
                          removalPreview.reservations.filter(
                            (reservation) =>
                              reservation.hasAlternativeSeat ||
                              reservation.hasAlternativeTable,
                          ).length
                        }
                      </strong>
                      <span>Alternatives Found</span>
                    </div>

                    <div>
                      <strong>
                        {
                          removalPreview.reservations.filter(
                            (reservation) =>
                              !reservation.hasAlternativeSeat &&
                              !reservation.hasAlternativeTable,
                          ).length
                        }
                      </strong>
                      <span>No Alternative Found</span>
                    </div>
                  </div>

                  {removalPreview.reservations.length === 0 ? (
                    <Alert severity="success">
                      No active or future reservations will be affected.
                    </Alert>
                  ) : (
                    <div className="blockingReservationsList">
                      {removalPreview.reservations.map((reservation) => {
                        const hasAlternative =
                          reservation.hasAlternativeSeat ||
                          reservation.hasAlternativeTable;

                        return (
                          <div
                            key={reservation.reservationId}
                            className="blockingReservationCard"
                          >
                            <div className="blockingReservationHeader">
                              <strong>
                                Reservation #{reservation.reservationId}
                              </strong>

                              <span>
                                {reservation.groupSize > 1
                                  ? `Group · ${reservation.groupSize} seats`
                                  : "Individual"}
                              </span>
                            </div>

                            <p>
                              {reservation.reservationDate}
                              {" | "}
                              {reservation.startTime.slice(0, 5)}
                              {" – "}
                              {reservation.endTime.slice(0, 5)}
                            </p>

                            <p>
                              User #{reservation.userId}
                              {" | "}
                              Seat #{reservation.seatId}
                            </p>

                            <Alert
                              severity={hasAlternative ? "success" : "warning"}
                            >
                              {reservation.hasAlternativeSeat
                                ? `Potential alternative seat: #${reservation.alternativeSeats[0].seatId}`
                                : reservation.hasAlternativeTable
                                  ? `Potential alternative table: #${reservation.alternativeTables[0].tableId}`
                                  : "No suitable alternative found. Reservation may be cancelled."}
                            </Alert>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="blockingResultDetails removalImpactDetails">
                    <div>
                      <span>Assigned chairs to delete</span>
                      <strong>{removalPreview.children}</strong>
                    </div>
                    <div>
                      <span>Seat waiting requests affected</span>
                      <strong>{removalPreview.waitingCount}</strong>
                    </div>
                    <div>
                      <span>Book waiting requests potentially affected</span>
                      <strong>{removalPreview.bookWaitingCount}</strong>
                    </div>
                  </div>
                  <Alert severity="warning" className="blockingInformation">
                    The selected item and its assigned chairs will be removed
                    from the library map. Historical records and active book
                    loans will be preserved.
                  </Alert>
                  <Alert severity="info" className="blockingInformation">
                    Availability will be rechecked before deletion. Reservations
                    may be moved or cancelled. The system will attempt to notify
                    affected users.
                  </Alert>
                </>
              )}

              {removalError && <Alert severity="error">{removalError}</Alert>}
            </DialogContent>

            <DialogActions>
              <Button onClick={cancelRemoval} disabled={removalLoading}>
                Cancel
              </Button>

              <Button
                variant="contained"
                color="error"
                onClick={confirmRemoval}
                disabled={removalLoading}
              >
                {removalLoading ? "Deleting..." : "Confirm Deletion"}
              </Button>
            </DialogActions>
          </Dialog>

          <Dialog
            open={Boolean(removalResult)}
            onClose={closeRemovalResult}
            fullWidth
            maxWidth="sm"
            className="seatBlockingDialog seatRemovalDialog"
            aria-labelledby="seat-removal-result-title"
          >
            <DialogTitle id="seat-removal-result-title">
              Deletion Completed
            </DialogTitle>
            <DialogContent dividers>
              <Alert severity="success">
                The selected item has been successfully deleted.
              </Alert>
              <div className="blockingResultDetails">
                {[
                  ["Deleted items", removalResult?.deletedCount],
                  ["Moved seat reservations", removalResult?.movedCount],
                  [
                    "Cancelled seat reservations",
                    removalResult?.cancelledCount,
                  ],
                  [
                    "Entries moved to general waiting list",
                    removalResult?.generalizedCount,
                  ],
                  [
                    "Cancelled book waiting list entries",
                    removalResult?.cancelledBookCount,
                  ],
                ].map(([label, count]) => (
                  <div key={label}>
                    <span>{label}</span>
                    <strong>{count ?? "—"}</strong>
                  </div>
                ))}
              </div>
            </DialogContent>
            <DialogActions>
              <Button variant="contained" onClick={closeRemovalResult}>
                Done
              </Button>
            </DialogActions>
          </Dialog>
          <Dialog
            open={Boolean(blockingPreview)}
            onClose={cancelBlocking}
            disableEscapeKeyDown={blockingLoading}
            fullWidth
            maxWidth="sm"
            className="seatBlockingDialog"
            aria-labelledby="seat-blocking-title"
          >
            <DialogTitle id="seat-blocking-title">Confirm Blocking</DialogTitle>

            <DialogContent dividers>
              {blockingPreview && (
                <>
                  <div className="blockingSeatDetails">
                    <strong>
                      {blockingPreview.type.startsWith("table")
                        ? "Table"
                        : "Seat"}{" "}
                      #{blockingPreview.seatId}
                    </strong>

                    <span>{blockingPreview.location}</span>
                  </div>

                  <div className="blockingStatistics">
                    <div>
                      <strong>{blockingPreview.reservations.length}</strong>
                      <span>Affected Reservations</span>
                    </div>

                    <div>
                      <strong>
                        {
                          blockingPreview.reservations.filter(
                            (reservation) =>
                              reservation.hasAlternativeSeat ||
                              reservation.hasAlternativeTable,
                          ).length
                        }
                      </strong>
                      <span>Alternatives Found</span>
                    </div>

                    <div>
                      <strong>
                        {
                          blockingPreview.reservations.filter(
                            (reservation) =>
                              !reservation.hasAlternativeSeat &&
                              !reservation.hasAlternativeTable,
                          ).length
                        }
                      </strong>
                      <span>No Alternative Found</span>
                    </div>
                  </div>

                  {blockingPreview.reservations.length === 0 ? (
                    <Alert severity="success">
                      No active or future reservations will be affected.
                    </Alert>
                  ) : (
                    <div className="blockingReservationsList">
                      {blockingPreview.reservations.map((reservation) => {
                        const hasAlternative =
                          reservation.hasAlternativeSeat ||
                          reservation.hasAlternativeTable;

                        return (
                          <div
                            key={reservation.reservationId}
                            className="blockingReservationCard"
                          >
                            <div className="blockingReservationHeader">
                              <strong>
                                Reservation #{reservation.reservationId}
                              </strong>

                              <span>
                                {reservation.groupSize > 1
                                  ? `Group · ${reservation.groupSize} seats`
                                  : "Individual"}
                              </span>
                            </div>

                            <p>
                              {reservation.reservationDate}
                              {" | "}
                              {reservation.startTime.slice(0, 5)}
                              {" – "}
                              {reservation.endTime.slice(0, 5)}
                            </p>

                            <p>
                              User #{reservation.userId}
                              {" | "}
                              Seat #{reservation.seatId}
                            </p>

                            <Alert
                              severity={hasAlternative ? "success" : "warning"}
                            >
                              {reservation.hasAlternativeSeat
                                ? `Alternative seat found: #${reservation.alternativeSeats[0].seatId}`
                                : reservation.hasAlternativeTable
                                  ? `Alternative table found: #${reservation.alternativeTables[0].tableId}`
                                  : "No suitable alternative found. Reservation may be cancelled."}
                            </Alert>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <Alert severity="info" className="blockingInformation">
                    Availability will be rechecked before blocking. Reservations
                    may be moved or cancelled. The system will attempt to notify
                    affected users.
                  </Alert>
                </>
              )}

              {blockingError && <Alert severity="error">{blockingError}</Alert>}
            </DialogContent>

            <DialogActions>
              <Button onClick={cancelBlocking} disabled={blockingLoading}>
                Cancel
              </Button>

              <Button
                variant="contained"
                color="error"
                onClick={confirmBlocking}
                disabled={blockingLoading}
              >
                {blockingLoading ? "Blocking..." : "Confirm Blocking"}
              </Button>
            </DialogActions>
          </Dialog>

          <Dialog
            open={Boolean(blockingResult)}
            onClose={closeBlockingResult}
            fullWidth
            maxWidth="sm"
            className="seatBlockingDialog"
            aria-labelledby="seat-blocking-result-title"
          >
            <DialogTitle id="seat-blocking-result-title">
              {blockingResult?.status === "blocked"
                ? "Blocking Completed"
                : "Seat Reopened"}
            </DialogTitle>

            <DialogContent dividers>
              <Alert severity="success">
                {blockingResult?.status === "blocked"
                  ? "The selected item has been successfully blocked."
                  : "The selected item has been successfully reopened."}
              </Alert>

              {blockingResult?.status === "blocked" && (
                <div className="blockingResultDetails">
                  <div>
                    <span>Moved seat reservations</span>
                    <strong>
                      {blockingResult.movedReservations?.length ?? 0}
                    </strong>
                  </div>

                  <div>
                    <span>Cancelled seat reservations</span>
                    <strong>
                      {blockingResult.cancelledReservations?.length ?? 0}
                    </strong>
                  </div>

                  <div>
                    <span>Offers returned to waiting list</span>
                    <strong>{blockingResult.requeuedOffersCount ?? 0}</strong>
                  </div>
                </div>
              )}
            </DialogContent>

            <DialogActions>
              <Button variant="contained" onClick={closeBlockingResult}>
                Done
              </Button>
            </DialogActions>
          </Dialog>

          <Dialog
            open={Boolean(blockingError) && !blockingPreview}
            onClose={clearBlockingError}
            fullWidth
            maxWidth="xs"
            className="seatBlockingDialog"
          >
            <DialogTitle>Unable to Update Seat</DialogTitle>

            <DialogContent>
              <Alert severity="error">{blockingError}</Alert>
            </DialogContent>

            <DialogActions>
              <Button onClick={clearBlockingError}>Close</Button>
            </DialogActions>
          </Dialog>

          <Dialog
            open={blockingLoading && !blockingPreview}
            className="seatBlockingDialog"
          >
            <DialogContent className="blockingLoadingContent">
              <CircularProgress size={28} />
              <span>Processing request...</span>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}

/*
---------------------------------------------------------
LibraryMap.propTypes

תפקיד:
מגדיר את פריטי המפה והפעולות שמתקבלות
מקומפוננטת RoomMap.
---------------------------------------------------------
*/
LibraryMap.propTypes = {
  isLibrarian: PropTypes.bool,
  items: PropTypes.arrayOf(seatPropType),
  setItems: PropTypes.func.isRequired,
  onSeatSelect: PropTypes.func.isRequired,
  fetchLatestSeats: PropTypes.func,
  selectedSeatId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
  readOnly: PropTypes.bool,
};
