import type { AlertState } from "../alerts";
import mongoose, { Schema, Model } from "mongoose";
import { categoryIcons, type CategoryChoice } from "../categoryIcons";
export interface IHousehold {
  syncRevision?: number;
  accountHome?: boolean;
  alerts?: AlertState;
  name: string;
  members: { userId: mongoose.Types.ObjectId; percent: number }[];
  categories: string[];
  categoryIcons?: CategoryChoice[];
}
export function checkSettings(body: IHousehold) {
  if (!body || typeof body.name !== "string" || !body.name.trim())
    throw new Error("Enter a household name.");
  const { members, categories } = body;
  if (
    members !== undefined &&
    (!Array.isArray(members) ||
      new Set(members.map((m) => String(m.userId))).size !== members.length ||
      members.some(
        (m) =>
          !mongoose.isObjectIdOrHexString(m.userId) ||
          !Number.isFinite(m.percent) ||
          m.percent < 0 ||
          m.percent > 100,
      ) ||
      Math.abs(members.reduce((s, m) => s + m.percent, 0) - 100) > 0.00001)
  )
    throw new Error("Member percentages must total 100%.");
  if (
    categories !== undefined &&
    (!Array.isArray(categories) ||
      categories.some(
        (c) => typeof c !== "string" || !c.trim() || c.length > 100,
      ))
  )
    throw new Error("Invalid categories.");
  const icons = body.categoryIcons;
  if (
    icons !== undefined &&
    (!Array.isArray(icons) ||
      icons.some(
        (item) =>
          !item ||
          !categories?.includes(item.category) ||
          !categoryIcons.includes(item.icon),
      ) ||
      new Set(icons.map((item) => item.category)).size !== icons.length)
  )
    throw new Error("Invalid category icon.");
  return { name: body.name.trim(), members, categories, categoryIcons: icons };
}
export const HouseholdSchema = new Schema<IHousehold>({
  syncRevision: Number,
  accountHome: { type: Boolean, unique: true, sparse: true, immutable: true },
  name: { type: String, trim: true, required: true },
  members: [
    {
      _id: false,
      userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
      percent: { type: Number, min: 0, max: 100, required: true },
    },
  ],
  categories: [String],
  categoryIcons: [
    {
      _id: false,
      category: { type: String, required: true },
      icon: { type: String, enum: categoryIcons, required: true },
    },
  ],
  alerts: Schema.Types.Mixed,
});
const Household: Model<IHousehold> =
  mongoose.models.Household ||
  mongoose.model<IHousehold>("Household", HouseholdSchema);
export default Household;
