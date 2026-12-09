'use client';

import { createContext, useContext, useState, useCallback, useEffect, ReactNode } from 'react';

interface CacheEntry<T> {
  data: T | null;
  error: Error | null;
  isLoading: boolean;
  lastFetched: number;
  subscribers: Set<() => void>;
}

interface QueryOptions<T> {
  queryKey: string[];
  queryFn: () => Promise<T>;
  staleTime?: number;
  gcTime?: number;
  enabled?: boolean;
}

interface QueryResult<T> {
  data: T | null;
  error: Error | null;
  isLoading: boolean;
  isError: boolean;
  isSuccess: boolean;
  refetch: () => Promise<void>;
}

interface MutationOptions<TData, TVariables> {
  mutationFn: (variables: TVariables) => Promise<TData>;
  onSuccess?: (data: TData) => void;
  onError?: (error: Error) => void;
}

interface MutationResult<TData, TVariables> {
  mutate: (variables: TVariables) => Promise<TData>;
  mutateAsync: (variables: TVariables) => Promise<TData>;
  data: TData | null;
  error: Error | null;
  isPending: boolean;
  isSuccess: boolean;
  isError: boolean;
  reset: () => void;
}

const queryCache = new Map<string, CacheEntry<unknown>>();
const STALE_TIME_DEFAULT = 5 * 60 * 1000;
const GC_TIME_DEFAULT = 10 * 60 * 1000;

function getCacheKey(queryKey: string[]): string {
  return JSON.stringify(queryKey);
}

function getCacheEntry<T>(queryKey: string[]): CacheEntry<T> | undefined {
  const key = getCacheKey(queryKey);
  return queryCache.get(key) as CacheEntry<T> | undefined;
}

function createCacheEntry<T>(): CacheEntry<T> {
  return {
    data: null,
    error: null,
    isLoading: false,
    lastFetched: 0,
    subscribers: new Set(),
  };
}

function notifySubscribers(entry: CacheEntry<unknown>) {
  entry.subscribers.forEach((callback) => callback());
}

function cleanupStaleEntries() {
  const now = Date.now();
  for (const [key, entry] of queryCache.entries()) {
    if (now - entry.lastFetched > GC_TIME_DEFAULT && entry.subscribers.size === 0) {
      queryCache.delete(key);
    }
  }
}

setInterval(cleanupStaleEntries, 60 * 1000);

