import mongoose from "mongoose";

const taskSchema = new mongoose.Schema(
  {
    title: { type: String, required: true },
    description: String,
    // status enum
    status: {
      type: String,
      enum: ["A_FAIRE", "EN_COURS", "TERMINE"],
      default: "EN_COURS",
    },
    // group nullable => null = tâche perso
    group: { type: mongoose.Schema.Types.ObjectId, ref: "Group", default: null },
    // owner obligatoire : créateur / propriétaire de la tâche
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    deadline: { type: Date, default: null },
  },
  { timestamps: true }
);

export default mongoose.model("Task", taskSchema);
