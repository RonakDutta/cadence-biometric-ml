import { useRef, useState } from "react";
import { logoutAccount } from "../api.js";
import { getAccessToken, logOut, useAuth } from "../auth.js";
import { Link } from "../router.jsx";
import Emblem from "../landing/Emblem.jsx";
import "./authenticated-header.css";

export default function AuthenticatedHeader() {
	const session = useAuth();
	const pending = useRef(false);
	const [signingOut, setSigningOut] = useState(false);
	const [signOutError, setSignOutError] = useState(false);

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
				<Link to="/app" className="auth-brand" aria-label="Cadence">
					<Emblem size={32} className="auth-brand-emblem" />
					<span>
						<strong>Cadence</strong>
						<small>Session protection</small>
					</span>
				</Link>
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
					Signing out on the server failed. Try again so this session is fully closed.
					<button type="button" onClick={() => logOut({ broadcast: false })}>
						Clear this tab
					</button>
				</div>
			)}
		</header>
	);
}
