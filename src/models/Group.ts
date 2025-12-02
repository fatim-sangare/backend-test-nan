import mongoose from "mongoose";

const groupSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    members: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    inviteLink: { type: String, required: true, unique: true, index: true },
  },
  { timestamps: true }
);

export default mongoose.model("Group", groupSchema);
