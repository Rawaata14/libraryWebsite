/*
=========================================================
useManageReservations.js

תיאור הקובץ:
Custom Hook המרכז את מצב ולוגיקת דף ניהול ההזמנות.

כל חישובי "היום" מתבצעים לפי שעון ישראל.
=========================================================
*/

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  cancelReservationByLibrarian,
  getReservations,
  sendReservationMessage,
} from "../services/reservationService";

import {
  countActiveReservations,
  countCancelledReservations,
  countTodayReservations,
  filterReservations,
  countCompletedReservations,
  isReservationCompleted,
  isCancelledStatus,
} from "../utils/reservationUtils";

import { getLibraryDateValue } from "../utils/libraryDateTime";

export default function useManageReservations() {
  const [reservations, setReservations] = useState([]);
  const [currentTime, setCurrentTime] = useState(Date.now());

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setCurrentTime(Date.now());
    }, 60000);

    return () => window.clearInterval(intervalId);
  }, []);
  const [searchText, setSearchText] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");
  const [currentPage, setCurrentPage] = useState(1);

  const pageSize = 15;
  const requestController = useRef(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const [selectedReservation, setSelectedReservation] = useState(null);

  const [cancellationReason, setCancellationReason] = useState("");

  const [isCancelling, setIsCancelling] = useState(false);

  const [messageReservation, setMessageReservation] = useState(null);

  const [messageSubject, setMessageSubject] = useState("");

  const [messageContent, setMessageContent] = useState("");

  const [isSendingMessage, setIsSendingMessage] = useState(false);

  /*
  ---------------------------------------------------------
  clearFeedbackMessages
  ---------------------------------------------------------
  */
  const clearFeedbackMessages = useCallback(() => {
    setErrorMessage("");
    setSuccessMessage("");
  }, []);

  // טעינת הזמנות לפי התאריך הנבחר וביטול בקשות קודמות.
  const fetchReservations = useCallback(async () => {
    requestController.current?.abort();

    const controller = new AbortController();
    requestController.current = controller;

    try {
      setIsLoading(true);
      setErrorMessage("");

      const response = await getReservations(dateFilter, controller.signal);

      if (!controller.signal.aborted) {
        setReservations(response.data.reservations || []);
      }
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }

      setReservations([]);

      console.error("Error fetching reservations:", error);

      if (error.response?.status === 401) {
        setErrorMessage("You must be logged in to view reservations.");
      } else if (error.response?.status === 403) {
        setErrorMessage("Only librarians can access this page.");
      } else {
        setErrorMessage(
          error.response?.data?.message ||
            "An error occurred while loading reservations.",
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, [dateFilter]);

  useEffect(() => {
    fetchReservations();

    return () => {
      requestController.current?.abort();
    };
  }, [fetchReservations]);

  /*
  ---------------------------------------------------------
  openCancellationDialog
  ---------------------------------------------------------
  */
  const openCancellationDialog = (reservation) => {
    if (
      isReservationCompleted(reservation) ||
      isCancelledStatus(reservation.status)
    ) {
      setErrorMessage("This reservation can no longer be cancelled.");
      return;
    }
    setSelectedReservation(reservation);
    setCancellationReason("");
    clearFeedbackMessages();
  };

  /*
  ---------------------------------------------------------
  closeCancellationDialog
  ---------------------------------------------------------
  */
  const closeCancellationDialog = () => {
    if (isCancelling) {
      return;
    }

    setSelectedReservation(null);
    setCancellationReason("");
  };

  /*
  ---------------------------------------------------------
  handleLibrarianCancellation
  ---------------------------------------------------------
  */
  const handleLibrarianCancellation = async () => {
    if (!selectedReservation) {
      return;
    }
    if (isReservationCompleted(selectedReservation)) {
      setSelectedReservation(null);
      setCancellationReason("");
      setErrorMessage("Completed reservations cannot be cancelled.");
      return;
    }

    const trimmedReason = cancellationReason.trim();

    if (!trimmedReason) {
      setErrorMessage("A cancellation reason is required.");
      return;
    }

    try {
      setIsCancelling(true);
      clearFeedbackMessages();

      const response = await cancelReservationByLibrarian(
        selectedReservation.reservationId,
        trimmedReason,
      );

      setReservations((previousReservations) =>
        previousReservations.map((reservation) =>
          reservation.reservationId === selectedReservation.reservationId
            ? {
                ...reservation,
                status: "cancelled",
              }
            : reservation,
        ),
      );

      setSuccessMessage(
        response.data?.message || "Reservation cancelled successfully.",
      );

      setSelectedReservation(null);
      setCancellationReason("");
    } catch (error) {
      console.error("Error cancelling reservation by librarian:", error);

      if (error.response?.status === 401) {
        setErrorMessage("Your session has expired. Please log in again.");
      } else if (error.response?.status === 403) {
        setErrorMessage("Only librarians can cancel this reservation.");
      } else if (error.response?.status === 404) {
        setErrorMessage(
          error.response?.data?.message || "Reservation not found.",
        );
      } else if (error.response?.status === 409) {
        setErrorMessage(
          error.response?.data?.message ||
            "The reservation is already cancelled.",
        );
      } else {
        setErrorMessage(
          error.response?.data?.message ||
            "An error occurred while cancelling the reservation.",
        );
      }
    } finally {
      setIsCancelling(false);
    }
  };

  /*
  ---------------------------------------------------------
  openMessageDialog
  ---------------------------------------------------------
  */
  const openMessageDialog = (reservation) => {
    setMessageReservation(reservation);
    setMessageSubject("");
    setMessageContent("");
    clearFeedbackMessages();
  };

  /*
  ---------------------------------------------------------
  closeMessageDialog
  ---------------------------------------------------------
  */
  const closeMessageDialog = () => {
    if (isSendingMessage) {
      return;
    }

    setMessageReservation(null);
    setMessageSubject("");
    setMessageContent("");
  };

  /*
  ---------------------------------------------------------
  handleSendReservationMessage
  ---------------------------------------------------------
  */
  const handleSendReservationMessage = async () => {
    if (!messageReservation) {
      return;
    }

    const trimmedSubject = messageSubject.trim();

    const trimmedMessage = messageContent.trim();

    if (!trimmedSubject) {
      setErrorMessage("Message subject is required.");
      return;
    }

    if (!trimmedMessage) {
      setErrorMessage("Message content is required.");
      return;
    }

    try {
      setIsSendingMessage(true);
      clearFeedbackMessages();

      const response = await sendReservationMessage(
        messageReservation.reservationId,
        trimmedSubject,
        trimmedMessage,
      );

      setSuccessMessage(response.data?.message || "Message sent successfully.");

      setMessageReservation(null);
      setMessageSubject("");
      setMessageContent("");
    } catch (error) {
      console.error("Error sending reservation message:", error);

      if (error.response?.status === 401) {
        setErrorMessage("Your session has expired. Please log in again.");
      } else if (error.response?.status === 403) {
        setErrorMessage("Only librarians can send this message.");
      } else if (error.response?.status === 404) {
        setErrorMessage(
          error.response?.data?.message || "Reservation not found.",
        );
      } else {
        setErrorMessage(
          error.response?.data?.message ||
            "An error occurred while sending the message.",
        );
      }
    } finally {
      setIsSendingMessage(false);
    }
  };

  const handleSearchChange = (value) => {
    setSearchText(value);
    setCurrentPage(1);
  };

  const handleStatusChange = (value) => {
    setStatusFilter(value);
    setCurrentPage(1);
  };

  const handleDateChange = (value) => {
    if (value !== dateFilter) {
      requestController.current?.abort();
      setReservations([]);
      setIsLoading(true);
      setDateFilter(value);
    }

    setCurrentPage(1);
  };

  const showTodayReservations = () => {
    handleDateChange(getLibraryDateValue());
  };

  const clearFilters = () => {
    setSearchText("");
    setStatusFilter("all");
    handleDateChange("");
  };

  const filteredReservations = useMemo(
    () => filterReservations(reservations, searchText, statusFilter),
    [reservations, searchText, statusFilter, currentTime],
  );

  // חלוקת תוצאות הסינון לעמודים.
  const totalPages = Math.max(
    1,
    Math.ceil(filteredReservations.length / pageSize),
  );

  const safeCurrentPage = Math.min(currentPage, totalPages);

  const startIndex = (safeCurrentPage - 1) * pageSize;

  const paginatedReservations = filteredReservations.slice(
    startIndex,
    startIndex + pageSize,
  );

  const handlePageChange = (page) => {
    setCurrentPage(Math.max(1, Math.min(page, totalPages)));
  };

  const activeReservationsCount = countActiveReservations(reservations);

  const cancelledReservationsCount = countCancelledReservations(reservations);
  const completedReservationsCount = countCompletedReservations(reservations);

  /*
  ספירת ההזמנות של היום לפי התאריך בישראל,
  ולא לפי UTC.
  */
  const todayReservationsCount = useMemo(
    () => countTodayReservations(reservations, getLibraryDateValue()),
    [reservations, currentTime],
  );

  return {
    reservations,
    filteredReservations,
    paginatedReservations,
    searchText,
    setSearchText: handleSearchChange,
    statusFilter,
    setStatusFilter: handleStatusChange,
    dateFilter,
    setDateFilter: handleDateChange,
    showTodayReservations,
    clearFilters,
    currentPage: safeCurrentPage,
    totalPages,
    pageSize,
    startIndex,
    handlePageChange,
    isLoading,
    errorMessage,
    clearErrorMessage: () => setErrorMessage(""),
    successMessage,
    clearSuccessMessage: () => setSuccessMessage(""),
    selectedReservation,
    cancellationReason,
    setCancellationReason,
    isCancelling,
    openCancellationDialog,
    closeCancellationDialog,
    handleLibrarianCancellation,
    messageReservation,
    messageSubject,
    setMessageSubject,
    messageContent,
    setMessageContent,
    isSendingMessage,
    openMessageDialog,
    closeMessageDialog,
    handleSendReservationMessage,
    fetchReservations,
    activeReservationsCount,
    cancelledReservationsCount,
    todayReservationsCount,
    completedReservationsCount,
  };
}
