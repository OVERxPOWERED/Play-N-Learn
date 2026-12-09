// app/providers/QueryProvider.tsx
'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { useState, type ReactNode } from 'react';

interface QueryProviderProps {
  children: ReactNode;
}

export function QueryProvider({ children }: QueryProviderProps) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 1000 * 30, // 30 seconds
            gcTime: 1000 * 60 * 5, // 5 minutes
            retry: (failureCount, error) => {
              if (error instanceof ApiError && error.status === 401) return false;
              return failureCount < 3;
            },
            retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30000),
            refetchOnWindowFocus: false,
            refetchOnReconnect: 'always',
          },
          mutations: {
            retry: (failureCount, error) => {
              if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
              return failureCount < 2;
            },
            retryDelay: 1000,
          },
        },
      })
  );

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      <ReactQueryDevtools initialIsOpen={false} />
    </QueryClientProvider>
  );
}
```

### API Client with Error Handling

```ts
// lib/api/client.ts
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function handleResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new ApiError(
      response.status,
      errorData.code || 'UNKNOWN_ERROR',
      errorData.message || response.statusText,
      errorData.details
    );
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}

export const apiClient = {
  async get<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await fetch(url, {
      ...init,
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...init?.headers,
      },
      credentials: 'include',
    });
    return handleResponse<T>(response);
  },

  async post<T>(url: string, body: unknown, init?: RequestInit): Promise<T> {
    const response = await fetch(url, {
      ...init,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...init?.headers,
      },
      body: JSON.stringify(body),
      credentials: 'include',
    });
    return handleResponse<T>(response);
  },

  async patch<T>(url: string, body: unknown, init?: RequestInit): Promise<T> {
    const response = await fetch(url, {
      ...init,
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...init?.headers,
      },
      body: JSON.stringify(body),
      credentials: 'include',
    });
    return handleResponse<T>(response);
  },

  async delete<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await fetch(url, {
      ...init,
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        ...init?.headers,
      },
      credentials: 'include',
    });
    return handleResponse<T>(response);
  },
};

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';

export const endpoints = {
  gameSessions: {
    list: () => `${API_BASE}/api/game-sessions`,
    create: () => `${API_BASE}/api/game-sessions`,
    get: (id: string) => `${API_BASE}/api/game-sessions/${id}`,
    update: (id: string) => `${API_BASE}/api/game-sessions/${id}`,
    delete: (id: string) => `${API_BASE}/api/game-sessions/${id}`,
    join: (id: string) => `${API_BASE}/api/game-sessions/${id}/join`,
    leave: (id: string) => `${API_BASE}/api/game-sessions/${id}/leave`,
    start: (id: string) => `${API_BASE}/api/game-sessions/${id}/start`,
    pause: (id: string) => `${API_BASE}/api/game-sessions/${id}/pause`,
    finish: (id: string) => `${API_BASE}/api/game-sessions/${id}/finish`,
  },
  players: {
    list: (sessionId: string) => `${API_BASE}/api/game-sessions/${sessionId}/players`,
    get: (sessionId: string, playerId: string) => `${API_BASE}/api/game-sessions/${sessionId}/players/${playerId}`,
    update: (sessionId: string, playerId: string) => `${API_BASE}/api/game-sessions/${sessionId}/players/${playerId}`,
    kick: (sessionId: string, playerId: string) => `${API_BASE}/api/game-sessions/${sessionId}/players/${playerId}/kick`,
  },
  gameState: {
    get: (sessionId: string) => `${API_BASE}/api/game-sessions/${sessionId}/state`,
    update: (sessionId: string) => `${API_BASE}/api/game-sessions/${sessionId}/state`,
    sync: (sessionId: string) => `${API_BASE}/api/game-sessions/${sessionId}/state/sync`,
  },
  rivals: {
    list: () => `${API_BASE}/api/rivals`,
    get: (id: string) => `${API_BASE}/api/rivals/${id}`,
    challenge: (id: string) => `${API_BASE}/api/rivals/${id}/challenge`,
    accept: (id: string) => `${API_BASE}/api/rivals/${id}/accept`,
    decline: (id: string) => `${API_BASE}/api/rivals/${id}/decline`,
    history: (id: string) => `${API_BASE}/api/rivals/${id}/history`,
  },
};
```

---

## Query Key Factory Patterns

### Game Session Keys

```ts
// lib/query-keys/gameSessionKeys.ts
import type { GameSessionStatus } from '@/types/api';

