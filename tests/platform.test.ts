// Loads every Worker test, so that they share one pair of running Workers. In
// this order, because the first one expects an empty database.
import "./workers/schema.ts";
import "./workers/size.ts";
import "./workers/config.ts";
import "./workers/events.ts";
import "./workers/replay.ts";
import "./workers/forget.ts";
import "./workers/cleanup.ts";
import "./workers/access.ts";
import "./workers/sites.ts";
import "./workers/api.ts";
import "./workers/click-events.ts";
import "./workers/funnels.ts";
import "./workers/heatmap.ts";
import "./workers/recordings.ts";
import "./workers/stats.ts";
import "./workers/sessions.ts";
