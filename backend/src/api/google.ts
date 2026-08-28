// Google-backed Home-screen routes, mounted at the app root:
//
//   GET /google/auth            → redirect to Google consent (one-time setup)
//   GET /google/oauth/callback  → Google redirects here with ?code=…; we store the refresh token
//   GET /calendar               → agenda events (?start=YYYY-MM-DD & ?days=N for the detail view)
//   GET /tasks                  → incomplete tasks across all task lists
//   GET /photos                 → list of slideshow image ids
//   GET /photos/img/:id         → proxied image bytes
//
// Every data route degrades cleanly: not configured → {configured:false}; configured but not yet
// authorized → {configured:false, authUrl}; so the dashboard shows a placeholder, never an error.

import { Router } from "express";
import type { GoogleAuth } from "../google/auth";
import type { CalendarService, CalendarEvent } from "../google/calendar";
import type { TasksService, TaskItem } from "../google/tasks";
import type { PhotosService } from "../google/photos";

export interface GoogleServices {
  auth?: GoogleAuth;
  calendar?: CalendarService;
  tasks?: TasksService;
  photos?: PhotosService;
}

export function googleRouter(svc: GoogleServices): Router {
  const router = Router();
  const { auth } = svc;

  // ---- OAuth ----

  router.get("/google/auth", (_req, res) => {
    if (!auth?.isConfigured()) return res.status(404).send("Google integration not configured.");
    res.redirect(auth.getAuthUrl());
  });

  router.get("/google/oauth/callback", async (req, res) => {
    if (!auth?.isConfigured()) return res.status(404).send("Google integration not configured.");
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const error = typeof req.query.error === "string" ? req.query.error : "";
    if (error) return res.status(400).send(page("Authorization denied", `Google reported: ${escapeHtml(error)}`));
    if (!code) return res.status(400).send(page("Missing code", "No authorization code was returned by Google."));
    try {
      await auth.handleCallback(code);
      res.send(page("Connected ✓", "You can close this tab — the dashboard will fill in shortly."));
    } catch (err) {
      console.error("[google] callback failed:", err);
      res.status(500).send(page("Authorization failed", escapeHtml(String(err))));
    }
  });

  // ---- Calendar ----

  router.get("/calendar", async (req, res) => {
    const gate = notReady(auth);
    if (gate) return res.json({ ...gate, events: [] });
    try {
      const { timeMin, timeMax } = rangeFromQuery(req.query);
      const events: CalendarEvent[] = svc.calendar ? await svc.calendar.listEvents(timeMin, timeMax) : [];
      res.json({ configured: true, events });
    } catch (err) {
      console.error("[calendar] list failed:", err);
      res.json({ configured: true, events: [], error: "Could not load calendar." });
    }
  });

  // ---- Tasks ----

  router.get("/tasks", async (_req, res) => {
    const gate = notReady(auth);
    if (gate) return res.json({ ...gate, tasks: [] });
    if (!svc.tasks) return res.json({ configured: true, tasks: [] });
    try {
      const tasks: TaskItem[] = await svc.tasks.listTasks();
      res.json({ configured: true, tasks });
    } catch (err) {
      console.error("[tasks] list failed:", err);
      res.json({ configured: true, tasks: [], error: "Could not load tasks." });
    }
  });

  // ---- Photos ----

  router.get("/photos", async (_req, res) => {
    const gate = notReady(auth);
    if (gate) return res.json({ ...gate, photos: [] });
    if (!svc.photos) return res.json({ configured: false, photos: [] });
    try {
      const list = await svc.photos.listPhotos();
      res.json({ configured: true, photos: list.map((p) => ({ id: p.id, name: p.name })) });
    } catch (err) {
      console.error("[photos] list failed:", err);
      res.json({ configured: true, photos: [], error: "Could not load photos." });
    }
  });

  router.get("/photos/img/:id", async (req, res) => {
    if (!svc.photos || !auth?.hasToken()) return res.sendStatus(404);
    try {
      const img = await svc.photos.getPhoto(req.params.id);
      if (!img) return res.sendStatus(404);
      res.setHeader("Content-Type", img.contentType);
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.send(Buffer.from(img.body));
    } catch (err) {
      console.error("[photos] proxy failed:", err);
      res.sendStatus(502);
    }
  });

  return router;
}

/** Common gate: undefined = ready to serve; otherwise the {configured,authUrl?} to return. */
function notReady(auth: GoogleAuth | undefined): { configured: false; authUrl?: string } | undefined {
  if (!auth?.isConfigured()) return { configured: false };
  if (!auth.hasToken()) return { configured: false, authUrl: auth.getAuthUrl() };
  return undefined;
}

function rangeFromQuery(query: Record<string, unknown>): { timeMin?: string; timeMax?: string } {
  const start = typeof query.start === "string" ? query.start : "";
  const days = typeof query.days === "string" ? parseInt(query.days, 10) : NaN;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return {}; // default window
  const from = new Date(`${start}T00:00:00`);
  const span = Number.isFinite(days) && days > 0 ? days : 1;
  const to = new Date(from.getTime() + span * 86_400_000);
  return { timeMin: from.toISOString(), timeMax: to.toISOString() };
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function page(title: string, body: string): string {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<body style="font-family:system-ui,sans-serif;background:#12141a;color:#e8eaf0;display:grid;place-items:center;height:100vh;margin:0">
<div style="max-width:28rem;text-align:center;padding:2rem">
<h1 style="font-size:1.4rem;margin:0 0 .75rem">${title}</h1>
<p style="opacity:.75;line-height:1.5">${body}</p>
</div>`;
}
