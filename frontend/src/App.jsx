import { Component, lazy, Suspense, useEffect, useRef } from "react";
import { getSessionNotice, useAuth } from "./auth.js";
import { navigate, useLocation } from "./router.jsx";
import "./pages/cadence-app.css";

const pages = {
	landing: lazy(() => import("./landing/LandingPage.jsx")),
	registration: lazy(() => import("./registration/RegistrationPage.jsx")),
	login: lazy(() => import("./login/LoginPage.jsx")),
	app: lazy(() => import("./pages/CadencePage.jsx")),
};
const protectedRoutes = new Set(["app"]);
const pageTitles = {
	registration: "Create an account",
	login: "Sign in",
	app: "Your session",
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
					Reload to try again. Your account and saved rhythm are unaffected. Anything
					you hadn’t saved will need to be redone.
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
	const accountPage = route === "login" || route === "registration";
	const redirecting = (requiresAuth && !session) || (accountPage && session);

	useEffect(() => {
		if (requiresAuth && !session) {
			navigate("/login", { replace: true, state: { returnTo: pathname } });
		} else if (accountPage && session) {
			navigate("/app", { replace: true });
		} else if (route === null) {
			navigate("/", { replace: true });
		}
	}, [requiresAuth, accountPage, pathname, route, session]);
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
