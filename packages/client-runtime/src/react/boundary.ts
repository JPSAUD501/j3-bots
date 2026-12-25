// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- a React component, which runs on the platform's timers, outside any Effect program.
import { Component, type ReactNode } from "react";

/**
 * A break this soon after a try is the same one: what was drawn meanwhile may
 * have been waiting for what breaks it.
 */
const SOON_MS = 60_000;

interface BoundaryProps {
  readonly children: ReactNode;
  /**
   * What shows in the children's place once drawing them failed; `again`
   * draws them afresh, and `tried` says that it did less than a minute before,
   * to no avail.
   */
  readonly renderBroke: (again: () => void, tried: boolean) => ReactNode;
  /** What the children are about, as the conversation shown: another one is drawn afresh by itself. */
  readonly about?: string | null | undefined;
  readonly onCaught?: (error: unknown) => void;
}

interface BoundaryState {
  readonly broke: boolean;
  readonly tried: boolean;
  readonly about: string | null | undefined;
}

/**
 * A part of the interface that fails on its own: an error thrown while it is
 * drawn leaves the rest as it was. React has boundaries only as classes.
 */
export class Boundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { broke: false, tried: false, about: this.props.about };

  static getDerivedStateFromError(): Partial<BoundaryState> {
    return { broke: true };
  }

  static getDerivedStateFromProps(
    { about }: BoundaryProps,
    state: BoundaryState,
  ): BoundaryState | null {
    return about === state.about ? null : { broke: false, tried: false, about };
  }

  override componentDidCatch(error: unknown) {
    this.props.onCaught?.(error);
  }

  override componentWillUnmount() {
    clearTimeout(this.#soon);
  }

  #soon: ReturnType<typeof setTimeout> | undefined;

  readonly #again = () => {
    clearTimeout(this.#soon);
    this.#soon = setTimeout(
      // What shows as broken by then still is what the try did not help.
      () => this.setState(({ broke }) => (broke ? null : { tried: false })),
      SOON_MS,
    );
    this.setState({ broke: false, tried: true });
  };

  override render() {
    return this.state.broke
      ? this.props.renderBroke(this.#again, this.state.tried)
      : this.props.children;
  }
}
