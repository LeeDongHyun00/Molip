/**
 * Whether every listed day has a loaded list. A date without an entry has not
 * been read yet, which is different from a day with no tasks.
 */
export function dayPlansLoaded(
  dayPlans: Readonly<Record<string, readonly unknown[]>>,
  dates: readonly string[],
): boolean {
  return dates.every((date) =>
    Object.prototype.hasOwnProperty.call(dayPlans, date)
  );
}

export interface FirstRunGuideState {
  view: string;
  dayOffset: number;
  /** Yesterday, today and tomorrow. */
  dates: readonly string[];
  /** Day lists by date, as the planner holds them. */
  dayPlans: Readonly<Record<string, readonly unknown[]>>;
  /** Every task the app holds, by id, whichever view read it. */
  knownTasks: Readonly<Record<string, unknown>>;
  projectCount: number;
  hasTimer: boolean;
}

/**
 * The getting-started guide replaces today's empty list only while the
 * account is known to hold nothing: the three planner days have loaded empty,
 * no other view has read a task, and there is no project or timer. It is
 * derived from that state alone, so nothing is stored and nothing is fetched
 * to decide it, and it goes away as soon as any of these changes. An account
 * whose only tasks have no date and no project still sees it, because knowing
 * that would take another request.
 */
export function firstRunGuideVisible(state: FirstRunGuideState): boolean {
  if (
    state.view !== "today"
    || state.dayOffset !== 0
    || state.projectCount > 0
    || state.hasTimer
    || !dayPlansLoaded(state.dayPlans, state.dates)
  ) {
    return false;
  }
  for (const id in state.knownTasks) {
    if (Object.prototype.hasOwnProperty.call(state.knownTasks, id)) {
      return false;
    }
  }
  return true;
}
