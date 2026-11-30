"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const CHARACTER_CREATED = "nikke:character-created";

export function notifyCharacterCreated() {
  window.dispatchEvent(new Event(CHARACTER_CREATED));
  try {
    // A new value notifies other tabs without storing any character data.
    localStorage.setItem(CHARACTER_CREATED, Math.random().toString(36));
  } catch {
    // Same-tab listeners still receive the event if storage is unavailable.
  }
}

export function useCharacterCatalog<T>(onError?: () => void) {
  const [characters, setCharacters] = useState<T[]>([]);
  const generation = useRef(0);
  const activeController = useRef<AbortController | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const refreshCharacters = useCallback(async (): Promise<boolean> => {
    const current = ++generation.current;
    activeController.current?.abort();
    const controller = new AbortController();
    activeController.current = controller;
    try {
      const response = await fetch("/api/characters", {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Character catalog request failed");
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error("Character catalog response is invalid");
      if (current !== generation.current) return false;
      setCharacters(data);
      return true;
    } catch (error) {
      if (controller.signal.aborted || current !== generation.current) return false;
      onErrorRef.current?.();
      return false;
    } finally {
      if (activeController.current === controller) activeController.current = null;
    }
  }, []);

  useEffect(() => {
    const refresh = () => { void refreshCharacters(); };
    const onStorage = (event: StorageEvent) => {
      if (event.key === CHARACTER_CREATED && event.newValue) refresh();
    };
    window.addEventListener(CHARACTER_CREATED, refresh);
    window.addEventListener("storage", onStorage);
    refresh();
    return () => {
      window.removeEventListener(CHARACTER_CREATED, refresh);
      window.removeEventListener("storage", onStorage);
      generation.current += 1;
      activeController.current?.abort();
      activeController.current = null;
    };
  }, [refreshCharacters]);

  return { characters, refreshCharacters };
}
