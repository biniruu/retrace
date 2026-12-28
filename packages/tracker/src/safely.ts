/** Wrap a function so that no error of ours, now or later, reaches the page it runs on. */
export const safely = <Args extends unknown[]>(run: (...args: Args) => unknown) => (...args: Args): void => {
  try {
    Promise.resolve(run(...args)).catch(() => {});
  } catch {
    // Not the page's problem.
  }
};
