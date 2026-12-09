"use client";

import { useCallback, useRef, useState, useEffect } from "react";

interface FetchOptions extends RequestInit {
  next?: NextFetchRequestConfig;
  cache?: RequestCache;
  tags?: string[];
}

interface QueryOptions<T> {
  staleTime?: number;
  gcTime?: number;
  retry?: number;
  refetchOnWindowFocus?: boolean;
  onSuccess?: (data: T) => void;
  onError?: (error: Error) => void;
}

interface QueryResult<T> {
  data: T | undefined;
  error: Error | null;
  isLoading: boolean;
  isError: boolean;
  isSuccess: boolean;
  refetch: () => Promise<void>;
  mutate: (newData: T | ((old: T | undefined) => T)) => void;
}

interface MutationOptions<TData, TVariables> {
  onSuccess?: (data: TData, variables: TVariables) => void;
  onError?: (error: Error, variables: TVariables) => void;
  onSettled?: (data: TData | undefined, error: Error | null, variables: TVariables) => void;
}

interface MutationResult<TData, TVariables> {
  mutate: (variables: TVariables) => Promise<TData>;
  mutateAsync: (variables: TVariables) => Promise<TData>;
  data: TData | undefined;
  error: Error | null;
  isPending: boolean;
  isError: boolean;
  isSuccess: boolean;
  reset: () => void;
}

const queryCache = new Map<string, {
  data: unknown;
  timestamp: number;
  promise: Promise<unknown> | null;
  subscribers: Set<() => void>;
}>();

const mutationCache = new Map<string, {
  promise: Promise<unknown> | null;
  subscribers: Set<() => void>;
}>();

function generateQueryKey(key: unknown[]): string {
  return JSON.stringify(key);
}

function getCachedQuery<T>(key: string, staleTime: number): T | undefined {
  const cached = queryCache.get(key);
  if (!cached) return undefined;
  
  const isStale = Date.now() - cached.timestamp > staleTime;
  if (isStale) return undefined;
  
  return cached.data as T;
}

function setCachedQuery<T>(key: string, data: T): void {
  const cached = queryCache.get(key) || { 
    data: null, 
    timestamp: 0, 
    promise: null, 
    subscribers: new Set() 
  };
  cached.data = data;
  cached.timestamp = Date.now();
  queryCache.set(key, cached);
  
  cached.subscribers.forEach(callback => callback());
}

function subscribeToQuery(key: string, callback: () => void): () => void {
  const cached = queryCache.get(key) || { 
    data: null, 
    timestamp: 0, 
    promise: null, 
    subscribers: new Set() 
  };
  cached.subscribers.add(callback);
  queryCache.set(key, cached);
  
  return () => {
    cached.subscribers.delete(callback);
  };
}

async function fetchWithRetry<T>(
  url: string,
  options: FetchOptions,
  retries: number
): Promise<T> {
  let lastError: Error;
  
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, options);
      
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      
      return await response.json();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      
      if (attempt < retries) {
        await new Promise(resolve => setTimeout(resolve, 1000 * Math.pow(2, attempt)));
      }
    }
  }
  
  throw lastError!;
}

