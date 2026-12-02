# Shizuku Interface Continuity & Animation Spec

> Adapted directly from Zachary Zhang's *Interface Continuity Animation Spec* (Modules 2–6) for **Shizuku（雫）** (Light-only Blue & White Web + Native Android Kotlin / Jetpack Compose).
>
> **First Rule:** The element being acted on morphs and moves into the next state; it must **never** disappear and then reappear.

---

## 1. Continuous Transition Patterns Applied to Shizuku

Every state transition in Shizuku maps to one of these canonical continuous patterns:

| Pattern | Shizuku Surfaces (Web & Android) | Required Continuity |
| --- | --- | --- |
| **a. Page navigation** | Public home `/` → Collection `/c/:slug`, Android main wall → Collection detail | Collection title carries over into page header title; cover/hero thumbnail stretches into header/collection lead; previous title shrinks into the Back affordance; large title tucks smoothly into top bar on scroll. Back retraces the exact path. |
| **b. Card expansion** | Any masonry tile → Fullscreen Lightbox (`/m/:id` or viewer modal), Android tile → Fullscreen viewer | The card's own frame, corners, and image expand seamlessly into the viewer; title scales directly as one text node; secondary metadata fades in once expansion passes ~50%. Closing or pulling down shrinks it directly back into the exact card slot. |
| **c. Mini bar expansion** | Android Share Sheet upload pill, Web batch-selection bottom bar, upload progress pill | Expanding pill moves cover, title, and primary action to target positions. **The expanded panel stays opaque**; underlying canvas scales to `0.94` and darkens by `30%`. |
| **d. Search & filter** | `⌘K` / Search input focus & live OCR search | Search field glides into top bar, header title exits, Cancel/Close slides in. As OCR query narrows results, matching tiles glide from their prior coordinates into result slots while non-matching tiles fade out. |
| **e. Data summary expansion** | Collection cover/thumbnail stack → Full collection wall | Cover thumbnail carries over into the collection grid; counts and labels transition proportionally without swapping or redrawing. |
| **f. Control opens a panel** | Sort menu, collection picker, More (`⋯`) menu, batch-action popover | Panel unfolds from the triggering control's own corner and **stays opaque** (zero underlying text bleed-through). Items stagger in `25ms` apart once mostly open; active highlight glides with pointer/finger; adding/removing/reordering items shifts neighbors smoothly with zero jumps. |
| **g. Tab bar switching** | Public header collection pills, Private Library visibility filter pills (`全部` / `仅私密` / `已公开`), sidebar view navigation, segmented controls | Shared selection pill: leading edge moves first, trailing edge follows — stretching mid-flight (~15% slimmer height at peak) before settling back cleanly. New pane enters from the selected tab's side. |
| **h. Layout reflow** | Sorting, tag filtering, inserting newly uploaded drops, deleting to trash, column count change | Every surviving tile moves from its old `(x, y)` to its new `(x, y)` via transform. Items changing rows exit from their row end and enter the next row start; nothing cuts awkwardly without spatial order. |

---

## 2. Rendering, Timing, Curves & Interruptibility

- **Transform-only geometry:** Measure first/last rects and animate **only** `transform` (and `opacity` / concentric `border-radius`). Never animate `width`, `height`, `top`, `left`, or `margin` on layout-affecting elements.
- **Asymmetric fade choreography:**
  - Outgoing-only content fades out within the first **25%–35%** of progress.
  - Incoming-only content fades in only after **45%–55%** of spatial movement completes.
  - Resizing text scales directly as a single node; never duplicate text to crossfade.
- **Opaque layers & concentric corners:**
  - Expanding menus, sheets, and dialogs **must remain opaque** — no underlying gallery text or labels may bleed through.
  - Moving elements rise above siblings during flight and return to their resting layer on settle.
  - Corner radii transition smoothly along the token curve; nested shapes preserve concentric radii (`innerRadius = outerRadius - padding`).
- **Duration & curve contract:**
  - Primary expansion/collapse curve: **`cubic-bezier(.32, .72, 0, 1)`** (or matched platform spring parameters).
  - **Android (Phone) targets:** full-screen expansion `450–700ms`, menus & drawers `350–500ms`, selection pill `400–450ms`.
  - **Web (Desktop) targets (~2/3 of phone, shorter on keyboard):** full-screen lightbox `300–460ms`, menus & popovers `230–330ms`, selection pill `260–300ms`.
  - Intra-screen micro-movement: `ease-in-out`; list item staggers: `20–50ms` (default `25ms` for menu rows).
- **1:1 Gestures & instant interruption:**
  - Dragging down to dismiss a lightbox tracks pointer/finger **1:1**, scaling the dragged card down to `0.82`; release preserves velocity and glides to the nearer state.
  - Mid-animation user input takes over immediately from the current frame — **never lock input or wait for a transition to finish**.
- **Static exemptions:** Window resize and responsive breakpoint jumps are **never** animated.

---

## 3. Platform Implementation Rules

- **Web (`apps/web`):**
  - Prefer the **View Transitions API** (`view-transition-name` on shared media/title elements) for same-document and routed transitions, with direct fallback where unsupported.
  - Use **FLIP** (or Motion's `layout` / `layoutId`) for masonry reflow, selection pill stretch, and card-to-lightbox continuity.
  - Hover states must **never** shift layout; click targets remain hit-testable during transitions.
- **Android (`apps/android`, Kotlin + Jetpack Compose):**
  - Use `SharedTransitionLayout` with `Modifier.sharedElement` / `Modifier.sharedBounds` for tile-to-viewer and collection navigation.
  - Use `AnimatedContent` and `Modifier.animateItem` for masonry/list insertions, filters, and reflow.
  - Wire **Predictive Back** for gesture-driven back navigation so swipe-back, pull-down-to-close, and button taps all drive the exact same continuous animation inside system safe areas.

---

## 4. Accessibility & Verification Checklist (Enforced by `.claude/skills/verify/` & Reviewer)

1. **Reduce Motion:** When `prefers-reduced-motion: reduce` (Web) or Animator Duration Scale = 0 / reduced motion (Android) is active, strip spatial movement and scaling and keep only a clean **`~150ms` state fade**.
2. **Focus & screen readers:** Opening a dialog/lightbox/menu moves focus to its title or first control; closing returns focus cleanly to the exact triggering tile or button. Announcements remain intact.
3. **Zero-jump handoff:** First and last frames match exact resting layouts — **0px jump** on handover.
4. **Edge-case matrix (mandatory before `VERDICT: PASS`):**
   - Long titles, short titles, missing/slow images, first item, last item, empty collections, scrolled walls.
   - Rapid repeated clicks, backing out mid-animation, cancelled pull-down gestures.
   - Desktop (`1440×900`) & mobile (`390×844`) viewports, Reduce Motion ON/OFF, keyboard navigation.
   - Resting screens look identical before/after animation wiring, with zero console errors or test regressions.
