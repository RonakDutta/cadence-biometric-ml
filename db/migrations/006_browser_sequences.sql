BEGIN;

CREATE TABLE IF NOT EXISTS browser_study_enrollment (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    revision BIGINT PRIMARY KEY,
    recordings BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS browser_study_sequences (
    run_id UUID NOT NULL REFERENCES browser_takeover_runs(id) ON DELETE CASCADE,
    window_id BIGINT PRIMARY KEY REFERENCES browser_risk_windows(id) ON DELETE CASCADE,
    recording BYTEA NOT NULL
);
CREATE INDEX IF NOT EXISTS browser_study_sequences_run ON browser_study_sequences (run_id);

CREATE TABLE IF NOT EXISTS browser_neural_profiles (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    revision BIGINT PRIMARY KEY,
    model_id TEXT NOT NULL,
    centroid BYTEA NOT NULL
);

ALTER TABLE browser_risk_windows ADD COLUMN IF NOT EXISTS scorer TEXT NOT NULL DEFAULT 'statistical';
ALTER TABLE browser_risk_windows ADD COLUMN IF NOT EXISTS neural_score DOUBLE PRECISION;

COMMIT;
