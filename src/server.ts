import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import dotenv from "dotenv";

import authRoutes from "./routes/auth.routes";
import groupRoutes from "./routes/group.routes";
import taskRoutes from "./routes/task.routes";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// optional logger for debugging
app.use((req, res, next) => {
  console.log(req.method, req.path);
  next();
});

app.use("/auth", authRoutes);
app.use("/groups", groupRoutes);
app.use("/tasks", taskRoutes);

const PORT = Number(process.env.PORT || 3000);

mongoose
  .connect(process.env.MONGO_URI!)
  .then(() => {
    console.log("✅ MongoDB connecté");
    app.listen(PORT, () => console.log(`🚀 Serveur lancé sur le port ${PORT}`));
  })
  .catch((err) => {
    console.error("Erreur connexion Mongo:", err);
  });
