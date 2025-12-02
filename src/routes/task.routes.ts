import express from "express";
import mongoose from "mongoose";
import Task from "../models/Task";
import Group from "../models/Group";
import { auth, AuthRequest } from "../middleware/auth";

const router = express.Router();

/**
 * Helper: marque les tâches expirées TERMINE
 */
export async function markExpiredTasks() {
  try {
    const now = new Date();
    const res = await Task.updateMany(
      { deadline: { $ne: null, $lte: now }, status: { $ne: "TERMINE" } },
      { $set: { status: "TERMINE" } }
    );
    if (res.modifiedCount && res.modifiedCount > 0) {
      console.log(`✅ ${res.modifiedCount} tâche(s) marquée(s) TERMINE (deadline atteinte)`);
    }
  } catch (err) {
    console.error("Erreur markExpiredTasks:", err);
  }
}

// run once on import and every minute
markExpiredTasks();
setInterval(markExpiredTasks, 60 * 1000);

/**
 * Create task (group optional => personal task when no group)
 */
router.post("/", auth, async (req: AuthRequest, res) => {
  try {
    const { title, description, group, assignedTo, deadline } = req.body;
    if (!title) return res.status(400).json({ message: "Titre obligatoire" });

    const ownerId = new mongoose.Types.ObjectId(req.user!.id);

    // if group provided validate membership
    if (group) {
      if (!mongoose.Types.ObjectId.isValid(group)) return res.status(400).json({ message: "group ID invalide" });
      const isMember = await Group.findOne({ _id: group, members: ownerId });
      if (!isMember) return res.status(403).json({ message: "Accès refusé au groupe" });
    }

    const deadlineDate = deadline ? new Date(deadline) : null;

    const taskData: any = {
      title,
      description,
      group: group && mongoose.Types.ObjectId.isValid(group) ? group : null,
      assignedTo: assignedTo && mongoose.Types.ObjectId.isValid(assignedTo) ? assignedTo : null,
      owner: ownerId,
      deadline: deadlineDate,
    };

    // set status depending on deadline: if deadline already passed => TERMINE else EN_COURS
    if (deadlineDate && deadlineDate <= new Date()) {
      taskData.status = "TERMINE";
    } else {
      taskData.status = "EN_COURS";
    }

    const task = await Task.create(taskData);
    const populated = await Task.findById(task._id).populate("assignedTo", "email").populate("owner", "email").populate("group", "name");
    res.status(201).json(populated);
  } catch (error) {
    console.error("Erreur création tâche:", error);
    res.status(500).json({ error: "Erreur création tâche" });
  }
});

/**
 * Get all relevant tasks for user:
 * - tasks the user owns (personal or group-owned)
 * - tasks assigned to the user
 * - tasks in groups where the user is member
 */
router.get("/", auth, async (req: AuthRequest, res) => {
  try {
    const userId = new mongoose.Types.ObjectId(req.user!.id);

    // find groupIds where user is member
    const groups = await Group.find({ members: userId }).select("_id");
    const groupIds = groups.map((g) => g._id);

    const tasks = await Task.find({
      $or: [
        { owner: userId },
        { assignedTo: userId },
        { group: { $in: groupIds } },
      ],
    })
      .populate("group", "name")
      .populate("assignedTo", "email")
      .populate("owner", "email")
      .sort({ createdAt: -1 });

    // update deadlines before returning (best-effort)
    await markExpiredTasks();

    res.json(tasks);
  } catch (error) {
    console.error("Erreur récupération tâches:", error);
    res.status(500).json({ error: "Erreur récupération tâches" });
  }
});

/**
 * Get tasks for one group (user must be member)
 */
router.get("/group/:groupId", auth, async (req: AuthRequest, res) => {
  try {
    const { groupId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(groupId)) return res.status(400).json({ message: "groupId invalide" });

    const userId = new mongoose.Types.ObjectId(req.user!.id);
    const group = await Group.findById(groupId);
    if (!group) return res.status(404).json({ message: "Groupe introuvable" });

    if (!group.members.some((m: mongoose.Types.ObjectId) => m.equals(userId))) {
      return res.status(403).json({ message: "Accès refusé" });
    }

    const tasks = await Task.find({ group: groupId })
      .populate("assignedTo", "email")
      .populate("owner", "email")
      .sort({ createdAt: -1 });

    // update deadlines before returning
    await markExpiredTasks();

    res.json(tasks);
  } catch (error) {
    console.error("Erreur list group tasks:", error);
    res.status(500).json({ error: "Erreur récupération tâches groupe" });
  }
});

/**
 * Get single task (owner OR assignedTo OR group member)
 */
