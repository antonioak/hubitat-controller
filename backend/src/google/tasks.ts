// Google Tasks: incomplete tasks across every task list on the household account. The frontend
// slots tasks with a due date into the agenda's day groups and shows undated ones in a to-do list.

import type { GoogleAuth } from "./auth";

const LISTS_URL = "https://tasks.googleapis.com/tasks/v1/users/@me/lists";

export interface TaskItem {
  id: string;
  title: string;
  /** ISO date the task is due (date-only in practice), or undefined. */
  due?: string;
  notes?: string;
  /** Task list this belongs to. */
  list: string;
}

interface GoogleTaskList {
  id: string;
  title: string;
}

interface GoogleTask {
  id: string;
  title?: string;
  notes?: string;
  due?: string;
  status?: string;
}

export class TasksService {
  private cache?: { at: number; tasks: TaskItem[] };
  private static readonly CACHE_MS = 60_000;

  constructor(private readonly auth: GoogleAuth) {}

  async listTasks(): Promise<TaskItem[]> {
    if (this.cache && Date.now() - this.cache.at < TasksService.CACHE_MS) return this.cache.tasks;

    const token = await this.auth.getAccessToken();
    const lists = await this.listTaskLists(token);
    const perList = await Promise.all(lists.map((l) => this.fetchTasks(token, l)));
    const tasks = perList.flat().sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));

    this.cache = { at: Date.now(), tasks };
    return tasks;
  }

  private async listTaskLists(token: string): Promise<GoogleTaskList[]> {
    const res = await fetch(LISTS_URL, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`task lists failed (${res.status}): ${await res.text()}`);
    return ((await res.json()) as { items?: GoogleTaskList[] }).items ?? [];
  }

  private async fetchTasks(token: string, list: GoogleTaskList): Promise<TaskItem[]> {
    const params = new URLSearchParams({ showCompleted: "false", showHidden: "false", maxResults: "100" });
    const url = `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(list.id)}/tasks?${params}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      console.warn(`[tasks] fetch failed for ${list.title} (${res.status})`);
      return [];
    }
    const items = ((await res.json()) as { items?: GoogleTask[] }).items ?? [];
    return items
      .filter((t) => t.status !== "completed" && (t.title ?? "").trim() !== "")
      .map((t) => ({
        id: t.id,
        title: t.title!.trim(),
        // Tasks return an RFC3339 timestamp but the time is meaningless — keep the date only.
        due: t.due ? t.due.slice(0, 10) : undefined,
        notes: t.notes,
        list: list.title,
      }));
  }
}
