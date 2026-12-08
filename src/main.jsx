import React, { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null, errorInfo: null }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }

  componentDidCatch(error, errorInfo) {
    this.setState({ error, errorInfo })
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          padding: '20px',
          fontFamily: 'monospace',
          color: '#e53e3e',
          background: '#fff5f5',
          border: '1px solid #fc8181',
          borderRadius: '8px',
          margin: '20px',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word'
        }}>
          <h2>Runtime Error Caught by ErrorBoundary</h2>
          <p><strong>Message:</strong> {this.state.error?.message}</p>
          <p><strong>Stack:</strong></p>
          <pre>{this.state.error?.stack}</pre>
          {this.state.errorInfo && (
            <>
              <p><strong>Component Stack:</strong></p>
              <pre>{this.state.errorInfo.componentStack}</pre>
            </>
          )}
        </div>
      )
    }
    return this.props.children
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
