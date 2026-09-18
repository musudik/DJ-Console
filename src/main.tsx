import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

function Boot() {
  const [ready, setReady] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  React.useEffect(() => {
    import('./audio/engine').then(m => m.getEngine().ready).then(() => setReady(true)).catch(e => setErr(e?.message || String(e)));
  }, []);
  if (err) return <div className="boot-error"><h2>Audio engine failed to start</h2><p>{err}</p><p>Use a recent Chrome, Edge, Firefox or Safari over HTTPS (or localhost).</p></div>;
  if (!ready) return <div className="boot"><div className="logo big">DJ<span>CONSOLE</span></div><p>Loading audio engine…</p></div>;
  return <App />;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Boot /></React.StrictMode>);