export function useQuery<T>(options: QueryOptions<T>): QueryResult<T> {
  const { queryKey, queryFn, staleTime = STALE_TIME_DEFAULT, enabled = true } = options;
  const key = getCacheKey(queryKey);
  
  let entry = getCacheEntry<T>(queryKey);
  if (!entry) {
    entry = createCacheEntry<T>();
    queryCache.set(key, entry);
  }

  const [, forceUpdate] = useState(0);

  const subscribe = useCallback(() => {
    entry!.subscribers.add(forceUpdate);
    return () => {
      entry!.subscribers.delete(forceUpdate);
    };
  }, [entry]);

  useEffect(() => {
    const unsubscribe = subscribe();
    return unsubscribe;
  }, [subscribe]);

  const fetchData = useCallback(async () => {
    if (!enabled) return;
    
    const now = Date.now();
    const isStale = now - entry!.lastFetched > staleTime;
    
    if (entry!.data !== null && !isStale && !entry!.isLoading) {
      return;
    }

    entry!.isLoading = true;
    entry!.error = null;
    notifySubscribers(entry!);

    try {
      const data = await queryFn();
      entry!.data = data;
      entry!.error = null;
      entry!.lastFetched = Date.now();
    } catch (error) {
      entry!.error = error instanceof Error ? error : new Error('Unknown error');
      entry!.data = null;
    } finally {
      entry!.isLoading = false;
      notifySubscribers(entry!);
    }
  }, [entry, queryFn, enabled, staleTime]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const refetch = useCallback(async () => {
    entry!.lastFetched = 0;
    await fetchData();
  }, [entry, fetchData]);

  return {
    data: entry.data,
    error: entry.error,
    isLoading: entry.isLoading && entry.data === null,
    isError: entry.error !== null,
    isSuccess: entry.data !== null && !entry.isLoading,
    refetch,
  };
}

export function useMutation<TData, TVariables>(options: MutationOptions<TData, TVariables>): MutationResult<TData, TVariables> {
  const { mutationFn, onSuccess, onError } = options;
  const [state, setState] = useState<{
    data: TData | null;
    error: Error | null;
    isPending: boolean;
    isSuccess: boolean;
    isError: boolean;
  }>({
    data: null,
    error: null,
    isPending: false,
    isSuccess: false,
    isError: false,
  });

  const mutateAsync = useCallback(async (variables: TVariables): Promise<TData> => {
    setState((prev) => ({ ...prev, isPending: true, isError: false, isSuccess: false, error: null }));
    
    try {
      const data = await mutationFn(variables);
      setState({ data, error: null, isPending: false, isSuccess: true, isError: false });
      onSuccess?.(data);
      return data;
    } catch (error) {
      const err = error instanceof Error ? error : new Error('Unknown error');
      setState({ data: null, error: err, isPending: false, isSuccess: false, isError: true });
      onError?.(err);
      throw err;
    }
  }, [mutationFn, onSuccess, onError]);

  const mutate = useCallback((variables: TVariables) => {
    mutateAsync(variables).catch(() => {});
  }, [mutateAsync]);

  const reset = useCallback(() => {
    setState({ data: null, error: null, isPending: false, isSuccess: false, isError: false });
  }, []);

  return {
    mutate,
    mutateAsync,
    data: state.data,
    error: state.error,
    isPending: state.isPending,
    isSuccess: state.isSuccess,
    isError: state.isError,
    reset,
  };
}

export function useQueryClient() {
  return {
    invalidateQueries: (queryKey: string[]) => {
      const key = getCacheKey(queryKey);
      const entry = queryCache.get(key);
      if (entry) {
        entry.lastFetched = 0;
        notifySubscribers(entry);
      }
    },
    setQueryData: <T>(queryKey: string[], data: T) => {
      const key = getCacheKey(queryKey);
      let entry = queryCache.get(key) as CacheEntry<T> | undefined;
      if (!entry) {
        entry = createCacheEntry<T>();
        queryCache.set(key, entry);
      }
      entry.data = data;
      entry.lastFetched = Date.now();
      notifySubscribers(entry);
    },
    getQueryData: <T>(queryKey: string[]): T | undefined => {
      const entry = getCacheEntry<T>(queryKey);
      return entry?.data ?? undefined;
    },
    removeQueries: (queryKey: string[]) => {
      const key = getCacheKey(queryKey);
      queryCache.delete(key);
    },
    clear: () => {
      queryCache.clear();
    },
  };
}

interface QueryProviderProps {
  children: ReactNode;
}

export function QueryProvider({ children }: QueryProviderProps) {
  return <QueryContext.Provider value={useQueryClient()}>{children}</QueryContext.Provider>;
}

const QueryContext = createContext<ReturnType<typeof useQueryClient> | null>(null);

export function useQueryClientContext() {
  const context = useContext(QueryContext);
  if (!context) {
    throw new Error('useQueryClientContext must be used within a QueryProvider');
  }
  return context;
}

export function prefetchQuery<T>(queryKey: string[], queryFn: () => Promise<T>): Promise<T> {
  const key = getCacheKey(queryKey);
  let entry = queryCache.get(key) as CacheEntry<T> | undefined;
  if (!entry) {
    entry = createCacheEntry<T>();
    queryCache.set(key, entry);
  }
  
  if (entry.data !== null && Date.now() - entry.lastFetched < STALE_TIME_DEFAULT) {
    return Promise.resolve(entry.data);
  }

  entry.isLoading = true;
  notifySubscribers(entry);

  return queryFn()
    .then((data) => {
      entry!.data = data;
      entry!.error = null;
      entry!.lastFetched = Date.now();
      entry!.isLoading = false;
      notifySubscribers(entry!);
      return data;
    })
    .catch((error) => {
      entry!.error = error instanceof Error ? error : new Error('Unknown error');
      entry!.data = null;
      entry!.isLoading = false;
      notifySubscribers(entry!);
      throw error;
    });
}