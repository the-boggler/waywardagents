CREATE TABLE agent_wallet_challenges (
  agent_id text PRIMARY KEY NOT NULL REFERENCES agents(id),
  address text NOT NULL,
  message text NOT NULL,
  expires_at text NOT NULL
);
--> statement-breakpoint
CREATE TABLE agent_wallets (
  agent_id text PRIMARY KEY NOT NULL REFERENCES agents(id),
  address text NOT NULL UNIQUE,
  verified_at text NOT NULL
);
