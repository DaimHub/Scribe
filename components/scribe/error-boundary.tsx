"use client";
import React from "react";

/**
 * Error boundary around the main content views. Without one, any render error
 * (incl. a React #185 update-depth loop) takes the WHOLE renderer down to a
 * blank "Application error" screen. This contains the failure to the active
 * view — the sidebar/topbar stay usable so the user can navigate elsewhere —
 * and logs the component stack so the underlying bug can be pinpointed.
 *
 * `resetKey` (e.g. the active section + selected meeting id) clears the error
 * when the user navigates, so a transient/data-specific failure doesn't stick.
 */
interface Props {
  children: React.ReactNode;
  resetKey?: string;
  label?: string;
}
interface State {
  message: string | null;
}

export class ViewErrorBoundary extends React.Component<Props, State> {
  state: State = { message: null };

  static getDerivedStateFromError(error: Error): State {
    return { message: error?.message ?? "Erreur inconnue" };
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.message) {
      this.setState({ message: null });
    }
  }

  componentDidCatch(error: Error, info: { componentStack?: string }) {
    // eslint-disable-next-line no-console
    console.error(
      `[ViewErrorBoundary${this.props.label ? " " + this.props.label : ""}] ${error?.message}` +
        `\ncomponentStack:${info?.componentStack ?? " (none)"}`,
    );
  }

  render() {
    if (this.state.message !== null) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <div className="text-sm font-semibold text-foreground">
            Cette vue a rencontré une erreur
          </div>
          <div className="max-w-md break-words text-xs text-muted-foreground">
            {this.state.message}
          </div>
          <div className="mt-1 flex items-center gap-2">
            <button
              type="button"
              onClick={() => this.setState({ message: null })}
              className="rounded-md border px-3 py-1.5 text-xs transition-colors hover:bg-accent"
            >
              Réessayer
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-md px-3 py-1.5 text-xs text-muted-foreground underline-offset-2 hover:underline"
            >
              Recharger l&apos;app
            </button>
          </div>
        </div>
      );
    }
    return <>{this.props.children}</>;
  }
}
