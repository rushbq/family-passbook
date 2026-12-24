import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './style.css';

// 同一個分頁改貼另一條專屬連結時，只有 # 後面不同，瀏覽器不會自己重新載入
window.addEventListener('hashchange', () => window.location.reload());

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
