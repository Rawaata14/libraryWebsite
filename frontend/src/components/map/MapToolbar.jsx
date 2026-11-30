import PropTypes from "prop-types";
import { mapZonePropType } from "../../propTypes/seatPropTypes";

export default function MapToolbar({
  newItemType,
  onChangeType,
  newItemPlacement,
  onChangePlacement,
  mapZones,
  onAdd,
  onDelete,
  onToggleBlock,
  onRotate,
  hasSelectedItem,
  cancelChanges,
  saveMap,
  availableTables,
  selectedTableId,
  onChangeTable,
  isSaving,
}) {
  const isChair = newItemType === "seat";
  const selectedTable = availableTables.find(
    (table) => String(table.seatId) === selectedTableId,
  );
  return (
    <div className="mapToolbar">
      <select
        className="mapToolbarSelect"
        aria-label="Item type"
        value={newItemType}
        disabled={isSaving}
        onChange={(event) => onChangeType(event.target.value)}
      >
        <option value="seat">Chair</option>
        <option value="single-seat">Single Study Seat</option>
        <option value="table-4">Table 4</option>
        <option value="table-8">Table 8</option>
        <option value="computer-seat">Computer Seat</option>
        <option value="reception">Reception</option>
      </select>
      {isChair ? (
        <>
          <select
            className="mapToolbarSelect"
            aria-label="Assign to table"
            value={selectedTable ? selectedTableId : ""}
            disabled={isSaving || !availableTables.length}
            onChange={(event) => onChangeTable(event.target.value)}
          >
            <option value="">Select a table</option>
            {availableTables.map((table, index) => (
              <option key={table.seatId} value={String(table.seatId)}>
                {String(table.seatId).startsWith("temp-")
                  ? `New table ${index + 1}`
                  : `Table #${table.seatId}`}{" "}
                — {table.location} — {table.assigned}/{table.capacity} (
                {table.capacity - table.assigned} available)
              </option>
            ))}
          </select>
          {!availableTables.length && (
            <span role="status">
              Cannot add a seat. All tables have reached their maximum capacity.
            </span>
          )}
        </>
      ) : (
        <select
          className="mapToolbarSelect"
          aria-label="Item area"
          value={newItemPlacement}
          disabled={isSaving}
          onChange={(event) => onChangePlacement(event.target.value)}
        >
          {mapZones.map((zone) => (
            <option key={zone.id} value={zone.id}>
              {zone.label}
            </option>
          ))}
        </select>
      )}
      <div className="mapToolbarButtons">
        <button
          type="button"
          onClick={onAdd}
          disabled={isSaving || (isChair && !selectedTable)}
        >
          Add
        </button>
        <button
          type="button"
          onClick={onRotate}
          disabled={isSaving || !hasSelectedItem}
        >
          Rotate
        </button>
        <button
          type="button"
          onClick={onToggleBlock}
          disabled={isSaving || !hasSelectedItem}
        >
          Block / Unblock
        </button>
        <button
          type="button"
          onClick={onDelete}
          disabled={isSaving || !hasSelectedItem}
        >
          Delete
        </button>
        <button type="button" onClick={cancelChanges} disabled={isSaving}>
          Cancel Changes
        </button>
        <button type="button" onClick={saveMap} disabled={isSaving}>
          {isSaving ? "Saving..." : "Save Map"}
        </button>
      </div>
    </div>
  );
}
MapToolbar.propTypes = {
  newItemType: PropTypes.string.isRequired,
  onChangeType: PropTypes.func.isRequired,
  newItemPlacement: PropTypes.string.isRequired,
  onChangePlacement: PropTypes.func.isRequired,
  mapZones: PropTypes.arrayOf(mapZonePropType).isRequired,
  onAdd: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
  onToggleBlock: PropTypes.func.isRequired,
  onRotate: PropTypes.func.isRequired,
  hasSelectedItem: PropTypes.bool.isRequired,
  cancelChanges: PropTypes.func.isRequired,
  saveMap: PropTypes.func.isRequired,
  availableTables: PropTypes.array.isRequired,
  selectedTableId: PropTypes.string.isRequired,
  onChangeTable: PropTypes.func.isRequired,
  isSaving: PropTypes.bool.isRequired,
};
