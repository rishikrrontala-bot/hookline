import { useEffect, useState } from 'react';
import { Landing } from './components/Landing';
import { Workspace } from './components/Workspace';

function route() {
  const hash = location.hash;
  return hash === '#workspace' || hash === '#sample' ? hash : '';
}

export function App() {
  const [view, setView] = useState(route);
  useEffect(() => {
    const sync = () => setView(route());
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  useEffect(() => {
    if (!view && location.hash) {
      document.getElementById(location.hash.slice(1))?.scrollIntoView();
    } else window.scrollTo(0, 0);
  }, [view]);

  return (
    <>
      <a className="skip-link" href="#main" onClick={event => {
        event.preventDefault();
        document.getElementById('main')?.focus();
      }}>Skip to content</a>
      {view
        ? <Workspace key={view} initialSample={view === '#sample'} onExit={() => { location.hash = ''; }} />
        : <Landing onEnter={() => { location.hash = 'workspace'; }} />}
    </>
  );
}
