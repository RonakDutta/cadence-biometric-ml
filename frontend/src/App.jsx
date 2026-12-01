import { Component, lazy, Suspense, useEffect, useRef } from "react";
import { getSessionNotice, useAuth } from "./auth.js";
import { navigate, resolveRoute, useLocation } from "./router.jsx";
import "./pages/cadence-app.css";

const pages = {
	landing: lazy(() => import("./landing/LandingPage.jsx")),
	registration: lazy(() => import("./registration/RegistrationPage.jsx")),
	login: lazy(() => import("./login/LoginPage.jsx")),
	collector: lazy(() => import("./pages/CollectorPage.jsx")),
	enrollment: lazy(() => import("./enrollment/EnrollmentPage.jsx")),
	verification: lazy(() => import("./verification/VerificationPage.jsx")),
	continuous: lazy(() => import("./continuous/ContinuousVerificationPage.jsx")),
	study: lazy(() => import("./pages/BrowserStudyPage.jsx")),
	riskPilot: lazy(() => import("./pages/BrowserRiskPage.jsx")),
};
const protectedRoutes = new Set([
	"enrollment",
	"verification",
	"continuous",
	"riskPilot",
]);
const pageTitles = {
	registration: "Create an account",
	login: "Sign in",
	collector: "Legacy collector",
	enrollment: "Lab enrollment",
	verification: "Lab verification",
	continuous: "Continuous lab",
	study: "Participant study",
	riskPilot: "My protection",
};

class PageBoundary extends Component {
	state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	render() {
		if (!this.state.failed) return this.props.children;
		return (
			<main id="main-content" className="route-message" role="alert">
				<h1>Something went wrong on this page</h1>
				<p>
					Reload to try again. Your account and saved rhythm are unaffected. Any
					practice rounds or notes you hadn’t saved will need to be redone.
				</p>
				<button
					type="button"
					className="cx-button cx-button--primary"
					onClick={() => window.location.reload()}
				>
					Reload page
				</button>
			</main>
		);
	}
}

function PageFocus({ shouldMove }) {
	useEffect(() => {
		const main = document.querySelector("main");
		if (!main) return;
		if (!main.id) main.id = "main-content";
		if (!main.hasAttribute("tabindex")) main.tabIndex = -1;
		if (shouldMove) {
			window.scrollTo(0, 0);
			main.focus({ preventScroll: true });
		}
	}, [shouldMove]);
	return null;
}

export default function App() {
	const { pathname, route } = useLocation();
	const session = useAuth();
	const initialPath = useRef(pathname);
	const requiresAuth = protectedRoutes.has(route);
	const redirecting =
		(requiresAuth && !session) || (route === "login" && session);

	useEffect(() => {
		if (requiresAuth && !session) {
			navigate("/login", { replace: true, state: { returnTo: pathname } });
		} else if (route === "login" && session) {
			const returnTo = history.state?.returnTo;
			navigate(
				protectedRoutes.has(resolveRoute(returnTo)) ? returnTo : "/risk-pilot",
				{ replace: true },
			);
		} else if (route === null) {
			navigate("/", { replace: true });
		}
	}, [requiresAuth, pathname, route, session]);
	useEffect(() => {
		document.title =
			"Cadence | " + (pageTitles[route] || "Continuous sign-in protection");
	}, [route]);

	const Page = Object.hasOwn(pages, route) ? pages[route] : pages.landing;
	return (
		<>
			<a className="skip-to-content" href="#main-content">
				Skip to content
			</a>
			<PageBoundary key={pathname}>
				<Suspense
					fallback={
						<main id="main-content" className="route-message" role="status">
							Loading…
						</main>
					}
				>
					{redirecting ? (
						<main id="main-content" className="route-message" role="status">
							Signing you in…
						</main>
					) : (
						<>
							<Page sessionNotice={getSessionNotice()} />
							<PageFocus shouldMove={pathname !== initialPath.current} />
						</>
					)}
				</Suspense>
			</PageBoundary>
		</>
	);
}
