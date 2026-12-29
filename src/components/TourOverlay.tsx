import { useCallback, useEffect, useState } from "react";

export interface TourStep {
  id: string;
  title: string;
  body: string;
  selector?: string;
  route?: string;
  mobileRadius?: number;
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

export const MOBILE_TOUR_STEPS: TourStep[] = [
  {
    id: "mobile-hero",
    title: "This is where you stand.",
    body: "Your latest net worth, what changed, and why.",
    selector: '[data-tour="mobile-hero"]',
    route: "/",
    mobileRadius: 20
  },
  {
    id: "mobile-add",
    title: "Add a snapshot monthly.",
    body: "Values carry over, so you only change what moved.",
    selector: '[data-tour="mobile-add"]',
    route: "/",
    mobileRadius: 999
  },
  {
    id: "mobile-analytics",
    title: "See what moved.",
    body: "Your savings and market gains, shown separately.",
    selector: '[data-tour="mobile-nav-analytics"]',
    route: "/",
    mobileRadius: 16
  },
  {
    id: "mobile-plan",
    title: "Set a goal.",
    body: "We show when you would get there and what it takes.",
    selector: '[data-tour="mobile-nav-plan"]',
    route: "/",
    mobileRadius: 16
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
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 760px)").matches : false
  );

  useEffect(() => {
    const media = window.matchMedia("(max-width: 760px)");
    const sync = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(media.matches);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  const steps = isMobile ? MOBILE_TOUR_STEPS : TOUR_STEPS;
  const clampedIndex = Math.min(Math.max(0, stepIndex), steps.length - 1);
  const step = steps[clampedIndex];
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
    if (isMobile) {
      // Ensure hero/element is scrolled cleanly into view on mobile before measuring.
      const preliminary = el.getBoundingClientRect();
      if (preliminary.top < 0 || preliminary.bottom > window.innerHeight) {
        el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
      }
    }
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      setRect(null);
      return;
    }
    const pad = isMobile ? (step.id === "mobile-hero" ? 10 : 6) : 8;
    const isCircle = step.id === "mobile-add";
    if (isCircle) {
      const size = Math.max(box.width, box.height) + 8;
      const cx = box.left + box.width / 2;
      const cy = box.top + box.height / 2 - 4;
      setRect({
        top: Math.max(4, cy - size / 2),
        left: Math.max(4, cx - size / 2),
        width: size,
        height: size
      });
      return;
    }
    setRect({
      top: Math.max(4, box.top - pad),
      left: Math.max(4, box.left - pad),
      width: Math.min(window.innerWidth - 8, box.width + pad * 2),
      height: box.height + pad * 2
    });
  }, [open, step, isMobile]);

  useEffect(() => {
    if (!open) return;
    if (step?.route) onNavigate(step.route);
    const t1 = window.setTimeout(measure, 90);
    const t2 = window.setTimeout(measure, 280);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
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
        if (clampedIndex >= steps.length - 1) onComplete();
        else onStepChange(clampedIndex + 1);
      } else if (event.key === "ArrowLeft" && clampedIndex > 0) {
        event.preventDefault();
        onStepChange(clampedIndex - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, clampedIndex, steps.length, onStepChange, onComplete, onSkip]);

  if (!open || !step) return null;

  const isFirst = clampedIndex === 0;
  const isLast = clampedIndex === steps.length - 1;

  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const cardWidth = Math.min(isMobile ? vw - 32 : 340, vw - 32);

  let popoverStyle: React.CSSProperties = {
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    width: cardWidth
  };

  if (rect && isMobile) {
    const spaceBelow = vh - (rect.top + rect.height);
    if (spaceBelow >= 210) {
      popoverStyle = {
        top: rect.top + rect.height + 16,
        left: 16,
        width: cardWidth
      };
    } else {
      popoverStyle = {
        bottom: vh - rect.top + 18,
        left: 16,
        width: cardWidth
      };
    }
  } else if (rect && vw >= 720) {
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
    <div className={`tour-overlay${isMobile ? " is-mobile-tour" : ""}`} role="dialog" aria-modal="true" aria-labelledby="tour-step-title">
      <div className={`tour-scrim${rect ? " has-spotlight" : ""}`} onClick={onSkip} />
      {rect ? (
        <div
          className="tour-spotlight"
          style={{
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
            borderRadius: isMobile ? (step.mobileRadius ?? 18) : undefined
          }}
        />
      ) : null}
      <article className="tour-card" style={popoverStyle}>
        <div className="tour-card-top">
          <span className="tour-step-count">
            {isMobile ? `${clampedIndex + 1} of ${steps.length}` : `Step ${clampedIndex + 1} of ${steps.length}`}
          </span>
          {!isMobile ? (
            <button type="button" className="tour-skip-link" onClick={onSkip}>Skip tour</button>
          ) : null}
        </div>
        <h3 id="tour-step-title">{step.title}</h3>
        <p>{step.body}</p>
        <div className="tour-card-footer">
          {isMobile ? (
            <button type="button" className="tour-skip-link" onClick={onSkip}>Skip tour</button>
          ) : (
            <div className="tour-dots" aria-hidden="true">
              {steps.map((item, idx) => (
                <span key={item.id} className={`tour-dot${idx === clampedIndex ? " is-active" : idx < clampedIndex ? " is-done" : ""}`} />
              ))}
            </div>
          )}
          <div className="tour-actions">
            {!isMobile && !isFirst ? (
              <button type="button" className="quiet-button" onClick={() => onStepChange(clampedIndex - 1)}>Back</button>
            ) : null}
            <button
              type="button"
              className="primary-action"
              onClick={() => (isLast ? onComplete() : onStepChange(clampedIndex + 1))}
            >
              {isLast ? "Done" : "Next"}
            </button>
          </div>
        </div>
      </article>
    </div>
  );
}
