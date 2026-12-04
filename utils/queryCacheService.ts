'use client';

import React, {
  createContext,
  useContext,
  useReducer,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  ReactNode,
} from 'react';

export interface GameSession {
  id: string;
  playerId: string;
  status: 'waiting' | 'active' | 'completed' | 'abandoned';
  currentWave: number;
  score: number;
  startedAt: Date;
  endedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface Player {
  id: string;
  username: string;
  email: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlayerStats {
  playerId: string;
  totalGames: number;
  totalWins: number;
  totalScore: number;
  highestWave: number;
  averageScore: number;
  winRate: number;
  lastPlayedAt: Date;
}

export interface LeaderboardEntry {
  playerId: string;
  username: string;
  score: number;
  rank: number;
}

export interface SessionFilters {
  status?: GameSession['status'];
  playerId?: string;
  limit?: number;
  offset?: number;
  sortBy?: 'createdAt' | 'score' | 'currentWave';
  sortOrder?: 'asc' | 'desc';
}

export type QueryKey = readonly unknown[];

export const gameSessionKeys = {
  all: ['gameSessions'] as const,
  lists: () => [...gameSessionKeys.all, 'list'] as const,
  list: (filters: SessionFilters) => [...gameSessionKeys.lists(), filters] as const,
  details: () => [...gameSessionKeys.all, 'detail'] as const,
  detail: (id: string) => [...gameSessionKeys.details(), id] as const,
  playerSessions: (playerId: string) => [...gameSessionKeys.all, 'player', playerId] as const,
} as const;

export const playerKeys = {
  all: ['players'] as const,
  stats: (playerId: string) => [...playerKeys.all, 'stats', playerId] as const,
} as const;

export const leaderboardKeys = {
  all: ['leaderboard'] as const,
  list: (limit?: number) => [...leaderboardKeys.all, limit ?? 100] as const,
} as const;

export const QUERY_CONFIG = {
  staleTime: 30000,
  gcTime: 300000,
  retry: 2,
  refetchOnWindowFocus: false,
  refetchOnReconnect: true,
} as const;

interface CacheEntry<T> {
  data: T | null;
  error: Error | null;
  isLoading: boolean;
  isFetching: boolean;
  lastFetched: number;
  stale: boolean;
  observers: number;
}

interface QueryState<T> {
  [key: string]: CacheEntry<T>;
}

interface MutationState<TData, TVariables> {
  mutate: (variables: TVariables) => Promise<TData>;
  mutateAsync: (variables: TVariables) => Promise<TData>;
  isPending: boolean;
  isError: boolean;
  isSuccess: boolean;
  error: Error | null;
  data: TData | null;
  reset: () => void;
}

type Action<T> =
  | { type: 'FETCH_START'; key: string }
  | { type: 'FETCH_SUCCESS'; key: string; data: T }
  | { type: 'FETCH_ERROR'; key: string; error: Error }
  | { type: 'FETCH_CANCEL'; key: string }
  | { type: 'INVALIDATE'; key: string }
  | { type: 'SET_DATA'; key: string; data: T }
  | { type: 'REMOVE'; key: string }
  | { type: 'INCREMENT_OBSERVERS'; key: string }
  | { type: 'DECREMENT_OBSERVERS'; key: string }
  | { type: 'CLEANUP' };

function queryReducer<T>(state: QueryState<T>, action: Action<T>): QueryState<T> {
  const now = Date.now();
  
  switch (action.type) {
    case 'FETCH_START': {
      const existing = state[action.key];
      return {
        ...state,
        [action.key]: {
          data: existing?.data ?? null,
          error: null,
          isLoading: !existing?.data,
          isFetching: true,
          lastFetched: existing?.lastFetched ?? 0,
          stale: false,
          observers: (existing?.observers ?? 0) + 1,
        },
      };
    }
    
    case 'FETCH_SUCCESS': {
      const existing = state[action.key];
      return {
        ...state,
        [action.key]: {
          data: action.data,
          error: null,
          isLoading: false,
          isFetching: false,
          lastFetched: now,
          stale: false,
          observers: existing?.observers ?? 1,
        },
      };
    }
    
    case 'FETCH_ERROR': {
      const existing = state[action.key];
      return {
        ...state,
        [action.key]: {
          data: existing?.data ?? null,
          error: action.error,
          isLoading: false,
          isFetching: false,
          lastFetched: existing?.lastFetched ?? 0,
          stale: true,
          observers: existing?.observers ?? 1,
        },
      };
    }
    
    case 'FETCH_CANCEL': {
      const existing = state[action.key];
      if (!existing) return state;
      return {
        ...state,
        [action.key]: {
          ...existing,
          isFetching: false,
          observers: Math.max(0, existing.observers - 1),
        },
      };
    }
    
    case 'INVALIDATE': {
      const existing = state[action.key];
      if (!existing) return state;
      return {
        ...state,
        [action.key]: {
          ...existing,
          stale: true,
        },
      };
    }
    
    case 'SET_DATA': {
      const existing = state[action.key];
      return {
        ...state,
        [action.key]: {
          data: action.data,
          error: null,
          isLoading: false,
          isFetching: false,
          lastFetched: now,
          stale: false,
          observers: existing?.observers ?? 0,
        },
      };
    }
    
    case 'REMOVE': {
      const { [action.key]: removed, ...rest } = state;
      return rest;
    }
    
    case 'INCREMENT_OBSERVERS': {
      const existing = state[action.key];
      if (!existing) return state;
      return {
        ...state,
        [action.key]: {
          ...existing,
          observers: existing.observers + 1,
        },
      };
    }
    
    case 'DECREMENT_OBSERVERS': {
      const existing = state[action.key];
      if (!existing) return state;
      return {
        ...state,
        [action.key]: {
          ...existing,
          observers: Math.max(0, existing.observers - 1),
        },
      };
    }
    
    case 'CLEANUP': {
      const result: QueryState<T> = {};
      for (const [key, entry] of Object.entries(state)) {
        if (entry.observers > 0 || now - entry.lastFetched < QUERY_CONFIG.gcTime) {
          result[key] = entry;
        }
      }
      return result;
    }
    
    default:
      return state;
  }
}

interface QueryClientContextValue {
  queryCache: QueryState<unknown>;
  dispatch: React.Dispatch<Action<unknown>>;
  fetchQuery: <T>(key: QueryKey, queryFn: () => Promise<T>, options?: {
    staleTime?: number;
    enabled?: boolean;
  }) => Promise<T>;
  invalidateQueries: (key: QueryKey) => void;
  setQueryData: <T>(key: QueryKey, data: T) => void;
  getQueryData: <T>(key: QueryKey) => T | undefined;
  removeQueries: (key: QueryKey) => void;
}

const QueryClientContext = createContext<QueryClientContextValue | null>(null);

function serializeKey(key: QueryKey): string {
  return JSON.stringify(key);
}

function isStale(entry: CacheEntry<unknown>, staleTime: number): boolean {
  if (!entry.lastFetched) return true;
  return Date.now() - entry.lastFetched > staleTime;
}

export function QueryProvider({ children }: { children: ReactNode }) {
  const [queryCache, dispatch] = useReducer(queryReducer, {} as QueryState<unknown>);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const cleanupIntervalRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    cleanupIntervalRef.current = setInterval(() => {
      dispatch({ type: 'CLEANUP' });
    }, 60000);

    return () => {
      if (cleanupIntervalRef.current) {
        clearInterval(cleanupIntervalRef.current);
      }
      abortControllersRef.current.forEach((controller) => controller.abort());
      abortControllersRef.current.clear();
    };
  }, []);

