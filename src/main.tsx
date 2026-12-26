import { PrivacyGate } from './PrivacyGate'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PrivacyGate><App /></PrivacyGate>
  </StrictMode>,
)
