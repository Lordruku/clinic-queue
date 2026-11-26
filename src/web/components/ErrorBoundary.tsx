import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  onRetry?: () => void;
}

export class ErrorBoundary extends Component<Props, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('UI rendering error', error, info);
  }

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="card" role="alert" style={{ margin: 24, padding: 24 }}>
        <h2>{this.props.fallbackTitle ?? 'Display Error'}</h2>
        <p>Unable to render this section. Please try again or reload the page.</p>
        <div className="row">
          <button type="button" className="primary" onClick={() => {
            this.setState({ hasError: false }, this.props.onRetry);
          }}>↻ Try Again</button>
          <button type="button" onClick={() => window.location.reload()}>Reload Page</button>
        </div>
      </div>
    );
  }
}
