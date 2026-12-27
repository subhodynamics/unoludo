import { Component, type ErrorInfo, type ReactNode } from 'react';
import { logError } from '../utils/logger';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    errorStack: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error',
      errorStack: error?.stack || '',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    logError('ErrorBoundary', error?.message || 'Render crash', {
      stack: error?.stack,
      componentStack: info?.componentStack,
    });
  }

  handleReload = () => {
    window.location.reload();
  };

  handleCopy = async () => {
    const payload = `Fourfold Crash Report\n${this.state.errorMessage}\n\n${this.state.errorStack}`;
    try {
      await navigator.clipboard.writeText(payload);
    } catch {
      // ignore clipboard restrictions
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="crash-screen" role="alert">
        <div className="crash-card">
          <h1 className="crash-title">Table interrupted</h1>
          <p className="crash-copy">
            Something unexpected happened in the interface. Reloading usually restores your seat right away.
          </p>
          <pre className="crash-detail">{this.state.errorMessage}</pre>
          <div className="crash-actions">
            <button type="button" className="btn btn--primary" onClick={this.handleReload}>
              Reload Table
            </button>
            <button type="button" className="btn btn--secondary" onClick={this.handleCopy}>
              Copy Error
            </button>
          </div>
        </div>
      </div>
    );
  }
}
