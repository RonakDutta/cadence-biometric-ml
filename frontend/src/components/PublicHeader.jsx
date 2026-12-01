import { useAuth } from "../auth.js";
import Emblem from "../landing/Emblem.jsx";
import { Link } from "../router.jsx";
import "./public-access.css";

export default function PublicHeader({ landing = false }) {
  const session = useAuth();

  return (
    <header className="public-header">
      <div className="public-wrap public-header-inner">
        <Link className="public-brand" to="/" aria-label="Cadence home">
          <Emblem size={35} />
          <span>Cadence</span>
        </Link>
        <nav className="public-nav" aria-label="Primary">
          {landing && (
            <>
              <a className="public-nav-detail" href="#how-it-works">How it works</a>
              <a className="public-nav-detail" href="#security">Privacy</a>
            </>
          )}
          <Link to="/study">Study</Link>
          {landing && <Link className="public-nav-signin" to={session ? "/risk-pilot" : "/login"}>
            {session ? "Security" : "Sign in"}
          </Link>}
        </nav>
      </div>
    </header>
  );
}
