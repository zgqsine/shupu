import type { ElementSelection } from './elements.js';

export type PasteStep = { run: () => ElementSelection | void; location: string };
export type PastePlan = { steps: PasteStep[]; issues: string[] };

export function planStep(plan: PastePlan, location: string, create: () => PasteStep['run']) {
  try { plan.steps.push({ location, run: create() }); }
  catch (error) { plan.issues.push(location + '：' + (error instanceof Error ? error.message : String(error))); }
}

export function runSteps(plan: PastePlan) {
  const picks: ElementSelection[] = [];
  for (const step of plan.steps) {
    const pick = step.run();
    if (pick) picks.push(pick);
  }
  return picks;
}
