"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import styled from "styled-components";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import AccessTimeOutlinedIcon from "@mui/icons-material/AccessTimeOutlined";
import SortByAlphaOutlinedIcon from "@mui/icons-material/SortByAlphaOutlined";
import DataUsageOutlinedIcon from "@mui/icons-material/DataUsageOutlined";
import CategoryOutlinedIcon from "@mui/icons-material/CategoryOutlined";
import { DRIVE_SORTS } from "@/lib/folders";

const SORT_META = {
  newest: { hint: "Folders, then latest", Icon: AccessTimeOutlinedIcon },
  name: { hint: "A to Z", Icon: SortByAlphaOutlinedIcon },
  size: { hint: "Largest first", Icon: DataUsageOutlinedIcon },
  type: { hint: "Grouped by type", Icon: CategoryOutlinedIcon },
};

export default function DriveSortSelect({ value = "newest", onChange }) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [menuBox, setMenuBox] = useState(null);
  const wrapRef = useRef(null);
  const menuRef = useRef(null);
  const listId = useId();
  const selectedIndex = Math.max(
    0,
    DRIVE_SORTS.findIndex((option) => option.id === value),
  );
  const selected = DRIVE_SORTS[selectedIndex];
  const SelectedIcon = SORT_META[selected.id]?.Icon ?? AccessTimeOutlinedIcon;

  useLayoutEffect(() => {
    if (!open || !wrapRef.current) {
      setMenuBox(null);
      return undefined;
    }

    const place = () => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.max(rect.width, 232);
      const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
      setMenuBox({ top: rect.bottom + 6, left, width });
    };

    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;

    const onPointerDown = (event) => {
      const target = event.target;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const choose = (id) => {
    onChange?.(id);
    setOpen(false);
  };

  const onTriggerKeyDown = (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!open) {
        setActiveIndex(selectedIndex);
        setOpen(true);
        return;
      }
    }

    if (!open) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % DRIVE_SORTS.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + DRIVE_SORTS.length) % DRIVE_SORTS.length);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(DRIVE_SORTS[activeIndex].id);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
    }
  };

  return (
    <Wrap ref={wrapRef}>
      <Trigger
        type="button"
        aria-label="Sort files"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        $open={open}
        onClick={() => {
          setActiveIndex(selectedIndex);
          setOpen((current) => !current);
        }}
        onKeyDown={onTriggerKeyDown}
      >
        <SelectedIcon />
        <TriggerLabel>{selected.label}</TriggerLabel>
        <Chevron $open={open} />
      </Trigger>

      {open &&
        menuBox &&
        createPortal(
        <Menu
          ref={menuRef}
          id={listId}
          role="listbox"
          aria-label="Sort files"
          style={{ top: menuBox.top, left: menuBox.left, width: menuBox.width }}
        >
          {DRIVE_SORTS.map((option, index) => {
            const meta = SORT_META[option.id];
            const Icon = meta.Icon;
            const isSelected = option.id === value;
            return (
              <Option
                key={option.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                $active={index === activeIndex}
                $selected={isSelected}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(option.id)}
              >
                <Icon />
                <OptionText>
                  <OptionLabel>{option.label}</OptionLabel>
                  <OptionHint>{meta.hint}</OptionHint>
                </OptionText>
                {isSelected && <CheckRoundedIcon />}
              </Option>
            );
          })}
        </Menu>,
          document.body,
        )}
    </Wrap>
  );
}

const Wrap = styled.div`
  position: relative;
  flex-shrink: 0;

  @media (max-width: 768px) {
    width: 100%;
  }
`;

const Trigger = styled.button`
  height: 32px;
  padding: 0 10px 0 12px;
  border-radius: var(--radius-full);
  border: 1px solid
    ${(p) => (p.$open ? "var(--primary)" : "var(--border-light)")};
  background: ${(p) => (p.$open ? "var(--primary-light)" : "var(--surface)")};
  color: ${(p) => (p.$open ? "var(--primary)" : "var(--text-2)")};
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: ${(p) => (p.$open ? "0 0 0 1px var(--primary-subtle)" : "none")};
  transition:
    background var(--transition),
    border-color var(--transition),
    color var(--transition),
    box-shadow var(--transition);

  svg {
    font-size: 16px;
  }

  &:hover {
    border-color: var(--primary-subtle);
    color: var(--primary);
  }

  @media (max-width: 768px) {
    width: 100%;
  }
`;

const TriggerLabel = styled.span`
  @media (max-width: 768px) {
    flex: 1;
    text-align: left;
  }
`;

const Chevron = styled(ExpandMoreRoundedIcon)`
  font-size: 18px !important;
  transition: transform var(--transition);
  transform: rotate(${(p) => (p.$open ? "180deg" : "0deg")});
`;

const Menu = styled.div`
  position: fixed;
  z-index: 960;
  min-width: 232px;
  padding: 6px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: var(--shadow-md);
`;

const Option = styled.button`
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: none;
  border-radius: 8px;
  background: ${(p) => (p.$active || p.$selected ? "var(--surface-2)" : "transparent")};
  color: var(--text-1);
  text-align: left;
  cursor: pointer;

  svg {
    font-size: 18px;
    color: ${(p) => (p.$selected ? "var(--primary)" : "var(--text-3)")};
    flex-shrink: 0;
  }

  svg:last-child {
    margin-left: auto;
    color: var(--primary);
    font-size: 18px;
  }
`;

const OptionText = styled.span`
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
`;

const OptionLabel = styled.span`
  font-size: 0.84rem;
  font-weight: 600;
  color: var(--text-1);
`;

const OptionHint = styled.span`
  font-size: 0.72rem;
  font-weight: 500;
  color: var(--text-3);
`;
