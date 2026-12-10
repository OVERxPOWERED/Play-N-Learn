"use client";

import { QueryClient } from "@tanstack/react-query";
import { persistQueryClient } from "@tanstack/query-sync-storage-persister";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";

function createQueryClient(): QueryClient {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 5 * 60 * 1000,
        gcTime: 10 * 60 * 1000,
        retry: 3,
        retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30000),
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        refetchOnMount: true,
      },
      mutations: {
        retry: 3,
        retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30000),
      },
    },
  });

  if (typeof window !== "undefined") {
    const persister = createSyncStoragePersister({
      storage: window.localStorage,
      key: "game-session-query-cache",
      throttleTime: 1000,
      serialize: (data) => JSON.stringify(data),
      deserialize: (data) => JSON.parse(data),
    });

    persistQueryClient({
      queryClient,
      persister,
      maxAge: 1000 * 60 * 60 * 24,
      buster: "game-session-v1",
    });
  }

  return queryClient;
}

let browserQueryClient: QueryClient | undefined = undefined;

export function getQueryClient(): QueryClient {
  if (typeof window === "undefined") {
    return createQueryClient();
  }
  if (!browserQueryClient) {
    browserQueryClient = createQueryClient();
  }
  return browserQueryClient;
}

export const queryClient = getQueryClient();

export function serializeQueryKey(key: unknown[]): string {
  return JSON.stringify(key, (_, value) => {
    if (value instanceof Map) {
      return { __type: "Map", value: Array.from(value.entries()) };
    }
    if (value instanceof Set) {
      return { __type: "Set", value: Array.from(value.values()) };
    }
    if (value instanceof Date) {
      return { __type: "Date", value: value.toISOString() };
    }
    if (typeof value === "bigint") {
      return { __type: "BigInt", value: value.toString() };
    }
    if (value instanceof RegExp) {
      return { __type: "RegExp", value: value.source, flags: value.flags };
    }
    return value;
  });
}

export function deserializeQueryKey(serialized: string): unknown[] {
  return JSON.parse(serialized, (_, value) => {
    if (value && typeof value === "object" && "__type" in value) {
      switch (value.__type) {
        case "Map":
          return new Map(value.value);
        case "Set":
          return new Set(value.value);
        case "Date":
          return new Date(value.value);
        case "BigInt":
          return BigInt(value.value);
        case "RegExp":
          return new RegExp(value.value, value.flags);
      }
    }
    return value;
  });
}

export const queryKeys = {
  gameSessions: (filters?: Record<string, unknown>) => 
    ["gameSessions", filters ? serializeQueryKey([filters]) : "all"] as const,
  gameSession: (id: string) => ["gameSession", id] as const,
  playerStats: (playerId: string, sessionId?: string) => 
    ["playerStats", playerId, sessionId ?? "all"] as const,
  leaderboard: (gameMode: string, timeRange: string) => 
    ["leaderboard", gameMode, timeRange] as const,
  matchHistory: (playerId: string, filters?: Record<string, unknown>) => 
    ["matchHistory", playerId, filters ? serializeQueryKey([filters]) : "all"] as const,
} as const;