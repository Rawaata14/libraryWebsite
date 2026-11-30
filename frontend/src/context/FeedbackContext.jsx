import {
  createContext,
  useContext,
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
} from "react";
import { createPortal } from "react-dom";

const FeedbackContext = createContext(null);

export function useFeedback() {
  const context = useContext(FeedbackContext);
  if (!context) throw new Error("FeedbackProvider is required.");
  return context;
}

export function FeedbackProvider({ children }) {
  const [messages, setMessages] = useState([]);
  const [confirmation, setConfirmation] = useState(null);
  const pending = useRef(null);
  const dialog = useRef(null);
  const timers = useRef(new Map());
  const nextId = useRef(0);

  const dismiss = useCallback((id) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setMessages((previous) => previous.filter((item) => item.id !== id));
  }, []);

  const show = useCallback(
    (type, message) => {
      const id = ++nextId.current;
      setMessages((previous) => [
        ...previous,
        { id, type, message: String(message) },
      ]);
      if (type !== "error") {
        timers.current.set(
          id,
          setTimeout(() => dismiss(id), type === "warning" ? 8000 : 5000),
        );
      }
    },
    [dismiss],
  );

  const notify = useMemo(
    () => ({
      success: (message) => show("success", message),
      error: (message) => show("error", message),
      warning: (message) => show("warning", message),
    }),
    [show],
  );

  // Resolves only after an explicit decision; overlapping requests are rejected safely.
  const requestConfirmation = useCallback((message) => {
    if (pending.current) return Promise.resolve(false);
    return new Promise((resolve) => {
      pending.current = resolve;
      setConfirmation(String(message));
    });
  }, []);

  const finish = useCallback((accepted) => {
    const resolve = pending.current;
    pending.current = null;
    if (dialog.current?.open) dialog.current.close();
    setConfirmation(null);
    resolve?.(accepted);
  }, []);

  useEffect(() => {
    if (confirmation !== null && dialog.current && !dialog.current.open) {
      dialog.current.showModal();
    }
  }, [confirmation]);

  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
      timers.current.clear();
      pending.current?.(false);
      pending.current = null;
    },
    [],
  );

  const value = useMemo(
    () => ({ notify, requestConfirmation }),
    [notify, requestConfirmation],
  );

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      {createPortal(
        <>
          <div className="appFeedbackStack" aria-label="Action messages">
            {messages.map(({ id, type, message }) => (
              <div key={id} className={`appFeedbackToast appFeedback-${type}`}>
                <div role={type === "error" ? "alert" : "status"}>
                  <strong>
                    {type === "success"
                      ? "Success"
                      : type === "error"
                        ? "Error"
                        : "Warning"}
                  </strong>
                  <p>{message}</p>
                </div>
                <button
                  type="button"
                  aria-label="Dismiss message"
                  onClick={() => dismiss(id)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <dialog
            ref={dialog}
            className="appFeedbackDialog"
            aria-labelledby="appFeedbackTitle"
            aria-describedby="appFeedbackDescription"
            onCancel={(event) => {
              event.preventDefault();
              finish(false);
            }}
            onClose={() => {
              if (pending.current) finish(false);
            }}
          >
            <h2 id="appFeedbackTitle">Confirm Action</h2>
            <p id="appFeedbackDescription">{confirmation}</p>
            <div className="appFeedbackActions">
              <button type="button" autoFocus onClick={() => finish(false)}>
                Cancel
              </button>
              <button type="button" onClick={() => finish(true)}>
                Confirm
              </button>
            </div>
          </dialog>
        </>,
        document.body,
      )}
    </FeedbackContext.Provider>
  );
}
