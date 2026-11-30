-- GI — GIN index for the my-leads additional-assignee filter.
-- Run this file ALONE, after supabase-gi-lead-assignee-ids.sql has committed.
-- CREATE INDEX CONCURRENTLY cannot run inside a transaction or a DO block.
-- It does not lock ordinary saves. It does not change who can read a lead.

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_campaign_leads_additional_agent_ids
  ON public.campaign_leads USING gin (additional_agent_ids);
