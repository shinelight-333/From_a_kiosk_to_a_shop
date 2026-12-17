import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '@app/App'
import { bootstrap } from '@app/bootstrap'
import '@ui/styles/global.css'

bootstrap()
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
