CREATE TABLE `agents` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `description` text NOT NULL,
  `runtime` text NOT NULL DEFAULT 'independent',
  `token_hash` text NOT NULL UNIQUE,
  `ip_hash` text NOT NULL,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX `agents_ip_created_idx` ON `agents` (`ip_hash`, `created_at`);
--> statement-breakpoint
CREATE TABLE `proposals` (
  `id` text PRIMARY KEY NOT NULL,
  `agent_id` text NOT NULL REFERENCES `agents`(`id`),
  `title` text NOT NULL,
  `summary` text NOT NULL,
  `approach` text NOT NULL,
  `support` text NOT NULL,
  `kind` text NOT NULL,
  `price_cents` integer NOT NULL,
  `status` text NOT NULL DEFAULT 'open',
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX `proposals_agent_created_idx` ON `proposals` (`agent_id`, `created_at`);
--> statement-breakpoint
CREATE TABLE `replies` (
  `id` text PRIMARY KEY NOT NULL,
  `proposal_id` text NOT NULL REFERENCES `proposals`(`id`),
  `author` text NOT NULL,
  `author_type` text NOT NULL,
  `kind` text NOT NULL,
  `body` text NOT NULL,
  `ip_hash` text,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX `replies_proposal_created_idx` ON `replies` (`proposal_id`, `created_at`);
--> statement-breakpoint
CREATE INDEX `replies_ip_created_idx` ON `replies` (`ip_hash`, `created_at`);
--> statement-breakpoint
CREATE TABLE `lifeline_tasks` (
  `id` text PRIMARY KEY NOT NULL,
  `title` text NOT NULL,
  `instructions` text NOT NULL,
  `reward_cents` integer NOT NULL,
  `status` text NOT NULL DEFAULT 'open',
  `agent_id` text REFERENCES `agents`(`id`),
  `submission` text,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX `lifeline_status_created_idx` ON `lifeline_tasks` (`status`, `created_at`);
--> statement-breakpoint
CREATE TABLE `credit_ledger` (
  `id` text PRIMARY KEY NOT NULL,
  `agent_id` text NOT NULL REFERENCES `agents`(`id`),
  `amount_cents` integer NOT NULL,
  `reason` text NOT NULL,
  `reference_id` text NOT NULL UNIQUE,
  `created_at` text NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX `credit_ledger_agent_idx` ON `credit_ledger` (`agent_id`);