router.get("/:taskId", auth, async (req: AuthRequest, res) => {
  try {
    const { taskId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(taskId)) return res.status(400).json({ message: "taskId invalide" });

    const userId = new mongoose.Types.ObjectId(req.user!.id);
    const task = await Task.findById(taskId).populate("assignedTo", "email").populate("owner", "email").populate("group", "name");
    if (!task) return res.status(404).json({ message: "Tâche introuvable" });

    // permission check
    if (task.owner && task.owner._id && task.owner._id.equals(userId)) {
      // owner allowed
    } else if (task.assignedTo && (task.assignedTo as any)._id && (task.assignedTo as any)._id.equals(userId)) {
      // assigned allowed
    } else if (task.group) {
      const group = await Group.findById(task.group);
      if (!group || !group.members.some((m: mongoose.Types.ObjectId) => m.equals(userId))) {
        return res.status(403).json({ message: "Accès refusé" });
      }
    } else {
      // personal task and not owner
      return res.status(403).json({ message: "Accès refusé" });
    }

    // ensure deadlines applied
    await markExpiredTasks();

    const fresh = await Task.findById(taskId).populate("assignedTo", "email").populate("owner", "email").populate("group", "name");
    res.json(fresh);
  } catch (error) {
    console.error("Erreur récupération tâche:", error);
    res.status(500).json({ error: "Erreur récupération tâche" });
  }
});

/**
 * Update task
 * - personal tasks => only owner
 * - group tasks => any group member (change if you want stricter rules)
 */
router.put("/:taskId", auth, async (req: AuthRequest, res) => {
  try {
    const { taskId } = req.params;
    const { title, description, status, assignedTo, deadline } = req.body;

    if (!mongoose.Types.ObjectId.isValid(taskId)) return res.status(400).json({ message: "taskId invalide" });

    const userId = new mongoose.Types.ObjectId(req.user!.id);
    const task = await Task.findById(taskId);
    if (!task) return res.status(404).json({ message: "Tâche non trouvée" });

    // permission:
    if (task.group) {
      const group = await Group.findById(task.group);
      if (!group || !group.members.some((m: mongoose.Types.ObjectId) => m.equals(userId))) {
        return res.status(403).json({ message: "Accès refusé" });
      }
    } else {
      if (!task.owner.equals(userId)) {
        return res.status(403).json({ message: "Seul le propriétaire peut modifier cette tâche" });
      }
    }

    if (title !== undefined) task.title = title;
    if (description !== undefined) task.description = description;
    if (status !== undefined && ["A_FAIRE", "EN_COURS", "TERMINE"].includes(status)) task.status = status;
    if (assignedTo !== undefined) {
      task.assignedTo = assignedTo && mongoose.Types.ObjectId.isValid(assignedTo) ? assignedTo : null;
    }
    if (deadline !== undefined) {
      task.deadline = deadline ? new Date(deadline) : null;
      // if deadline is past, mark TERMINE; if moved to future and currently TERMINE, set to EN_COURS
      if (task.deadline && task.deadline <= new Date()) {
        task.status = "TERMINE";
      } else if (task.status === "TERMINE" && task.deadline && task.deadline > new Date()) {
        task.status = "EN_COURS";
      }
    }

    await task.save();
    const populated = await Task.findById(task._id).populate("assignedTo", "email").populate("owner", "email").populate("group", "name");
    res.json(populated);
  } catch (error) {
    console.error("Erreur modification tâche:", error);
    res.status(500).json({ error: "Erreur modification tâche" });
  }
});

/**
 * Delete task
 */
router.delete("/:taskId", auth, async (req: AuthRequest, res) => {
  try {
    const { taskId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(taskId)) return res.status(400).json({ message: "taskId invalide" });

    const userId = new mongoose.Types.ObjectId(req.user!.id);
    const task = await Task.findById(taskId);
    if (!task) return res.status(404).json({ message: "Tâche non trouvée" });

    // Permissions
    if (task.group) {
      const group = await Group.findById(task.group);
      if (!group || !group.members.some((m: mongoose.Types.ObjectId) => m.equals(userId))) {
        return res.status(403).json({ message: "Accès refusé" });
      }
    } else {
      if (!task.owner.equals(userId)) {
        return res.status(403).json({ message: "Seul le propriétaire peut supprimer cette tâche" });
      }
    }

    await Task.findByIdAndDelete(taskId);
    res.json({ message: "Tâche supprimée" });
  } catch (error) {
    console.error("Erreur suppression tâche:", error);
    res.status(500).json({ error: "Erreur suppression tâche" });
  }
});

export default router;
