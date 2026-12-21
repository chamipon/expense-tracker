import {
  Tag,
  Gift,
  Cake,
  PartyPopper,
  Heart,
  Flower2,
  ShoppingBasket,
  ShoppingBag,
  Store,
  Utensils,
  Coffee,
  Pizza,
  House,
  Sofa,
  Hammer,
  Zap,
  Wifi,
  Smartphone,
  Car,
  Fuel,
  Bus,
  Bike,
  Plane,
  Luggage,
  PawPrint,
  Baby,
  Shirt,
  HeartPulse,
  Pill,
  Dumbbell,
  Popcorn,
  Gamepad2,
  Music,
  BookOpen,
  GraduationCap,
  Palette,
  Wallet,
  CreditCard,
  PiggyBank,
  Landmark,
  Briefcase,
  Star,
  type LucideIcon,
} from "lucide-react";
import {
  categoryIcons,
  type CategoryIcon,
  type CategoryChoice,
} from "@server/categoryIcons";
import { apiRequest, updateHousehold, type Household } from "@/lib/api";

const icons: Record<CategoryIcon, LucideIcon> = {
  Tag,
  Gift,
  Cake,
  PartyPopper,
  Heart,
  Flower2,
  ShoppingBasket,
  ShoppingBag,
  Store,
  Utensils,
  Coffee,
  Pizza,
  House,
  Sofa,
  Hammer,
  Zap,
  Wifi,
  Smartphone,
  Car,
  Fuel,
  Bus,
  Bike,
  Plane,
  Luggage,
  PawPrint,
  Baby,
  Shirt,
  HeartPulse,
  Pill,
  Dumbbell,
  Popcorn,
  Gamepad2,
  Music,
  BookOpen,
  GraduationCap,
  Palette,
  Wallet,
  CreditCard,
  PiggyBank,
  Landmark,
  Briefcase,
  Star,
};
const defaults = new Map<string, LucideIcon>([
  ["Groceries", ShoppingBasket],
  ["Dining", Utensils],
  ["Housing", House],
  ["Utilities", Zap],
  ["Transport", Car],
  ["Shopping", ShoppingBag],
  ["Entertainment", Popcorn],
  ["Health", HeartPulse],
  ["Pets", PawPrint],
  ["Other", Tag],
]);

export function iconFor(category: string, choices: CategoryChoice[] = []) {
  const key = choices.find((item) => item.category === category)?.icon ?? "Tag";
  return defaults.get(category) ?? icons[key] ?? Tag;
}

export function withIcon(
  choices: CategoryChoice[] = [],
  choice: CategoryChoice,
) {
  return [
    ...choices.filter((item) => item.category !== choice.category),
    choice,
  ];
}

export function saveCategoryIcon(
  home: Household,
  choice: CategoryChoice,
  hosted: boolean,
) {
  if (hosted)
    return apiRequest<Household>("/households/" + home._id + "/category-icon", {
      method: "PATCH",
      json: choice,
    });
  return updateHousehold(home._id, {
    name: home.name,
    members: home.members,
    categories: [...new Set([...(home.categories ?? []), choice.category])],
    categoryIcons: withIcon(home.categoryIcons, choice),
  });
}

export function IconPicker({
  value,
  onSelect,
  disabled,
}: {
  value: CategoryIcon;
  onSelect: (icon: CategoryIcon) => void;
  disabled?: boolean;
}) {
  return (
    <div className="categoryPicker" role="group" aria-label="Category icon">
      {categoryIcons.map((key) => {
        const Icon = icons[key];
        const label = key
          .replace(/([a-z])([A-Z])/g, "$1 $2")
          .replace(/\d+$/, "");
        return (
          <button
            type="button"
            key={key}
            title={label}
            aria-label={label}
            disabled={disabled}
            aria-pressed={key === value}
            onClick={() => onSelect(key)}
          >
            <Icon />
          </button>
        );
      })}
    </div>
  );
}

export function CategoryChips({
  categories,
  choices,
  choose,
}: {
  categories: string[];
  choices?: CategoryChoice[];
  choose: (name: string) => void;
}) {
  return (
    <div className="chips categoryChips">
      {categories.map((c) => {
        const Icon = iconFor(c, choices);
        if (defaults.has(c))
          return (
            <small key={c}>
              <Icon />
              {c}
            </small>
          );
        return (
          <button
            type="button"
            className="secondary"
            key={c}
            onClick={() => choose(c)}
            aria-label={"Choose icon for " + c}
            title={"Choose icon for " + c}
          >
            <Icon />
            {c}
          </button>
        );
      })}
    </div>
  );
}
