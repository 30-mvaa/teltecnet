import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { prepararInstalacion } from './instalar';
import './estilos.css';

prepararInstalacion();

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
