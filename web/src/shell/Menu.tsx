import { useEffect, useId, useRef, useState, type ReactNode } from "react";

type Props = {
  label: ReactNode;
  /** the button's name when the label is only a sign */
  name?: string;
  /** a count shown on the button, such as the filters in use */
  count?: number;
  className?: string;
  testid?: string;
  children: ReactNode | ((close: () => void) => ReactNode);
};

/** A button that opens a small panel under it: for the tools that are needed now and then. It closes on Escape and on a
 *  click outside; a choice inside keeps it open, so several can be made. */
export function Menu({ label, name, count, className = "btn small", testid, children }: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div className="menu" ref={box}>
      <button ref={button} type="button" className={className} aria-expanded={open} aria-controls={open ? id : undefined} aria-label={name} title={name} data-testid={testid} onClick={() => setOpen(!open)}>
        {label}
        {count ? <span className="badge on">{count}</span> : null}
        {!name && (
          <svg className="caret" viewBox="0 0 10 6" aria-hidden="true">
            <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        )}
      </button>
      {open && (
        <div className="menu-panel" id={id}>
          {typeof children === "function" ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  );
}
