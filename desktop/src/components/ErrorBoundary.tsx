import { Component, type ReactNode } from "react";
import { Button } from "./form";

/**
 * Keeps a screen that breaks from blanking the whole app: the rest stays usable, and this part can be tried again.
 * `resetOn` (the page or tab): when it changes, the error is cleared.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; resetOn: string }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prev: { resetOn: string }) {
    if (this.state.error && prev.resetOn !== this.props.resetOn) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="m-4 space-y-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        <p className="font-medium">This part of the app stopped working.</p>
        <p>Try again. If it keeps happening, send this to your system admin: {error.message}</p>
        <Button onClick={() => this.setState({ error: null })}>Try again</Button>
      </div>
    );
  }
}
