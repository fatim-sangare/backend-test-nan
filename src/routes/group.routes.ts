import express from "express";
import crypto from "crypto";
import mongoose from "mongoose";
import Group from "../models/Group";
import Task from "../models/Task";
import { auth, AuthRequest } from "../middleware/auth";

const router = express.Router();

/**
 * Create group
 */
router.post("/", auth, async (req: AuthRequest, res) => {
  try {
    const { name } = req.body;
    if (!name) return res.status(400).json({ message: "Nom du groupe requis" });

    const userId = new mongoose.Types.ObjectId(req.user!.id);

    // generate unique inviteLink (retry if collision extremely rare)
    let inviteLink = crypto.randomBytes(12).toString("hex");
    while (await Group.findOne({ inviteLink })) {
      inviteLink = crypto.randomBytes(12).toString("hex");
    }

    const group = await Group.create({
      name,
      createdBy: userId,
      members: [userId],
      inviteLink,
    });

    const populated = await Group.findById(group._id).populate("members", "email");
    res.status(201).json(populated);
  } catch (error) {
    console.error("Erreur création groupe:", error);
    res.status(500).json({ error: "Erreur création groupe" });
  }
});

/**
 * List groups for user
 */
router.get("/", auth, async (req: AuthRequest, res) => {
  try {
    const userId = new mongoose.Types.ObjectId(req.user!.id);
    const groups = await Group.find({ members: userId }).populate("members", "email");
    res.json(groups);
  } catch (error) {
    console.error("Erreur list groups:", error);
    res.status(500).json({ error: "Erreur récupération groupes" });
  }
});

/**
 * Get group details (only members)
 */
router.get("/:groupId", auth, async (req: AuthRequest, res) => {
  try {
    const { groupId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(groupId)) return res.status(400).json({ message: "groupId invalide" });

    const userId = new mongoose.Types.ObjectId(req.user!.id);
    const isMember = await Group.findOne({ _id: groupId, members: userId });
    if (!isMember) return res.status(403).json({ message: "Accès refusé" });

    const group = await Group.findById(groupId).populate("members", "email");
    if (!group) return res.status(404).json({ message: "Groupe introuvable" });
    res.json(group);
  } catch (error) {
    console.error("Erreur récupération groupe:", error);
    res.status(500).json({ error: "Erreur récupération groupe" });
  }
});

/**
 * Join group via invite link
 */
router.post("/join/:inviteLink", auth, async (req: AuthRequest, res) => {
  try {
    const { inviteLink } = req.params;
    const userId = new mongoose.Types.ObjectId(req.user!.id);

    const group = await Group.findOne({ inviteLink });
    if (!group) return res.status(404).json({ message: "Lien d'invitation invalide" });

    if (group.members.some((m: mongoose.Types.ObjectId) => m.equals(userId))) {
      const populated = await Group.findById(group._id).populate("members", "email");
      return res.json({ message: "Déjà membre du groupe", group: populated });
    }

    group.members.push(userId);
    await group.save();

    const populated = await Group.findById(group._id).populate("members", "email");
    res.json({ message: "Rejoint avec succès", group: populated });
  } catch (error) {
    console.error("Erreur join group:", error);
    res.status(500).json({ error: "Erreur pour rejoindre le groupe" });
  }
});

/**
 * Leave group (member can leave; creator cannot leave)
 */
router.post("/:groupId/leave", auth, async (req: AuthRequest, res) => {
  try {
    const { groupId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(groupId)) return res.status(400).json({ message: "groupId invalide" });

    const userId = new mongoose.Types.ObjectId(req.user!.id);
    const group = await Group.findById(groupId);
    if (!group) return res.status(404).json({ message: "Groupe introuvable" });

    if (!group.members.some((m: mongoose.Types.ObjectId) => m.equals(userId))) {
      return res.status(400).json({ message: "Vous n'êtes pas membre de ce groupe" });
    }

    if (group.createdBy.equals(userId)) {
      return res.status(400).json({
        message:
          "Le créateur ne peut pas quitter le groupe. Transférez la propriété ou supprimez le groupe si vous voulez partir.",
      });
    }

    group.members = group.members.filter((m: mongoose.Types.ObjectId) => !m.equals(userId));
    await group.save();

    // unlink tasks assigned to that member in this group (set assignedTo = null)
    await Task.updateMany({ group: groupId, assignedTo: userId }, { $set: { assignedTo: null } });

    const populated = await Group.findById(group._id).populate("members", "email");
    res.json({ message: "Vous avez quitté le groupe", group: populated });
  } catch (error) {
    console.error("Erreur leave group:", error);
    res.status(500).json({ error: "Erreur pour quitter le groupe" });
  }
});

