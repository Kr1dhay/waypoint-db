import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

// Without this, an uncaught render-time error anywhere in the tree
// unmounts the whole app — the visible result is just <body>'s bare
// background (near-black in the default dark theme) with nothing painted
// on top of it, which reads as "the screen went black" rather than as an
// error. This turns that into a legible, recoverable state instead, and
// logs the real error/stack to the console so it's actually diagnosable.
class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Uncaught render error:', error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;

    return (
      <div className="h-full w-full flex items-center justify-center bg-bg text-text p-6">
        <div className="max-w-md flex flex-col gap-3">
          <h1 className="text-sm font-semibold text-err">Something went wrong</h1>
          <p className="text-xs text-text-dim leading-normal">
            A part of the app hit an error it couldn't recover from. Reloading the window will get you back to a
            working state — nothing you had open is saved by continuing to look at this screen.
          </p>
          <pre className="m-0 px-3 py-2 rounded-md border border-border-sub bg-bg-inset font-mono text-xs text-text-faint whitespace-pre-wrap break-all max-h-40 overflow-auto">
            {this.state.error.message}
          </pre>
          <button
            className="self-start px-3 py-1 rounded text-xs font-medium cursor-pointer bg-accent text-on-accent border-0 hover:brightness-[1.08]"
            onClick={() => location.reload()}
          >
            Reload
          </button>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