export function useQuery<T>(
  queryKey: unknown[],
  queryFn: () => Promise<T>,
  options: QueryOptions<T> = {}
): QueryResult<T> {
  const {
    staleTime = 5 * 60 * 1000,
    gcTime = 10 * 60 * 1000,
    retry = 2,
    refetchOnWindowFocus = false,
    onSuccess,
    onError,
  } = options;
  
  const key = generateQueryKey(queryKey);
  const [data, setData] = useState<T | undefined>(() => getCachedQuery<T>(key, staleTime));
  const [error, setError] = useState<Error | null>(null);
  const [isLoading, setIsLoading] = useState(!data);
  const [isError, setIsError] = useState(false);
  const [isSuccess, setIsSuccess] = useState(!!data);
  
  const mountedRef = useRef(true);
  const abortControllerRef = useRef<AbortController | null>(null);
  
  const executeQuery = useCallback(async () => {
    if (!mountedRef.current) return;
    
    const cached = getCachedQuery<T>(key, staleTime);
    if (cached) {
      setData(cached);
      setError(null);
      setIsLoading(false);
      setIsError(false);
      setIsSuccess(true);
      onSuccess?.(cached);
      return;
    }
    
    setIsLoading(true);
    setIsError(false);
    setIsSuccess(false);
    
    abortControllerRef.current = new AbortController();
    
    try {
      const result = await queryFn();
      
      if (!mountedRef.current) return;
      
      setData(result);
      setError(null);
      setIsLoading(false);
      setIsError(false);
      setIsSuccess(true);
      
      setCachedQuery(key, result);
      onSuccess?.(result);
    } catch (err) {
      if (!mountedRef.current) return;
      
      const error = err instanceof Error ? err : new Error(String(err));
      setError(error);
      setIsLoading(false);
      setIsError(true);
      setIsSuccess(false);
      onError?.(error);
    }
  }, [key, queryFn, staleTime, onSuccess, onError]);
  
  useEffect(() => {
    mountedRef.current = true;
    executeQuery();
    
    const unsubscribe = subscribeToQuery(key, () => {
      const cached = getCachedQuery<T>(key, staleTime);
      if (cached) {
        setData(cached);
        setIsLoading(false);
        setIsError(false);
        setIsSuccess(true);
      }
    });
    
    return () => {
      mountedRef.current = false;
      unsubscribe();
      abortControllerRef.current?.abort();
    };
  }, [executeQuery, key, staleTime]);
  
  useEffect(() => {
    if (!refetchOnWindowFocus) return;
    
    const handleFocus = () => {
      executeQuery();
    };
    
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [refetchOnWindowFocus, executeQuery]);
  
  const refetch = useCallback(async () => {
    await executeQuery();
  }, [executeQuery]);
  
  const mutate = useCallback((newData: T | ((old: T | undefined) => T)) => {
    const updated = typeof newData === "function" 
      ? (newData as (old: T | undefined) => T)(data)
      : newData;
    setData(updated);
    setCachedQuery(key, updated);
  }, [key, data]);
  
  return {
    data,
    error,
    isLoading,
    isError,
    isSuccess,
    refetch,
    mutate,
  };
}

export function useMutation<TData, TVariables>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  options: MutationOptions<TData, TVariables> = {}
): MutationResult<TData, TVariables> {
  const { onSuccess, onError, onSettled } = options;
  const [data, setData] = useState<TData | undefined>(undefined);
  const [error, setError] = useState<Error | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [isError, setIsError] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  
  const mountedRef = useRef(true);
  
  const mutate = useCallback(async (variables: TVariables): Promise<TData> => {
    if (!mountedRef.current) throw new Error("Component unmounted");
    
    setIsPending(true);
    setIsError(false);
    setIsSuccess(false);
    setError(null);
    
    try {
      const result = await mutationFn(variables);
      
      if (!mountedRef.current) throw new Error("Component unmounted");
      
      setData(result);
      setIsPending(false);
      setIsError(false);
      setIsSuccess(true);
      onSuccess?.(result, variables);
      onSettled?.(result, null, variables);
      
      return result;
    } catch (err) {
      if (!mountedRef.current) throw err;
      
      const error = err instanceof Error ? err : new Error(String(err));
      setError(error);
      setIsPending(false);
      setIsError(true);
      setIsSuccess(false);
      onError?.(error, variables);
      onSettled?.(undefined, error, variables);
      
      throw error;
    }
  }, [mutationFn, onSuccess, onError, onSettled]);
  
  const mutateAsync = useCallback(async (variables: TVariables): Promise<TData> => {
    return mutate(variables);
  }, [mutate]);
  
  const reset = useCallback(() => {
    setData(undefined);
    setError(null);
    setIsPending(false);
    setIsError(false);
    setIsSuccess(false);
  }, []);
  
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  
  return {
    mutate,
    mutateAsync,
    data,
    error,
    isPending,
    isError,
    isSuccess,
    reset,
  };
}

export function invalidateQueries(queryKey: unknown[]): void {
  const key = generateQueryKey(queryKey);
  const cached = queryCache.get(key);
  if (cached) {
    cached.timestamp = 0;
    cached.subscribers.forEach(callback => callback());
  }
}

export function setQueryData<T>(queryKey: unknown[], data: T): void {
  const key = generateQueryKey(queryKey);
  setCachedQuery(key, data);
}

export function getQueryData<T>(queryKey: unknown[]): T | undefined {
  const key = generateQueryKey(queryKey);
  return getCachedQuery<T>(key, 5 * 60 * 1000);
}

export function prefetchQuery<T>(
  queryKey: unknown[],
  queryFn: () => Promise<T>,
  options: Pick<QueryOptions<T>, "staleTime"> = {}
): Promise<T> {
  const key = generateQueryKey(queryKey);
  const { staleTime = 5 * 60 * 1000 } = options;
  
  const cached = getCachedQuery<T>(key, staleTime);
  if (cached) return Promise.resolve(cached);
  
  return queryFn().then(data => {
    setCachedQuery(key, data);
    return data;
  });
}

export const queryClient = {
  useQuery,
  useMutation,
  invalidateQueries,
  setQueryData,
  getQueryData,
  prefetchQuery,
  queryCache,
  mutationCache,
};

export default queryClient;