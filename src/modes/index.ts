/**
 * Pure logic of the game modes: line-ups, kits, match configurations, fast simulation, competitions, save games.
 *
 * No DOM, no Preact, no engine: everything takes the Database as a parameter, returns new objects and gives the same result on every
 * device (only newSeed() is random, only Saves.write() reads the clock). The texts are in French, ready to be shown.
 *
 * ONE MATCH
 *   matchConfig(db, { teams: [{ id: 'psg' }, { id: 'nantes' }], players: [{ side: 0, name: 'Léa' }], halfSeconds: 300, difficulty: 2 })
 *   shootoutConfig(db, choice)      seven metre throws only
 *   trainingConfig(db, { kind: 'shoot' | 'keeper', team: { id: 'psg' } })
 *   onlineConfig(db, setup, controllers)
 *   A TeamChoice may carry a kit wish ('home', 'away', 'auto') and a CustomLineup: whatever is impossible in it is repaired;
 *   checkLineup() tells what is wrong in words. quickSim(home, away, { seed }) gives the result of a match without playing it.
 *
 * ONE COMPETITION
 *   listCompetitions(db)                                             what can be played, with a sentence for each one
 *   let c = createCompetition(db, { league: 'starligue', users: [{ name: 'Léa', team: 'psg' }], options: { halfSeconds: 300 } });
 *   c = simulateToNext(db, c);                                       plays the days without a match of the users
 *   const next = nextMatch(c);                                       null: eliminated, or finished
 *   const result = await services.play({ config: competitionMatch(db, c, next), devices });
 *   c = result ? recordResult(db, c, next.fixture.id, result)        the other matches of the day are simulated as well
 *              : simulateMatch(db, c, next.fixture.id);              or: play it later, the competition does not change
 *   A level final or second leg comes back once more in nextMatch() with kind 'shootout': play it in the same way.
 *   simulateDay / simulateAll go on without the users, nextEdition(db, c) opens the following season.
 *
 *   To show it: calendarView, dayView, groupsView (tables), bracketView, ranking / topScorers / topKeepers, bestTeam, outcomeOf, trophies,
 *   roundName, slotLabel, sheetsOf (statistics of the players of a match). A Competition is plain JSON: keep it in a signal, compare it by
 *   reference, compute the views again only when it changes.
 *
 * SAVES
 *   const saves = openSaves();  saves.list();  saves.write(1, c);  saves.read(1, db);
 *   exportText(c) / importText(text, db): the same thing as a text to copy or to download.
 */
export * from './kits';
export * from './lineup';
export * from './config';
export * from './quicksim';
export * from './competition';
export * from './save';
