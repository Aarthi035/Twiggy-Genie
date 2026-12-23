import type { Clock } from "./clock";
import type { AppConfig } from "./config";
import type { Database } from "./db/client";

/** Everything a route handler needs, injected so tests can swap the clock/db. */
export interface AppDeps {
  db: Database;
  config: AppConfig;
  clock: Clock;
}
