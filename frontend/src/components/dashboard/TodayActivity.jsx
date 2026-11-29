import PropTypes from "prop-types";
import "../../styles/librarianDashboard.css";

const titles = {
  SEAT_RESERVED: "New Reservation",
  GROUP_RESERVED: "Group Reservation",
  RESERVATION_CANCELLED: "Reservation Cancelled",
  RESERVATION_COMPLETED: "Reservation Completed",
  RESERVATION_UPDATED: "Reservation Updated",
  RESERVATION_MOVED: "Reservation Moved",
  NEW_MESSAGE: "New Message",
};
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jerusalem",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export default function TodayActivity({ activities }) {
  if (!activities.length) return <p>No activity today.</p>;
  return (
    <ul className="today-activity-list">
      {activities.map((item) => (
        <li key={item.id} className="today-activity-entry">
          <div>
            <strong>{titles[item.type] || "Activity"}</strong>
            <p>{item.description}</p>
          </div>
          <time
            dateTime={new Date(Number(item.eventTime) * 1000).toISOString()}
          >
            {clock.format(new Date(Number(item.eventTime) * 1000))}
          </time>
        </li>
      ))}
    </ul>
  );
}
TodayActivity.propTypes = {
  activities: PropTypes.arrayOf(PropTypes.object).isRequired,
};
