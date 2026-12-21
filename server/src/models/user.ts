import mongoose, { Schema, Model } from "mongoose";

export interface IUser {
	googleId?: string;
	image?: string;
	name: string;
}

export const UserSchema = new Schema<IUser>({
	googleId: { type: String, unique: true, sparse: true, select: false, immutable: true },
	image: String,
	name: {
		type: String,
		ref: "Name",
		required: true,
	},
});

const User: Model<IUser> =
	mongoose.models.User ||
	mongoose.model<IUser>("User", UserSchema);

export default User;
