// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingsPage } from "@j3-bots/client-runtime/settings";
import {
  BellIcon,
  CpuIcon,
  GaugeIcon,
  GlobeIcon,
  InfoIcon,
  KeyRoundIcon,
  LaptopIcon,
  type LucideIcon,
  MessagesSquareIcon,
  MicIcon,
  MonitorSmartphoneIcon,
  PaletteIcon,
  PlugIcon,
  ServerIcon,
  SmartphoneIcon,
  UserRoundIcon,
} from "lucide-react";

export const pageIcons: Record<SettingsPage, LucideIcon> = {
  general: UserRoundIcon,
  appearance: PaletteIcon,
  notifications: BellIcon,
  voice: MicIcon,
  computer: LaptopIcon,
  phone: SmartphoneIcon,
  accounts: CpuIcon,
  usage: GaugeIcon,
  connectors: PlugIcon,
  secrets: KeyRoundIcon,
  browser: GlobeIcon,
  devices: MonitorSmartphoneIcon,
  telegram: MessagesSquareIcon,
  where: ServerIcon,
  about: InfoIcon,
};
