// רכיב חיפוש וסינון הזמנות לפי סטטוס ותאריך.

import PropTypes from "prop-types";

export default function ReservationFilters({
  searchText,
  statusFilter,
  dateFilter,
  onSearchChange,
  onStatusChange,
  onDateChange,
  onToday,
  onClearFilters,
}) {
  return (
    <div className="managementFilters">
      <input
        type="search"
        value={searchText}
        onChange={(event) => onSearchChange(event.target.value)}
        placeholder="Search by name, email, seat or reservation ID..."
        aria-label="Search reservations"
      />

      <select
        value={statusFilter}
        onChange={(event) => onStatusChange(event.target.value)}
        aria-label="Filter reservations by status"
      >
        <option value="all">All Statuses</option>
        <option value="occupied">Confirmed</option>
        <option value="cancelled">Cancelled</option>
        <option value="completed">Completed</option>
      </select>

      <input
        type="date"
        value={dateFilter}
        onChange={(event) => onDateChange(event.target.value)}
        aria-label="Filter reservations by date"
      />

      <div className="managementFilterActions">
        <button
          type="button"
          className="managementTodayButton"
          onClick={onToday}
        >
          Today
        </button>

        <button
          type="button"
          className="managementClearButton"
          onClick={onClearFilters}
        >
          Clear Filters
        </button>
      </div>
    </div>
  );
}

ReservationFilters.propTypes = {
  searchText: PropTypes.string.isRequired,
  statusFilter: PropTypes.string.isRequired,
  dateFilter: PropTypes.string.isRequired,
  onSearchChange: PropTypes.func.isRequired,
  onStatusChange: PropTypes.func.isRequired,
  onDateChange: PropTypes.func.isRequired,
  onToday: PropTypes.func.isRequired,
  onClearFilters: PropTypes.func.isRequired,
};
