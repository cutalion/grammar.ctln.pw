import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { isOpenRouterCallback, resumeOpenRouter } from './providers/openrouterAuth';
import './index.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);
if (isOpenRouterCallback()) {
  root.render(<p role="status" className="p-8 text-center text-sm">Connecting to OpenRouter…</p>);
}

void resumeOpenRouter().then((auth) => {
  root.render(
    <React.StrictMode>
      <App auth={auth} />
    </React.StrictMode>,
  );
});