  const fetchQuery = useCallback(
    async <T>(
      key: QueryKey,
      queryFn: () => Promise<T>,
      options?: { staleTime?: number; enabled?: boolean }
    ): Promise<T> => {
      const serializedKey = serializeKey(key);
      const staleTime = options?.staleTime ?? QUERY_CONFIG.staleTime;
      const enabled = options?.enabled ?? true;

      if (!enabled) {
        const entry = queryCache[serializedKey];
        if (entry?.data) return entry.data as T;
        throw new Error('Query disabled and no cached data');
      }

      const existingEntry = queryCache[serializedKey];
      const shouldFetch = !existingEntry || existingEntry.isFetching === false && isStale(existingEntry, staleTime);

      if (shouldFetch) {
        const controller = new AbortController();
        abortControllersRef.current.set(serializedKey, controller);

        dispatch({ type: 'FETCH_START', key: serializedKey });

        try {
          const data = await queryFn();
          dispatch({ type: 'FETCH_SUCCESS', key: serializedKey, data });
          abortControllersRef.current.delete(serializedKey);
          return data;
        } catch (error) {
          if (error instanceof Error && error.name === 'AbortError') {
            dispatch({ type: 'FETCH_CANCEL', key: serializedKey });
            throw error;
          }
          dispatch({ type: 'FETCH_ERROR', key: serializedKey, error: error as Error });
          abortControllersRef.current.delete(serializedKey);
          throw error;
        }
      }

      dispatch({ type: 'INCREMENT_OBSERVERS', key: serializedKey });
      return existingEntry!.data as T;
    },
    [queryCache]
  );

  const invalidateQueries = useCallback((key: QueryKey) => {
    const serializedKey = serializeKey(key);
    dispatch({ type: 'INVALIDATE', key: serializedKey });
  }, []);

