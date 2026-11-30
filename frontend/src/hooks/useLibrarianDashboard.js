import { useCallback, useEffect, useRef, useState } from "react";

import { getLibrarianDashboardStats } from "../services/dashboardService";

const REFRESH_INTERVAL = 15000;

const initialStats = {
  activeLoans: 0,
  activeLoansList: [],
  overdueBooks: 0,
  unreadMessages: 0,
  blockedSeats: 0,
  todayReservations: 0,
  hourlyReservations: [],
  todayActivity: [],
};

const normalizeHourlyReservations = (hourlyReservations) => {
  if (!Array.isArray(hourlyReservations)) {
    return [];
  }

  return hourlyReservations.map((slot) => ({
    startTime: String(slot.startTime || "").slice(0, 5),
    endTime: String(slot.endTime || "").slice(0, 5),
    booked: Number(slot.booked) || 0,
    available: slot.available == null ? null : Number(slot.available) || 0,
    status: slot.status,
  }));
};

export default function useLibrarianDashboard({ autoRefresh = false } = {}) {
  const [stats, setStats] = useState(initialStats);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const mounted = useRef(false);
  const fetching = useRef(false);
  const [errorMessage, setErrorMessage] = useState("");

  const fetchDashboardStats = useCallback(async () => {
    if (!mounted.current || fetching.current) return;
    fetching.current = true;
    setIsRefreshing(true);
    try {
      const response = await getLibrarianDashboardStats();
      if (!mounted.current) return;
      const receivedStats = response.data?.stats;
      if (
        !receivedStats ||
        typeof receivedStats !== "object" ||
        Array.isArray(receivedStats)
      ) {
        throw new Error("Invalid dashboard response.");
      }

      const rawActiveLoans = Array.isArray(receivedStats.activeLoansList)
        ? receivedStats.activeLoansList
        : [];

      const normalizedActiveLoans = rawActiveLoans.map((loan) => ({
        ...loan,
        availableCopies:
          loan.remainingCopies == null ? null : Number(loan.remainingCopies),
      }));

      setStats({
        activeLoans: Number(receivedStats.activeLoans) || 0,
        activeLoansList: normalizedActiveLoans,
        overdueBooks: Number(receivedStats.overdueBooks) || 0,
        unreadMessages: Number(receivedStats.unreadMessages) || 0,
        blockedSeats: Number(receivedStats.blockedSeats) || 0,
        todayReservations: Number(receivedStats.todayReservations) || 0,
        hourlyReservations: normalizeHourlyReservations(
          receivedStats.hourlyReservations,
        ),
        todayActivity: Array.isArray(receivedStats.todayActivity)
          ? receivedStats.todayActivity.filter(
              (item) =>
                item &&
                typeof item.id === "string" &&
                typeof item.description === "string" &&
                Number.isFinite(Number(item.eventTime)),
            )
          : [],
      });
      setHasLoaded(true);
      setErrorMessage("");
    } catch (error) {
      if (!mounted.current) return;
      console.error("Error loading librarian dashboard:", error);

      setErrorMessage(
        error.response?.data?.message ||
          "Failed to load librarian dashboard data.",
      );
    } finally {
      fetching.current = false;
      if (mounted.current) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, []);

  // מרענן בלשונית פעילה ומנקה את הטיימר ביציאה.
  useEffect(() => {
    mounted.current = true;
    fetchDashboardStats();
    let intervalId = null;
    const stopPolling = () => {
      if (intervalId !== null) clearInterval(intervalId);
      intervalId = null;
    };
    const startPolling = () => {
      stopPolling();
      if (!document.hidden) {
        intervalId = setInterval(() => {
          if (!document.hidden) fetchDashboardStats();
        }, REFRESH_INTERVAL);
      }
    };
    const handleVisibilityChange = () => {
      if (document.hidden) stopPolling();
      else {
        fetchDashboardStats();
        startPolling();
      }
    };
    if (autoRefresh) {
      startPolling();
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
    return () => {
      mounted.current = false;
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [autoRefresh, fetchDashboardStats]);

  return {
    stats,
    isLoading,
    isRefreshing,
    hasLoaded,
    errorMessage,
    fetchDashboardStats,
  };
}
