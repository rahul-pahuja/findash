import { useCallback, useEffect, useState } from "react";

export interface TourStep {
  id: string;
  title: string;
  body: string;
  selector?: string;
  route?: string;
}

export const TOUR_STEPS: TourStep[] = [
  {
    id: "welcome",
    title: "Welcome to FinDash",
    body: "Everything you see stays strictly inside this browser's IndexedDB. No accounts, no servers, and no third-party tracking."
  },
  {
    id: "navigation",
    title: "Move between views",
    body: "Switch between your Dashboard, Snapshots history, Analytics (XIRR & liquidity), and Plan (goals & projections).",
    selector: '[data-tour="sidebar-nav"]',
    route: "/"
  },
  {
    id: "add-snapshot",
    title: "Record wealth snapshots",
    body: "Tap Add snapshot once a month (or whenever you like) to log balances. Previous values carry forward automatically.",
    selector: '[data-tour="add-snapshot"]',
    route: "/"
  },
  {
    id: "privacy",
    title: "Instant privacy mode",
    body: "Mask every rupee figure with one click — or turn on Auto-hide on blur in Settings when checking your dashboard in public.",
    selector: '[data-tour="privacy-toggle"]',
    route: "/"
  },
  {
    id: "analytics",
    title: "Track real returns",
    body: "Analytics computes annualized money-weighted XIRR right in your browser, plus period comparisons and liquidity breakdown.",
    selector: '[data-tour="nav-analytics"]',
    route: "/analytics/overview"
  },
  {
    id: "plan",
    title: "Plan goals & equity",
    body: "Set milestones, emergency runway targets, and optional RSU / ESPP projections without affecting your actual net worth.",
    selector: '[data-tour="nav-plan"]',
    route: "/plan"
  },
  {
    id: "data-controls",
    title: "Back up your JSON regularly",
    body: "Changes auto-save to IndexedDB locally. Use Export JSON here anytime to keep an off-browser backup, or replay this tour from Settings.",
    selector: '[data-tour="data-controls"]',
    route: "/"
  }
];

interface Props {
  open: boolean;
  stepIndex: number;
  onStepChange: (index: number) => void;
  onComplete: () => void;
  onSkip: () => void;
  onNavigate: (path: string) => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function TourOverlay({ open, stepIndex, onStepChange, onComplete, onSkip, onNavigate }: Props) {
  const step = TOUR_STEPS[Math.min(Math.max(0, stepIndex), TOUR_STEPS.length - 1)];
  const [rect, setRect] = useState<SpotlightRect | null>(null);

  const measure = useCallback(() => {
    if (!open || !step?.selector) {
      setRect(null);
      return;
    }
    const el = document.querySelector(step.selector) as HTMLElement | null;
    if (!el) {
      setRect(null);
      return;
    }
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      setRect(null);
      return;
    }
    const pad = 8;
    setRect({
      top: Math.max(8, box.top - pad),
      left: Math.max(8, box.left - pad),
      width: box.width + pad * 2,
      height: box.height + pad * 2
    });
  }, [open, step]);

  useEffect(() => {
    if (!open) return;
    if (step?.route) onNavigate(step.route);
    const frame = requestAnimationFrame(() => setTimeout(measure, 80));
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open, step, measure, onNavigate]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onSkip();
      } else if (event.key === "ArrowRight" || event.key === "Enter") {
        event.preventDefault();
        if (stepIndex >= TOUR_STEPS.length - 1) onComplete();
        else onStepChange(stepIndex + 1);
      } else if (event.key === "ArrowLeft" && stepIndex > 0) {
        event.preventDefault();
        onStepChange(stepIndex - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, stepIndex, onStepChange, onComplete, onSkip]);

  if (!open || !step) return null;

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  // Position popover near spotlight without overflowing viewport.
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const cardWidth = Math.min(340, vw - 32);
  let popoverStyle: React.CSSProperties = { top: "50%", left: "50%", transform: "translate(-50%, -50%)", width: cardWidth };
  if (rect && vw >= 720) {
    const spaceRight = vw - (rect.left + rect.width);
    const spaceBelow = vh - (rect.top + rect.height);
    if (spaceRight >= cardWidth + 24) {
      popoverStyle = {
        top: Math.min(vh - 230, Math.max(16, rect.top)),
        left: rect.left + rect.width + 16,
        width: cardWidth
      };
    } else if (spaceBelow >= 210) {
      popoverStyle = {
        top: rect.top + rect.height + 16,
        left: Math.min(vw - cardWidth - 16, Math.max(16, rect.left)),
        width: cardWidth
      };
    } else {
      popoverStyle = {
        top: Math.max(16, rect.top - 196),
        left: Math.min(vw - cardWidth - 16, Math.max(16, rect.left)),
        width: cardWidth
      };
    }
  }

  return (
    <div className="tour-overlay" role="dialog" aria-modal="true" aria-labelledby="tour-step-title">
      <div className="tour-scrim" onClick={onSkip} />
      {rect ? (
        <div
          className="tour-spotlight"
          style={{
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height
          }}
        />
      ) : null}
      <article className="tour-card" style={popoverStyle}>
        <div className="tour-card-top">
          <span className="tour-step-count">Step {stepIndex + 1} of {TOUR_STEPS.length}</span>
          <button type="button" className="tour-skip-link" onClick={onSkip}>Skip tour</button>
        </div>
        <h3 id="tour-step-title">{step.title}</h3>
        <p>{step.body}</p>
        <div className="tour-card-footer">
          <div className="tour-dots" aria-hidden="true">
            {TOUR_STEPS.map((item, idx) => (
              <span key={item.id} className={`tour-dot${idx === stepIndex ? " is-active" : idx < stepIndex ? " is-done" : ""}`} />
            ))}
          </div>
          <div className="tour-actions">
            {!isFirst ? (
              <button type="button" className="quiet-button" onClick={() => onStepChange(stepIndex - 1)}>Back</button>
            ) : null}
            <button
              type="button"
              className="primary-action"
              onClick={() => (isLast ? onComplete() : onStepChange(stepIndex + 1))}
            >
              {isLast ? "Done" : "Next"}
            </button>
          </div>
        </div>
      </article>
    </div>
  );
}