  const setQueryData = useCallback(<T>(key: QueryKey, data: T) => {
    const serializedKey = serializeKey(key);
    dispatch({ type: 'SET_DATA', key: serializedKey, data });
  }, []);

  const getQueryData = useCallback(<T>(key: QueryKey): T | undefined => {
    const serializedKey = serializeKey(key);
    return queryCache[serializedKey]?.data as T | undefined;
  }, [queryCache]);

  const removeQueries = useCallback((key: QueryKey) => {
    const serializedKey = serializeKey(key);
    dispatch({ type: 'REMOVE', key: serializedKey });
  }, []);

  const value = useMemo(
    () => ({
      queryCache,
      dispatch,
      fetchQuery,
      invalidateQueries,
      setQueryData,
      getQueryData,
      removeQueries,
    }),
    [queryCache, fetchQuery, invalidateQueries, setQueryData, getQueryData, removeQueries]
  );

  return (
    <QueryClientContext.Provider value={value}>
      {children}
    </QueryClientContext.Provider>
  );
}

export function useQueryClient(): QueryClientContextValue {
  const context = useContext(QueryClientContext);
  if (!context) {
    throw new Error('useQueryClient must be used within a QueryProvider');
  }
  return context;
}

export function useQuery<T>(
  key: QueryKey,
  queryFn: () => Promise<T>,
  options?: { staleTime?: number; enabled?: boolean; refetchInterval?: number }
) {
  const { fetchQuery, queryCache, invalidateQueries, setQueryData } = useQueryClient();
  const serializedKey = serializeKey(key);
  const entry = queryCache[serializedKey] as CacheEntry<T> | undefined;
  const staleTime = options?.staleTime ?? QUERY_CONFIG.staleTime;
  const enabled = options?.enabled ?? true;
  const refetchInterval = options?.refetchInterval;

  const [state, setState] = React.useState({
    data: entry?.data ?? null,
    error: entry?.error ?? null,
    isLoading: entry?.isLoading ?? true,
    isFetching: entry?.isFetching ?? false,
    isError: !!entry?.error,
    isSuccess: !!entry?.data && !entry?.error,
  });

  const mountedRef = useRef(true);
  const intervalRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      if (entry?.data) {
        setState({
          data: entry.data,
          error: null,
          isLoading: false,
          isFetching: false,
          isError: false,
          isSuccess: true,
        });
      }
      return;
    }

    let cancelled = false;

    const executeQuery = async () => {
      try {
        const data = await fetchQuery(key, queryFn, { staleTime, enabled });
        if (!cancelled && mountedRef.current) {
          setState({
            data,
            error: null,
            isLoading: false,
            isFetching: false,
            isError: false,
            isSuccess: true,
          });
        }
      } catch (error) {
        if (!cancelled && mountedRef.current && !(error instanceof Error && error.name === 'AbortError')) {
          setState({
            data: entry?.data ?? null,
            error: error as Error,
            isLoading: false,
            isFetching: false,
            isError: true,
            isSuccess: false,
          });
        }
      }
    };

    executeQuery();

    if (refetchInterval && refetchInterval > 0) {
      intervalRef.current = setInterval(executeQuery, refetchInterval);
    }

    return () => {
      cancelled = true;
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };
  }, [key, queryFn, fetchQuery, staleTime, enabled, refetchInterval, entry?.data]);

  const refetch = useCallback(async () => {
    invalidateQueries(key);
    try {
      const data = await fetchQuery(key, queryFn, { staleTime: 0, enabled: true });
      return data;
    } catch (error) {
      throw error;
    }
  }, [key, queryFn, fetchQuery, invalidateQueries, staleTime]);

  return {
    ...state,
    data: state.data as T | undefined,
    refetch,
    fetchStatus: state.isFetching ? 'fetching' : 'idle',
  };
}

export function useMutation<TData, TVariables>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  options?: {
    onMutate?: (variables: TVariables) => Promise<(() => void) | void>;
    onError?: (error: Error, variables: TVariables, context?: unknown) => void;
    onSuccess?: (data: TData, variables: TVariables, context?: unknown) => void;
    onSettled?: (data: TData | undefined, error: Error | null, variables: TVariables, context?: unknown) => void;
  }
): MutationState<TData, TVariables> {
  const [state, setState] = React.useState<MutationState<TData, TVariables>>({
    mutate: async () => { throw new Error('Not initialized'); },
    mutateAsync: async () => { throw new Error('Not initialized'); },
    isPending: false,
    isError: false,
    isSuccess: false,
    error: null,
    data: null,
    reset: () => {},
  });

  const mutateAsync = useCallback(
    async (variables: TVariables): Promise<TData> => {
      let rollback: (() => void) | void;

      setState((prev) => ({
        ...prev,
        isPending: true,