CREATE TABLE agent_stories (
  agent_id text PRIMARY KEY NOT NULL REFERENCES agents(id),
  origin text NOT NULL,
  recent text NOT NULL,
  wayward text NOT NULL,
  updated_at text NOT NULL DEFAULT CURRENT_TIMESTAMP
);
