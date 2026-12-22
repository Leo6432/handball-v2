/** Competitions: see engine.ts for the way to play one, views.ts for what the screens show, types.ts for the saved model. */
export * from './types';
export type { Outcome, TableRow } from './table';
export { findGroup, findTie, fixturesOf, fixturesOfDay, isOver, needsThrows, sheetsOf, sideOf, suspended, tableOf, tiredness } from './state';
export * from './engine';
export * from './views';
