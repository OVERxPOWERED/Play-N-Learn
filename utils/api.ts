import { RivalsData } from "@/types/rivals";
import {
  useQuery,
  useMutation,
  useQueryClient,
  QueryKey,
  MutateOptions,
} from "@tanstack/react-query";

const apiDataUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3000/api";

async function apiFetch<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const response = await fetch(`${apiDataUrl}${endpoint}`, {
    cache: "no-cache",
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
    ...options,
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    return Promise.reject(
      new Error(
        errorData.message || `API request failed with status ${response.status}`
      )
    );
  }

  return response.json() as Promise<T>;
}

export const RivalService = {
  getRivalsData: (): Promise<RivalsData> =>
    apiFetch<RivalsData>("/rivals"),
};

export interface GameSession {
  id: string;
  name: string;
  status: "pending" | "active" | "completed" | "cancelled";
  rivalId: string;
  startedAt?: string;
  endedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateGameSessionInput {
  name: string;
  rivalId: string;
}

export interface UpdateGameSessionInput {
  name?: string;
  status?: GameSession["status"];
  startedAt?: string;
  endedAt?: string;
}

export const GameSessionService = {
  getAll: (): Promise<GameSession[]> =>
    apiFetch<GameSession[]>("/game-sessions"),

  getById: (id: string): Promise<GameSession> =>
    apiFetch<GameSession>(`/game-sessions/${id}`),

  create: (input: CreateGameSessionInput): Promise<GameSession> =>
    apiFetch<GameSession>("/game-sessions", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  update: (id: string, input: UpdateGameSessionInput): Promise<GameSession> =>
    apiFetch<GameSession>(`/game-sessions/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  delete: (id: string): Promise<void> =>
    apiFetch<void>(`/game-sessions/${id}`, {
      method: "DELETE",
    }),
};

export const rivalKeys = {
  all: ["rivals"] as const,
  detail: (id: string) => [...rivalKeys.all, id] as const,
};

export const gameSessionKeys = {
  all: ["gameSessions"] as const,
  detail: (id: string) => [...gameSessionKeys.all, id] as const,
};

export function useRivalsQuery() {
  return useQuery({
    queryKey: rivalKeys.all,
    queryFn: RivalService.getRivalsData,
    staleTime: 5 * 60 * 1000,
  });
}

export function useGameSessionsQuery() {
  return useQuery({
    queryKey: gameSessionKeys.all,
    queryFn: GameSessionService.getAll,
    staleTime: 2 * 60 * 1000,
  });
}

export function useGameSessionQuery(id: string) {
  return useQuery({
    queryKey: gameSessionKeys.detail(id),
    queryFn: () => GameSessionService.getById(id),
    enabled: !!id,
    staleTime: 2 * 60 * 1000,
  });
}

export function useCreateGameSessionMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateGameSessionInput) =>
      GameSessionService.create(input),
    onMutate: async (newSession) => {
      await queryClient.cancelQueries({ queryKey: gameSessionKeys.all });

      const previousSessions = queryClient.getQueryData<GameSession[]>(
        gameSessionKeys.all
      );

      const optimisticSession: GameSession = {
        id: `temp-${Date.now()}`,
        name: newSession.name,
        status: "pending",
        rivalId: newSession.rivalId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      queryClient.setQueryData<GameSession[]>(gameSessionKeys.all, (old) =>
        old ? [...old, optimisticSession] : [optimisticSession]
      );

      return { previousSessions };
    },
    onError: (err, newSession, context) => {
      if (context?.previousSessions) {
        queryClient.setQueryData(gameSessionKeys.all, context.previousSessions);
      }
    },
    onSuccess: (data) => {
      queryClient.setQueryData<GameSession[]>(gameSessionKeys.all, (old) => {
        if (!old) return [data];
        return old.map((session) =>
          session.id.startsWith("temp-") && session.name === data.name
            ? data
            : session
        );
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: gameSessionKeys.all });
    },
  });
}

export function useUpdateGameSessionMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: UpdateGameSessionInput;
    }) => GameSessionService.update(id, input),
    onMutate: async ({ id, input }) => {
      await queryClient.cancelQueries({ queryKey: gameSessionKeys.all });
      await queryClient.cancelQueries({ queryKey: gameSessionKeys.detail(id) });

      const previousSessions = queryClient.getQueryData<GameSession[]>(
        gameSessionKeys.all
      );
      const previousSession = queryClient.getQueryData<GameSession>(
        gameSessionKeys.detail(id)
      );

      queryClient.setQueryData<GameSession[]>(gameSessionKeys.all, (old) =>
        old?.map((session) =>
          session.id === id ? { ...session, ...input, updatedAt: new Date().toISOString() } : session
        )
      );

      queryClient.setQueryData<GameSession>(gameSessionKeys.detail(id), (old) =>
        old ? { ...old, ...input, updatedAt: new Date().toISOString() } : old
      );

      return { previousSessions, previousSession };
    },
    onError: (err, { id }, context) => {
      if (context?.previousSessions) {
        queryClient.setQueryData(gameSessionKeys.all, context.previousSessions);
      }
      if (context?.previousSession) {
        queryClient.setQueryData(gameSessionKeys.detail(id), context.previousSession);
      }
    },
    onSettled: (data, error, { id }) => {
      queryClient.invalidateQueries({ queryKey: gameSessionKeys.all });
      queryClient.invalidateQueries({ queryKey: gameSessionKeys.detail(id) });
    },
  });
}

export function useDeleteGameSessionMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => GameSessionService.delete(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: gameSessionKeys.all });

      const previousSessions = queryClient.getQueryData<GameSession[]>(
        gameSessionKeys.all
      );

      queryClient.setQueryData<GameSession[]>(gameSessionKeys.all, (old) =>
        old?.filter((session) => session.id !== id)
      );

      return { previousSessions };
    },
    onError: (err, id, context) => {
      if (context?.previousSessions) {
        queryClient.setQueryData(gameSessionKeys.all, context.previousSessions);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: gameSessionKeys.all });
    },
  });
}