"use client";
// Notices: one small stack (see Toaster in Shell.tsx). A notice with the same id is updated in place.
import { useSyncExternalStore } from "react";

export type ToastKind = "wallet" | "pending" | "ok" | "fail" | "info" | "news";
export type Toast = { id: number; kind: ToastKind; title: string; text?: string; hash?: string; img?: string | null; coin?: string; tone?: "up" | "down" };

let list: Toast[] = [];
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const timers = new Map<number, ReturnType<typeof setTimeout>>();

export function dismiss(id: number) {
  list = list.filter((t) => t.id !== id);
  emit();
}

export function toast(t: Omit<Toast, "id"> & { id?: number }): number {
  const id = t.id ?? ++seq;
  const next: Toast = { ...t, id };
  list = list.some((x) => x.id === id) ? list.map((x) => (x.id === id ? next : x)) : [...list.slice(-2), next];
  emit();
  const old = timers.get(id);
  if (old) clearTimeout(old);
  if (t.kind !== "wallet" && t.kind !== "pending") timers.set(id, setTimeout(() => dismiss(id), t.kind === "fail" ? 7000 : t.kind === "news" ? 3600 : 4500));
  return id;
}

export const useToasts = () => useSyncExternalStore((cb) => (subs.add(cb), () => subs.delete(cb)), () => list, () => list);