export const gameSessionKeys = {
  all: ['gameSessions'] as const,
  lists: () => [...gameSessionKeys.all, 'list'] as const,
  list: (filters: GameSessionListFilters) => [...gameSessionKeys.lists(), filters] as const,
  details: () => [...gameSessionKeys.all, 'detail'] as const,
  detail: (id: string) => [...gameSessionKeys.details(), id] as const,
  players: (sessionId: string) => [...gameSessionKeys.detail(sessionId), 'players'] as const,
  player: (sessionId: string, playerId: string) => [...gameSessionKeys.players(sessionId), playerId] as const,
  state: (sessionId: string) => [...gameSessionKeys.detail(sessionId), 'state'] as const,
  history: (sessionId: string) => [...gameSessionKeys.detail(sessionId), 'history'] as const,
  byCode: (code: string) => [...gameSessionKeys.all, 'byCode', code] as const,
  byStatus: (status: GameSessionStatus) => [...gameSessionKeys.lists(), { status }] as const,
  byHost: (hostId: string) => [...gameSessionKeys.lists(), { hostId }] as const,
};

export interface GameSessionListFilters {
  status?: GameSessionStatus;
  hostId?: string;
  playerId?: string;
  limit?: number;
  offset?: number;
  sortBy?: 'createdAt' | 'updatedAt' | 'code';
  sortOrder?: 'asc' | 'desc';
}
```

### Rival Keys

```ts
// lib/query-keys/rivalKeys.ts
export const rivalKeys = {
  all: ['rivals'] as const,
  lists: () => [...rivalKeys.all, 'list'] as const,
  list: (filters: RivalListFilters) => [...rivalKeys.lists(), filters] as const,
  details: () => [...rivalKeys.all, 'detail'] as const,
  detail: (id: string) => [...rivalKeys.details(), id] as const,
  history: (id: string) => [...rivalKeys.detail(id), 'history'] as const,
  challenges: () => [...rivalKeys.all, 'challenges'] as const,
  pendingChallenges: (userId: string) => [...rivalKeys.challenges(), 'pending', userId] as const,
  sentChallenges: (userId: string) => [...rivalKeys.challenges(), 'sent', userId] as const,
  byUser: (userId: string) => [...rivalKeys.lists(), { userId }] as const,
};

export interface RivalListFilters {
  userId?: string;
  status?: 'pending' | 'accepted' | 'declined' | 'blocked';
  limit?: number;
  offset?: number;
}
```

### Player Keys

```ts
// lib/query-keys/playerKeys.ts
export const playerKeys = {
  all: ['players'] as const,
  lists: () => [...playerKeys.all, 'list'] as const,
  list: (sessionId: string, filters?: PlayerListFilters) => [...playerKeys.lists(), sessionId, filters] as const,
  details: () => [...playerKeys.all, 'detail'] as const,
  detail: (sessionId: string, playerId: string) => [...playerKeys.details(), sessionId, playerId] as const,
  current: (sessionId: string) => [...playerKeys.all, 'current', sessionId] as const,
  leaderboard: (sessionId: string) => [...playerKeys.all, 'leaderboard', sessionId] as const,
};

export interface PlayerListFilters {
  connected?: boolean;
  isHost?: boolean;
  sortBy?: 'score' | 'joinedAt' | 'name';
  sortOrder?: 'asc' | 'desc';
}
```

---

## Hook Usage Examples

### Game Session Hooks