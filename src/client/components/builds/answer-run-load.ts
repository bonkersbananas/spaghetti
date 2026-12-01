/**
 * The way into the answer sheet (decision 0086) for the shell: a module of its own with nothing else in it. A lazy
 * import carries the list of every file its target needs (the attempt sheet's, about 1.6 kB gzip), and it is this
 * module's chunk, fetched once the app is idle or at the first press, that carries it, not the first load of every screen.
 */
export const loadAnswerRun = () => import("./AnswerRun");
