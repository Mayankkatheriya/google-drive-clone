"use client";

import { createElement, useState } from "react";
import { toast } from "react-toastify";

const UNDO_MS = 8000;

function UndoToast({ closeToast, message, onUndo }) {
  const [pending, setPending] = useState(false);

  const handleUndo = async (event) => {
    event.stopPropagation();
    event.preventDefault();
    if (pending) return;
    setPending(true);
    try {
      await onUndo();
      closeToast?.();
    } catch (error) {
      console.error("Undo failed:", error);
      toast.error("Couldn't undo");
      setPending(false);
    }
  };

  return createElement(
    "div",
    {
      style: {
        display: "flex",
        alignItems: "center",
        gap: "12px",
        width: "100%",
      },
    },
    createElement("span", { style: { flex: 1 } }, message),
    createElement(
      "button",
      {
        type: "button",
        onClick: handleUndo,
        disabled: pending,
        style: {
          border: "none",
          background: "rgba(255,255,255,0.18)",
          color: "inherit",
          font: "inherit",
          fontWeight: 700,
          fontSize: "13px",
          borderRadius: "6px",
          padding: "4px 10px",
          cursor: pending ? "default" : "pointer",
          flexShrink: 0,
        },
      },
      pending ? "Undoing…" : "Undo",
    ),
  );
}

export function showUndoToast(message, onUndo, { type = "warn" } = {}) {
  const notify = type === "success" ? toast.success : toast.warn;
  notify(
    (props) => createElement(UndoToast, { ...props, message, onUndo }),
    { autoClose: UNDO_MS, closeOnClick: false, closeButton: false },
  );
}
