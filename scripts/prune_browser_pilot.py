"""Expire pilot challenges, replay digests, and score windows in the configured PostgreSQL."""
import argparse
import os

import psycopg

DELETIONS = {
    "revoked_sessions": "DELETE FROM revoked_auth_sessions WHERE expires_at <= now()",
    "tokens": "DELETE FROM browser_tokens WHERE expires_at <= now()",
    "limits": "DELETE FROM browser_limits WHERE until_at <= now()",
    "live_sessions": "DELETE FROM browser_live_sessions WHERE expires_at <= now()",
    "takeover_runs": "DELETE FROM browser_takeover_runs WHERE started_at <= now() - interval '7 days'",
    "study_enrollment": "DELETE FROM browser_study_enrollment WHERE created_at <= now() - interval '30 days'",
    "neural_profiles": "DELETE FROM browser_neural_profiles n WHERE NOT EXISTS (SELECT 1 FROM browser_profiles p WHERE p.revision = n.revision)",
    "step_ups": "DELETE FROM browser_step_up_events WHERE recorded_at <= now() - interval '7 days'",
    "replay_digests": """
        DELETE FROM browser_recording_digests WHERE received_at <= now() - interval '24 hours'
    """,
    "scores": """
        DELETE FROM browser_risk_windows WHERE received_at <= now() - interval '7 days'
    """,
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database-env", default="BBA_DATABASE_URL")
    args = parser.parse_args()
    database_url = os.getenv(args.database_env)
    if not database_url:
        parser.error("configure the database URL in the specified environment variable")
    with psycopg.connect(database_url, connect_timeout=5) as connection:
        for name, statement in DELETIONS.items():
            print(name, connection.execute(statement).rowcount)


if __name__ == "__main__":
    main()
