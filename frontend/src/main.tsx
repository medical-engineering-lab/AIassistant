import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ConfigProvider, App as AntApp } from 'antd'
import App from './App'
import { I18nProvider } from './i18n'
import { initButtonActive } from './lib/btnActive'
import './index.css'

// 全局按钮点击反色：点击后保持高亮，直到点击下一个按钮
initButtonActive()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider theme={{ token: { colorPrimary: '#4f46e5', borderRadius: 8 } }}>
      <I18nProvider>
        <AntApp>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </AntApp>
      </I18nProvider>
    </ConfigProvider>
  </React.StrictMode>,
)
