import { useRef, useState } from "react";
import { logoutAccount } from "../api.js";
import { getAccessToken, logOut, useAuth } from "../auth.js";
import { Link } from "../router.jsx";
import Emblem from "../landing/Emblem.jsx";
import "./authenticated-header.css";

export default function AuthenticatedHeader({
	active,
	legacyAvailable = true,
}) {
	const session = useAuth();
	const pending = useRef(false);
	const [signingOut, setSigningOut] = useState(false);
	const [signOutError, setSignOutError] = useState(false);
	const inLab = ["enrollment", "verification", "continuous"].includes(active);

	async function handleLogout() {
		if (!session || pending.current) return;
		pending.current = true;
		setSigningOut(true);
		setSignOutError(false);
		try {
			const result = await logoutAccount({ token: session.token });
			if (getAccessToken() !== session.token) return;
			if (result.ok || result.status === 401) logOut();
			else setSignOutError(true);
		} finally {
			pending.current = false;
			setSigningOut(false);
		}
	}

	return (
		<header className="auth-header cadence-header">
			<div className="auth-header-inner">
				<Link to="/" className="auth-brand" aria-label="Cadence home">
					<Emblem size={32} className="auth-brand-emblem" />
					<span>
						<strong>Cadence</strong>
						<small>Session protection</small>
					</span>
				</Link>
				<nav className="auth-header-nav" aria-label="Primary">
					<Link
						to="/risk-pilot"
						aria-current={active === "riskPilot" ? "page" : undefined}
					>
						My protection
					</Link>
				</nav>
				<nav className="auth-research-nav" aria-label="Research tools">
					<span>Research</span>
					<Link to="/study">Participant study</Link>
					{legacyAvailable && (
						<Link
							to="/enrollment"
							aria-current={active === "enrollment" ? "page" : undefined}
							className={inLab ? "auth-current-area" : undefined}
						>
							Legacy lab
						</Link>
					)}
				</nav>
				<div className="auth-controls">
					<span className="auth-username" title={session?.user}>
						{session?.user}
					</span>
					<button
						type="button"
						className="auth-logout"
						onClick={handleLogout}
						disabled={!session || signingOut}
					>
						{signingOut ? "Signing out…" : "Sign out"}
					</button>
				</div>
			</div>
			{signOutError && (
				<div role="alert" className="auth-signout-error">
					Server sign-out failed. Retry to revoke the session.
					<button type="button" onClick={() => logOut({ broadcast: false })}>
						Clear this tab
					</button>
				</div>
			)}
		</header>
	);
}
