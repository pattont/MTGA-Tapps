import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { syncReviewSleeves } from './replay/reviewSleeves';

syncReviewSleeves();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
