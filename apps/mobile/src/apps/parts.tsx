// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotAppIcon, BotAppSummary, BotId } from "@j3-bots/contracts";
import {
  Baby,
  Bike,
  BookOpen,
  Briefcase,
  Calculator,
  Calendar,
  CalendarCheck,
  Car,
  ChartColumn,
  ChefHat,
  ClipboardList,
  Clock,
  Dice5,
  Dog,
  Dumbbell,
  Film,
  Gamepad2,
  Gift,
  GraduationCap,
  Heart,
  HeartPulse,
  House,
  Leaf,
  ListChecks,
  ListTodo,
  Luggage,
  type LucideIcon,
  Map as MapIcon,
  Music,
  NotebookPen,
  Package,
  PartyPopper,
  PawPrint,
  PiggyBank,
  Pill,
  Plane,
  Receipt,
  ShoppingBasket,
  ShoppingCart,
  Sparkles,
  Sprout,
  Star,
  Target,
  Trophy,
  Truck,
  Users,
  Utensils,
  Wallet,
  Wrench,
} from "lucide-react-native";
import { View } from "react-native";
import { type AvatarGround, BotAvatar } from "../components/avatar/BotAvatar.tsx";
import { useBotInk } from "../conversation/tint.ts";
import { useI18n } from "../i18n.ts";
import { useBots } from "../presentation.tsx";

// What every place that shows a bot app draws it with (decision 0129): its
// mark in the color of the bot that made it, and that bot's name.

/** Each icon an app may have (`BOT_APP_ICONS`), drawn. */
const appIcons: Record<BotAppIcon, LucideIcon> = {
  "shopping-basket": ShoppingBasket,
  "shopping-cart": ShoppingCart,
  "list-checks": ListChecks,
  "list-todo": ListTodo,
  "clipboard-list": ClipboardList,
  "notebook-pen": NotebookPen,
  pill: Pill,
  "heart-pulse": HeartPulse,
  trophy: Trophy,
  "dice-5": Dice5,
  "gamepad-2": Gamepad2,
  plane: Plane,
  map: MapIcon,
  luggage: Luggage,
  wallet: Wallet,
  "piggy-bank": PiggyBank,
  receipt: Receipt,
  calculator: Calculator,
  "chart-column": ChartColumn,
  package: Package,
  truck: Truck,
  house: House,
  utensils: Utensils,
  "chef-hat": ChefHat,
  calendar: Calendar,
  "calendar-check": CalendarCheck,
  clock: Clock,
  "book-open": BookOpen,
  "graduation-cap": GraduationCap,
  dumbbell: Dumbbell,
  bike: Bike,
  baby: Baby,
  dog: Dog,
  "paw-print": PawPrint,
  leaf: Leaf,
  sprout: Sprout,
  gift: Gift,
  "party-popper": PartyPopper,
  music: Music,
  film: Film,
  car: Car,
  wrench: Wrench,
  briefcase: Briefcase,
  users: Users,
  star: Star,
  heart: Heart,
  target: Target,
  sparkles: Sparkles,
};

/**
 * The name of the bot that made an app, as a sentence names it: a deleted
 * bot is "a deleted bot", as in a room's lines.
 */
export function useMakerName(madeBy: BotId): string {
  const { t } = useI18n();
  return useBots().get(madeBy)?.profile.name ?? t("eventLine.deletedBot");
}

/**
 * An app's mark: its icon on a rounded square washed in the color of the
 * bot that made it, neutral once that bot is deleted. With `badge`, the
 * maker's face sits on its corner, as on a Pinned tile, where it says whose
 * app it is; `ground` is what the tile sits on, which the face's cutout takes.
 */
export function AppTile({
  app,
  size,
  badge = false,
  ground = "background",
}: {
  readonly app: Pick<BotAppSummary, "icon" | "madeBy">;
  readonly size: number;
  readonly badge?: boolean;
  readonly ground?: AvatarGround;
}) {
  const maker = useBots().get(app.madeBy) ?? null;
  const ink = useBotInk(maker?.profile.avatar ?? null);
  const Glyph = appIcons[app.icon];
  const face = Math.round(size * 0.42);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size }}
    >
      <View
        className="items-center justify-center overflow-hidden bg-background"
        style={{ width: size, height: size, borderRadius: size * 0.28 }}
      >
        <View
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: ink,
            opacity: 0.16,
          }}
        />
        <Glyph size={Math.round(size * 0.48)} color={ink} />
      </View>
      {badge && maker !== null && (
        <View style={{ position: "absolute", right: -4, bottom: -4 }}>
          <BotAvatar
            avatar={maker.profile.avatar}
            seed={maker.id}
            state="idle"
            size={face}
            ground={ground}
            cutout
            still
          />
        </View>
      )}
    </View>
  );
}
