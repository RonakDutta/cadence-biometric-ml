BEGIN;

CREATE TABLE IF NOT EXISTS browser_passkeys (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    credential_id BYTEA NOT NULL UNIQUE,
    public_key BYTEA NOT NULL,
    sign_count BIGINT NOT NULL CHECK (sign_count >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS browser_tokens (
    digest BYTEA PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    purpose TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    challenge BYTEA,
    UNIQUE (user_id, session_id, purpose)
);
CREATE INDEX IF NOT EXISTS browser_tokens_expiry ON browser_tokens (expires_at);

CREATE TABLE IF NOT EXISTS browser_limits (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL,
    until_at TIMESTAMPTZ NOT NULL,
    uses INTEGER NOT NULL CHECK (uses > 0),
    PRIMARY KEY (user_id, scope)
);

CREATE SEQUENCE IF NOT EXISTS browser_profile_revision;

CREATE TABLE IF NOT EXISTS browser_profiles (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bundle_id TEXT NOT NULL CHECK (length(bundle_id) = 64),
    revision BIGINT NOT NULL CHECK (revision > 0),
    ciphertext BYTEA NOT NULL,
    sample_count INTEGER NOT NULL CHECK (sample_count BETWEEN 1 AND 12),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, bundle_id)
);

CREATE TABLE IF NOT EXISTS browser_recording_digests (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    digest BYTEA NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, digest)
);
CREATE INDEX IF NOT EXISTS browser_recordings_retention ON browser_recording_digests (received_at);

CREATE TABLE IF NOT EXISTS browser_risk_windows (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    bundle_id TEXT NOT NULL,
    revision BIGINT NOT NULL,
    observation TEXT NOT NULL CHECK (observation IN ('genuine_like', 'suspicious', 'insufficient')),
    score DOUBLE PRECISION CHECK (score BETWEEN -1 AND 1),
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS browser_windows_recent
    ON browser_risk_windows (user_id, session_id, bundle_id, revision, id DESC);
CREATE INDEX IF NOT EXISTS browser_windows_retention ON browser_risk_windows (received_at);

COMMIT;
