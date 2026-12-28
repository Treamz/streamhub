import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App, type PageState } from './App';
import './styles.css';

/** The server puts the page state into <script id="streamhub-state">; under `vite dev` it is fetched. */
async function loadState(): Promise<PageState> {
  const inline = document.getElementById('streamhub-state');
  if (inline?.textContent) return JSON.parse(inline.textContent) as PageState;
  const res = await fetch('/configure.json');
  return (await res.json()) as PageState;
}

loadState().then((state) => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App state={state} />
    </StrictMode>,
  );
});
