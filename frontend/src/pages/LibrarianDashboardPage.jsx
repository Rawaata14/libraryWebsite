/*
=========================================================
LibrarianDashboardPage.jsx

תיאור הקובץ:
דף הדשבורד הראשי של הספרנית.

העמוד אחראי על:
- הצגת הזמנות היום לפי חלונות זמן.
- הצגת נתוני הספרייה המרכזיים.
- הצגת הפעילות היומית האחרונה.
- אפשרות לרענן את הנתונים.

כל הנתונים מתקבלים דרך:
useLibrarianDashboard
=========================================================
*/

import TodayActivity from "../components/dashboard/TodayActivity";
import PageShell from "../components/layout/PageShell";

import useLibrarianDashboard from "../hooks/useLibrarianDashboard";

import "../styles/librarianDashboard.css";

/*
---------------------------------------------------------
LibrarianDashboardPage

תפקיד:
מציגה את נתוני דשבורד הספרנית ממקור הנתונים
המשותף של המערכת.
---------------------------------------------------------
*/
export default function LibrarianDashboardPage() {
  const {
    stats,
    isLoading,
    isRefreshing,
    hasLoaded,
    errorMessage,
    fetchDashboardStats,
  } = useLibrarianDashboard({ autoRefresh: true });

  return (
    <PageShell hideSidebar={false}>
      <div className="dashboard-page-wrapper">
        <header className="dashboard-header">
          <div>
            <h1 className="h1">Librarian Dashboard</h1>
            <p className="p">Library activity and management overview</p>
          </div>

          <button
            type="button"
            className="dashboardRefreshButton"
            onClick={fetchDashboardStats}
            disabled={isRefreshing}
          >
            {isRefreshing ? "Refreshing..." : "Refresh Data"}
          </button>
        </header>

        {errorMessage && (
          <div className="dashboardErrorMessage" role="alert">
            <p>{errorMessage}</p>

            <button
              type="button"
              onClick={fetchDashboardStats}
              disabled={isRefreshing}
            >
              Try Again
            </button>
          </div>
        )}

        {isLoading ? (
          <p className="dashboardLoadingMessage" role="status">
            Loading dashboard data...
          </p>
        ) : !hasLoaded ? null : (
          <div className="librarianDashboardContainer">
            {/*
            ===============================================
            הזמנות היום לפי חלון זמן
            ===============================================
            */}

            <section className="dashboard-card">
              <h2>Today's Reservations</h2>

              <div className="card-content">
                {stats.hourlyReservations.length > 0 ? (
                  <div className="reservations-table-container">
                    <table className="reservations-mini-table">
                      <thead>
                        <tr>
                          <th scope="col">Time Slot</th>
                          <th scope="col">Booked</th>
                          <th scope="col">Available</th>
                          <th scope="col">Status</th>
                        </tr>
                      </thead>

                      <tbody>
                        {stats.hourlyReservations.map((slot) => (
                          <tr key={`${slot.startTime}-${slot.endTime}`}>
                            <td>
                              <span className="time-text">
                                {slot.startTime} - {slot.endTime}
                              </span>
                            </td>

                            <td>
                              <span className="badge-booked">
                                {slot.booked}
                              </span>
                            </td>

                            <td>
                              {slot.available === null ? (
                                <span>—</span>
                              ) : (
                                <span className="badge-available">
                                  {slot.available}
                                </span>
                              )}
                            </td>

                            <td>
                              <span className={`slot-status ${slot.status}`}>
                                {slot.status === "ended"
                                  ? "Ended"
                                  : slot.status === "in-progress"
                                    ? "In Progress"
                                    : "Upcoming"}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p>Library is closed today.</p>
                )}

                <p className="todayReservationsTotal">
                  Total reservations today:{" "}
                  <strong>{stats.todayReservations}</strong>
                </p>
              </div>
            </section>

            {/*
            ===============================================
            נתוני הספרייה המרכזיים - Active Loans
            ===============================================
            */}

            <section className="dashboard-card">
              <h2>Active Loans</h2>

              <div className="card-content">
                <div className="reservations-table-container">
                  <table className="reservations-mini-table">
                    <caption className="visuallyHidden">
                      Active book loans list
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Book Title</th>
                        <th scope="col">Date</th>
                        <th scope="col">Time Slot</th>
                        <th scope="col">Available Copies</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.activeLoansList.length > 0 ? (
                        stats.activeLoansList.map((loan) => (
                          <tr key={loan.loanId}>
                            <td>{loan.bookTitle}</td>
                            <td>{loan.reservationDate || "—"}</td>
                            <td>
                              <span className="time-text">
                                {loan.startTime && loan.endTime
                                  ? `${loan.startTime} - ${loan.endTime}`
                                  : "—"}
                              </span>
                            </td>
                            <td>
                              <span className="badge-available">
                                {loan.availableCopies ?? "—"}
                              </span>
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td
                            colSpan="4"
                            style={{ textAlign: "center", padding: "1rem" }}
                          >
                            No active book loans.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                <p
                  className="todayReservationsTotal"
                  style={{ marginTop: "1rem" }}
                >
                  Total active loans: <strong>{stats.activeLoans}</strong>
                </p>
              </div>
            </section>

            <section className="dashboard-card">
              <h2>Overdue Books</h2>

              <div className="card-content">
                <strong className="dashboardMainValue">
                  {stats.overdueBooks}
                </strong>
              </div>
            </section>

            <section className="dashboard-card">
              <h2>Unread Messages</h2>

              <div className="card-content">
                <strong className="dashboardMainValue">
                  {stats.unreadMessages}
                </strong>
              </div>
            </section>

            <section className="dashboard-card">
              <h2>Blocked Seats</h2>

              <div className="card-content">
                <strong className="dashboardMainValue">
                  {stats.blockedSeats}
                </strong>
              </div>
            </section>

            {/*
            ===============================================
            פעילות היום
            ===============================================
            */}

            <section className="dashboard-card">
              <h2>Today&apos;s Activity</h2>

              <div className="card-content">
                <TodayActivity activities={stats.todayActivity} />
              </div>
            </section>
          </div>
        )}
      </div>
    </PageShell>
  );
}
