import { createRoot } from 'react-dom/client';
import { App } from './ui/App.tsx';
import { lang } from './i18n.ts';
import './styles.css';

document.documentElement.lang = lang;

createRoot(document.getElementById('root')!).render(<App />);
