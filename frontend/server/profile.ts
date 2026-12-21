import { connect } from "@server/db/hosted";
import Household from "@server/models/household";
import User from "@server/models/user";
import { allowed } from "./access";

type GoogleProfile = {
  id?: string;
  name?: string | null;
  image?: string | null;
};

// Only called with an authenticated server session. Never accept a member
// identity from the browser or match a Google account by its display name.
export async function syncProfile(profile: GoogleProfile) {
  if (!profile.id || !allowed(profile.id)) throw Error("Approval required");
  await connect();
  await Promise.all([User.init(), Household.init()]);
  const name = profile.name?.trim() || "Household member";
  const image = /^https:\/\/(?:[\w-]+\.)*googleusercontent\.com\//i.test(
    profile.image || "",
  )
    ? profile.image!
    : "";
  const member = await User.findOneAndUpdate(
    { googleId: profile.id },
    { $set: { name, image }, $setOnInsert: { googleId: profile.id } },
    { upsert: true, returnDocument: "after" },
  );
  const first = { userId: member._id, percent: 100 };
  const home = await Household.findOneAndUpdate(
    { accountHome: true },
    { $setOnInsert: { accountHome: true, name: "Our home", members: [first] } },
    { upsert: true, returnDocument: "after" },
  );
  if (!home.members.some((m) => member._id.equals(m.userId))) {
    // Compare and set: concurrent visits cannot append twice or reset a split.
    if (home.members.length === 1) {
      await Household.updateOne(
        {
          _id: home._id,
          members: { $size: 1 },
          "members.userId": { $ne: member._id },
        },
        {
          $inc: { syncRevision: 1 },
          $set: {
            members: [home.members[0].userId, member._id].map((userId) => ({
              userId,
              percent: 50,
            })),
          },
        },
      );
    }
    if (
      !(await Household.exists({ _id: home._id, "members.userId": member._id }))
    )
      throw Error("Household already has two members");
  }
  return { _id: String(member._id), name, image };
}
