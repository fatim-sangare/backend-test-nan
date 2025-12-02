import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

export interface AuthRequest extends Request {
  user?: { id: string };
}

export const auth = (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader) return res.status(401).json({ message: "No token" });

    const [, token] = authHeader.split(" ");
    if (!token) return res.status(401).json({ message: "No token" });

    const secret = process.env.JWT_SECRET;
    if (!secret) return res.status(500).json({ message: "Server config error" });

    const payload = jwt.verify(token, secret) as { id: string };
    req.user = { id: payload.id };
    next();
  } catch (err) {
    return res.status(401).json({ message: "Token invalide" });
  }
};
