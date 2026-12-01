import { useCollector } from "../hooks/useCollector.js";
import StatusCard from "../components/StatusCard.jsx";
import Controls from "../components/Controls.jsx";
import TypeZone from "../components/TypeZone.jsx";
import PrivacyNotice from "../components/PrivacyNotice.jsx";
import PublicHeader from "../components/PublicHeader.jsx";
import { Link } from "../router.jsx";

export default function CollectorPage() {
  const {
    status,
    statusLabel,
    sessionId,
    keyboardCount,
    mouseCount,
    lastEvent,
    start,
    stop,
    download,
    clear,
  } = useCollector();

  return (
    <div className="public-page">
      <PublicHeader />
      <main className="container collector-workspace" id="main-content">
      <header className="app-header">
        <h1>Local collector</h1>
        <p className="subtitle">Inspect and export a local capture from the legacy lab. Start collection only when you are ready. Use made-up input for testing.</p>
      </header>

      <StatusCard
        status={status}
        statusLabel={statusLabel}
        sessionId={sessionId}
        keyboardCount={keyboardCount}
        mouseCount={mouseCount}
        lastEvent={lastEvent}
      />

      <Controls
        status={status}
        onStart={start}
        onStop={stop}
        onDownload={download}
        onClear={clear}
      />

      <TypeZone running={status === "running"} />

      <PrivacyNotice />

      <footer className="footer">
        <Link to="/study">Open the participant study</Link>
      </footer>
      </main>
    </div>
  );
}
