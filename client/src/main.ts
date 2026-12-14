// Client entry. Placeholder: the real entry decides between the landing page,
// the host screen and the phone from the URL.

import './design/tokens.css';
import { DEFAULT_THEME } from '../../shared/theme.ts';

const app = document.querySelector<HTMLDivElement>('#app');
if (app) {
  document.documentElement.dataset.theme = DEFAULT_THEME;
  app.textContent = 'Pocketpad';
}