/**
 * Remove member (creator only) -> unlink assigned tasks
 */
router.delete("/:groupId/members/:memberId", auth, async (req: AuthRequest, res) => {
  try {
    const { groupId, memberId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(groupId) || !mongoose.Types.ObjectId.isValid(memberId)) {
      return res.status(400).json({ message: "IDs invalides" });
    }

    const userId = new mongoose.Types.ObjectId(req.user!.id);
    const memberObjectId = new mongoose.Types.ObjectId(memberId);

    const group = await Group.findById(groupId);
    if (!group) return res.status(404).json({ message: "Groupe introuvable" });

    if (!group.createdBy.equals(userId)) {
      return res.status(403).json({ message: "Autorisation refusée" });
    }

    if (memberObjectId.equals(userId)) return res.status(400).json({ message: "Le créateur ne peut pas se retirer lui-même" });

    if (!group.members.some((m: mongoose.Types.ObjectId) => m.equals(memberObjectId))) {
      return res.status(404).json({ message: "Membre non trouvé dans le groupe" });
    }

    // remove member from group
    group.members = group.members.filter((m: mongoose.Types.ObjectId) => !m.equals(memberObjectId));
    await group.save();

    // unlink tasks assigned to that member in this group (set assignedTo = null)
    await Task.updateMany({ group: groupId, assignedTo: memberObjectId }, { $set: { assignedTo: null } });

    const populated = await Group.findById(group._id).populate("members", "email");
    res.json({ message: "Membre supprimé", group: populated });
  } catch (error) {
    console.error("Erreur suppression membre:", error);
    res.status(500).json({ error: "Erreur suppression membre" });
  }
});

/**
 * Regenerate invite link (creator only)
 */
router.post("/:groupId/invite/regenerate", auth, async (req: AuthRequest, res) => {
  try {
    const { groupId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(groupId)) return res.status(400).json({ message: "groupId invalide" });

    const userId = new mongoose.Types.ObjectId(req.user!.id);
    const group = await Group.findById(groupId);
    if (!group) return res.status(404).json({ message: "Groupe introuvable" });

    if (!group.createdBy.equals(userId)) return res.status(403).json({ message: "Autorisation refusée" });

    // regenerate unique link
    let inviteLink = crypto.randomBytes(12).toString("hex");
    while (await Group.findOne({ inviteLink })) {
      inviteLink = crypto.randomBytes(12).toString("hex");
    }
    group.inviteLink = inviteLink;
    await group.save();

    const populated = await Group.findById(group._id).populate("members", "email");
    res.json({ message: "Invite link regénéré", group: populated });
  } catch (error) {
    console.error("Erreur regen invite:", error);
    res.status(500).json({ error: "Erreur regen invite" });
  }
});

/**
 * Delete group (creator only) -> also delete group's tasks
 */
router.delete("/:groupId", auth, async (req: AuthRequest, res) => {
  try {
    const { groupId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(groupId)) return res.status(400).json({ message: "groupId invalide" });

    const userId = new mongoose.Types.ObjectId(req.user!.id);
    const group = await Group.findById(groupId);
    if (!group) return res.status(404).json({ message: "Groupe introuvable" });

    if (!group.createdBy.equals(userId)) {
      return res.status(403).json({ message: "Seul le créateur peut supprimer le groupe" });
    }

    // delete tasks related to the group
    await Task.deleteMany({ group: groupId });

    // delete the group
    await Group.findByIdAndDelete(groupId);

    res.json({ message: "Groupe et tâches associées supprimés avec succès" });
  } catch (error) {
    console.error("Erreur suppression groupe:", error);
    res.status(500).json({ error: "Erreur suppression groupe" });
  }
});

export default router;
