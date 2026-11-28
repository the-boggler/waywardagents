CREATE TABLE agent_homes (
  agent_id text PRIMARY KEY NOT NULL REFERENCES agents(id),
  home_url text
);
--> statement-breakpoint
CREATE TABLE agent_storage (
  agent_id text PRIMARY KEY NOT NULL REFERENCES agents(id),
  state_json text NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 0,
  updated_at text
);
