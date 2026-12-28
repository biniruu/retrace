/**
 * Statements that delete one session from D1. Each takes the session's ID and
 * then its site's. Movement goes first: it is found through the page views.
 */
export const DELETE_SESSION = [
  "DELETE FROM move_grids WHERE pageview_id IN (SELECT id FROM pageviews WHERE session_id = ?1 AND site_id = ?2)",
  ...["clicks", "events", "pageviews"].map((table) => `DELETE FROM ${table} WHERE session_id = ?1 AND site_id = ?2`),
  "DELETE FROM sessions WHERE id = ?1 AND site_id = ?2",
];
