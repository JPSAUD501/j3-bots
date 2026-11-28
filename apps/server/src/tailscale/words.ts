// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  TAILSCALE_MINIMUM_VERSION,
  TAILSCALE_PAGES,
  type TailscaleState,
  type TailscaleSystem,
} from "@j3-bots/contracts";

// What `j3-bots tailscale` and `j3-bots doctor` say of Tailscale: one
// sentence for where it stands, and one fix for the step that is missing.

/** One sentence on where Tailscale stands. */
export const summaryOf = (state: TailscaleState): string => {
  switch (state._tag) {
    case "unsupported":
      return state.reason === "serves-https"
        ? "The server serves HTTPS itself, so Tailscale cannot stand in front of it."
        : "The server listens on one address that is not loopback, where Tailscale passes requests on.";
    case "not-installed":
      return "Not installed on this machine.";
    case "not-running":
      return state.daemon
        ? "Installed, but turned off on this machine."
        : "Installed, but its service is not running.";
    case "signed-out":
      return "Installed, but this machine is signed out.";
    case "needs-approval":
      return "Signed in, but this machine waits for an admin of the tailnet to approve it.";
    case "outdated":
      return `Tailscale ${state.version} is older than ${TAILSCALE_MINIMUM_VERSION}, which fixes known security problems.`;
    case "https-off":
      return "Your tailnet does not give this machine HTTPS certificates yet.";
    case "off":
      return "Ready, but it does not serve your bots.";
    case "ports-taken":
      return "Something else on this machine already uses Tailscale's HTTPS ports, 443 and 8443.";
    case "on":
      return state.public
        ? `Tailscale Funnel makes ${state.origin} public on the internet.`
        : `On at ${state.origin}.`;
    case "failed":
      return `Tailscale did not answer as expected: ${state.detail}`;
  }
};

/** The one thing to do next, where there is one. */
export const fixOf = (state: TailscaleState, system: TailscaleSystem): string | undefined => {
  const linux = system === "linux";
  switch (state._tag) {
    case "unsupported":
      return state.reason === "serves-https"
        ? "Leave `tls` out of the configuration for Tailscale to serve HTTPS in front of the server."
        : "Set `host` to 0.0.0.0 or 127.0.0.1 in the configuration.";
    case "not-installed":
      return linux
        ? "`curl -fsSL https://tailscale.com/install.sh | sh`, then run this again."
        : `Install Tailscale from ${TAILSCALE_PAGES.download[system]}, then run this again.`;
    case "not-running":
      if (!linux) return "Open Tailscale and turn it on.";
      return state.daemon ? "`sudo tailscale up`" : "`sudo systemctl enable --now tailscaled`";
    case "signed-out":
      return linux
        ? "`sudo tailscale up`, then open the link it prints on any device."
        : `Open Tailscale and sign in${state.signInUrl === null ? "" : `, or open ${state.signInUrl}`}.`;
    case "needs-approval":
      return `Approve it at ${TAILSCALE_PAGES.machines}.`;
    case "outdated":
      return linux ? "`sudo tailscale update`" : "Update the Tailscale app.";
    case "https-off":
      return `Turn on MagicDNS and HTTPS on your tailnet's DNS page, once: ${TAILSCALE_PAGES.dns}`;
    case "off":
      return "`j3-bots tailscale on`";
    case "ports-taken":
      return "J3 Bots leaves them alone. `tailscale serve status` shows what holds them.";
    case "on":
      return state.public ? "`j3-bots tailscale on` makes it private again." : undefined;
    case "failed":
      return undefined;
  }
};

/** What reaching the bots through Tailscale lets in, said once it does. */
export const REACH_NOTE =
  "Only devices on your tailnet reach it, and only paired ones use your bots.";
